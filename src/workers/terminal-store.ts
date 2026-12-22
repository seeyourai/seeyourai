// Jobs' terminals as the computer that started them keeps them: <jobs>/<id>.terminal.jsonl, one batch per line as it came
// (job-terminal-view.ts has the entries), at most TERMINAL_LIMITS.jobBytes a job, the oldest dropped first. Who may write or
// read is the caller's to check (job-files.ts).

import { appendFile, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { cleanRunning, cleanTerminalEntry, TERMINAL_LIMITS as L, type RunningTool, type TerminalEntry, type TerminalPage } from './job-terminal-view.ts'

/** One stored line: batch `b`, whose first entry is number `n`, and what ran when it was sent. */
interface Line { b: number; n: number; entries: TerminalEntry[]; running: RunningTool[] }
interface Kept { lines: { line: Line; bytes: number }[]; bytes: number }

/** Jobs whose terminal is held in memory (the ones being written or watched). */
const HELD = 8
export const terminalFile = (dir: string, id: string): string => join(dir, `${id}.terminal.jsonl`)

export type TerminalRead = Omit<TerminalPage, 'now' | 'mayStop'>

export interface TerminalStore {
  /** Keep a batch. A number at or below the last one is a repeat: dropped. `still`: asked in the job's own turn, so that a batch never lands after the `reset` that ended its run. */
  add(id: string, raw: { seq?: unknown; sentAt?: unknown; entries?: unknown; running?: unknown }, still?: () => Promise<boolean>): Promise<{ ok: true } | { ok: false; error: string }>
  /** Entries from number `after` on, or the newest with 'end', up to one request's worth. */
  read(id: string, after: number | 'end'): Promise<TerminalRead>
  running(id: string): Promise<RunningTool[]>
  /** The job starts over on another computer: its first try's lines go (its log keeps what was said). */
  reset(id: string): Promise<void>
}

export function createTerminalStore(o: { dir: string; /** Where an old job's file moves to. */ archive: string; now: () => number }): TerminalStore {
  const held = new Map<string, Promise<Kept>>()
  /** One change to a job's file at a time. */
  const chains = new Map<string, Promise<unknown>>()
  const load = async (id: string): Promise<Kept> => {
    const kept: Kept = { lines: [], bytes: 0 }
    const here = terminalFile(o.dir, id)
    const path = (await stat(here).catch(() => null)) ? here : terminalFile(o.archive, id)
    for (const l of (await readFile(path, 'utf8').catch(() => '')).split('\n')) {
      if (!l) continue
      try {
        const line = JSON.parse(l) as Line
        if (typeof line.b !== 'number' || typeof line.n !== 'number' || !Array.isArray(line.entries)) continue
        const bytes = Buffer.byteLength(l) + 1
        kept.lines.push({ line, bytes })
        kept.bytes += bytes
      } catch { /* a torn last line */ }
    }
    return kept
  }
  const get = (id: string): Promise<Kept> => {
    const had = held.get(id)
    held.delete(id)
    const p = had ?? load(id)
    held.set(id, p)
    while (held.size > HELD) held.delete(held.keys().next().value!)
    return p
  }
  const serial = <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const run = (chains.get(id) ?? Promise.resolve()).then(fn)
    const quiet = run.catch(() => {})
    chains.set(id, quiet)
    void quiet.then(() => { if (chains.get(id) === quiet) chains.delete(id) })
    return run
  }

  return {
    add: (id, raw, still) => serial(id, async () => {
      if (still && !await still()) return { ok: false, error: 'this run of the job is over' }
      const seq = raw.seq
      if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) return { ok: false, error: 'seq must be a whole number from 1' }
      const kept = await get(id)
      const last = kept.lines.at(-1)?.line
      if (last && seq <= last.b) return { ok: true }
      // The two computers' clocks may differ: a time is kept as how long before the sending it was, on this computer's clock.
      const t = o.now()
      const sentAt = typeof raw.sentAt === 'number' && Number.isFinite(raw.sentAt) ? raw.sentAt : t
      const here = (at: number) => Math.round(t - Math.max(0, Math.min(sentAt - at, 7 * 24 * 3600_000)))
      let room: number = L.batchBytes * 2
      const entries = (Array.isArray(raw.entries) ? raw.entries.slice(0, 2_000) : []).flatMap(e => {
        const c = cleanTerminalEntry(e)
        if (!c || (room -= Buffer.byteLength(JSON.stringify(c))) < 0) return []
        return [{ ...c, at: here(c.at) }]
      })
      const running = cleanRunning(raw.running).map(r => ({ ...r, at: here(r.at) }))
      const line: Line = { b: seq, n: last ? last.n + last.entries.length : 0, entries, running }
      const text = `${JSON.stringify(line)}\n`
      const bytes = Buffer.byteLength(text)
      // From here the memory and the file change together; a write that fails drops the memory, so the file is read again.
      try {
        await mkdir(o.dir, { recursive: true, mode: 0o700 })
        kept.lines.push({ line, bytes })
        kept.bytes += bytes
        if (kept.bytes > L.jobBytes) {
          while (kept.bytes > L.keepBytes && kept.lines.length > 1) kept.bytes -= kept.lines.shift()!.bytes
          await writeFileAtomic(terminalFile(o.dir, id), kept.lines.map(x => `${JSON.stringify(x.line)}\n`).join(''), { mode: 0o600 })
        } else await appendFile(terminalFile(o.dir, id), text, { mode: 0o600 })
        // Read again from the file by somebody meanwhile (many jobs at once): this copy has the new batch.
        held.set(id, Promise.resolve(kept))
      } catch (e) { held.delete(id); throw e }
      return { ok: true }
    }),
    read: async (id, after) => {
      const { lines } = await get(id)
      const base = lines[0]?.line.n ?? 0
      const lastLine = lines.at(-1)?.line
      const total = lastLine ? lastLine.n + lastLine.entries.length : 0
      let from = after === 'end' ? base : Math.max(base, Math.min(total, Math.floor(after) || 0))
      if (after === 'end') {
        // Whole batches from the end, as many as fit in one answer (always the last one).
        let size = 0
        for (let i = lines.length - 1; i >= 0; i--) {
          size += lines[i]!.bytes
          if (size > L.batchBytes && i < lines.length - 1) break
          from = lines[i]!.line.n
        }
      }
      const entries: TerminalEntry[] = []
      let size = 0
      for (const { line, bytes } of lines) {
        if (line.n + line.entries.length <= from) continue
        if (entries.length && size + bytes > L.batchBytes) break
        size += bytes
        entries.push(...line.entries.slice(Math.max(0, from - line.n)))
      }
      const next = from + entries.length
      return { entries, next, more: next < total, earlier: from > 0, running: lastLine?.running ?? [] }
    },
    reset: id => serial(id, async () => { held.delete(id); await rm(terminalFile(o.dir, id), { force: true }) }),
    running: async id => (await get(id)).lines.at(-1)?.line.running ?? [],
  }
}
