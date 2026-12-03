// An event stream of what each bot DID, read from Claude Code's session transcripts
// (~/.claude/projects/<cwd-encoded>/*.jsonl):
//   assistant line: { timestamp, sessionId, isSidechain, message:{ model, usage,
//     content:[ {type:'tool_use', id, name, input}, {type:'text'|'thinking'} ] } }
//   user line:      { timestamp, message:{ content:[ {type:'tool_result',
//     tool_use_id, is_error, content} ] } }
// mcp__<server>__<tool> is an MCP call. A duration is result_ts − tool_use_ts. Resume and
// compaction copy messages into new files, so events are deduped by tool_use id.
//
// SECURITY: names, args and content may be shown, a literal secret VALUE never, because
// screenshots leak those. Every surfaced string passes through maskSecrets().

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { defaultClaudeProjects } from '../core/harness-home.ts'
import { expandTilde } from '../core/paths.ts'
import { encodeProjectDir } from '../../commands/usage.ts'
import { messageCostUsd } from './pricing.ts'

export interface TelemetryEvent {
  id: string // tool_use id — unique, and the dedupe key
  ts: string // ISO timestamp of the call
  bot: string
  session: string // sessionId (short)
  model: string | null
  kind: 'tool' | 'mcp'
  tool: string // tool name; for MCP, the sub-tool ("reply")
  mcpServer: string | null // for MCP calls, the server ("claude-in-chrome")
  ok: boolean | null // from tool_result.is_error; null if no result found
  durationMs: number | null // result_ts − call_ts
  title: string // short, secret-masked human summary of the call
  isSidechain: boolean // true when the call came from a subagent
}

export interface ToolStat { tool: string; total: number; ok: number; fail: number; totalMs: number }
export interface McpStat { server: string; tool: string; count: number; fail: number }
export interface ModelStat { model: string; messages: number; tokensIn: number; tokensOut: number; costUsd: number }
export interface SessionStat { session: string; bot: string; events: number; first: string; last: string }

export interface TelemetrySummary {
  tools: ToolStat[] // sorted by total desc
  mcp: McpStat[] // sorted by count desc
  models: ModelStat[] // sorted by cost desc
  sessions: SessionStat[] // sorted by last desc
  totalCalls: number
  mcpCalls: number
  failed: number
}

export interface Telemetry {
  generatedAt: string
  sinceHours: number
  since: string
  bots: string[]
  events: TelemetryEvent[] // newest first, capped
  summary: TelemetrySummary
  truncated: boolean // true when events hit the cap (older ones dropped)
}

export interface TelemetryOpts {
  bots?: { name: string; dir: string }[]
  bot?: string // restrict to one bot
  claudeProjectsDir?: string
  sinceHours?: number
  now?: Date
  maxEvents?: number
}

const DEFAULT_SINCE_HOURS = 24
const DEFAULT_MAX_EVENTS = 4000

// Mask literal secret VALUES, wherever they appear in a surfaced string. Not a
// redaction of structure — tool names, file paths and ordinary args pass
// through untouched; only strings SHAPED like a credential are masked, because a
// key on screen leaks through a screenshot no matter whose network it is.
const SECRET_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\bsk-ant-[A-Za-z0-9_-]{8,}/g, label: 'sk-ant-•••' },
  { re: /\bsk-[A-Za-z0-9_-]{16,}/g, label: 'sk-•••' },
  { re: /\bghp_[A-Za-z0-9]{16,}/g, label: 'ghp_•••' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, label: 'github_pat_•••' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{8,}/g, label: 'xox•-•••' },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, label: 'AKIA•••' },
  { re: /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, label: 'bot-token-•••' }, // Telegram bot token
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g, label: 'jwt-•••' },
  // Generic "KEY=value" / "token: value" assignments with a long opaque value.
  { re: /((?:api[_-]?key|secret|token|password|passwd|bearer)\s*[=:]\s*)([A-Za-z0-9_\-./+]{12,})/gi, label: '$1•••' },
]

export function maskSecrets(s: string): string {
  let out = s
  for (const { re, label } of SECRET_PATTERNS) out = out.replace(re, label)
  return out
}

const clip = (s: string, n = 140): string => (s.length > n ? s.slice(0, n - 1) + '…' : s)

// A short, readable, secret-masked summary of a tool call from its input. Falls
// back to the tool name when the input is not a shape we recognize.
function titleFor(tool: string, input: unknown): string {
  const first = (v: unknown): string => (typeof v === 'string' ? v.split('\n')[0]! : '')
  if (input && typeof input === 'object') {
    const o = input as Record<string, unknown>
    const pick =
      first(o.command) || first(o.file_path) || first(o.path) || first(o.pattern) ||
      first(o.description) || first(o.query) || first(o.url) || first(o.prompt) ||
      first(o.old_string) || first(o.text)
    if (pick) return clip(maskSecrets(pick))
  } else if (typeof input === 'string' && input) {
    return clip(maskSecrets(input))
  }
  return tool
}

interface RawTool { id: string; ts: string; bot: string; name: string; input: unknown; model: string | null; session: string; isSidechain: boolean }

export async function gatherTelemetry(opts: TelemetryOpts = {}): Promise<Telemetry> {
  const now = opts.now ?? new Date()
  const sinceHours = opts.sinceHours ?? DEFAULT_SINCE_HOURS
  const maxEvents = opts.maxEvents ?? DEFAULT_MAX_EVENTS
  const sinceMs = now.getTime() - sinceHours * 3600_000
  const since = new Date(sinceMs).toISOString()
  const base = expandTilde(opts.claudeProjectsDir ?? defaultClaudeProjects())

  // Which project dirs map to which bot. Restrict to one bot when asked.
  const wanted = (opts.bots ?? []).filter(b => !opts.bot || b.name === opts.bot)
  const byEncoded = new Map<string, string>()
  for (const b of wanted) byEncoded.set(encodeProjectDir(b.dir), b.name)

  const tools: RawTool[] = []
  const resultById = new Map<string, { ts: string; isError: boolean }>()
  const modelAgg = new Map<string, ModelStat>()
  const seen = new Set<string>() // dedupe tool_use ids across resumed transcripts
  const seenMsg = new Set<string>() // dedupe assistant messages for token/cost
  const botsSeen = new Set<string>()

  for (const [encoded, botName] of byEncoded) {
    const dir = join(base, encoded)
    let files: string[]
    try {
      files = (await readdir(dir)).filter(f => f.endsWith('.jsonl'))
    } catch {
      continue // this bot has no transcripts yet
    }
    for (const f of files) {
      const full = join(dir, f)
      // A file's mtime is ≥ its newest event, so one modified before `since`
      // cannot contain events after it — skip without reading. This is what
      // keeps the parse cheap (hours of window, not the whole history).
      try {
        const st = await stat(full)
        if (st.mtimeMs < sinceMs) continue
      } catch {
        continue
      }
      let text = ''
      try {
        text = await readFile(full, 'utf8')
      } catch {
        continue
      }
      for (const line of text.split('\n')) {
        if (!line) continue
        let o: Record<string, unknown>
        try {
          o = JSON.parse(line)
        } catch {
          continue
        }
        const ts = o.timestamp as string | undefined
        if (!ts || ts < since) continue // outside the window
        const type = o.type
        const msg = (o.message ?? {}) as Record<string, unknown>

        if (type === 'assistant') {
          botsSeen.add(botName)
          const model = (msg.model as string) ?? null
          const usage = msg.usage as Record<string, number> | undefined
          const session = shortSession(o.sessionId as string | undefined)
          const isSidechain = !!o.isSidechain
          // token/cost per assistant message, deduped by message id
          const mid = (msg.id as string) ?? ''
          const dk = `${mid}:${(o.requestId as string) ?? ''}`
          if (model && usage && (!mid || !seenMsg.has(dk))) {
            if (mid) seenMsg.add(dk)
            const m = modelAgg.get(model) ?? { model, messages: 0, tokensIn: 0, tokensOut: 0, costUsd: 0 }
            m.messages++
            m.tokensIn += (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
            m.tokensOut += usage.output_tokens ?? 0
            m.costUsd += messageCostUsd(model, usage, new Date(ts))
            modelAgg.set(model, m)
          }
          for (const block of (msg.content as Record<string, unknown>[]) ?? []) {
            if (block?.type === 'tool_use') {
              const id = block.id as string
              if (!id || seen.has(id)) continue
              seen.add(id)
              tools.push({ id, ts, bot: botName, name: block.name as string, input: block.input, model, session, isSidechain })
            }
          }
        } else if (type === 'user') {
          for (const block of (msg.content as Record<string, unknown>[]) ?? []) {
            if (block?.type === 'tool_result') {
              const tid = block.tool_use_id as string
              if (tid && !resultById.has(tid)) resultById.set(tid, { ts, isError: !!block.is_error })
            }
          }
        }
      }
    }
  }

  // Build events, linking each tool call to its result for ok + duration.
  const events: TelemetryEvent[] = tools.map(t => {
    const mcp = /^mcp__(.+?)__(.+)$/.exec(t.name)
    const res = resultById.get(t.id)
    const durationMs = res ? new Date(res.ts).getTime() - new Date(t.ts).getTime() : null
    return {
      id: t.id,
      ts: t.ts,
      bot: t.bot,
      session: t.session,
      model: t.model,
      kind: mcp ? 'mcp' : 'tool',
      tool: mcp ? mcp[2]! : t.name,
      mcpServer: mcp ? mcp[1]! : null,
      ok: res ? !res.isError : null,
      durationMs: durationMs !== null && durationMs >= 0 ? durationMs : null,
      title: titleFor(t.name, t.input),
      isSidechain: t.isSidechain,
    }
  })

  // newest first, capped
  events.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
  const truncated = events.length > maxEvents
  const capped = events.slice(0, maxEvents)

  const summary = summarize(capped, modelAgg)
  return {
    generatedAt: now.toISOString(),
    sinceHours,
    since,
    bots: [...botsSeen],
    events: capped,
    summary,
    truncated,
  }
}

function shortSession(id: string | undefined): string {
  return id ? id.slice(0, 8) : '—'
}

function summarize(events: TelemetryEvent[], modelAgg: Map<string, ModelStat>): TelemetrySummary {
  const toolMap = new Map<string, ToolStat>()
  const mcpMap = new Map<string, McpStat>()
  const sessMap = new Map<string, SessionStat>()
  let mcpCalls = 0
  let failed = 0

  for (const e of events) {
    const label = e.kind === 'mcp' ? `${e.mcpServer}/${e.tool}` : e.tool
    const t = toolMap.get(label) ?? { tool: label, total: 0, ok: 0, fail: 0, totalMs: 0 }
    t.total++
    if (e.ok === true) t.ok++
    if (e.ok === false) { t.fail++; failed++ }
    if (e.durationMs !== null) t.totalMs += e.durationMs
    toolMap.set(label, t)

    if (e.kind === 'mcp' && e.mcpServer) {
      mcpCalls++
      const key = `${e.mcpServer}/${e.tool}`
      const m = mcpMap.get(key) ?? { server: e.mcpServer, tool: e.tool, count: 0, fail: 0 }
      m.count++
      if (e.ok === false) m.fail++
      mcpMap.set(key, m)
    }

    const s = sessMap.get(e.session) ?? { session: e.session, bot: e.bot, events: 0, first: e.ts, last: e.ts }
    s.events++
    if (e.ts < s.first) s.first = e.ts
    if (e.ts > s.last) s.last = e.ts
    sessMap.set(e.session, s)
  }

  return {
    tools: [...toolMap.values()].sort((a, b) => b.total - a.total),
    mcp: [...mcpMap.values()].sort((a, b) => b.count - a.count),
    models: [...modelAgg.values()].sort((a, b) => b.costUsd - a.costUsd),
    sessions: [...sessMap.values()].sort((a, b) => (a.last < b.last ? 1 : -1)),
    totalCalls: events.length,
    mcpCalls,
    failed,
  }
}
