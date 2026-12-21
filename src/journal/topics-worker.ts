// The daily pass over the talk log: the I/O half of journal/topics.ts.
//
// Entries no pass has seen go to the model in chunks, oldest first. An answer becomes whole file
// texts, saved in the state (`pending`) BEFORE the first is written, so the next run finishes a
// crashed one without another call. Order: the topics' files, the index, the facts it now holds
// out of the journal, the position. It logs counts, sizes and errors only.

import { randomBytes } from 'node:crypto'
import type { BotContext } from '../agents/index.ts'
import { MemoryPathError, MemoryTooLargeError, type MemoryStore } from '../brain/memory-store.ts'
import { hasNotes, type JournalConfig, localStamp } from './notes.ts'
import { type LogEntry, wholeLog } from './log.ts'
import {
  activeTopics,
  coveredByTopic,
  isTopicFile,
  nextStale,
  parseIndex,
  parseTopic,
  renderIndex,
  renderTopic,
  shownTopics,
  slugOfFile,
  sortIntoTopics,
  takeChunk,
  type Topic,
  topicPath,
  TOPICS_DIR,
  TOPICS_FILE,
  TOPICS_MAX_BYTES,
  topicsSystemPrompt,
  topicsUserPrompt,
} from './topics.ts'
import { isTopicsFile } from '../brain/talk-notes.ts'
import {
  askModel, type JournalState, JournalFileError, loadJournal, MAX_OUTPUT_FAILURES, recordFailure, type Run, saveState, type TopicsState, threadStat, unusable, writeJournal,
} from './run.ts'

/** Remembered ids of entries a backfill added behind the position. */
const MAX_LATE = 1000
const NO_TROUBLE = { failures: 0, outputFailures: 0, authFailures: 0, nextAttemptAt: 0 }

const today = (now: number): string => localStamp(now).slice(0, 10)

/** The last time the daily minute came round. */
export function lastBoundary(now: number, dailyAt: number): number {
  const d = new Date(now)
  const on = (day: number) => new Date(d.getFullYear(), d.getMonth(), day, Math.floor(dailyAt / 60), dailyAt % 60).getTime()
  return on(d.getDate()) <= now ? on(d.getDate()) : on(d.getDate() - 1)
}

/** From the state alone: might there be something to do? */
export function topicsMayBeDue(state: JournalState | null, cfg: JournalConfig, now: number): boolean {
  if (!cfg.daily || !state) return false
  const t = state.topics
  if (!t) return true // first sight: the worker sets the starting point
  if (t.nextAttemptAt > now) return false
  if (t.pending || t.unstarted) return true
  return t.lastRun < lastBoundary(now, cfg.dailyAt) && (t.dirty || (t.staleAt ?? Infinity) <= now)
}

/** Is anyone talking, as far as the thread files show? */
export async function anyThreadActive(ctx: BotContext, cfg: JournalConfig, now: number): Promise<boolean> {
  for (const t of cfg.threads) {
    const st = await threadStat(ctx, t.id)
    if (st && now - st.mtimeMs < cfg.quietMinutes * 60_000) return true
  }
  return false
}

/** A log entry is about to be written. */
export function noteLogged(state: JournalState, id: string, when: string): void {
  const t = state.topics
  if (!t) return
  t.dirty = true
  const through = t.pending?.through ?? t.through
  if (!through || when >= through.when) return
  const add = (xs: readonly string[] = []) => [...xs.filter(x => x !== id), id].slice(-MAX_LATE)
  t.late = add(t.late)
  if (t.pending) t.pending.late = add(t.pending.late)
}

interface Loaded {
  topics: Topic[]
  /** Every name in the folder, in lower case, ours or not. */
  taken: Set<string>
  /** Files of ours, by the name under memory/. */
  files: string[]
  index: string | null
}

/** Throws on an index that is not ours. A file in the folder that is not ours, or cannot be read, is left alone, and so is its name. */
export async function loadTopics(store: MemoryStore, bot: string, now: number, wrote = false): Promise<Loaded> {
  const index = await store.read(bot, TOPICS_FILE)
  if (index?.trim() && !isTopicsFile(index) && !wrote) throw new JournalFileError(`memory/${TOPICS_FILE} exists and was not written by the harness — move it away to enable the daily pass`)
  const out: Loaded = { topics: [], taken: new Set(), files: index === null ? [] : [TOPICS_FILE], index }
  for (const f of await store.list(bot, TOPICS_DIR)) {
    out.taken.add(f.toLowerCase().replace(/\.md$/, ''))
    const slug = slugOfFile(f)
    if (!slug) continue
    let text: string | null
    try {
      text = await store.read(bot, topicPath(slug))
    } catch (err) {
      if (err instanceof MemoryPathError || err instanceof MemoryTooLargeError) continue
      throw err
    }
    if (text === null || !isTopicFile(text)) continue
    out.files.push(topicPath(slug))
    const t = parseTopic(slug, text)
    if (!t) continue
    const clamp = (d: string) => (d > today(now) ? today(now) : d) // a day still to come is not trusted
    out.topics.push({ ...t, lastSeen: clamp(t.lastSeen), stateDate: clamp(t.stateDate) })
  }
  return out
}

/** What the journal's own prompt and facts list may know of the topics. Nothing, when they cannot be read. */
export async function knownTopics(store: MemoryStore, bot: string) {
  const text = await store.read(bot, TOPICS_FILE).catch(() => null)
  return text && isTopicsFile(text) ? parseIndex(text).lines : []
}

type Position = TopicsState['through']

/** Entries to go through, oldest first. One dated later than now would put the position out of reach of everything after it. */
const waitingOf = (entries: readonly LogEntry[], now: number, through: Position, late: readonly string[] = []): LogEntry[] =>
  entries
    .filter(e => hasNotes(e) && e.when <= localStamp(now) && (!through || e.when > through.when || (e.when === through.when && !through.ids.includes(e.id)) || late.includes(e.id)))
    .sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : 0))

/** The position once these too have been gone through. */
function advance(through: Position, done: readonly LogEntry[]): Position {
  const when = [...done.map(e => e.when), ...(through ? [through.when] : [])].sort().at(-1)
  if (when === undefined) return through
  return { when, ids: [...new Set([...(through?.when === when ? through.ids : []), ...done.filter(e => e.when === when).map(e => e.id)])] }
}

async function ensureTopics(r: Run): Promise<TopicsState> {
  if (r.state.topics && !r.state.topics.unstarted) return r.state.topics
  const t: TopicsState = { lastRun: r.now(), dirty: true, failures: 0, outputFailures: 0, nextAttemptAt: 0 }
  // A lost state file: the index says how far it had got.
  const text = await r.store.read(r.ctx.botName, TOPICS_FILE)
  const when = text && isTopicsFile(text) ? parseIndex(text).through : undefined
  if (when && when <= localStamp(r.now())) {
    const { entries } = await wholeLog(r.store, r.ctx.botName)
    t.through = { when, ids: entries.filter(e => e.when === when).map(e => e.id) }
    t.wrote = true
  }
  r.state.topics = t
  await saveState(r)
  return t
}

async function writeIndex(r: Run, t: TopicsState, through: Position): Promise<Topic[]> {
  const bot = r.ctx.botName
  const { topics, index } = await loadTopics(r.store, bot, r.now(), t.wrote)
  const text = renderIndex(topics, today(r.now()), through?.when)
  if (text !== index) await r.store.write(bot, TOPICS_FILE, text)
  t.wrote = true
  const active = activeTopics(topics, today(r.now()))
  t.staleAt = nextStale(active)
  return active
}

/** Write what an answer came to. Doing it twice changes nothing. */
async function finishTopics(r: Run): Promise<void> {
  const t = r.state.topics
  const p = t?.pending
  if (!t || !p) return
  const bot = r.ctx.botName
  for (const f of p.files) {
    const path = topicPath(f.slug)
    const topic = parseTopic(f.slug, f.text)
    if (!topic) continue
    const [text, had] = [renderTopic(topic), await r.store.read(bot, path)]
    if (had?.trim() && !isTopicFile(had)) throw new JournalFileError(`memory/${path} exists and was not written by the harness — move it away`)
    if (text !== had) await r.store.write(bot, path, text)
  }
  const active = await writeIndex(r, t, p.through ?? undefined)
  // Only now that they are in the index may facts leave the journal.
  const j = await loadJournal(r)
  const facts = j.facts.filter(f => !coveredByTopic(f, active))
  if (facts.length < j.facts.length) await writeJournal(r, { ...j, facts })
  if (p.through) t.through = p.through
  t.late = p.late
  Object.assign(t, NO_TROUBLE)
  delete t.pending
  await saveState(r)
}

export type PassOutcome = 'done' | 'more' | 'nothing' | 'active' | 'wait' | 'failed'

/** One pass, or up to `maxCalls` chunks of it. The caller holds the machine lock. `manual`: whatever the schedule says. */
export async function topicsPass(r: Run, o: { maxCalls: number; manual?: boolean }): Promise<PassOutcome> {
  const bot = r.ctx.botName
  let t = r.state.topics
  try {
    t = await ensureTopics(r)
    if (!o.manual && !topicsMayBeDue(r.state, r.cfg, r.now())) return 'nothing' // first sight, most of all
    await finishTopics(r)
    let calls = 0
    for (;;) {
      const { entries } = await wholeLog(r.store, bot)
      const waiting = waitingOf(entries, r.now(), t.through, t.late)
      if (!waiting.length) {
        if ((t.staleAt ?? Infinity) <= r.now()) await writeIndex(r, t, t.through)
        Object.assign(t, { lastRun: r.now(), dirty: false, late: [] })
        await saveState(r)
        return calls ? 'done' : 'nothing'
      }
      if (calls >= o.maxCalls) return 'more'
      if (await anyThreadActive(r.ctx, r.cfg, r.now())) return 'active'
      const { topics, taken } = await loadTopics(r.store, bot, r.now(), t.wrote)
      const ids = new Set(waiting.map(e => e.id))
      const talks = takeChunk(waiting, entries.filter(e => hasNotes(e) && !ids.has(e.id)))
      const chunk = talks.filter(x => x.fresh).map(x => x.entry)
      const shown = shownTopics(topics, today(r.now()))
      const { facts } = await loadJournal(r)
      const ans = await askModel(r, topicsSystemPrompt, topicsUserPrompt(`notes-${randomBytes(12).toString('hex')}`, shown, talks, facts, today(r.now())), r.cfg.dailyModel)
      calls++
      if (!ans.ok && ans.kind === 'wait') {
        await r.log(`journal(${bot}): topics: waiting: ${ans.error}`)
        return 'wait'
      }
      const sorted = ans.ok ? sortIntoTopics(ans.text, topics, shown, talks, taken) : null
      const bad = !ans.ok ? ans : sorted!.kind === 'invalid' ? unusable(ans) : null
      const skip = bad?.kind === 'output' && t.outputFailures + 1 >= MAX_OUTPUT_FAILURES
      if (bad && bad.kind !== 'wait' && !skip) {
        await recordFailure(r, 'topics', t, bad.kind, bad.error)
        return 'failed'
      }
      const through = advance(t.through, chunk)
      const late = (t.late ?? []).filter(id => !chunk.some(e => e.id === id))
      if (skip) {
        await r.log(`journal(${bot}): topics: SKIPPING ${chunk.length} conversation(s) after ${MAX_OUTPUT_FAILURES} unusable answers (still in the log)`)
      } else if (sorted!.kind === 'topics') {
        const files = sorted!.topics.filter(x => sorted!.changed.has(x.slug)).map(x => ({ slug: x.slug, text: renderTopic(x) }))
        t.pending = { files, through: through ?? null, late }
        await saveState(r)
        await finishTopics(r)
      }
      Object.assign(t, { through, late, ...NO_TROUBLE })
      await saveState(r)
      if (sorted && ans.ok && !skip) {
        const n = sorted.counts
        await r.log(`journal(${bot}): topics: ${chunk.length} conversation(s) -> ${n.made} new, ${n.updated} updated, ${n.merged} merged, ${n.notes} note(s), ${n.dropped} line(s) dropped (${ans.cost})`)
      }
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    // No starting point yet: only a place to hold the wait, looked at afresh next time.
    t ??= r.state.topics = { lastRun: r.now(), dirty: true, unstarted: true, failures: 0, outputFailures: 0, nextAttemptAt: 0 }
    await recordFailure(r, 'topics', t, 'file', error)
    return 'failed'
  }
}

/** Counts and sizes for --dry-run. */
export async function topicsReport(store: MemoryStore, bot: string, cfg: JournalConfig, state: JournalState | null, now: number): Promise<string[]> {
  const t = state?.topics
  const at = `${String(Math.floor(cfg.dailyAt / 60)).padStart(2, '0')}:${String(cfg.dailyAt % 60).padStart(2, '0')}`
  const { topics, files, index } = await loadTopics(store, bot, now, t?.wrote)
  const { entries } = await wholeLog(store, bot)
  const waiting = waitingOf(entries, now, t?.through, t?.late)
  let calls = 0
  for (let left = waiting; left.length; calls++) left = left.slice(takeChunk(left, []).length)
  const size = waiting.length ? `${waiting.length} conversation(s) to go through, ${calls} model call(s)` : 'nothing to go through'
  return [
    `topics: ${index === null ? 'none yet' : `${Buffer.byteLength(index)} of ${TOPICS_MAX_BYTES} bytes, ${activeTopics(topics, today(now)).length} in the index`}, ${files.filter(f => f !== TOPICS_FILE).length} file(s) under memory/${TOPICS_DIR}/`,
    `daily pass: ${cfg.daily ? `on, after ${at}` : 'off'}, model ${cfg.dailyModel}; ${t ? `last ${localStamp(t.lastRun)}` : 'not started'}; ${size}${t?.pending ? '; an answer still to be written' : ''}${t && t.nextAttemptAt > now ? `; retry after ${localStamp(t.nextAttemptAt)}` : ''}`,
  ]
}
