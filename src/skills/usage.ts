// How often an agent uses each skill, counted from its Claude Code transcripts (no model, nothing per turn).
// Two things count as a use: a `Skill` tool call (its `input.skill`), and a Read of a path ending in
// `/<skill>/SKILL.md`. Claude Code deletes transcripts after about 30 days, so a pass appends the counts to a
// ledger the agent's data folder keeps, and a per-file byte offset means no line is counted twice.
//
//   <data dir>/<agent>/skill-usage.jsonl        {day, skill, uses}, one line per day and skill per pass
//   <data dir>/<agent>/skill-usage-state.json   offsets, and the first day the ledger can speak for
//
// Only Claude Code transcripts are read. Codex, Grok and Antigravity logs are not (their shape is not
// verified), so those agents have no usage data and their skills are never judged stale.

import { closeSync, openSync, readSync, readdirSync, statSync, existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { agentDataDir } from '../lib/core/data-dir.ts'
import { transcriptDir } from '../lib/core/transcript.ts'

export const LEDGER = 'skill-usage.jsonl'
export const STATE = 'skill-usage-state.json'
/** The most transcript bytes one pass reads; the rest waits for the next pass. */
export const PASS_BYTES = 8 * 1024 * 1024
const CHUNK = 256 * 1024
/** A single line longer than this is skipped, never held. */
const MAX_LINE = 4 * 1024 * 1024
export const DAY_MS = 86_400_000
export const STALE_DAYS = 30

export interface UsageRow { day: string; skill: string; uses: number }
interface UsageState {
  /** Per transcript, by path relative to the project folder (sub-agent files are `<session>/subagents/<file>`): bytes already read. */
  offsets: Record<string, number>
  /** The earliest day the ledger covers: set once a pass has read every transcript to its end. */
  coveredFrom: string | null
  /** Tool-call ids already counted, by day, so a transcript copied or resumed under a new name is not counted twice. Pruned with the window. */
  seen: Record<string, string[]>
}

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
const ledgerPath = (home: string, bot: string): string => join(agentDataDir(home, bot), LEDGER)
const statePath = (home: string, bot: string): string => join(agentDataDir(home, bot), STATE)
/** The ledger keeps this many days of rows. */
export const KEEP_DAYS = 90

async function readStateRaw(home: string, bot: string): Promise<{ state: UsageState; raw: string }> {
  const raw = await readFile(statePath(home, bot), 'utf8').catch(() => '')
  try {
    const s = JSON.parse(raw) as Partial<UsageState>
    return { raw, state: { offsets: s.offsets && typeof s.offsets === 'object' ? s.offsets : {}, coveredFrom: typeof s.coveredFrom === 'string' ? s.coveredFrom : null, seen: s.seen && typeof s.seen === 'object' ? s.seen : {} } }
  } catch { return { raw, state: { offsets: {}, coveredFrom: null, seen: {} } } }
}
const readState = async (home: string, bot: string): Promise<UsageState> => (await readStateRaw(home, bot)).state

/** The skill uses on one transcript line (usually none), with the tool call's id and the line's own timestamp. Cheap test first: most lines are not tool calls. */
export function skillsUsedIn(line: string): { uses: { id: string | null; skill: string }[]; ts: number } {
  const none = { uses: [], ts: NaN }
  if (!line.includes('"tool_use"')) return none
  let o: { timestamp?: unknown; message?: { content?: unknown } }
  try { o = JSON.parse(line) } catch { return none }
  const content = o?.message?.content
  if (!Array.isArray(content)) return none
  const uses: { id: string | null; skill: string }[] = []
  for (const c of content as Array<{ type?: string; id?: unknown; name?: string; input?: { skill?: unknown; file_path?: unknown } }>) {
    if (c?.type !== 'tool_use') continue
    const id = typeof c.id === 'string' ? c.id : null
    if (c.name === 'Skill' && typeof c.input?.skill === 'string' && c.input.skill) uses.push({ id, skill: c.input.skill })
    else if (c.name === 'Read' && typeof c.input?.file_path === 'string') {
      const m = /\/([^/]+)\/SKILL\.md$/.exec(c.input.file_path)
      if (m) uses.push({ id, skill: m[1]! })
    }
  }
  return { uses, ts: typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN }
}

export interface UsagePassInput {
  home: string
  bot: string
  /** The agent's folder (its transcripts are found from it). */
  botDir: string
  /** Claude Code's `projects` folder; default the real one. Tests pass a temp one. */
  projectsDir?: string
  now?: () => number
  maxBytes?: number
  /** Claude Code's `cleanupPeriodDays` (default 30): transcripts older than this are gone, so the counts cannot speak for earlier days. */
  cleanupDays?: number
}
export interface UsagePassResult { bytes: number; uses: number; complete: boolean }

/** Every transcript of the agent: the sessions, and each session's sub-agents (`<session>/subagents/*.jsonl`), by relative path. */
function transcriptFiles(dir: string): { rel: string; path: string; size: number; mtime: number }[] {
  const out: { rel: string; path: string; size: number; mtime: number }[] = []
  const add = (rel: string) => {
    try { const st = statSync(join(dir, rel)); if (st.isFile()) out.push({ rel, path: join(dir, rel), size: st.size, mtime: st.mtimeMs }) } catch { /* gone since the listing */ }
  }
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith('.jsonl')) add(e.name)
    else if (e.isDirectory() && existsSync(join(dir, e.name, 'subagents'))) {
      try { for (const f of readdirSync(join(dir, e.name, 'subagents'))) if (f.endsWith('.jsonl')) add(`${e.name}/subagents/${f}`) } catch { /* unreadable: skipped */ }
    }
  }
  return out.sort((a, b) => a.mtime - b.mtime)
}

/** One pass: read what is new in each transcript (oldest first, at most maxBytes), append the counts. Never throws for a missing transcript. */
export async function countSkillUsage(i: UsagePassInput): Promise<UsagePassResult> {
  const now = (i.now ?? Date.now)()
  const dir = transcriptDir(i.botDir, i.projectsDir, true)
  if (!dir) return { bytes: 0, uses: 0, complete: true }
  let files: ReturnType<typeof transcriptFiles>
  try { files = transcriptFiles(dir) } catch { return { bytes: 0, uses: 0, complete: true } }

  const { state, raw } = await readStateRaw(i.home, i.bot)
  const seenIds = new Set(Object.values(state.seen).flat())
  const counts = new Map<string, number>()
  let budget = i.maxBytes ?? PASS_BYTES
  let bytes = 0
  let complete = true
  let earliest = now
  for (const f of files) {
    let off = state.offsets[f.rel] ?? 0
    if (off > f.size) off = 0 // the file was rewritten smaller: start over
    if (off === f.size) { state.offsets[f.rel] = off; continue }
    if (budget <= 0) { complete = false; break }
    const r = readNew(f.path, off, f.size, budget, now, counts, seenIds, state.seen)
    state.offsets[f.rel] = r.offset
    budget -= r.read
    bytes += r.read
    earliest = Math.min(earliest, r.earliest)
    if (!r.reachedEnd) complete = false
  }
  // A file that is gone needs no offset any more.
  const live = new Set(files.map(f => f.rel))
  for (const k of Object.keys(state.offsets)) if (!live.has(k)) delete state.offsets[k]
  // Ids older than the window cannot show up again once their transcript is cleaned up.
  const idCutoff = dayOf(now - (i.cleanupDays ?? 30) * DAY_MS - DAY_MS)
  for (const d of Object.keys(state.seen)) if (d < idCutoff) delete state.seen[d]
  // Counts speak only for days Claude Code still keeps: the later of the oldest transcript read and today minus its cleanup period.
  if (complete && state.coveredFrom === null) {
    const floor = dayOf(now - (i.cleanupDays ?? 30) * DAY_MS)
    const first = dayOf(earliest)
    state.coveredFrom = first > floor ? first : floor
  }

  let uses = 0
  const added = new Map<string, number>()
  for (const [k, n] of counts) { added.set(k, n); uses += n }
  await mkdir(agentDataDir(i.home, i.bot), { recursive: true, mode: 0o700 })
  // The ledger is written BEFORE the state, on purpose: a crash between the two re-reads some lines (the seen ids
  // then stop most double counts), where the other order would lose uses for good.
  if (added.size) await writeLedger(i.home, i.bot, added, now)
  const out = JSON.stringify(state)
  if (out !== raw) { // nothing moved: no write
    const tmp = `${statePath(i.home, i.bot)}.tmp`
    await writeFile(tmp, out); await rename(tmp, statePath(i.home, i.bot))
  }
  return { bytes, uses, complete }
}

/** Merge new counts into the ledger: one row per (day, skill), rows older than 90 days dropped. */
async function writeLedger(home: string, bot: string, added: Map<string, number>, now: number): Promise<void> {
  const merged = new Map<string, number>()
  const text = await readFile(ledgerPath(home, bot), 'utf8').catch(() => '')
  for (const line of text.split('\n')) {
    if (!line) continue
    try { const r = JSON.parse(line) as Partial<UsageRow>; if (typeof r.day === 'string' && typeof r.skill === 'string' && typeof r.uses === 'number') merged.set(`${r.day}\t${r.skill}`, (merged.get(`${r.day}\t${r.skill}`) ?? 0) + r.uses) } catch { /* a bad line is dropped */ }
  }
  for (const [k, n] of added) merged.set(k, (merged.get(k) ?? 0) + n)
  const cutoff = dayOf(now - KEEP_DAYS * DAY_MS)
  const rows = [...merged].sort().filter(([k]) => k.split('\t')[0]! >= cutoff).map(([k, n]) => { const [day, skill] = k.split('\t') as [string, string]; return JSON.stringify({ day, skill, uses: n } satisfies UsageRow) })
  const tmp = `${ledgerPath(home, bot)}.tmp`
  await writeFile(tmp, rows.length ? `${rows.join('\n')}\n` : '')
  await rename(tmp, ledgerPath(home, bot))
}

/** Stream [from, size) in chunks, counting complete lines only; returns the offset after the last complete line. */
function readNew(file: string, from: number, size: number, budget: number, now: number, counts: Map<string, number>, seenIds: Set<string>, seen: Record<string, string[]>): { offset: number; read: number; earliest: number; reachedEnd: boolean } {
  const fd = openSync(file, 'r')
  let earliest = now
  let pos = from
  let consumed = from
  let carry = Buffer.alloc(0)
  let probes = from === 0 ? 5 : 0 // the first lines say how far back this transcript goes
  const end = Math.min(size, from + budget)
  try {
    const buf = Buffer.allocUnsafe(CHUNK)
    while (pos < end) {
      const n = readSync(fd, buf, 0, Math.min(CHUNK, end - pos), pos)
      if (n <= 0) break
      pos += n
      let data = carry.length ? Buffer.concat([carry, buf.subarray(0, n)]) : Buffer.from(buf.subarray(0, n))
      let nl: number
      let start = 0
      while ((nl = data.indexOf(10, start)) !== -1) {
        const line = data.subarray(start, nl).toString('utf8')
        consumed += nl + 1 - start
        start = nl + 1
        if (line.length >= MAX_LINE) continue
        const { uses, ts } = skillsUsedIn(line)
        if (probes > 0 && !uses.length) { probes--; const t = Date.parse(line.match(/"timestamp":"([^"]+)"/)?.[1] ?? ''); if (Number.isFinite(t)) { earliest = Math.min(earliest, t); probes = 0 } }
        if (Number.isFinite(ts)) earliest = Math.min(earliest, ts)
        // The day a use belongs to is its line's own timestamp, so a backfill lands on the right days.
        const day = dayOf(Number.isFinite(ts) ? ts : now)
        for (const u of uses) {
          if (u.id) { if (seenIds.has(u.id)) continue; seenIds.add(u.id); (seen[day] ??= []).push(u.id) }
          const k = `${day}\t${u.skill}`
          counts.set(k, (counts.get(k) ?? 0) + 1)
        }
      }
      data = data.subarray(start)
      carry = data.length > MAX_LINE ? Buffer.alloc(0) : Buffer.from(data)
      if (data.length > MAX_LINE) consumed = pos // one enormous partial line: drop it
    }
  } finally { closeSync(fd) }
  // The budget is charged for what was read from disk, whether or not its last line was whole.
  return { offset: consumed, read: pos - from, earliest, reachedEnd: pos >= size }
}

export interface SkillUsage { lastUsed: string | null; uses30d: number }
export interface UsageSummary {
  /** False for an agent whose tool's logs are not read: nothing here is known. */
  tracked: boolean
  /** The first day the ledger speaks for; null until a pass has read every transcript. */
  coveredFrom: string | null
  bySkill: Map<string, SkillUsage>
}

/** The ledger as per-skill totals. A plugin skill is recorded as `plugin:name` and counts for `name` too. */
export async function readUsage(home: string, bot: string, now: number, tracked = true): Promise<UsageSummary> {
  const bySkill = new Map<string, SkillUsage>()
  if (!tracked) return { tracked, coveredFrom: null, bySkill }
  const text = await readFile(ledgerPath(home, bot), 'utf8').catch(() => '')
  const cutoff = dayOf(now - STALE_DAYS * DAY_MS)
  for (const line of text.split('\n')) {
    if (!line) continue
    let r: Partial<UsageRow>
    try { r = JSON.parse(line) } catch { continue }
    if (typeof r.day !== 'string' || typeof r.skill !== 'string' || typeof r.uses !== 'number') continue
    for (const key of new Set([r.skill, r.skill.slice(r.skill.lastIndexOf(':') + 1)])) {
      const u = bySkill.get(key) ?? { lastUsed: null, uses30d: 0 }
      if (!u.lastUsed || r.day > u.lastUsed) u.lastUsed = r.day
      if (r.day > cutoff) u.uses30d += r.uses
      bySkill.set(key, u)
    }
  }
  return { tracked, coveredFrom: (await readState(home, bot)).coveredFrom, bySkill }
}
