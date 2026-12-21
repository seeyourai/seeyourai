// Capacity: how many agents ran on this machine, on which models, how deep, and what they used,
// so the operator can learn how a batch spends the plan. Read from Claude Code's transcript
// tree (subagents.ts has the layout and the traps); nothing here asks a bot anything.
//
//   live    each running bot's lead session, and the sub-agents running under it now
//   window  now / last hour / today / 7 days: unique sub-agents by model, by depth and by type,
//           how long they ran, their tokens (input / output / cache read / cache write), the
//           peak running at once, and who spawned whom as a tree per session
//
// Two halves: gatherCapacity() reads the disk into plain records, through the incremental
// scan cache (agent-scan.ts), so a poll reads only what was appended since the last one;
// summarizeCapacity() is pure, and is where every number and sentence is computed.
//
// A cheap model spawning a dear one (fable → opus) is normal: the cost follows the child.
// The view shows the hand-offs and never calls one wrong.

import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { addTokens, BUCKET_MS, createScanCache, tokenTotal, zeroTokens, type FileScan, type ScanCache, type Tokens } from './agent-scan.ts'
import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { activeTranscript, projectsRoot, transcriptDir } from '../lib/core/transcript.ts'

export type CapacityWindow = 'now' | 'hour' | 'today' | 'week'
export const CAPACITY_WINDOWS: readonly CapacityWindow[] = ['now', 'hour', 'today', 'week']
export const isCapacityWindow = (w: unknown): w is CapacityWindow => CAPACITY_WINDOWS.includes(w as CapacityWindow)

/** An agent file untouched this long is a zombie, not a worker (the same cutoff as subagents.ts). */
export const FRESH_MS = 30 * 60_000
/** A file's mtime and a notification's timestamp are two clocks writing near the same instant. */
const RESUME_SLACK_MS = 2_000

/** Where a window starts (ms), or null for `now`, which is the running agents only. `today` is local midnight. */
export function windowStart(w: CapacityWindow, now: number): number | null {
  if (w === 'hour') return now - 3_600_000
  if (w === 'week') return now - 7 * 86_400_000
  if (w === 'today') {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }
  return null
}

// ---------- records: what the disk says ----------

export interface AgentRecord {
  id: string
  bot: string
  session: string
  agentType: string | null
  description: string | null
  requestedModel: string | null
  /** The model that answered, from the transcript; null when it never got to a turn. */
  model: string | null
  depth: number
  /** The agent that spawned it; null = the bot's lead session. */
  parentId: string | null
  /** ms. */
  startedAt: number
  lastAt: number
  running: boolean
  /** The agent's transcript file (read for its latest steps: helpers.ts). Never sent to the page. */
  file?: string
  /** [bucket start ms, tokens], see agent-scan.ts BUCKET_MS. */
  buckets: Array<[number, Tokens]>
}

export interface SessionRecord {
  bot: string
  session: string
  /** The bot's running lead session. */
  live: boolean
  model: string | null
}

export interface CapacityInput {
  now: number
  window: CapacityWindow
  sessions: SessionRecord[]
  agents: AgentRecord[]
}

// ---------- the summary: what the page shows ----------

export interface CapacityAgentNode {
  id: string
  agentType: string | null
  description: string | null
  model: string | null
  requestedModel: string | null
  /** The model of whoever spawned it (the lead's for depth 1). */
  parentModel: string | null
  depth: number
  running: boolean
  startedAt: string
  lastAt: string
  /** How long it ran, start to last write (to now while running). */
  runMs: number
  /** Its tokens inside the window. */
  tokens: Tokens
  children: CapacityAgentNode[]
}

export interface CapacitySession {
  bot: string
  /** The session id's first 8 characters. */
  session: string
  live: boolean
  model: string | null
  agents: number
  running: number
  tokens: Tokens
  tree: CapacityAgentNode[]
}

export interface CapacitySlice {
  agents: number
  tokens: Tokens
  /** Agent-time inside the window: the sum of each agent's run, clipped to the window. */
  agentMs: number
}

export interface Capacity {
  generatedAt: string
  window: CapacityWindow
  /** ISO; null for `now`. */
  since: string | null
  live: { sessions: number; agents: number; byModel: Array<{ model: string; agents: number }> }
  totals: CapacitySlice & { peak: { agents: number; at: string | null } }
  byModel: Array<CapacitySlice & { model: string }>
  byDepth: Array<CapacitySlice & { depth: number }>
  byType: Array<{ type: string; agents: number }>
  /** Spawner's model → sub-agent's model, most common first. */
  handoffs: Array<{ from: string; to: string; agents: number }>
  sessions: CapacitySession[]
  /** Plain sentences computed from the numbers above. */
  takeaways: string[]
}

const UNKNOWN = 'unknown'
const short = (m: string | null): string => (m ?? UNKNOWN).replace(/^claude-/, '')
const iso = (ms: number): string => new Date(ms).toISOString()
const pct = (part: number, whole: number): number => Math.round((part / Math.max(1, whole)) * 100)

/** Every number and sentence on the page, from the records. Pure: same input, same output. */
export function summarizeCapacity(input: CapacityInput): Capacity {
  const { now, window } = input
  const start = windowStart(window, now)
  const inWindow = (a: AgentRecord) => a.running || (start !== null && a.lastAt >= start)
  const agents = input.agents.filter(inWindow)

  // Per agent: its tokens and agent-time inside the window.
  const tokensOf = new Map<AgentRecord, Tokens>()
  const msOf = new Map<AgentRecord, number>()
  for (const a of agents) {
    const t = zeroTokens()
    for (const [at, b] of a.buckets) if (start === null || at + BUCKET_MS > start) addTokens(t, b)
    tokensOf.set(a, t)
    const end = a.running ? now : a.lastAt
    msOf.set(a, Math.max(0, end - Math.max(a.startedAt, start ?? a.startedAt)))
  }

  const slice = (): CapacitySlice => ({ agents: 0, tokens: zeroTokens(), agentMs: 0 })
  const fold = (s: CapacitySlice, a: AgentRecord) => {
    s.agents++
    addTokens(s.tokens, tokensOf.get(a)!)
    s.agentMs += msOf.get(a)!
  }
  const totals = slice()
  const byModel = new Map<string, CapacitySlice>()
  const byDepth = new Map<number, CapacitySlice>()
  const byType = new Map<string, number>()
  const byModelDepth = new Map<string, { model: string; depth: number; tokens: number }>()
  for (const a of agents) {
    fold(totals, a)
    const m = a.model ?? UNKNOWN
    fold(byModel.get(m) ?? byModel.set(m, slice()).get(m)!, a)
    fold(byDepth.get(a.depth) ?? byDepth.set(a.depth, slice()).get(a.depth)!, a)
    const type = a.agentType ?? UNKNOWN
    byType.set(type, (byType.get(type) ?? 0) + 1)
    const k = `${m}\u0000${a.depth}`
    const md = byModelDepth.get(k) ?? byModelDepth.set(k, { model: m, depth: a.depth, tokens: 0 }).get(k)!
    md.tokens += tokenTotal(tokensOf.get(a)!)
  }

  // The most running at once: a sweep over each agent's run, clipped to the window.
  const edges: Array<[number, number]> = []
  for (const a of agents) {
    const s = Math.max(a.startedAt, start ?? a.startedAt)
    const e = a.running ? now : a.lastAt
    edges.push([s, 1], [Math.max(s, e), -1])
  }
  edges.sort((x, y) => x[0] - y[0] || x[1] - y[1]) // an end before a start at the same instant
  let cur = 0
  const peak = { agents: 0, at: null as string | null }
  for (const [t, d] of edges) {
    cur += d
    if (cur > peak.agents) {
      peak.agents = cur
      peak.at = iso(t)
    }
  }

  // Trees per session. A parent outside the window is not shown, and its child hangs from the root.
  const leadModel = new Map(input.sessions.map(s => [`${s.bot}\u0000${s.session}`, s.model]))
  const byId = new Map(agents.map(a => [`${a.bot}\u0000${a.session}\u0000${a.id}`, a]))
  const nodes = new Map<AgentRecord, CapacityAgentNode>()
  for (const a of agents) {
    nodes.set(a, {
      id: a.id,
      agentType: a.agentType,
      description: a.description,
      model: a.model,
      requestedModel: a.requestedModel,
      parentModel: null,
      depth: a.depth,
      running: a.running,
      startedAt: iso(a.startedAt),
      lastAt: iso(a.running ? now : a.lastAt),
      runMs: Math.max(0, (a.running ? now : a.lastAt) - a.startedAt),
      tokens: tokensOf.get(a)!,
      children: [],
    })
  }
  const handoffs = new Map<string, { from: string; to: string; agents: number }>()
  const sessions = new Map<string, CapacitySession>()
  const sessionOf = (bot: string, session: string, live = false): CapacitySession => {
    const k = `${bot}\u0000${session}`
    let s = sessions.get(k)
    if (!s) {
      s = { bot, session: session.slice(0, 8), live, model: leadModel.get(k) ?? null, agents: 0, running: 0, tokens: zeroTokens(), tree: [] }
      sessions.set(k, s)
    }
    return s
  }
  for (const s of input.sessions) if (s.live) sessionOf(s.bot, s.session, true)
  for (const a of [...agents].sort((x, y) => x.startedAt - y.startedAt)) {
    const node = nodes.get(a)!
    const parent = a.parentId ? byId.get(`${a.bot}\u0000${a.session}\u0000${a.parentId}`) : undefined
    const s = sessionOf(a.bot, a.session)
    node.parentModel = parent ? parent.model : a.depth <= 1 ? s.model : null
    if (parent) nodes.get(parent)!.children.push(node)
    else s.tree.push(node)
    s.agents++
    if (a.running) s.running++
    addTokens(s.tokens, node.tokens)
    if (node.parentModel && a.model) {
      const k = `${node.parentModel}\u0000${a.model}`
      const h = handoffs.get(k) ?? handoffs.set(k, { from: node.parentModel, to: a.model, agents: 0 }).get(k)!
      h.agents++
    }
  }

  const running = agents.filter(a => a.running)
  const liveByModel = new Map<string, number>()
  for (const a of running) liveByModel.set(a.model ?? UNKNOWN, (liveByModel.get(a.model ?? UNKNOWN) ?? 0) + 1)

  const out: Capacity = {
    generatedAt: iso(now),
    window,
    since: start === null ? null : iso(start),
    live: {
      sessions: input.sessions.filter(s => s.live).length,
      agents: running.length,
      byModel: [...liveByModel].map(([model, n]) => ({ model, agents: n })).sort((x, y) => y.agents - x.agents || x.model.localeCompare(y.model)),
    },
    totals: { ...totals, peak },
    byModel: [...byModel].map(([model, s]) => ({ model, ...s })).sort((x, y) => tokenTotal(y.tokens) - tokenTotal(x.tokens) || y.agents - x.agents),
    byDepth: [...byDepth].map(([depth, s]) => ({ depth, ...s })).sort((x, y) => x.depth - y.depth),
    byType: [...byType].map(([type, n]) => ({ type, agents: n })).sort((x, y) => y.agents - x.agents || x.type.localeCompare(y.type)),
    handoffs: [...handoffs.values()].sort((x, y) => y.agents - x.agents),
    // Live sessions first, then the busiest.
    sessions: [...sessions.values()].sort((x, y) => Number(y.live) - Number(x.live) || y.running - x.running || y.agents - x.agents || x.bot.localeCompare(y.bot)),
    takeaways: [],
  }
  out.takeaways = takeaways(out, [...byModelDepth.values()])
  return out
}

/** One to three plain sentences, each computed from the summary. Never model-written. */
function takeaways(c: Capacity, byModelDepth: Array<{ model: string; depth: number; tokens: number }>): string[] {
  const out: string[] = []
  const n = c.totals.agents
  const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`
  if (c.window === 'now') {
    if (c.live.agents === 0) return [`No sub-agents are running right now${c.live.sessions ? `; ${plural(c.live.sessions, 'agent session')} ${c.live.sessions === 1 ? 'is' : 'are'} live` : ''}.`]
    const bots = new Set(c.sessions.filter(s => s.running > 0).map(s => s.bot)).size
    out.push(`${plural(c.live.agents, 'sub-agent')} ${c.live.agents === 1 ? 'is' : 'are'} running right now, under ${plural(bots, 'bot')}.`)
  } else if (n === 0) {
    return ['No sub-agents ran in this window.']
  }

  const total = tokenTotal(c.totals.tokens)
  const top = [...byModelDepth].sort((x, y) => y.tokens - x.tokens)[0]
  if (top && total > 0) {
    const share = pct(top.tokens, total)
    out.push(share >= 100
      ? `All sub-agent tokens went to ${short(top.model)} at depth ${top.depth}.`
      : `Most sub-agent tokens (${share}%) went to ${short(top.model)} at depth ${top.depth}.`)
  }

  if (c.window !== 'now' && c.totals.peak.agents >= 2) {
    out.push(`${c.totals.peak.agents} sub-agents ran in parallel at the peak, of ${n} in the window.`)
  }

  const changed = c.handoffs.filter(h => h.from !== h.to)
  const handedTo = c.handoffs.reduce((k, h) => k + h.agents, 0)
  if (changed.length && out.length < 3) {
    const moved = changed.reduce((k, h) => k + h.agents, 0)
    const h = changed[0]!
    out.push(`${moved} of ${handedTo} sub-agents ran on a different model from the agent that started them, most often ${short(h.from)} → ${short(h.to)} (${h.agents}).`)
  }
  return out.slice(0, 3)
}

// ---------- gather: the disk into records ----------

export interface CapacityBot {
  name: string
  /** The bot's working folder: its transcripts are filed under it. */
  dir: string
  /** Where its Claude Code keeps transcripts, when not the default (a provider bot). */
  projectsRoot?: string
  running: boolean
}

export interface GatherCapacityOpts {
  bots: CapacityBot[]
  window: CapacityWindow
  /** The clock (ms). Default Date.now(). */
  now?: number
  /** Default transcripts root; default ~/.claude/projects (CLAUDE_CONFIG_DIR). */
  root?: string
  /** Default: one cache for the process, so polls only read what was appended. */
  cache?: ScanCache
  /** Look back to this time (ms) instead of the window's start (helpers.ts asks for the last two hours). */
  since?: number
}

let shared: ScanCache | null = null

const AGENT_FILE = /^agent-(.+)\.jsonl$/
const clip = (s: string | null, n = 90): string | null => (s === null ? null : maskSecrets(s.length > n ? s.slice(0, n - 1) + '…' : s))

interface Found {
  id: string
  mtimeMs: number
  scan: FileScan
  meta: Awaited<ReturnType<ScanCache['meta']>>
  metaMtimeMs: number
}

/** Read every bot's transcript tree for the window into records. Never throws for one bot's
 *  unreadable folder: that bot is left out. */
export async function gatherCapacityInput(o: GatherCapacityOpts): Promise<CapacityInput> {
  const now = o.now ?? Date.now()
  const cache = o.cache ?? (shared ??= createScanCache())
  const start = o.since ?? windowStart(o.window, now)
  // `now` looks only at files that could still be running.
  const fileStart = start === null ? now - FRESH_MS : Math.min(start, now - FRESH_MS)
  const sessions: SessionRecord[] = []
  const agents: AgentRecord[] = []

  for (const bot of o.bots) {
    const root = bot.projectsRoot ?? o.root ?? projectsRoot()
    const dir = transcriptDir(bot.dir, root)
    if (!dir) continue
    const lead = bot.running ? activeTranscript(bot.dir, root) : null
    const liveSession = lead ? lead.slice(dir.length + 1, -'.jsonl'.length) : null
    const seen = new Set<string>()

    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch {
      continue
    }
    for (const sid of entries) {
      if (sid.endsWith('.jsonl')) continue
      const sub = join(dir, sid, 'subagents')
      let names: string[]
      try {
        names = await readdir(sub)
      } catch {
        continue // not a session folder, or it never spawned a sub-agent
      }
      const found: Found[] = []
      for (const f of names) {
        const m = AGENT_FILE.exec(f)
        if (!m) continue
        const file = join(sub, f)
        const st = await stat(file).catch(() => null)
        // A file last written before the window holds nothing in it: never opened.
        if (!st || st.mtimeMs < fileStart) continue
        const metaFile = join(sub, `agent-${m[1]}.meta.json`)
        const metaMtimeMs = (await stat(metaFile).catch(() => null))?.mtimeMs ?? 0
        found.push({
          id: m[1]!,
          mtimeMs: st.mtimeMs,
          scan: await cache.scan(file, 'agent', { size: st.size, mtimeMs: st.mtimeMs }),
          meta: metaMtimeMs ? await cache.meta(metaFile, metaMtimeMs) : null,
          metaMtimeMs,
        })
      }
      if (!found.length) continue

      // Running: fresh, not marked finished, and no stop notification since its last write.
      // Stops land in the lead transcript, or in the parent agent's for a nested one; the
      // lead (the big file) is read only when something here could still be running.
      const stops = new Map<string, number>()
      const merge = (m: Map<string, number>) => { for (const [k, v] of m) if (v > (stops.get(k) ?? -1)) stops.set(k, v) }
      const maybe = found.filter(f => f.mtimeMs >= now - FRESH_MS && !(f.meta?.finished === true && f.mtimeMs <= f.metaMtimeMs + RESUME_SLACK_MS))
      const leadFile = join(dir, `${sid}.jsonl`)
      const leadSt = await stat(leadFile).catch(() => null)
      if (maybe.length) {
        if (leadSt) merge((await cache.scan(leadFile, 'lead', { size: leadSt.size, mtimeMs: leadSt.mtimeMs })).stops)
        for (const f of found) merge(f.scan.stops)
      }
      const isRunning = new Set(maybe.filter(f => {
        const stop = stops.get(f.id)
        return stop === undefined || f.mtimeMs > stop + RESUME_SLACK_MS
      }).map(f => f.id))

      // Who spawned whom: the meta's parentAgentId, else whichever agent made the Agent call
      // whose id the child's meta names (older Claude Code wrote no parentAgentId).
      const bySpawn = new Map<string, string>()
      for (const f of found) for (const t of f.scan.spawns) bySpawn.set(t, f.id)
      for (const f of found) {
        const meta = f.meta
        const parentId = meta?.parentAgentId ?? (meta?.toolUseId ? bySpawn.get(meta.toolUseId) ?? null : null)
        const lastAt = Math.max(f.scan.lastTs ?? 0, f.mtimeMs)
        agents.push({
          id: f.id,
          bot: bot.name,
          session: sid,
          agentType: meta?.agentType ?? null,
          description: clip(meta?.description ?? null),
          requestedModel: meta?.requestedModel ?? null,
          model: f.scan.model,
          depth: meta?.spawnDepth ?? (parentId ? 2 : 1),
          parentId,
          startedAt: f.scan.firstTs ?? lastAt,
          lastAt,
          running: isRunning.has(f.id),
          file: join(sub, `agent-${f.id}.jsonl`),
          buckets: [...f.scan.buckets],
        })
      }
      seen.add(sid)
      sessions.push({
        bot: bot.name,
        session: sid,
        live: sid === liveSession,
        model: leadSt ? cache.leadModel(leadFile, { size: leadSt.size, mtimeMs: leadSt.mtimeMs }) : null,
      })
    }
    // A running bot with no sub-agents in the window is still a live agent.
    if (lead && liveSession && !seen.has(liveSession)) {
      const st = await stat(lead).catch(() => null)
      sessions.push({ bot: bot.name, session: liveSession, live: true, model: st ? cache.leadModel(lead, { size: st.size, mtimeMs: st.mtimeMs }) : null })
    }
  }
  return { now, window: o.window, sessions, agents }
}

/** Read and summarize in one call: what /api/capacity answers. */
export async function gatherCapacity(o: GatherCapacityOpts): Promise<Capacity> {
  return summarizeCapacity(await gatherCapacityInput(o))
}
