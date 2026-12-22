// The WORKER's side of a job's terminal (job-terminal-view.ts): reads the stream the job's program prints, keeps what a
// person at its screen would have seen, masks secrets, and sends it to the computer that started the job.
//
// It is only ever for looking at, so it must never cost the job anything: nothing waits for it, nothing it does throws, what
// waits to be sent is bounded (the oldest go), and a connection that is slow or gone only makes the picture late or shorter.
// It is apart from the job's events (the heartbeat, the card, the result), which go on as before whatever happens here.

import { isKeyLine, KEY_BEGIN, KEY_END, maskPrivateKeys, maskSecrets } from '../lib/core/mask-secrets.ts'
import { redactSecrets } from '../lib/core/redact-secrets.ts'
import { plainTerminalText, TERMINAL_LIMITS as L, TOOL_CALL_ID_RE, toolLine, type RunningTool, type TerminalEntry } from './job-terminal-view.ts'

export interface TerminalBatch { seq: number; /** This computer's clock, so the other one can put the times in its own. */ sentAt: number; entries: TerminalEntry[]; running: RunningTool[] }
/** 'ok' = taken, 'off' = the other side does not want it (an older one, or the job is over there); a throw = try again later. */
export type SendTerminal = (batch: TerminalBatch) => Promise<'ok' | 'off'>

/** Text beyond what is kept that is masked with it and then dropped, so a secret lying across the end of what is kept never shows half. */
const MARGIN = 4_000

/** How much of `t` is left without the words its end cuts: the line, when it begins after `keep`; else the cut word and, as it may be the value of a name, two before it. */
function wholeEnd(t: string, keep: number): number {
  const nl = t.lastIndexOf('\n')
  if (nl >= keep) return nl
  const space = (i: number) => /\s/.test(t[i]!)
  let i = t.length
  for (let n = 0; n < 3 && (n === 0 || i > keep); n++) {
    while (n && i > 0 && space(i - 1)) i--
    while (i > 0 && !space(i - 1)) i--
  }
  return i
}
/** The same at a cut start: where the first whole line begins within the margin, else after the cut word and the two after it. */
function wholeStart(t: string): number {
  const nl = t.indexOf('\n')
  if (nl >= 0 && nl < MARGIN) return nl + 1
  return (/^\S*(?:\s+\S+){0,2}(?=\s)/.exec(t.slice(0, MARGIN)) ?? /^\S*/.exec(t)!)[0].length
}

/** At most `max` characters of a text that is masked later, without the word the cut goes through. */
export const cutAtWord = (t: string, max: number): string => (t.length > max ? `${t.slice(0, wholeEnd(t.slice(0, max), max))}…` : t)

/** A header that ends its line (a quote may close it): one that is only named has words after it. */
const HEADER_ENDS_LINE = new RegExp(`${KEY_BEGIN.source}(?:\\\\[rn]|["'\`\\s])*$`)
/** The most lines left out after one header: the largest keys in use have fewer. */
const KEY_LINES = 100

/**
 * `maskTerminal` for output that is stored or sent one line at a time: the lines of a private key block that follow its
 * header are left out (null), up to its end or the first line that cannot be part of it.
 */
export function createLineMask(max: number, secrets: () => readonly string[] = () => []): (line: string) => string | null {
  /** How many more lines may be left out as a block's. */
  let inKey = 0
  return line => {
    if (inKey) {
      const end = KEY_END.exec(line)
      inKey = !end && isKeyLine(line) ? inKey - 1 : 0
      if (end) line = line.slice(end.index + end[0].length)
      if ((!end && isKeyLine(line)) || (end && !line.trim())) return null
    }
    if (HEADER_ENDS_LINE.test(line)) inKey = KEY_LINES
    return maskTerminal(line, { head: max, secrets: secrets() }).text
  }
}

export interface Masked { text: string; tail?: string; left?: number }

/**
 * Text as it may leave this computer: plain, secrets masked, at most `head` characters of its start and `tail` of its end. Only
 * the parts that are kept (and a margin) go through the many patterns, so a huge output costs no more than a small one.
 */
export function maskTerminal(raw: string, o: { head: number; tail?: number; secrets?: readonly string[] }): Masked {
  const secrets = o.secrets ?? []
  // Over the whole text, in one pass each: what a cut would hide the start of.
  const s = maskPrivateKeys(redactSecrets(plainTerminalText(raw), secrets))
  const mask = (t: string) => redactSecrets(maskSecrets(t), secrets)
  const tail = o.tail ?? 0
  if (s.length <= o.head + tail) return { text: mask(s) }
  // Masking makes a text shorter, so the margin can come into view: a word its outer edge cuts goes before the masking.
  const from = s.slice(0, o.head + MARGIN)
  const safe = from.length < s.length ? wholeEnd(from, o.head) : s.length
  // No safe break near (one very long run): all of it is masked, and the margin's length is left off the end.
  const near = safe > 0 && safe >= o.head - MARGIN
  const start = mask(near ? from.slice(0, safe) : from)
  const text = start.slice(0, near ? o.head : Math.max(0, Math.min(o.head, start.length - MARGIN)))
  if (!tail) return { text: `${text}…` }
  const to = s.slice(-(tail + MARGIN))
  const end = mask(to.length < s.length ? to.slice(wholeStart(to)) : s).slice(-tail)
  return { text, tail: end, left: Math.max(1, s.length - o.head - tail) }
}

/**
 * `maskTerminal` for a text that is not cut here: its size was checked before, or whoever shows it cuts it after. One with no
 * secret stays exactly as it is, hidden characters too: the owner is warned of those in a proposal (held changes).
 */
export const maskWhole = (text: string): string => {
  const masked = maskTerminal(text, { head: Infinity }).text
  // The text as it came is looked at too: what a terminal would not show (overwritten after a \r, inside a link's code) is still in it.
  const none = masked === plainTerminalText(text) && maskPrivateKeys(maskSecrets(text)) === text
  return none ? text : masked
}

/** Lines added and removed by an edit: from the patch Claude Code reports, else from the two texts with their common start and end left out. */
export function editCounts(input: Record<string, unknown>, result: unknown): { add: number; del: number } {
  const r = result && typeof result === 'object' ? (result as Record<string, unknown>) : {}
  if (Array.isArray(r.structuredPatch) && r.structuredPatch.length) {
    let add = 0, del = 0
    for (const h of r.structuredPatch as { lines?: unknown }[]) for (const l of Array.isArray(h?.lines) ? h.lines : []) {
      if (typeof l === 'string' && l.startsWith('+')) add++
      else if (typeof l === 'string' && l.startsWith('-')) del++
    }
    return { add, del }
  }
  const lines = (v: unknown): string[] => (typeof v === 'string' && v ? v.replace(/\n$/, '').split('\n') : [])
  const pairs = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [input]
  let add = 0, del = 0
  for (const p of pairs) {
    const a = lines(p?.old_string), b = lines(p?.new_string ?? p?.content ?? p?.new_source)
    let from = 0, end = 0
    while (from < a.length && from < b.length && a[from] === b[from]) from++
    while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
    add += b.length - from - end
    del += a.length - from - end
  }
  return { add, del }
}

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
/** The tools of the job's own server that run something on this computer (check-phase.ts). */
const CHECK = 'mcp__job__check'

/** The words of a tool result: a string, or its text blocks. */
function resultWords(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(c => (c && typeof c === 'object' && (c as { type?: unknown }).type === 'text' && typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : '')).filter(Boolean).join('\n')
}

export interface TerminalFeed {
  /** One line of Claude Code's stream-json. */
  line(json: string): void
  /** Words of a program that has no such stream. */
  say(text: string): void
  /** The worker's own words. */
  note(text: string): void
  /** What the owner wrote, in a job they have taken over. */
  owner(text: string): void
  /** The program ended and another may follow: nothing it ran runs any more. */
  stopped(): void
  /** What runs now, oldest first. */
  running(): RunningTool[]
  /** The running command with this id, with its words as typed, and when the job's first tool ran; null when it is not running (any more) or is not a command. */
  command(id: string): { text: string; at: number; first: number; check: boolean } | null
  /** Say on the command why it could not be stopped. */
  notStopped(id: string, why: string): void
  /** The program is over: nothing runs any more. Sends what is left, for at most `ms`. */
  end(ms: number): Promise<void>
}

/** The feed that goes nowhere: a primary that does not take one. */
export const NO_FEED: TerminalFeed = { line() {}, say() {}, note() {}, owner() {}, stopped() {}, running: () => [], command: () => null, notStopped() {}, end: async () => {} }

interface Open { kind: 'cmd' | 'tool' | 'edit'; line: string; /** Unmasked: it stays on this computer. */ raw: string; at: number; check: boolean; input: Record<string, unknown>; why?: string }

export function createTerminalFeed(o: {
  send: SendTerminal
  /** Values never to show (a key this computer gave the job). */
  secrets?: () => readonly string[]
  /** The job's folder: a path inside it is shown from there. */
  dirs?: () => readonly string[]
  /** What a call of the check tool runs, to show; undefined when it will be refused. */
  check?: (input: Record<string, unknown>) => string | undefined
  now?: () => number
  /** Call `fn` once after `ms`; returns how to cancel. Tests fire it by hand. */
  after?: (ms: number, fn: () => void) => () => void
  log?: (line: string) => void
}): TerminalFeed {
  const now = o.now ?? Date.now
  const after = o.after ?? ((ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) })
  const secrets = () => o.secrets?.() ?? []
  const open = new Map<string, Open>()
  let queue: { e: TerminalEntry; n: number }[] = []
  let queued = 0
  let lost = 0
  let seq = 0
  let batch: TerminalBatch | null = null
  let inFlight: Promise<void> | null = null
  let timer: (() => void) | null = null
  let wait = 1_000
  let off = false
  let first: number | undefined
  let dirty = false

  const one = (t: string, max: number = L.line) => maskTerminal(t, { head: max, secrets: secrets() }).text
  const short = (t: string) => { let out = t; for (const d of o.dirs?.() ?? []) if (d) out = out.split(`${d}/`).join(''); return out }

  const schedule = () => { if (!off && !timer && !inFlight) timer = after(wait, () => { timer = null; void send() }) }
  const push = (e: TerminalEntry) => {
    if (off) return
    const n = Buffer.byteLength(JSON.stringify(e))
    queue.push({ e, n })
    queued += n
    while (queued > L.queueBytes && queue.length > 1) { queued -= queue.shift()!.n; lost++ }
    dirty = true
    schedule()
  }
  const runningNow = (): RunningTool[] => [...open].filter(([, t]) => t.kind !== 'edit').slice(0, L.running).map(([id, t]) => ({
    id, text: t.line, at: t.at, ...(t.kind === 'cmd' ? { stop: true as const } : {}), ...(t.why ? { why: t.why } : {}),
  }))

  const send = (): Promise<void> => {
    if (off) return Promise.resolve()
    return inFlight ??= (async () => {
      if (!batch) {
        const entries: TerminalEntry[] = []
        if (lost) { entries.push({ k: 'note', at: now(), text: `${lost} earlier line${lost === 1 ? ' was' : 's were'} left out: the connection was slow or gone` }); lost = 0 }
        let bytes = 0
        while (queue.length && (!bytes || bytes + queue[0]!.n <= L.batchBytes)) { const q = queue.shift()!; bytes += q.n; queued -= q.n; entries.push(q.e) }
        dirty = queue.length > 0
        batch = { seq: ++seq, sentAt: now(), entries, running: runningNow() }
      }
      try {
        // A batch sent again keeps its number (the other side drops a repeat) and says the time it is sent.
        if (await o.send({ ...batch, sentAt: now() }) === 'off') { off = true; queue = []; queued = 0; dirty = false; open.clear() } // nothing keeps `open` true any more
        batch = null
        wait = 1_000
      } catch (e) {
        if (wait === 1_000) o.log?.(`its terminal could not be sent (${e instanceof Error ? e.message : String(e)}); will try again`)
        wait = Math.min(30_000, wait * 2)
      }
    })().finally(() => { inFlight = null; if (batch || dirty) schedule() })
  }

  const start = (id: string, name: string, input: Record<string, unknown>) => {
    const check = name === CHECK
    const cmd = check ? o.check?.(input) : name === 'Bash' && typeof input.command === 'string' ? input.command : undefined
    const at = now()
    first ??= at
    if (cmd !== undefined && cmd.trim()) {
      const text = one(short(cmd), L.command)
      open.set(id, { kind: 'cmd', line: text.replace(/\s+/g, ' ').trim().slice(0, L.line), raw: cmd, at, check, input: {} })
      push({ k: 'cmd', at, id, text })
    } else if (EDITS.has(name)) open.set(id, { kind: 'edit', line: '', raw: '', at, check: false, input })
    else {
      const line = toolLine(name, input, L.line, t => one(short(t)))
      open.set(id, { kind: 'tool', line, raw: '', at, check: false, input: {} })
      push({ k: 'tool', at, id, text: line })
    }
  }
  const finish = (id: string, content: unknown, failed: boolean, result: unknown) => {
    const t = open.get(id)
    if (!t) return
    open.delete(id)
    const at = now()
    const fail = failed ? { failed: true as const } : {}
    if (t.kind === 'edit') {
      const path = one(short(String(t.input.file_path ?? t.input.notebook_path ?? 'a file')))
      if (failed) push({ k: 'note', at, text: one(`${path}: the edit failed. ${short(resultWords(content))}`) })
      else push({ k: 'edit', at, path, ...editCounts(t.input, result) })
      return
    }
    // What another tool read is the agent's to see, not a screen's: only why it failed is shown.
    if (t.kind === 'tool' && !failed) { push({ k: 'done', at, id }); return }
    const m = maskTerminal(short(resultWords(content)), t.kind === 'cmd' ? { head: L.head, tail: L.tail, secrets: secrets() } : { head: L.line, secrets: secrets() })
    push({ k: 'done', at, id, ...m, ...fail })
  }

  const take = (json: string): void => {
    let v: Record<string, unknown>
    try { v = JSON.parse(json) as Record<string, unknown> } catch { return }
    if (!v || typeof v !== 'object') return
    if (v.type === 'result') { for (const id of [...open.keys()]) finish(id, '', false, undefined); return }
    if (v.type !== 'assistant' && v.type !== 'user') return
    const content = (v.message as { content?: unknown } | undefined)?.content
    for (const c of Array.isArray(content) ? content : []) {
      const b = (c ?? {}) as Record<string, unknown>
      if (v.type === 'assistant' && b.type === 'text' && typeof b.text === 'string' && b.text.trim()) push({ k: 'say', at: now(), text: one(b.text, L.say) })
      if (v.type === 'assistant' && b.type === 'tool_use' && typeof b.name === 'string' && typeof b.id === 'string' && TOOL_CALL_ID_RE.test(b.id)) {
        start(b.id, b.name, b.input && typeof b.input === 'object' ? (b.input as Record<string, unknown>) : {})
      }
      if (v.type === 'user' && b.type === 'tool_result' && typeof b.tool_use_id === 'string') finish(b.tool_use_id, b.content, b.is_error === true, v.tool_use_result)
    }
  }
  /** Nothing here may reach the job: a line it cannot read is a line not shown. */
  const safe = (f: () => void) => { if (off) return; try { f() } catch (e) { o.log?.(`a line of its terminal was not shown (${e instanceof Error ? e.message : String(e)})`) } }

  return {
    line: json => safe(() => take(json)),
    say: text => safe(() => { if (text.trim()) push({ k: 'say', at: now(), text: one(text, L.say) }) }),
    note: text => safe(() => { if (text.trim()) push({ k: 'note', at: now(), text: one(text) }) }),
    owner: text => safe(() => { if (text.trim()) push({ k: 'owner', at: now(), text: one(text, L.say) }) }),
    stopped: () => safe(() => { for (const id of [...open.keys()]) finish(id, '', false, undefined); first = undefined }),
    running: runningNow,
    command: id => { const t = open.get(id); return t?.kind === 'cmd' ? { text: t.raw, at: t.at, first: first ?? t.at, check: t.check } : null },
    notStopped: (id, why) => { const t = open.get(id); if (t) { t.why = one(why, 200); dirty = true; schedule() } },
    async end(ms) {
      if (off) return
      for (const id of [...open.keys()]) safe(() => finish(id, '', false, undefined))
      dirty = true
      let over = false
      const stop = new Promise<void>(r => { const t = setTimeout(() => { over = true; r() }, ms); t.unref?.() })
      const drain = (async () => {
        while (!over && !off && (batch || dirty || inFlight)) {
          timer?.()
          timer = null
          const before = seq
          await send()
          // It did not get through: a short breath, then once more until the time is up.
          if (batch && before === seq) await new Promise<void>(r => { const t = setTimeout(r, 250); t.unref?.() })
        }
      })()
      await Promise.race([drain, stop])
      off = true
      timer?.()
      timer = null
    },
  }
}
