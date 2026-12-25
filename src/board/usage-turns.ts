// An agent's own turns, attributed to cards (design: docs/USING.md#usage-per-card).
//
// Work intervals come from the board feed: a card is "open" for an agent from the line that moved it
// into In Progress until the line that moved it out (or removed it). A closed 5-minute bucket of the
// agent's transcript tokens is split evenly among the cards open at any time in that bucket; with none
// open it is "unattributed" (card ''), counted for the agent only. One ledger line per bucket and card,
// keyed `turns:<agent>:<sessionId>:<bucketStart>:<card>`, so a re-scan writes nothing it wrote before.
// A session's sub-agent transcripts (`<session>/subagents/agent-<id>.jsonl`) count as part of that session: same agent, same
// where, same card rule, source 'subagent', key `turns:<agent>:<sessionId>:sub:<agentFileId>:<bucketStart>:<card>`.
// Only buckets from the feed's first line on are written: before it nothing is known about the board.

import { readdir, readFile, rename, stat, writeFile, mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { breakTotal, BUCKET_MS, costParts, createScanCache, localHost, type ScanCache, type Tokens, TURN_KINDS, type TurnKind } from '../plan/cost.ts'
import { projectsRoot, transcriptDir } from '../lib/core/transcript.ts'
import { loadBoard, loadFeed } from './store.ts'
import { canonicalId } from '../lib/core/board-model.ts'
import { boardDir } from './spaces.ts'
import type { FeedEvent } from './feed-event.ts'
import { appendUsageBatch, jobUsageLine, readUsageLines, readUsageParts, USAGE_LEDGER, type UsageLine } from './usage.ts'
import { parseSubagentTag, type WorkKind } from '../lib/bot/work-kind.ts'
import { isFinal, type Job, jobsAt } from '../workers/index.ts'

export interface Interval { card: string; start: number; end: number }
/** One transcript's per-bucket tokens, with the model that answered. */
export interface SessionTokens {
  sessionId: string
  model: string | null
  buckets: ReadonlyMap<number, Tokens>
  /** The same tokens by what started the turn; absent = all chat. */
  kinds?: ReadonlyMap<number, ReadonlyMap<TurnKind, Tokens>>
  /** Set for a local clone's own session: its card ('' when it has none) and when it started. All its spend goes on that card. */
  clone?: { card: string; since: number; id?: string; kind?: WorkKind }
  /** Set for a sub-agent's transcript (`<session>/subagents/agent-<id>.jsonl`): `sessionId` is the parent session's, `fileId` the sub-agent's. Its spend belongs to that session. */
  subagent?: { fileId: string; /** The card (canonical id) and kind its description named (`ABC-12 review: …`): all its spend goes there. Only a card on this board counts. */ card?: string; work?: WorkKind }
}
/** A local clone's session, as the job record says it: where its spend lands. */
export interface CloneSession { sessionId: string; card: string; since: number; /** The clone's `i-` id. */ id?: string; /** Its kind of work. */ kind?: WorkKind }

const IN_PROGRESS = 'in progress'
const isIn = (s: string | undefined): boolean => (s ?? '').trim().toLowerCase() === IN_PROGRESS

/** What the board says now, so ids can be canonical and a card that is no longer In Progress is not left open. */
export interface BoardView {
  prefix?: string
  aliases: string[]
  /** Current status by canonical id (lower case); a card missing from the map is gone from the board. */
  status: ReadonlyMap<string, string>
  /** False when the board has no cards at all (not there yet): nothing is known, so no card is closed for being absent. */
  known: boolean
}

/** The view of a loaded board (tasks and ideas). */
export function boardView(b: { prefix?: string; prefixAliases?: string[]; tasks: { id: string; status: string }[]; ideas?: { id: string; status: string }[] }): BoardView {
  const status = new Map<string, string>()
  for (const t of [...b.tasks, ...(b.ideas ?? [])]) status.set(canonicalId(t.id, b.prefix, b.prefixAliases ?? []).toLowerCase(), t.status)
  return { prefix: b.prefix, aliases: b.prefixAliases ?? [], status, known: status.size > 0 }
}

/**
 * When each card was In Progress, from the feed's lines (any order). A card is keyed by its canonical id
 * (an old prefix and the current one are the same card). With the board's view, a card still open at the
 * end that the board no longer has In Progress (or at all) ends at its last feed line; otherwise at `now`.
 */
export function workIntervals(events: readonly FeedEvent[], now: number, view?: BoardView): Interval[] {
  const sorted = events.map(e => ({ e, t: Date.parse(e.ts) })).filter(x => Number.isFinite(x.t)).sort((a, b) => a.t - b.t)
  if (!sorted.length) return []
  const first = sorted[0]!.t
  const open = new Map<string, { card: string; start: number }>()
  const lastSeen = new Map<string, number>()
  const out: Interval[] = []
  const close = (key: string, t: number) => {
    const o = open.get(key)
    if (!o) return
    open.delete(key)
    out.push({ card: o.card, start: o.start, end: Math.max(t, o.start) })
  }
  for (const { e, t } of sorted) {
    const card = view ? canonicalId(e.id, view.prefix, view.aliases) : e.id
    const key = card.toLowerCase()
    lastSeen.set(key, t)
    if (e.kind === 'added' && isIn(e.to)) { if (!open.has(key)) open.set(key, { card, start: t }) }
    else if (e.kind === 'status') {
      if (isIn(e.to)) { if (!open.has(key)) open.set(key, { card, start: t }) }
      else if (isIn(e.from)) {
        // A card first seen leaving In Progress was open before the feed began.
        if (!open.has(key)) open.set(key, { card, start: first })
        close(key, t)
      }
    } else if (e.kind === 'removed') close(key, t)
  }
  for (const key of [...open.keys()]) close(key, view?.known && !isIn(view.status.get(key)) ? lastSeen.get(key) ?? now : now)
  return out
}

/** The cards open at some time in [from, to), each once, in id order. */
export function openCards(intervals: readonly Interval[], from: number, to: number): string[] {
  const ids = new Set<string>()
  for (const i of intervals) if (i.start < to && i.end > from) ids.add(i.card)
  return [...ids].sort()
}

/** The ledger lines for an agent's closed buckets (those that ended by `now` and began at or after `since`). Pure. A clone's own session goes whole on the clone's card. */
export function turnSlices(agent: string, intervals: readonly Interval[], sessions: readonly SessionTokens[], now: number, since: number, host = localHost()): UsageLine[] {
  const out: UsageLine[] = []
  for (const s of sessions) {
    for (const [start, t] of s.buckets) {
      if (start + BUCKET_MS > now) continue
      // A sub-agent's buckets before the feed began are still its session's spend (on no card: nothing is known of the cards then). Only the
      // lead's are held back: those were written, and may be split across cards, by earlier versions, so remaking them would count twice.
      if (s.clone ? start < Math.floor(s.clone.since / BUCKET_MS) * BUCKET_MS : !s.subagent && start < since) continue
      // Recorded once with its full cost. It lands on a card only when that is unambiguous (exactly one card open in the bucket);
      // otherwise on no card (''). It is never split across cards: a split would show the same dollars on each.
      const cards = s.subagent?.card ? [s.subagent.card] : s.clone ? [s.clone.card] : openCards(intervals, start, start + BUCKET_MS)
      const card = cards.length === 1 ? cards[0]! : ''
      const where = s.clone ? { kind: 'clone' as const, host, ...(s.clone.id ? { clone: s.clone.id } : {}) } : { kind: 'session' as const, host }
      const split = s.subagent ? undefined : s.kinds?.get(start)
      const parts: [TurnKind, Tokens][] = split ? TURN_KINDS.flatMap(k => (split.get(k) ? [[k, split.get(k)!] as [TurnKind, Tokens]] : [])) : [['chat', t]]
      for (const [kind, kt] of parts) {
        const source: UsageLine['source'] = s.subagent ? 'subagent' : s.clone ? 'clone' : kind
        const priced = s.model ? costParts(s.model, { input_tokens: kt.input, output_tokens: kt.output, cache_read_input_tokens: kt.cacheRead, cache_creation_input_tokens: kt.cacheWrite }, undefined, new Date(start)) : null
        const cost = priced?.priced ? breakTotal(priced.parts) : null
        const work = s.subagent ? s.subagent.work : s.clone?.kind
        out.push({
          key: `turns:${agent}:${s.sessionId}:${s.subagent ? `sub:${s.subagent.fileId}:` : ''}${start}:${card || 'unattributed'}${source === 'chat' || source === 'subagent' ? '' : `:${source}`}`, card, agent, kind: 'turns', source, at: new Date(start + BUCKET_MS).toISOString(), model: s.model,
          tokens: { input: kt.input, output: kt.output, cacheRead: kt.cacheRead, cacheWrite: kt.cacheWrite }, costUsd: cost, where, ...(work ? { work } : {}),
        })
      }
    }
  }
  return out
}

/** Sub-agent transcripts under `<session>/subagents`: `agent-<id>.jsonl`, in that folder or (if Claude Code nests them) in folders below it. */
async function subagentFiles(dir: string, depth = 0): Promise<string[]> {
  const out: string[] = []
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory() && depth < 3) out.push(...await subagentFiles(join(dir, e.name), depth + 1))
    else if (e.isFile() && /^agent-.+\.jsonl$/.test(e.name)) out.push(join(dir, e.name))
  }
  return out.sort()
}

/** What a sub-agent's meta file says about its description, kept per file (by size and time) so each is read once. The text itself is never kept. */
const metaTags = new Map<string, { size: number; mtimeMs: number; tag: ReturnType<typeof parseSubagentTag> }>()

/** `agent-<id>.meta.json` beside a sub-agent transcript: the card ids its description names and its kind, or null. Only ids and the kind leave this function. */
async function subagentTag(transcript: string): Promise<ReturnType<typeof parseSubagentTag>> {
  const meta = transcript.replace(/\.jsonl$/, '.meta.json')
  const st = await stat(meta).catch(() => null)
  if (!st) return null
  const hit = metaTags.get(meta)
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.tag
  let tag: ReturnType<typeof parseSubagentTag> = null
  try {
    const o = JSON.parse(await readFile(meta, 'utf8')) as { description?: unknown }
    if (typeof o.description === 'string') tag = parseSubagentTag(o.description)
  } catch { /* a torn or foreign file: no tag */ }
  if (metaTags.size > 5000) metaTags.clear()
  metaTags.set(meta, { size: st.size, mtimeMs: st.mtimeMs, tag })
  return tag
}

/**
 * The agent's transcripts read through the scan cache: each session file, and each sub-agent file under it
 * (as a separate entry on the parent's session id, priced by the model that answered in that file).
 */
export async function readSessions(botDir: string, cache: ScanCache, root = projectsRoot(), clones: readonly CloneSession[] = [], view?: BoardView): Promise<SessionTokens[]> {
  const cloneOf = new Map(clones.map(c => [c.sessionId, c]))
  const dir = transcriptDir(botDir, root, true)
  if (!dir) return []
  const out: SessionTokens[] = []
  for (const f of (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.jsonl'))) {
    const file = join(dir, f)
    const st = await stat(file).catch(() => null)
    if (!st) continue
    const sc = await cache.scan(file, 'agent', { size: st.size, mtimeMs: st.mtimeMs })
    const sessionId = basename(f, '.jsonl')
    const c = cloneOf.get(sessionId)
    const clone = c ? { clone: { card: c.card, since: c.since, ...(c.id ? { id: c.id } : {}), ...(c.kind ? { kind: c.kind } : {}) } } : {}
    out.push({ sessionId, model: sc.model, buckets: sc.buckets, kinds: sc.kindBuckets, ...clone })
    const seen = new Set<string>()
    for (const sub of await subagentFiles(join(dir, sessionId, 'subagents'))) {
      const fileId = basename(sub, '.jsonl').replace(/^agent-/, '')
      if (seen.has(fileId)) continue // one file per sub-agent id: never count it twice
      const ss = await stat(sub).catch(() => null)
      if (!ss) continue
      seen.add(fileId)
      const sa = await cache.scan(sub, 'agent', { size: ss.size, mtimeMs: ss.mtimeMs })
      // A description that names exactly one card of this board sends all of the sub-agent's spend to that card (and kind).
      const tag = view?.known ? await subagentTag(sub) : null
      const named = [...new Set((tag?.cards ?? []).map(c => canonicalId(c, view!.prefix, view!.aliases)).filter(c => view!.status.has(c.toLowerCase())))]
      const canon = named.length === 1 ? named[0]! : ''
      out.push({ sessionId, model: sa.model, buckets: sa.buckets, subagent: { fileId, ...(canon ? { card: canon, ...(tag!.kind ? { work: tag!.kind } : {}) } : {}) }, ...clone })
    }
  }
  return out
}

let shared: ScanCache | null = null
/** One cache for the daemon's process, so a poll reads only what was appended. */
export const sharedScanCache = (): ScanCache => (shared ??= createScanCache())

/** The clones' records among the jobs of this home. A caller that goes through many agents reads the jobs once and gives them. */
const cloneRecords = async (home: string, jobs?: readonly Job[]): Promise<Job[]> => (jobs ?? await jobsAt(home).numbers()).filter(j => typeof j.clone?.id === 'string')

/**
 * The agent's local clones whose Claude Code session is known (the clone's Stop hook reports it with its first reply),
 * from the job records under `<home>/jobs`. A clone with no card counts for the agent only.
 */
export async function cloneSessionsOf(home: string, agent: string, jobs?: readonly Job[]): Promise<CloneSession[]> {
  const out: CloneSession[] = []
  for (const j of await cloneRecords(home, jobs)) {
    const c = j.clone
    if (!c?.sessionId || (j.agent ?? '').toLowerCase() !== agent.toLowerCase()) continue
    out.push({ sessionId: c.sessionId, card: c.card?.id ?? '', since: j.createdAt, id: c.id, ...((c.workKind ?? j.workKind) ? { kind: (c.workKind ?? j.workKind)! } : {}) })
  }
  return out
}

/** The ledger lines of the agent's finished clones that ran on a worker: the cost the job record says, or none (n/a). Idempotent by key. */
export async function remoteCloneLines(home: string, agent: string, jobs?: readonly Job[]): Promise<UsageLine[]> {
  const out: UsageLine[] = []
  for (const j of await cloneRecords(home, jobs)) {
    if (!isFinal(j.status) || (j.agent ?? '').toLowerCase() !== agent.toLowerCase()) continue
    const l = jobUsageLine(j)
    if (l) out.push(l)
  }
  return out
}

export interface RecordTurnsOpts { now?: Date; root?: string; cache?: ScanCache; /** The seeyourai home, where the clones' job records are; without it no clone is told apart. */ home?: string; /** The job records of `home`, when the caller has them; read when absent. */ jobs?: readonly Job[]; /** The agent's local clone sessions (tests); read from `home` when absent. */ clones?: CloneSession[]; /** The feed's lines; read from the agent's own feed when absent. */ events?: FeedEvent[] }

/** The session id and bucket start in a turn line's key, `turns:<agent>:<sessionId>:<bucketStart>:<card>`. */
const turnSession = (key: string): string => key.split(':')[2] ?? ''
const turnBucket = (key: string): number => { const p = key.split(':'); return Number(p[3] === 'sub' ? p[5] : p[3] ?? NaN) }
/** What a line is for in the key: the session's own turns (''), or one sub-agent's file id. */
const turnSub = (key: string): string => { const p = key.split(':'); return p[3] === 'sub' ? p[4] ?? '' : '' }
const turnSlot = (key: string): string => `${turnSession(key)}:${turnSub(key)}:${turnBucket(key)}`

/** Read the agent's feed and transcripts and write the turn slices of its closed buckets. Returns how many lines were written. */
export async function recordTurnUsage(botDir: string, agent: string, o: RecordTurnsOpts = {}): Promise<number> {
  const now = o.now ?? new Date()
  const events = o.events ?? await feedHistory(botDir, agent, now)
  if (!events.length) return 0
  const since = Math.min(...events.map(e => Date.parse(e.ts)).filter(Number.isFinite))
  const clones = o.clones ?? (o.home ? await cloneSessionsOf(o.home, agent, o.jobs).catch(() => []) : [])
  const board = await loadBoard(botDir, agent)
  const view = boardView(board)
  const sessions = await readSessions(botDir, o.cache ?? sharedScanCache(), o.root, clones, view)
  const remote = o.home ? await remoteCloneLines(o.home, agent, o.jobs).catch(() => []) : []
  // A bucket already in the ledger is left as it is, whatever its key: lines written before turns stopped being split across cards
  // have one line per card, and a new whole line beside them would count the bucket twice.
  const written = new Set((await readUsageLines(botDir)).filter(l => l.kind === 'turns' && l.agent === agent).map(l => turnSlot(l.key)))
  const fresh = turnSlices(agent, workIntervals(events, now.getTime(), view), sessions, now.getTime(), Math.floor(since / BUCKET_MS) * BUCKET_MS).filter(l => !written.has(turnSlot(l.key)))
  return appendUsageBatch(botDir, [...fresh, ...remote])
}

export interface TurnTotals { unattributedUsd: number; topCards: { card: string; costUsd: number }[] }
export interface RebuildResult { agent: string; before: TurnTotals; after: TurnTotals; removed: number; written: number }

/** Unattributed cost and the five dearest cards among an agent's turn lines. */
export function turnTotals(lines: readonly UsageLine[]): TurnTotals {
  let un = 0
  const by = new Map<string, number>()
  for (const l of lines) {
    if (l.kind !== 'turns' || l.costUsd === null) continue
    if (!l.card) un += l.costUsd
    else by.set(l.card.toLowerCase(), (by.get(l.card.toLowerCase()) ?? 0) + l.costUsd)
  }
  const topCards = [...by].map(([card, costUsd]) => ({ card: card.toUpperCase(), costUsd })).sort((a, b) => b.costUsd - a.costUsd || a.card.localeCompare(b.card)).slice(0, 5)
  return { unattributedUsd: un, topCards }
}

/**
 * Rewrite the agent's `turns` lines in the board's ledger from its transcripts, with the current
 * attribution. Job lines and other agents' lines are kept as they are. Written to a temp file and renamed.
 * Turn lines that cannot be made again (their transcript is gone, or their bucket is older than the feed) are kept as they were.
 */
export async function rebuildTurnUsage(botDir: string, agent: string, o: RecordTurnsOpts = {}): Promise<RebuildResult> {
  const now = o.now ?? new Date()
  // Finished months (usage.archive/) are never rewritten: only the live file's own lines are, and a line an archive has is not made again.
  const { archived, live } = await readUsageParts(botDir)
  const archivedKeys = new Set(archived.map(l => l.key))
  const all = [...archived, ...live]
  const mine = (l: UsageLine) => l.kind === 'turns' && l.agent === agent
  const before = turnTotals(all.filter(mine))
  const events = o.events ?? await feedHistory(botDir, agent, now)
  let fresh: UsageLine[] = []
  if (events.length) {
    const since = Math.min(...events.map(e => Date.parse(e.ts)).filter(Number.isFinite))
    const clones = o.clones ?? (o.home ? await cloneSessionsOf(o.home, agent, o.jobs).catch(() => []) : [])
    const board = await loadBoard(botDir, agent)
    const view = boardView(board)
    const sessions = await readSessions(botDir, o.cache ?? createScanCache(), o.root, clones, view)
    const from = Math.floor(since / BUCKET_MS) * BUCKET_MS
    fresh = turnSlices(agent, workIntervals(events, now.getTime(), view), sessions, now.getTime(), from).filter(l => !archivedKeys.has(l.key))
    // What cannot be made again is kept as it was, never dropped: lines of transcripts that are gone, and buckets before the feed begins.
    const have = new Set(sessions.map(s => s.sessionId))
    // By slot, not key: a sub-agent's line made again on its card has another key than its old line on no card.
    const remade = new Set(fresh.map(l => turnSlot(l.key)))
    fresh.push(...live.filter(l => mine(l) && !remade.has(turnSlot(l.key)) && (!have.has(turnSession(l.key)) || turnBucket(l.key) < from)))
  } else fresh = live.filter(mine)
  const kept = live.filter(l => !mine(l))
  const dir = boardDir(botDir)
  await mkdir(dir, { recursive: true })
  const file = join(dir, USAGE_LEDGER)
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, [...kept, ...fresh].map(l => `${JSON.stringify(l)}\n`).join(''))
  await rename(tmp, file)
  return { agent, before, after: turnTotals([...archived.filter(mine), ...fresh]), removed: live.length - kept.length, written: fresh.length }
}

/** The agent's whole kept feed (the file keeps the newest ~2000 lines), paged back from the newest. */
async function feedHistory(botDir: string, agent: string, now: Date): Promise<FeedEvent[]> {
  const all: FeedEvent[] = []
  let before: string | undefined
  for (let page = 0; page < 20; page++) {
    const got = await loadFeed(botDir, agent, now, { limit: 500, before })
    all.push(...got)
    if (got.length < 500) break
    before = got[got.length - 1]!.ts
  }
  return all
}
