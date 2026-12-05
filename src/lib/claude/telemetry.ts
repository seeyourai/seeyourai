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

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { defaultClaudeProjects } from '../core/harness-home.ts'
import { expandTilde } from '../core/paths.ts'
import { encodeProjectDir } from '../../commands/usage.ts'
import { messageCostUsd } from './pricing.ts'
import { everyTimestampBefore, hasAny, nodeTranscriptFs, TranscriptCache, type FileId, type TranscriptFold, type TranscriptFs } from './transcript-cache.ts'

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
  /** File access, for tests. Each fs gets its own cache. */
  fs?: TranscriptFs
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

// What one transcript contributes inside the window, kept between calls so the next call parses
// only the bytes appended since (lib/claude/transcript-cache.ts). The tool input is reduced to
// its title at parse time: the raw input can be a whole file's contents.
interface FileTool { id: string; ts: string; name: string; title: string; model: string | null; session: string; isSidechain: boolean }
interface FileResult { id: string; ts: string; isError: boolean }
interface FileMessage { key: string | null; ts: string; model: string; tokensIn: number; tokensOut: number; costUsd: number }
interface FileTelemetry {
  floorMs: number // nothing older than this was kept
  tools: FileTool[]
  results: FileResult[]
  messages: FileMessage[]
  lastAssistant: string // newest assistant line's ts in the window, '' if none
}
interface Window { sinceMs: number; since: string; sinceBytes: Uint8Array }
const TELEMETRY_LINES = [Buffer.from('"assistant"'), Buffer.from('"tool_result"')]

const telemetryFold: TranscriptFold<FileTelemetry, Window> = {
  init: w => ({ floorMs: w.sinceMs, tools: [], results: [], messages: [], lastAssistant: '' }),
  // A state that kept only a narrower window cannot answer a wider one. The window here is the
  // widest one asked for recently (keptHours), so viewers on different windows do not thrash it.
  stale: (f, w) => w.sinceMs < f.floorMs,
  // The window slides forward with the clock: drop what fell out of it.
  settle: (f, w) => {
    if (w.sinceMs <= f.floorMs) return
    f.floorMs = w.sinceMs
    const keep = (r: { ts: string }) => r.ts >= w.since
    f.tools = f.tools.filter(keep)
    f.results = f.results.filter(keep)
    f.messages = f.messages.filter(keep)
    if (f.lastAssistant < w.since) f.lastAssistant = ''
  },
  weight: f => 64 + f.tools.reduce((n, t) => n + 160 + 2 * t.title.length, 0) + f.results.length * 96 + f.messages.length * 160,
  // Only assistant lines and tool results in the window matter. Everything else is skipped on its
  // raw bytes, before it costs a decode and a JSON.parse: a session's transcript holds its whole
  // history, and the window is usually the last day of it.
  keep: (bytes, w) => hasAny(bytes, TELEMETRY_LINES) && !everyTimestampBefore(bytes, w.sinceBytes),
  // Ids, names and timestamps are short and a title is 140 characters: a tool result's content,
  // which can run to megabytes, is never needed whole.
  clipStrings: 8192,
  line: (f, line, w) => {
    let o: Record<string, unknown>
    try {
      o = JSON.parse(line)
    } catch {
      return
    }
    const ts = o.timestamp as string | undefined
    if (!ts || ts < w.since) return // outside the window
    const type = o.type
    const msg = (o.message ?? {}) as Record<string, unknown>

    if (type === 'assistant') {
      if (ts > f.lastAssistant) f.lastAssistant = ts
      const model = (msg.model as string) ?? null
      const usage = msg.usage as Record<string, number> | undefined
      const session = shortSession(o.sessionId as string | undefined)
      const isSidechain = !!o.isSidechain
      // token/cost per assistant message; deduped across files by message id at gather time
      if (model && usage) {
        const mid = (msg.id as string) ?? ''
        f.messages.push({
          key: mid ? `${mid}:${(o.requestId as string) ?? ''}` : null,
          ts,
          model,
          tokensIn: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
          tokensOut: usage.output_tokens ?? 0,
          costUsd: messageCostUsd(model, usage, new Date(ts)),
        })
      }
      for (const block of (msg.content as Record<string, unknown>[]) ?? []) {
        if (block?.type === 'tool_use') {
          const id = block.id as string
          if (!id) continue
          const name = block.name as string
          f.tools.push({ id, ts, name, title: titleFor(name, block.input), model, session, isSidechain })
        }
      }
    } else if (type === 'user') {
      for (const block of (msg.content as Record<string, unknown>[]) ?? []) {
        if (block?.type === 'tool_result') {
          const id = block.tool_use_id as string
          if (id) f.results.push({ id, ts, isError: !!block.is_error })
        }
      }
    }
  },
}

// How long a requested window keeps its records cached after the last request for it. Two
// viewers on different windows (24 h and 7 d, say) share one cache: it keeps the widest window
// asked for in this long, and each gather filters to its own. Without this, each request would
// narrow or widen the cache in turn and every poll would re-read every recent file from byte 0.
// Longer than a few 60 s polls, so a tab hidden for a moment does not cost a re-read.
const WINDOW_MEMORY_MS = 30 * 60_000

// One cache per file access (one for the process outside tests): the dashboard polls this, and
// a re-read of an unchanged transcript costs a stat. Bounded, so it holds the widest recent
// window's records, not the history.
interface TelemetryReader {
  cache: TranscriptCache<FileTelemetry, Window>
  asked: Map<number, number> // sinceHours → when it was last asked for (ms)
}
const readers = new WeakMap<TranscriptFs, TelemetryReader>()
function readerFor(fs: TranscriptFs): TelemetryReader {
  let r = readers.get(fs)
  if (!r) {
    r = { cache: new TranscriptCache(telemetryFold, { maxFiles: 2048, maxWeight: 48 * 1024 * 1024, fs }), asked: new Map() }
    readers.set(fs, r)
  }
  return r
}

// The window to keep cached: the widest one asked for within WINDOW_MEMORY_MS, this one included.
function keptHours(r: TelemetryReader, sinceHours: number, nowMs: number): number {
  r.asked.set(sinceHours, nowMs)
  let widest = sinceHours
  for (const [h, at] of r.asked) {
    if (nowMs - at > WINDOW_MEMORY_MS) r.asked.delete(h)
    else if (h > widest) widest = h
  }
  return widest
}

function windowFrom(sinceMs: number): Window {
  const since = new Date(sinceMs).toISOString()
  return { sinceMs, since, sinceBytes: Buffer.from(since) }
}

interface RawTool extends FileTool { bot: string }

export async function gatherTelemetry(opts: TelemetryOpts = {}): Promise<Telemetry> {
  const now = opts.now ?? new Date()
  const sinceHours = opts.sinceHours ?? DEFAULT_SINCE_HOURS
  const maxEvents = opts.maxEvents ?? DEFAULT_MAX_EVENTS
  const sinceMs = now.getTime() - sinceHours * 3600_000
  const since = new Date(sinceMs).toISOString()
  const fs = opts.fs ?? nodeTranscriptFs
  const reader = readerFor(fs)
  const telemetryCache = reader.cache
  // The cache keeps the widest recent window; what this call returns is filtered to its own.
  const kept = windowFrom(now.getTime() - keptHours(reader, sinceHours, now.getTime()) * 3600_000)
  const inWindow = (r: { ts: string }) => r.ts >= since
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
      // A file's mtime is ≥ its newest event, so one modified before the kept window
      // cannot contain events in it — skip without reading. This is what keeps the
      // parse cheap (hours of window, not the whole history).
      let id: FileId
      try {
        id = await fs.stat(full)
      } catch {
        telemetryCache.drop(full)
        continue
      }
      if (id.mtimeMs < kept.sinceMs) {
        telemetryCache.drop(full)
        continue
      }
      if (id.mtimeMs < sinceMs) continue // kept for a wider window, nothing in this one
      const ft = await telemetryCache.read(full, kept, id)
      if (!ft) continue
      // Fold this file in, in file order, so first-seen wins exactly as a straight read would.
      // No await between here and the next read: the state cannot change under us.
      if (ft.lastAssistant >= since) botsSeen.add(botName)
      for (const m of ft.messages) {
        if (!inWindow(m)) continue
        if (m.key) {
          if (seenMsg.has(m.key)) continue
          seenMsg.add(m.key)
        }
        const agg = modelAgg.get(m.model) ?? { model: m.model, messages: 0, tokensIn: 0, tokensOut: 0, costUsd: 0 }
        agg.messages++
        agg.tokensIn += m.tokensIn
        agg.tokensOut += m.tokensOut
        agg.costUsd += m.costUsd
        modelAgg.set(m.model, agg)
      }
      for (const t of ft.tools) {
        if (!inWindow(t) || seen.has(t.id)) continue
        seen.add(t.id)
        tools.push({ ...t, bot: botName })
      }
      for (const r of ft.results) if (inWindow(r) && !resultById.has(r.id)) resultById.set(r.id, { ts: r.ts, isError: r.isError })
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
      title: t.title,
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
