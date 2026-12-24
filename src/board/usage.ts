// What a card cost in LLM use: an append-only ledger beside the board (design: docs/USING.md#usage-per-card).
//
//   <board dir>/usage.jsonl   {key, card, agent, kind, at, model, tokens, costUsd}, one line per closed slice
//   <board dir>/usage.archive/YYYY-MM.jsonl   finished months, read before it (lib/core/segments.ts)
//
// It is a separate file, not the card, so the hand-editable card files never churn. `key` is unique per source
// (`job:<jobId>`): writing a key that is there adds nothing, so a job that is settled twice is counted once.
// Writers take turns (board-lock.ts withUsageLock), and a key that is in the file twice all the same is read once.
// A card's total is the sum of its lines. Cost is the runner's own number, else the tokens priced at list prices
// (plan/pricing.ts), else null ("n/a", never $0).

import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { canonicalId } from '../lib/core/board-model.ts'
import { withUsageLock } from './lock.ts'
import { boardDir } from './spaces.ts'
import { archiveFiles, listSegmentsSync } from '../lib/core/segments.ts'
import { TranscriptCache, type TranscriptFold, type TranscriptFs } from '../lib/claude/transcript-cache.ts'
import { LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { breakTotal, costParts, hostOfWorker, localHost, type UsageWhere, whereKey, whereLabel, whereOf } from '../plan/cost.ts'
import type { Job } from '../workers/index.ts'
import { normalizeKind, type WorkKind } from '../lib/bot/work-kind.ts'

export type { UsageWhere } from '../plan/cost.ts'

export type UsageSource = 'chat' | 'schedule' | 'mail' | 'clone' | 'subagent'
export const USAGE_SOURCES: readonly UsageSource[] = ['chat', 'schedule', 'mail', 'clone', 'subagent']
export const USAGE_LEDGER = 'usage.jsonl'

export interface UsageTokens { input: number; output: number; cacheRead: number; cacheWrite: number }
export interface UsageLine {
  key: string
  card: string
  agent: string
  kind: 'job' | 'turns'
  /** What the spend was for: the turn's start (chat, schedule tick, mail) or a clone's own work. Absent on lines written before this was kept. */
  source?: UsageSource
  /** ISO time the slice closed. */
  at: string
  model: string | null
  tokens: UsageTokens
  costUsd: number | null
  /** True when `costUsd` is a list-price equivalent of the tokens (the runner reported no cost), never a charge. */
  approx?: boolean
  /** Where the work ran. Absent on lines written before it was kept: `whereOf` reads those. Older readers ignore it. */
  where?: UsageWhere
  /** The kind of work, stored at the time of the work (a job's or clone's own, or a sub-agent's from its description). Absent: the card's kind is read at report time, else unlabeled. */
  work?: WorkKind
}
/** One place that worked on a card (or an agent), with what it cost. */
export interface PlaceUsage { where: UsageWhere; label: string; slices: number; costUsd: number | null; tokens: UsageTokens; /** The part of `costUsd` that is a list-price equivalent (shown ≈), absent when none. */ approxUsd?: number; /** The part of `costUsd` that sub-agents spent (already included in it); absent when none. */ subagentUsd?: number }
/** One session that worked on a card (or the whole report row of it): the agent's own session, a clone (`i-…`), or a job (`j-…`). */
export interface SessionRef { id: string; label: string; costUsd: number | null; subagentUsd?: number }
/** A card's usage added up. `costUsd` is null when no slice has a cost; a slice with none counts nothing toward it. */
export interface CardUsage {
  card: string
  slices: number
  tokens: UsageTokens
  /** All tokens, for a small label. */
  totalTokens: number
  costUsd: number | null
  /** Cost by kind of slice, null when that kind has no cost. */
  byKind: Record<'job' | 'turns', { slices: number; costUsd: number | null }>
  /** The places that worked on it (session, clones, workers), dearest first. */
  places: PlaceUsage[]
  /** The sessions that worked on it (agent session, clones, jobs), dearest first. */
  sessions: SessionRef[]
}

const ledgerPath = (botDir: string): string => join(boardDir(botDir), USAGE_LEDGER)
/** The files a board's usage is read from: its archives, oldest first, then the live ledger. */
export const usageFiles = (botDir: string): string[] => listSegmentsSync(ledgerPath(botDir))
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)

/** What the cache keeps per ledger: its parsed lines and their keys (the dedupe set). */
interface LedgerFold { lines: UsageLine[]; keys: Set<string> }

function parseUsageLine(line: string): UsageLine | null {
  if (!line.trim()) return null
  try {
    const o = JSON.parse(line) as Partial<UsageLine>
    if (typeof o.key !== 'string' || typeof o.card !== 'string') return null
    const t = (o.tokens ?? {}) as Partial<UsageTokens>
    return {
      key: o.key, card: o.card, agent: typeof o.agent === 'string' ? o.agent : '', kind: o.kind === 'turns' ? 'turns' : 'job', ...(USAGE_SOURCES.includes(o.source as UsageSource) ? { source: o.source as UsageSource } : {}),
      at: typeof o.at === 'string' ? o.at : '', model: typeof o.model === 'string' ? o.model : null,
      tokens: { input: num(t.input), output: num(t.output), cacheRead: num(t.cacheRead), cacheWrite: num(t.cacheWrite) },
      costUsd: typeof o.costUsd === 'number' && Number.isFinite(o.costUsd) ? o.costUsd : null,
      ...(o.approx === true ? { approx: true } : {}),
      ...(normalizeKind(typeof o.work === 'string' ? o.work : null) ? { work: normalizeKind(o.work as string)! } : {}),
      ...(o.where && typeof o.where === 'object' && typeof o.where.kind === 'string' ? { where: o.where } : {}),
    }
  } catch { return null /* a torn last line */ }
}

// The ledger only grows, and every usage write checks it for its key. Each ledger is folded once by byte
// offset (lib/claude/transcript-cache.ts): a later read parses only the bytes appended since, and the
// dedupe check is a set lookup.
const ledgerFold: TranscriptFold<LedgerFold> = {
  init: () => ({ lines: [], keys: new Set() }),
  line: (st, text) => {
    const l = parseUsageLine(text)
    if (!l || st.keys.has(l.key)) return
    st.lines.push(l)
    st.keys.add(l.key)
  },
  weight: st => st.lines.length * 600,
}
let ledgerCache = new TranscriptCache<LedgerFold>(ledgerFold, { maxFiles: 64 })

/** For tests: read the ledgers through another fs (one that counts bytes), with a fresh cache. */
export function setUsageLedgerFs(fs?: TranscriptFs): void {
  ledgerCache = new TranscriptCache<LedgerFold>(ledgerFold, { maxFiles: 64, ...(fs ? { fs } : {}) })
}

/**
 * The ledger's parts, oldest first: its archives (usage.archive/*.jsonl, finished months that never
 * change: each is folded once and kept) then the live file. With no archive folder it is the live
 * file's fold alone, as ever.
 */
async function ledgerParts(botDir: string): Promise<LedgerFold[]> {
  const live = ledgerPath(botDir)
  const parts: LedgerFold[] = []
  for (const f of await archiveFiles(live)) {
    const part = await ledgerCache.read(f, undefined)
    if (part) parts.push(part)
  }
  parts.push((await ledgerCache.read(live, undefined)) ?? { lines: [], keys: new Set() })
  return parts
}

/** Is this key anywhere in the ledger (the archives included)? A set lookup in each part. */
const hasKey = async (botDir: string, key: string): Promise<boolean> => (await ledgerParts(botDir)).some(p => p.keys.has(key))

/** Every valid line of the board's ledger, oldest first, one per key. A copy: callers may keep or change it. */
export async function readUsageLines(botDir: string): Promise<UsageLine[]> {
  const parts = await ledgerParts(botDir)
  if (parts.length === 1) return parts[0]!.lines.slice()
  const seen = new Set<string>()
  return parts.flatMap(p => p.lines).filter(l => !seen.has(l.key) && seen.add(l.key))
}

/** The ledger's lines split at the live file: finished months (read-only) and the live file's own, each oldest first. */
export async function readUsageParts(botDir: string): Promise<{ archived: UsageLine[]; live: UsageLine[] }> {
  const parts = await ledgerParts(botDir)
  return { archived: parts.slice(0, -1).flatMap(p => p.lines), live: parts.at(-1)!.lines.slice() }
}

/**
 * The ledger line for a finished job that came from a card; null when it has no card or reported nothing.
 * With `orphan`, a job with no card still gets a line (card ''), which is how the "where" and "session" views
 * list a clone that ran on a worker but has no card; such a line is never written to a ledger.
 */
export function jobUsageLine(job: Job, o: { orphan?: boolean } = {}): UsageLine | null {
  // A clone on a worker counts on the clone's card; what the worker reported is all there is (never estimated), and a clone that
  // reported nothing is a line with no cost ("n/a"). A clone on this computer has its own transcript instead (board-usage-turns.ts).
  const clone = job.clone
  if (clone && job.worker === LOCAL_WORKER) return null
  const card = job.card ?? (clone?.card ? { ...clone.card, id: clone.card.id } : undefined)
  if (!card && !o.orphan) return null
  if (!clone && !job.tokens && job.costUsd === undefined && job.equivCostUsd === undefined) return null
  const tokens: UsageTokens = { input: job.tokens?.input ?? 0, output: job.tokens?.output ?? 0, cacheRead: job.tokens?.cacheRead ?? 0, cacheWrite: job.tokens?.cacheCreation ?? 0 }
  const model = job.modelUsed ?? job.model ?? null
  const at = job.endedAt ?? job.createdAt
  let costUsd: number | null = job.costUsd ?? null
  let approx = false
  // No reported cost: the tokens at list prices, else the runner's own list-price equivalent. Marked approx (≈), never $0.
  if (costUsd === null && job.tokens && model) {
    const r = costParts(model, { input_tokens: tokens.input, output_tokens: tokens.output, cache_read_input_tokens: tokens.cacheRead, cache_creation_input_tokens: tokens.cacheWrite }, undefined, new Date(at))
    if (r.priced) { costUsd = breakTotal(r.parts); approx = true }
  }
  if (costUsd === null && typeof job.equivCostUsd === 'number') { costUsd = job.equivCostUsd; approx = true }
  const host = hostOfWorker(job.worker)
  const where: UsageWhere = clone ? { kind: 'clone', host, clone: clone.id, worker: job.worker } : { kind: 'job', host, worker: job.worker }
  return { key: `job:${job.id}`, card: card?.id ?? '', agent: job.agent ?? card?.bot ?? job.askedBy ?? '', kind: 'job', ...(clone ? { source: 'clone' as const } : {}), at: new Date(at).toISOString(), model, tokens, costUsd, ...(approx ? { approx: true } : {}), where, ...(job.workKind ? { work: job.workKind } : clone?.workKind ? { work: clone.workKind } : {}) }
}

/**
 * Ledger lines read against the job records. A job line written before `where` was kept has no host and read "an
 * unrecorded computer": the job record knows its worker, so the line takes it from there. A clone that ran on a worker
 * and has no ledger line (no card) is listed from its record, so the where and session views are not missing it.
 * Pure; the lines given are not changed.
 */
export function withJobRecords(lines: readonly UsageLine[], jobs: readonly Job[], local = localHost()): UsageLine[] {
  const byId = new Map(jobs.map(j => [j.id, j]))
  const have = new Set<string>()
  const out = lines.map(l => {
    have.add(l.key)
    const id = l.kind === 'job' ? /^job:(.+)$/.exec(l.key)?.[1] : undefined
    const j = id ? byId.get(id) : undefined
    if (!j || !j.worker) return l
    if (l.where && l.where.host && (l.where.kind !== 'job' || l.where.worker)) return l
    const host = hostOfWorker(j.worker, local)
    const where: UsageWhere = j.clone ? { kind: 'clone', host, clone: j.clone.id, worker: j.worker } : { kind: 'job', host, worker: j.worker }
    return { ...l, where }
  })
  for (const j of jobs) {
    if (!j.clone || !isFinalStatus(j.status) || !Number.isFinite(j.endedAt ?? j.createdAt) || have.has(`job:${j.id}`)) continue
    const l = jobUsageLine(j, { orphan: true })
    if (l) out.push(l)
  }
  return out
}

/**
 * What finished jobs and clones cost, one line per job, for a total: every ledger's job lines (the same line may be on two boards) and
 * the job records, which also know the jobs with no card. The first line of a job that has a cost is the one counted; with none it is left
 * out, never guessed. Own turns (`turns:` lines) and clones of this computer are left out: their transcripts are counted.
 */
export function finishedJobLines(lines: readonly UsageLine[], jobs: readonly Job[], local = localHost()): UsageLine[] {
  const here = new Set(jobs.filter(j => j.clone && j.worker === LOCAL_WORKER).map(j => `job:${j.id}`))
  const records = jobs.filter(j => isFinalStatus(j.status) && Number.isFinite(j.endedAt ?? j.createdAt)).flatMap(j => jobUsageLine(j, { orphan: true }) ?? [])
  const out = new Map<string, UsageLine>()
  for (const l of [...withJobRecords(lines, jobs, local), ...records]) {
    if (l.kind !== 'job' || l.costUsd === null || out.has(l.key) || here.has(l.key)) continue
    if (l.where?.kind === 'clone' && l.where.worker === LOCAL_WORKER) continue
    out.set(l.key, l)
  }
  return [...out.values()]
}
const isFinalStatus = (s: string): boolean => s === 'done' || s === 'failed' || s === 'cancelled'

/** Add a slice to the board's ledger unless its key is there already. True when a line was written. */
export async function appendUsage(botDir: string, line: UsageLine): Promise<boolean> {
  return withUsageLock(boardDir(botDir), async () => {
    if (await hasKey(botDir, line.key)) return false
    await mkdir(boardDir(botDir), { recursive: true })
    await appendFile(ledgerPath(botDir), `${JSON.stringify(line)}\n`)
    return true
  })
}

/** Add many slices at once, skipping keys already there; the ledger is read once. Returns how many were written. */
export async function appendUsageBatch(botDir: string, batch: UsageLine[]): Promise<number> {
  if (!batch.length) return 0
  return withUsageLock(boardDir(botDir), async () => {
    const have = new Set((await ledgerParts(botDir)).flatMap(p => [...p.keys]))
    const fresh = batch.filter(l => !have.has(l.key) && have.add(l.key))
    if (!fresh.length) return 0
    await mkdir(boardDir(botDir), { recursive: true })
    await appendFile(ledgerPath(botDir), fresh.map(l => `${JSON.stringify(l)}\n`).join(''))
    return fresh.length
  })
}

/** A finished job's slice on its card's board. False when it has none to write or it was written before. */
export async function recordJobUsage(botDir: string, job: Job): Promise<boolean> {
  const line = jobUsageLine(job)
  return line ? appendUsage(botDir, line) : false
}

/** Lines added up per place, dearest first (a place with no cost last). `local` names this computer for lines that do not say. */
export function placesOf(lines: readonly UsageLine[], local = localHost()): PlaceUsage[] {
  const by = new Map<string, PlaceUsage>()
  for (const l of lines) {
    const where = whereOf(l, local)
    const k = whereKey(where)
    const p = by.get(k) ?? { where, label: whereLabel(where), slices: 0, costUsd: null, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }
    p.slices++
    if (l.costUsd !== null) { p.costUsd = (p.costUsd ?? 0) + l.costUsd; if (l.approx) p.approxUsd = (p.approxUsd ?? 0) + l.costUsd; if (l.source === 'subagent') p.subagentUsd = (p.subagentUsd ?? 0) + l.costUsd }
    for (const t of Object.keys(p.tokens) as (keyof UsageTokens)[]) p.tokens[t] += l.tokens[t]
    by.set(k, p)
  }
  return [...by.values()].sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || a.label.localeCompare(b.label))
}

/** The session a line belongs to: a job's id, a clone's `i-` id, else the agent's session id (a sub-agent line's is its parent's). */
export function sessionIdOf(l: Pick<UsageLine, 'key' | 'kind' | 'source' | 'where'>): string {
  const p = l.key.split(':')
  if (l.kind === 'job') return l.where?.clone ?? p[1] ?? l.key
  return l.where?.kind === 'clone' && l.where.clone ? l.where.clone : p[2] || l.key
}

/** Lines added up per session, dearest first (no cost last). */
export function sessionsOf(lines: readonly UsageLine[], local = localHost()): SessionRef[] {
  const by = new Map<string, SessionRef>()
  for (const l of lines) {
    const id = sessionIdOf(l)
    const r = by.get(id) ?? { id, label: whereLabel(whereOf(l, local)), costUsd: null }
    if (l.costUsd !== null) { r.costUsd = (r.costUsd ?? 0) + l.costUsd; if (l.source === 'subagent') r.subagentUsd = (r.subagentUsd ?? 0) + l.costUsd }
    by.set(id, r)
  }
  return [...by.values()].sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || a.id.localeCompare(b.id))
}

function total(card: string, lines: UsageLine[]): CardUsage {
  const tokens: UsageTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const byKind: CardUsage['byKind'] = { job: { slices: 0, costUsd: null }, turns: { slices: 0, costUsd: null } }
  let cost: number | null = null
  for (const l of lines) {
    for (const k of Object.keys(tokens) as (keyof UsageTokens)[]) tokens[k] += l.tokens[k]
    const b = byKind[l.kind]
    b.slices++
    if (l.costUsd !== null) { b.costUsd = (b.costUsd ?? 0) + l.costUsd; cost = (cost ?? 0) + l.costUsd }
  }
  return { card, slices: lines.length, tokens, totalTokens: tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite, costUsd: cost, byKind, places: placesOf(lines), sessions: sessionsOf(lines) }
}

/** What one card cost; null when the ledger has nothing for it. `id` matches without regard to case. */
export async function cardUsage(botDir: string, id: string, board?: { prefix?: string; prefixAliases?: string[] }): Promise<CardUsage | null> {
  // With the board, an id under an earlier prefix is the same card as under the current one.
  const canon = (x: string) => (board ? canonicalId(x, board.prefix, board.prefixAliases ?? []) : x).toLowerCase()
  const want = canon(id)
  const lines = (await readUsageLines(botDir)).filter(l => l.card && canon(l.card) === want)
  return lines.length ? total(id, lines) : null
}

/** Every card's total on the board, by card id (lower case), for the board read. */
export async function boardUsage(botDir: string): Promise<Map<string, CardUsage>> {
  const by = new Map<string, UsageLine[]>()
  for (const l of await readUsageLines(botDir)) if (l.card) by.set(l.card.toLowerCase(), [...(by.get(l.card.toLowerCase()) ?? []), l])
  return new Map([...by].map(([id, ls]) => [id, total(ls[0]!.card, ls)]))
}
