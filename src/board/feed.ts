// A bot's board feed: a log of every change to a card, one JSON line each, kept in the bot's
// state folder (`<bot>/.watchdog/board-feed.jsonl`), never inside backlog/, which stays pure
// Backlog.md.
//
// The feed's source is a COMPARE, not whoever wrote the card. A small index beside it
// (`board-index.json`) holds what each card looked like the last time anyone looked; a
// reconcile reads the cards as they are now, appends one line for each difference, and brings
// the index up to date. So a card changed by any means (the dashboard, `seeyourai board`, the
// Backlog.md CLI, an editor) is logged by the same code, once. The board library reconciles
// right after its own writes and says who made them (`by`); a daemon watcher reconciles when
// files change under backlog/ (board/watch.ts), and says nothing about who (`unknown`).
//
// What a line can be: added, removed, status, title, priority, assignee, labels, dependencies,
// reorder (a card changed its place among those with its status), idea (a draft was noted),
// accepted (a draft became a task: one line from the draft's id to the task's) and sent-back (a
// task became a draft), note (text appended to the
// description, the implementation notes or the comments) and description (one of those texts
// changed some other way). A text is kept in the index as its length and a short hash, never
// whole: if the new text begins with something of the old length that hashes the same, what
// follows is what was appended.
//
// The file is capped (newest `maxLines` kept, cut cheaply once it passes `trimBytes`) and read
// from its end, so no reader loads more than the tail it needs. The pure rules (the compare,
// the line format) are apart from the file functions, which take their limits as parameters
// so a test can use small ones. Nothing here knows about Backlog.md files: callers pass
// cards as CardSnapshot.

import { createHash } from 'node:crypto'
import { appendFile, mkdir, open, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { PRIORITIES, compareIds } from '../lib/core/board-model.ts'
import { FEED_KINDS, type FeedBy, type FeedEvent, type FeedKind } from './feed-event.ts'

export const FEED_FILE = 'board-feed.jsonl'
export const INDEX_FILE = 'board-index.json'
/** Newest lines kept. */
export const FEED_MAX_LINES = 2000
/** The file is only read and cut once it is larger than this: about 400 bytes a line. */
export const FEED_TRIM_BYTES = FEED_MAX_LINES * 400
const NOTE_CAP = 500
const TITLE_CAP = 200
const FIELD_CAP = 80
const WHY_CAP = 300
/** A card file older than this when it is noticed keeps its own time in the feed; a newer one is stamped now. */
const LATE_MS = 5000

export { FEED_KINDS, type FeedBy, type FeedEvent, type FeedKind }

/** A card as the compare sees it: plain values, the three texts whole. */
export interface CardSnapshot {
  id: string
  title: string
  status: string
  priority: string
  assignee: string[]
  labels: string[]
  dependencies: string[]
  ordinal?: number
  description: string
  notes: string
  /** The comments as one text (`author: text`, each ending in a newline), oldest first: they only grow at the end. */
  comments: string
  /** The card file's time; only used to date a change that is noticed late. */
  mtimeMs?: number
}

/** A draft (an idea): only its place in the compare matters, so only its id and title. */
export interface DraftSnapshot { id: string; title: string; mtimeMs?: number }

export interface FeedLimits { maxLines?: number; trimBytes?: number }

/** What a compare may be given besides the cards. */
export interface DiffExtra {
  /** The reason given with the change: the added or status line carries it. */
  why?: string
  /** The drafts now. Absent: they are not compared. */
  drafts?: DraftSnapshot[]
  /** The cards folder is missing for now: compare only the drafts; a missing folder is not every card removed. */
  skipCards?: boolean
  /** The agent's own session is making this change (board/own-session.ts): the card it acts on, and the kinds of line its words are on. */
  own?: { id: string; kinds: readonly FeedKind[] }
}

type Sig = [length: number, hash: string]
interface IndexCard {
  status: string; title: string; priority: string; assignee: string[]; labels: string[]; dependencies: string[]
  ordinal?: number; desc: Sig; notes: Sig; comments: Sig
  /** The agent's own session wrote the title, and nobody unknown has touched it since. Lost for good once it is not so. */
  own?: true
}
export interface Index { v: 1; cards: Record<string, IndexCard>; /** Absent in an index from before drafts were compared: then the drafts are adopted without a line. */ drafts?: Record<string, { title: string }> }

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const list = (xs: string[]) => xs.join(', ')

const stateDir = (botDir: string) => join(botDir, '.watchdog')
export const feedPath = (botDir: string) => join(stateDir(botDir), FEED_FILE)
export const indexPath = (botDir: string) => join(stateDir(botDir), INDEX_FILE)

/** The folder the feed lives in. It ignores itself, like the rest of the state folder. */
async function ensureStateDir(botDir: string): Promise<void> {
  const dir = stateDir(botDir)
  await mkdir(dir, { recursive: true })
  const ignore = join(dir, '.gitignore')
  if (!(await stat(ignore).catch(() => null))) await writeFileAtomic(ignore, '*\n')
}

// ---------------------------------------------------------------- the line

/** The event as written: every text field short, so a line is about a kilobyte at most. */
export function toEvent(d: { id: string; title: string; kind: FeedKind; from?: string; to?: string; text?: string; who?: string; why?: string }, bot: string, by: FeedBy, ts: Date): FeedEvent {
  return {
    ts: ts.toISOString(),
    bot,
    id: cap(d.id, 40),
    title: cap(flat(d.title), TITLE_CAP),
    kind: d.kind,
    ...(d.from !== undefined ? { from: cap(flat(d.from), FIELD_CAP) } : {}),
    ...(d.to !== undefined ? { to: cap(flat(d.to), FIELD_CAP) } : {}),
    ...(d.text ? { text: cap(flat(d.text), NOTE_CAP) } : {}),
    ...(d.who ? { who: cap(flat(d.who), FIELD_CAP) } : {}),
    ...(d.why ? { why: cap(flat(d.why), WHY_CAP) } : {}),
    by,
  }
}

function parseLine(line: string): FeedEvent | null {
  try {
    const e = JSON.parse(line) as Partial<FeedEvent>
    if (!e || typeof e.ts !== 'string' || typeof e.id !== 'string' || !(FEED_KINDS as readonly string[]).includes(e.kind as string)) return null
    return { ...e, bot: String(e.bot ?? ''), title: String(e.title ?? ''), by: e.by === 'person' || e.by === 'bot' ? e.by : 'unknown' } as FeedEvent
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- the compare (pure)

const sha = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 12)
const sigOf = (s: string): Sig => [s.length, sha(s)]

/** The text now, against its signature then: unchanged, grown at the end (what was added), or changed some other way. */
export function textChange(was: Sig, now: string): { same: true } | { appended: string } | { changed: true } {
  if (now.length === was[0] && sha(now) === was[1]) return { same: true }
  if (now.length > was[0] && sha(now.slice(0, was[0])) === was[1]) return { appended: now.slice(was[0]) }
  return { changed: true }
}

const indexCard = (c: CardSnapshot): IndexCard => ({
  status: c.status, title: c.title, priority: c.priority, assignee: c.assignee, labels: c.labels, dependencies: c.dependencies,
  ...(c.ordinal !== undefined ? { ordinal: c.ordinal } : {}), desc: sigOf(c.description), notes: sigOf(c.notes), comments: sigOf(c.comments),
})
export const indexOf = (cards: CardSnapshot[], drafts: DraftSnapshot[] = []): Index => ({ v: 1, cards: Object.fromEntries(cards.map(c => [c.id, indexCard(c)])), drafts: Object.fromEntries(drafts.map(d => [d.id, { title: d.title }])) })

/** Where a card stands among others, as the board orders a lane: lowest ordinal first, those without one last, then priority (high first), then id. */
const placed = (a: { id: string; ordinal?: number; priority: string }, b: { id: string; ordinal?: number; priority: string }) => {
  const [x, y] = [a.ordinal ?? Number.POSITIVE_INFINITY, b.ordinal ?? Number.POSITIVE_INFINITY]
  if (x !== y) return x < y ? -1 : 1
  return PRIORITIES.indexOf(b.priority as (typeof PRIORITIES)[number]) - PRIORITIES.indexOf(a.priority as (typeof PRIORITIES)[number]) || compareIds(a.id, b.id)
}

/**
 * What differs between the index and the cards now. A change is dated when it is found, unless
 * the card file is clearly older (found late, e.g. after the daemon was off): then by the file.
 * The cards of one status that kept their status are compared as a line: of those whose place
 * in it changed, the one that moved furthest is reported, not every card it pushed aside.
 */
export function diffCards(index: Index, cardsNow: CardSnapshot[], bot: string, by: FeedBy, now: Date, x: DiffExtra = {}): { events: FeedEvent[]; next: Index } {
  const { why } = x
  const cards = x.skipCards ? [] : cardsNow
  const events: FeedEvent[] = []
  const at = (c: CardSnapshot) => (c.mtimeMs !== undefined && c.mtimeMs < now.getTime() - LATE_MS ? new Date(c.mtimeMs) : now)
  /** This line's words are all the session's: it made this change, and the title was its own before it. */
  const mine = (id: string, kind: FeedKind): boolean => x.own?.id === id && x.own.kinds.includes(kind) && (kind === 'added' || kind === 'idea' || !!index.cards[id]?.own)
  const add = (c: { id: string; title: string }, kind: FeedKind, when: Date, x: { from?: string; to?: string; text?: string; who?: string; why?: string } = {}) =>
    events.push({ ...toEvent({ ...c, kind, ...x }, bot, by, when), ...(mine(c.id, kind) ? { own: true as const } : {}) })

  // A draft that left and a task of the same title that came (or the other way round) is ONE change:
  // an accept (Backlog.md's draft promote) or a send-back (task demote) gives the card a new id, and
  // is logged as such, not as a removal and an addition. Matched one to one, in order.
  const pair = (gone: { id: string; title: string }[], came: { id: string; title: string }[]) => {
    const used = new Set<string>()
    const out = new Map<string, string>() // new id -> old id
    for (const c of came) {
      const g = gone.find(x => !used.has(x.id) && flat(x.title) === flat(c.title))
      if (g) { used.add(g.id); out.set(c.id, g.id) }
    }
    return out
  }
  const draftsNow = x.drafts
  const knownDrafts = index.drafts
  const newTasks = cards.filter(c => !index.cards[c.id])
  const goneTasks = x.skipCards ? [] : Object.entries(index.cards).filter(([id]) => !cards.some(c => c.id === id)).map(([id, w]) => ({ id, title: w.title, status: w.status }))
  const newDrafts = draftsNow && knownDrafts ? draftsNow.filter(d => !knownDrafts[d.id]) : []
  const goneDrafts = draftsNow && knownDrafts ? Object.entries(knownDrafts).filter(([id]) => !draftsNow.some(d => d.id === id)).map(([id, w]) => ({ id, title: w.title })) : []
  const accepted = pair(goneDrafts, newTasks) // task id -> draft id
  const sentBack = pair(goneTasks, newDrafts) // draft id -> task id

  for (const c of cards) {
    const was = index.cards[c.id]
    const when = at(c)
    if (!was) {
      if (accepted.has(c.id)) add(c, 'accepted', when, { from: accepted.get(c.id)!, to: c.id })
      else add(c, 'added', when, { to: c.status, why })
      continue
    }
    if (was.status !== c.status) add(c, 'status', when, { from: was.status, to: c.status, who: list(c.assignee), why })
    if (was.title !== c.title) add(c, 'title', when, { from: was.title, to: c.title })
    if (was.priority !== c.priority) add(c, 'priority', when, { from: was.priority, to: c.priority })
    if (list(was.assignee) !== list(c.assignee)) add(c, 'assignee', when, { from: list(was.assignee) || 'nobody', to: list(c.assignee) || 'nobody' })
    if (list(was.labels) !== list(c.labels)) add(c, 'labels', when, { from: list(was.labels) || 'none', to: list(c.labels) || 'none' })
    if (list(was.dependencies) !== list(c.dependencies)) add(c, 'dependencies', when, { from: list(was.dependencies) || 'none', to: list(c.dependencies) || 'none' })
    for (const [what, sig, text] of [['description', was.desc, c.description], ['notes', was.notes, c.notes], ['comments', was.comments, c.comments]] as const) {
      const t = textChange(sig, text)
      // A reason given with the change is on that change's line, not a note line of its own.
      if ('appended' in t) {
        const said = why !== undefined && was.status !== c.status && flat(t.appended).endsWith(`Why: ${why}`)
        if (t.appended.trim() && !said) add(c, 'note', when, { text: t.appended.trim() })
      }
      else if ('changed' in t) add(c, 'description', when, { text: `${what} changed` })
    }
  }
  const taken = new Set(sentBack.values())
  for (const g of goneTasks) if (!taken.has(g.id)) add(g, 'removed', now, { from: g.status })
  for (const d of newDrafts) {
    const when = d.mtimeMs !== undefined && d.mtimeMs < now.getTime() - LATE_MS ? new Date(d.mtimeMs) : now
    if (sentBack.has(d.id)) add(d, 'sent-back', when, { from: sentBack.get(d.id)!, to: d.id })
    else add(d, 'idea', when)
  }
  const taken2 = new Set(accepted.values())
  for (const g of goneDrafts) if (!taken2.has(g.id)) add(g, 'removed', now, { from: 'idea' })

  // Reorders, one status at a time, among the cards that stayed in it.
  for (const status of new Set(cards.map(c => c.status))) {
    const stayed = cards.filter(c => c.status === status && index.cards[c.id]?.status === status)
    if (stayed.length < 2) continue
    const rankOf = (xs: { id: string; ordinal?: number; priority: string }[]) => new Map([...xs].sort(placed).map((x, i) => [x.id, i + 1]))
    const before = rankOf(stayed.map(c => ({ id: c.id, ordinal: index.cards[c.id]!.ordinal, priority: index.cards[c.id]!.priority })))
    const after = rankOf(stayed)
    const moved = stayed.filter(c => before.get(c.id) !== after.get(c.id))
      .sort((a, b) => Math.abs(after.get(b.id)! - before.get(b.id)!) - Math.abs(after.get(a.id)! - before.get(a.id)!) || (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || a.id.localeCompare(b.id, undefined, { numeric: true }))[0]
    if (moved) add(moved, 'reorder', at(moved), { from: String(before.get(moved.id)), to: String(after.get(moved.id)) })
  }
  const next = indexOf(x.skipCards ? [] : cards, draftsNow ?? [])
  for (const c of cards) {
    const was = index.cards[c.id]
    // A lane name is one of the board's own unless a hand edit (unknown) wrote it.
    const kept = was ? was.own && (mine(c.id, 'title') || (was.title === c.title && (was.status === c.status || by !== 'unknown'))) : mine(c.id, 'added') && !accepted.has(c.id)
    if (kept) next.cards[c.id]!.own = true
  }
  if (x.skipCards) next.cards = index.cards
  if (!draftsNow) { if (knownDrafts) next.drafts = knownDrafts; else delete next.drafts }
  return { events, next }
}

// ---------------------------------------------------------------- writing

/** Append events, one line each, in one write; then cut the file when it has grown past `trimBytes`. */
export async function appendEvents(botDir: string, events: FeedEvent[], limits: FeedLimits = {}): Promise<void> {
  if (!events.length) return
  await ensureStateDir(botDir)
  const path = feedPath(botDir)
  await appendFile(path, events.map(e => `${JSON.stringify(e)}\n`).join(''))
  const size = (await stat(path).catch(() => null))?.size ?? 0
  if (size > (limits.trimBytes ?? FEED_TRIM_BYTES)) await trimFeed(path, limits.maxLines ?? FEED_MAX_LINES)
}

async function trimFeed(path: string, maxLines: number): Promise<void> {
  const lines = (await readFile(path, 'utf8')).split('\n').filter(Boolean)
  if (lines.length > maxLines) await writeFileAtomic(path, `${lines.slice(-maxLines).join('\n')}\n`)
}

async function readIndex(botDir: string): Promise<Index | null> {
  try {
    const j = JSON.parse(await readFile(indexPath(botDir), 'utf8')) as Index
    return j && j.v === 1 && j.cards && typeof j.cards === 'object' ? j : null
  } catch {
    return null
  }
}

async function writeIndex(botDir: string, ix: Index): Promise<void> {
  await ensureStateDir(botDir)
  await writeFileAtomic(indexPath(botDir), `${JSON.stringify(ix)}\n`)
}

/**
 * The index with every card id (its keys, and the ids in each card's dependencies) passed through `rename`: a board
 * whose ids were renamed keeps its index, so the next compare finds no difference and logs nothing. Lines already in the feed are history and stay as written.
 * Returns whether there was an index to change.
 */
export async function renameIndexIds(botDir: string, rename: (id: string) => string): Promise<boolean> {
  const ix = await readIndex(botDir)
  if (!ix) return false
  const cards: Index['cards'] = {}
  for (const [id, c] of Object.entries(ix.cards)) cards[rename(id)] = { ...c, dependencies: c.dependencies.map(rename) }
  await writeIndex(botDir, { ...ix, cards })
  return true
}

/** Whether the bot has an index yet. */
export const hasIndex = async (botDir: string): Promise<boolean> => (await readIndex(botDir)) !== null

/**
 * Compare the cards with the index, append a line for each difference, update the index.
 * No index yet: the cards as they are become the index and nothing is logged (a board that
 * already has cards would otherwise start with a line for every one of them).
 * The events are appended before the index is written, so a crash between the two repeats a
 * line rather than losing one.
 */
export async function reconcileFeed(botDir: string, bot: string, cards: CardSnapshot[], now: Date, by: FeedBy = 'unknown', limits?: FeedLimits, x: DiffExtra = {}): Promise<FeedEvent[]> {
  const index = await readIndex(botDir)
  if (!index) { await writeIndex(botDir, x.skipCards ? { v: 1, cards: {}, drafts: Object.fromEntries((x.drafts ?? []).map(d => [d.id, { title: d.title }])) } : indexOf(cards, x.drafts)); return [] }
  const { events, next } = diffCards(index, cards, bot, by, now, x)
  await appendEvents(botDir, events, limits)
  if (JSON.stringify(index) !== JSON.stringify(next)) await writeIndex(botDir, next)
  return events
}

/** An empty index, when there is none: the first card a bot ever gets is then an `added` line, not a baseline. */
export async function seedEmptyIndex(botDir: string): Promise<void> {
  if (!(await readIndex(botDir))) await writeIndex(botDir, { v: 1, cards: {}, drafts: {} })
}

// ---------------------------------------------------------------- reading the tail

/** The last `want` lines of a file, read from the end; `whole` says the start of the file was reached. */
async function tailLines(path: string, want: number): Promise<{ lines: string[]; whole: boolean }> {
  const fh = await open(path, 'r').catch(() => null)
  if (!fh) return { lines: [], whole: true }
  try {
    const size = (await fh.stat()).size
    let chunk = 64 * 1024
    for (;;) {
      const start = Math.max(0, size - chunk)
      const buf = Buffer.alloc(size - start)
      await fh.read(buf, 0, buf.length, start)
      let text = buf.toString('utf8')
      if (start > 0) { const nl = text.indexOf('\n'); text = nl < 0 ? '' : text.slice(nl + 1) } // the first line is cut: leave it
      const lines = text.split('\n').filter(Boolean)
      if (lines.length >= want || start === 0) return { lines: lines.slice(-want), whole: start === 0 && lines.length <= want }
      chunk *= 4
    }
  } finally {
    await fh.close()
  }
}

const newest = (a: { e: FeedEvent; i: number }, b: { e: FeedEvent; i: number }) => (a.e.ts < b.e.ts ? 1 : a.e.ts > b.e.ts ? -1 : b.i - a.i)

/**
 * The newest `limit` events, newest first, older than `before` (an event's `ts`) when given, and
 * only those of the card `id` when given (the filter is applied before the limit, so a page of one
 * card's lines is full whenever the file holds that many).
 * Reads from the end of the file, as far back as it takes to find them. A change found late
 * carries its card file's time, which can be older than lines written before it, so the
 * result is ordered by `ts`, not by position.
 */
export async function readFeed(botDir: string, o: { limit?: number; before?: string; /** One id, or every spelling of it (a card renamed with its board's prefix). Case does not count. */ id?: string | string[] } = {}): Promise<FeedEvent[]> {
  const ids = o.id === undefined ? undefined : new Set((Array.isArray(o.id) ? o.id : [o.id]).map(i => i.toLowerCase()))
  const limit = Math.max(1, Math.min(500, Math.floor(o.limit ?? 50) || 50))
  const path = feedPath(botDir)
  for (let want = limit * 2; ; want *= 4) {
    const { lines, whole } = await tailLines(path, want)
    const found = lines.map(parseLine).map((e, i) => ({ e, i })).filter((x): x is { e: FeedEvent; i: number } => x.e !== null)
      .filter(x => (!o.before || x.e.ts < o.before) && (!ids || ids.has(x.e.id.toLowerCase()))).sort(newest)
    if (found.length >= limit || whole || want > FEED_MAX_LINES * 4) return found.slice(0, limit).map(x => x.e)
  }
}

/** Events from several feeds, each already newest first, merged: newest first, and a tie keeps the order it came in. */
export function mergeFeeds(feeds: FeedEvent[][], limit: number): FeedEvent[] {
  return feeds.flat().map((e, i) => ({ e, i })).sort((a, b) => (a.e.ts < b.e.ts ? 1 : a.e.ts > b.e.ts ? -1 : a.i - b.i)).slice(0, limit).map(x => x.e)
}
