// Small summaries of Claude Code transcripts, read INCREMENTALLY: each file is read once, then
// only the bytes appended since, and what is kept is a few numbers per file, never its lines.
// The capacity view (capacity.ts) asks for every sub-agent file in a window on every poll, and
// a transcript can be hundreds of MB, so reading a file whole is not an option here.
//
//   agent file (`<session>/subagents/agent-<id>.jsonl`): first/last timestamp, the model that
//     answered, tokens per 5-minute bucket, the `Agent` calls it made (its own sub-agents), and
//     the stop notifications it received (a sub-agent's sub-agents report to it).
//   lead file (`<session>.jsonl`): only the stop notifications, the expensive half of telling
//     a running sub-agent from a finished one (see subagents.ts for the traps).
//
// The cache is keyed by path and checked by size + mtime: an unchanged file costs one stat.
// A file that shrank was replaced, and is read again from the start.

import { open, readFile } from 'node:fs/promises'
import { transcriptModel } from './observed-model.ts'

export interface Tokens {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}
export const zeroTokens = (): Tokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
export const tokenTotal = (t: Tokens): number => t.input + t.output + t.cacheRead + t.cacheWrite
export function addTokens(into: Tokens, t: Tokens): Tokens {
  into.input += t.input
  into.output += t.output
  into.cacheRead += t.cacheRead
  into.cacheWrite += t.cacheWrite
  return into
}

/** Token use is kept per bucket of this many ms, so a window can be cut out of a long agent. */
export const BUCKET_MS = 5 * 60_000

export type ScanKind = 'agent' | 'lead'

/** What started a turn: a person's message (chat), a schedule tick, or mail. */
export type TurnKind = 'chat' | 'schedule' | 'mail'
export const TURN_KINDS: readonly TurnKind[] = ['chat', 'schedule', 'mail']

/** The kind of turn a user line's text starts; null when it starts none (a tool result, a task notification, a system reminder). */
export function turnKindOf(text: string): TurnKind | null {
  const t = text.trimStart()
  if (t.startsWith('[scheduled-tick')) return 'schedule'
  if (t.startsWith('<channel source="mail"')) return 'mail'
  if (!t || t.startsWith('<task-notification') || t.startsWith('<system-reminder') || t.startsWith('<command-name') || t.startsWith('<local-command')) return null
  return 'chat'
}

export interface FileScan {
  size: number
  mtimeMs: number
  /** Bytes read so far: always the end of the last COMPLETE line, so a line being written is read whole next time. */
  offset: number
  firstTs: number | null
  lastTs: number | null
  /** The model of the newest real assistant turn (not `<synthetic>`). */
  model: string | null
  turns: number
  /** bucket start (ms) → tokens used in it. */
  buckets: Map<number, Tokens>
  /** The same tokens, split by what started the turn (bucket start → kind → tokens). A turn before any message counts as chat. */
  kindBuckets: Map<number, Map<TurnKind, Tokens>>
  /** What started the turn being read now. */
  turnKind: TurnKind
  /** task id → newest stop notification time (ms). */
  stops: Map<string, number>
  /** tool_use ids of the `Agent` (or older `Task`) calls in this file: its children's `toolUseId`. */
  spawns: string[]
  /** One API message is written as one line per content block, each repeating its usage. */
  recentIds: string[]
}

/** What `agent-<id>.meta.json` says, written by Claude Code at spawn (and again at the end). */
export interface AgentMeta {
  agentType: string | null
  description: string | null
  toolUseId: string | null
  parentAgentId: string | null
  spawnDepth: number | null
  /** The model ASKED for (`opus`); the model that ran is the transcript's. */
  requestedModel: string | null
  finished: boolean | null
}

const emptyScan = (): FileScan => ({
  size: 0, mtimeMs: 0, offset: 0, firstTs: null, lastTs: null, model: null, turns: 0,
  buckets: new Map(), kindBuckets: new Map(), turnKind: 'chat', stops: new Map(), spawns: [], recentIds: [],
})

const cloneScan = (s: FileScan): FileScan => ({
  ...s,
  buckets: new Map([...s.buckets].map(([k, t]) => [k, { ...t }])),
  kindBuckets: new Map([...s.kindBuckets].map(([k, m]) => [k, new Map([...m].map(([kind, t]) => [kind, { ...t }]))])),
  stops: new Map(s.stops),
  spawns: [...s.spawns],
  recentIds: [...s.recentIds],
})

const CHUNK = 256 * 1024
/** A longer line than this (a giant tool result) is skipped, not held: it can't be a line we want whole. */
const MAX_LINE = 8 * 1024 * 1024
const TASK_ID = /<task-id>([^<]*)<\/task-id>/g
const NOTIFICATION = /<task-notification>[\s\S]*?(?:<\/task-notification>|$)/g
const ASSISTANT = '"type":"assistant"'
const TASK_TAG = '<task-id>'
const USER = '"type":"user"'
const TOOL_RESULT = '"tool_use_id"'

/**
 * Call `onLine` for each complete line in [from, size), reading `CHUNK` bytes at a time.
 * Returns the offset after the last complete line. Holds at most one line in memory.
 */
export async function readLines(file: string, from: number, size: number, onLine: (line: Buffer) => void): Promise<number> {
  const fh = await open(file, 'r')
  try {
    const buf = Buffer.allocUnsafe(CHUNK)
    let pos = from
    let consumed = from
    let carry: Buffer[] = []
    let carryLen = 0
    let skipping = false // inside a line longer than MAX_LINE
    while (pos < size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, size - pos), pos)
      if (bytesRead === 0) break
      let start = 0
      for (;;) {
        const nl = buf.indexOf(10, start)
        if (nl === -1 || nl >= bytesRead) break
        if (skipping) skipping = false
        else {
          const piece = buf.subarray(start, nl)
          onLine(carryLen ? Buffer.concat([...carry, piece]) : piece)
        }
        carry = []
        carryLen = 0
        consumed = pos + nl + 1
        start = nl + 1
      }
      if (start < bytesRead && !skipping) {
        carryLen += bytesRead - start
        if (carryLen > MAX_LINE) {
          carry = []
          carryLen = 0
          skipping = true
        } else carry.push(Buffer.from(buf.subarray(start, bytesRead)))
      }
      pos += bytesRead
    }
    return consumed
  } finally {
    await fh.close()
  }
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

type Line = { type?: string; isSidechain?: boolean; isMeta?: boolean; timestamp?: string; content?: unknown; message?: { id?: string; model?: string; usage?: Record<string, unknown>; content?: unknown } }

// The text a stop notification can be in: a queue-operation's `content`, or a user message's
// string content or text blocks. Never a tool result: a sub-agent that read a transcript, or
// grepped for the tag, has the tag in its tool output, and that stops nothing.
function notificationText(o: Line): string[] {
  if (o.type === 'queue-operation') return typeof o.content === 'string' ? [o.content] : []
  const c = o.message?.content
  if (typeof c === 'string') return [c]
  if (!Array.isArray(c)) return []
  return (c as Array<{ type?: string; text?: unknown }>).flatMap(b => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : []))
}

function stopLine(s: FileScan, o: Line): void {
  // Trap 2 of subagents.ts: a stop can land only as a queue-operation entry.
  if (o.type !== 'user' && o.type !== 'queue-operation') return
  const ts = Date.parse(o.timestamp ?? '')
  if (!Number.isFinite(ts)) return
  for (const text of notificationText(o)) {
    for (const n of text.matchAll(NOTIFICATION)) {
      for (const m of n[0].matchAll(TASK_ID)) {
        const id = m[1]!
        if (ts > (s.stops.get(id) ?? -1)) s.stops.set(id, ts)
      }
    }
  }
}

function firstLine(s: FileScan, buf: Buffer): void {
  try {
    const ts = Date.parse((JSON.parse(buf.toString('utf8')) as { timestamp?: string }).timestamp ?? '')
    if (Number.isFinite(ts)) s.firstTs = ts
  } catch {
    // not a JSON line: the first assistant turn will set it
  }
}

function assistantLine(s: FileScan, o: Line): void {
  const ts = Date.parse(o.timestamp ?? '')
  if (!Number.isFinite(ts)) return
  if (s.firstTs === null || ts < s.firstTs) s.firstTs = ts
  if (s.lastTs === null || ts > s.lastTs) s.lastTs = ts
  const msg = o.message ?? {}
  if (typeof msg.model === 'string' && msg.model && !msg.model.startsWith('<')) s.model = msg.model
  if (Array.isArray(msg.content)) {
    for (const b of msg.content as Array<{ type?: string; name?: string; id?: string }>) {
      if (b?.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task') && typeof b.id === 'string') s.spawns.push(b.id)
    }
  }
  const id = typeof msg.id === 'string' ? msg.id : ''
  if (id && s.recentIds.includes(id)) return // the same message's next content block
  if (id) {
    s.recentIds.push(id)
    if (s.recentIds.length > 8) s.recentIds.shift()
  }
  s.turns++
  const u = msg.usage
  if (!u) return
  const key = Math.floor(ts / BUCKET_MS) * BUCKET_MS
  const b = s.buckets.get(key) ?? zeroTokens()
  b.input += num(u.input_tokens)
  b.output += num(u.output_tokens)
  b.cacheRead += num(u.cache_read_input_tokens)
  b.cacheWrite += num(u.cache_creation_input_tokens)
  s.buckets.set(key, b)
  const km = s.kindBuckets.get(key) ?? new Map<TurnKind, Tokens>()
  const kt = km.get(s.turnKind) ?? zeroTokens()
  kt.input += num(u.input_tokens)
  kt.output += num(u.output_tokens)
  kt.cacheRead += num(u.cache_read_input_tokens)
  kt.cacheWrite += num(u.cache_creation_input_tokens)
  km.set(s.turnKind, kt)
  s.kindBuckets.set(key, km)
}

/** A user line that is not a tool result: what it says starts the next turns. */
function userLine(s: FileScan, o: Line): void {
  const c = o.message?.content as unknown
  const text = typeof c === 'string' ? c : Array.isArray(c) ? (c as Array<{ type?: string; text?: unknown }>).flatMap(b => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n') : ''
  const k = turnKindOf(text)
  if (k) s.turnKind = k
}

/** Read what was appended to `file` since `s` and fold it in. Mutates and returns `s`. */
async function advance(file: string, kind: ScanKind, s: FileScan, size: number): Promise<FileScan> {
  // An agent's first line is the prompt it was given: its time is when the agent started.
  let first = kind === 'agent' && s.offset === 0
  s.offset = await readLines(file, s.offset, size, buf => {
    if (first) {
      first = false
      firstLine(s, buf)
    }
    // Gate on the raw bytes first: most lines are tool results, and decoding and parsing them
    // would be nearly the whole cost. A line can hold both tags (an assistant turn that mentions
    // a task id): its type decides, not which tag was seen first.
    const maybeAssistant = kind === 'agent' && buf.includes(ASSISTANT)
    // A message that starts a turn: a user line that holds no tool result.
    const maybeUser = kind === 'agent' && !maybeAssistant && buf.includes(USER) && !buf.includes(TOOL_RESULT)
    if (!maybeAssistant && !maybeUser && !buf.includes(TASK_TAG)) return
    let o: Line
    try {
      o = JSON.parse(buf.toString('utf8'))
    } catch {
      return
    }
    if (o.type === 'assistant') {
      if (maybeAssistant) assistantLine(s, o)
    } else {
      if (kind === 'agent' && o.type === 'user' && !o.isSidechain && !o.isMeta) userLine(s, o)
      stopLine(s, o)
    }
  })
  return s
}

export interface ScanCache {
  scan(file: string, kind: ScanKind, st: { size: number; mtimeMs: number }): Promise<FileScan>
  meta(file: string, mtimeMs: number): Promise<AgentMeta | null>
  /** The model of a lead session's newest turn, from a bounded tail read (observed-model.ts). */
  leadModel(file: string, st: { size: number; mtimeMs: number }): string | null
  /** Files held, for tests and measurements. */
  readonly size: number
}

/** A cache of file summaries holding at most `max` files, least recently used dropped first.
 *  `log` hears about a file that could not be read, once until it reads again. */
export function createScanCache(max = 5000, log: (line: string) => void = line => console.error(line)): ScanCache {
  const scans = new Map<string, FileScan>()
  const failing = new Set<string>()
  const metas = new Map<string, { mtimeMs: number; meta: AgentMeta | null }>()
  const models = new Map<string, { size: number; mtimeMs: number; model: string | null }>()
  // Two polls at once must not both fold the same appended bytes into one summary.
  const inflight = new Map<string, Promise<FileScan>>()
  const touch = <V>(m: Map<string, V>, k: string, v: V) => {
    m.delete(k)
    m.set(k, v)
    if (m.size > max) m.delete(m.keys().next().value!)
  }
  return {
    get size() {
      return scans.size
    },
    async scan(file, kind, st) {
      const key = `${kind}:${file}`
      const running = inflight.get(key)
      if (running) return running
      const prev = scans.get(key)
      if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) {
        touch(scans, key, prev)
        return prev
      }
      const p = (async () => {
        // Fold into a copy, and keep it only when the whole read worked: a read that failed
        // midway must neither stand as done (its tokens would be lost for good) nor leave half
        // its lines folded in (the retry would count them twice).
        const s = prev && st.size >= prev.offset ? cloneScan(prev) : emptyScan()
        try {
          await advance(file, kind, s, st.size)
        } catch (e) {
          // Unreadable or vanished: keep what the last good read had, and try again next poll.
          if (!failing.has(key)) {
            failing.add(key)
            log(`capacity: cannot read ${file}, will retry: ${e instanceof Error ? e.message : String(e)}`)
          }
          return prev ?? emptyScan()
        }
        failing.delete(key)
        s.size = st.size
        s.mtimeMs = st.mtimeMs
        touch(scans, key, s)
        return s
      })()
      inflight.set(key, p)
      try {
        return await p
      } finally {
        inflight.delete(key)
      }
    },
    async meta(file, mtimeMs) {
      const had = metas.get(file)
      if (had && had.mtimeMs === mtimeMs) return had.meta
      let meta: AgentMeta | null = null
      try {
        meta = parseMeta(JSON.parse(await readFile(file, 'utf8')))
      } catch {
        meta = null // missing (an older Claude Code) or half-written
      }
      touch(metas, file, { mtimeMs, meta })
      return meta
    },
    leadModel(file, st) {
      const had = models.get(file)
      if (had && had.size === st.size && had.mtimeMs === st.mtimeMs) return had.model
      const model = transcriptModel(file)?.model ?? null
      touch(models, file, { ...st, model })
      return model
    },
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

export function parseMeta(o: Record<string, unknown>): AgentMeta {
  return {
    agentType: str(o.agentType),
    description: str(o.description),
    toolUseId: str(o.toolUseId),
    parentAgentId: str(o.parentAgentId),
    spawnDepth: typeof o.spawnDepth === 'number' ? o.spawnDepth : null,
    requestedModel: str(o.model),
    finished: typeof o.finished === 'boolean' ? o.finished : null,
  }
}
