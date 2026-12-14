// TALK JOURNAL, the I/O half of lib/talk/talk-journal.ts.
//
//   journalTick      once per bot per minute (journal-timer.ts): a few stats, then at most one
//                    detached worker. Never reads a thread, never waits.
//   journalWorker    (seeyourai internal journal <bot>) holds the machine-wide lock and
//                    writes the permanent log (talk-log.ts), then the journal, then advances
//                    the cursor, so a crash repeats work and never loses or doubles it: an id
//                    already in the log is not written again. `pending` in the state: a log
//                    entry may be missing from the journal.
//   journalCommand   seeyourai journal <bot> [--dry-run] [--since D] [--show] [--rebuild --since D]
//
// The markdown files are the record. The state file can be lost: the cursors are then taken
// from the ids in the log. NOTHING here logs what anyone said.

import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { freeMemoryPct } from '../lib/system/free-memory.ts'
import { machineLockFree, tryMachineLock } from '../lib/system/machine-lock.ts'
import type { MemoryStore } from '../lib/bot/memory-store.ts'
import { addTold, isToldFile, parseTold, renderTold, TOLD_FILE, TOLD_IMPORT, TOLD_MAX_BYTES, type ToldItem } from '../lib/talk/talk-told.ts'
import { appendLog, findLogEntry, logIds, type LogEntry, logSummary, TALK_LOG_DIR, wholeLog } from '../lib/talk/talk-log.ts'
import {
  addEntry, contextBefore, emptyJournal, entryId, expireOpen, hasNotes, isCurrent, isJournalFile, JOURNAL_FILE, JOURNAL_IMPORT, JOURNAL_MAX_BYTES, journalIds, localStamp,
  parseJournal, parseJournalConfig, parseSummary, rowsAfter, splitConversations, systemPrompt, toRows,
  userPrompt, worthSummarising,
  type Conversation, type Cursor, type Journal, type JournalConfig, type JournalThread, type Row,
} from '../lib/talk/talk-journal.ts'
import { coveredByTopic, TOPICS_DIR, TOPICS_FILE, TOPICS_IMPORT } from '../lib/talk/talk-topics.ts'
import {
  askModel, type Failed, type JournalRunDeps, JournalFileError, type JournalState, journalDir, journalLockPath, loadJournal, lowMemory, MAX_OUTPUT_FAILURES, readJournalState, recordFailure,
  type Run, saveState, storeFor, type ThreadState, threadStat, unusable, writeJournal,
} from './journal-run.ts'
import { anyThreadActive, knownTopics, loadTopics, noteLogged, topicsMayBeDue, topicsPass, topicsReport } from './talk-topics.ts'
import { throttled } from './notify.ts'
import { readThread, readThreadSince } from './chat.ts'

export {
  guidancePath, type JournalRunDeps, journalLockPath, journalStatePath, journalTokenPath, MAX_AUTH_BACKOFF_MIN, MAX_OUTPUT_FAILURES,
  readJournalState, storeFor,
} from './journal-run.ts'

/** Summaries per worker run; the rest wait for the next minute, so one bot cannot hold the lock for long. */
export const MAX_PER_RUN = 3
export const MAX_BACKFILL = 20
/** Remembered ids of conversations with nothing worth keeping, so a backfill does not pay for them again. */
const MAX_NOTHING = 2000
const sameStat = (a: ThreadState['seen'], b: { size: number; mtimeMs: number } | null) => !!a && !!b && a.size === b.size && a.mtimeMs === b.mtimeMs

/** Stat-only: might this thread need the worker? */
async function threadMayBeDue(ctx: BotContext, cfg: JournalConfig, ts: ThreadState | undefined, thread: string, now: number): Promise<boolean> {
  if (!ts) return true // first sight: the worker sets the starting point
  if (ts.nextAttemptAt > now) return false
  const st = await threadStat(ctx, thread)
  return !!st && !sameStat(ts.seen, st) && now - st.mtimeMs >= cfg.quietMinutes * 60_000
}

// ------------------------------------------------------------------ tick

export type TickOutcome = 'off' | 'misconfigured' | 'idle' | 'busy' | 'low-memory' | 'spawned'

export interface JournalTickDeps {
  /** Start the detached worker for this bot. Must return at once. */
  spawn: (bot: string) => void
  now?: number
  freeMemory?: () => Promise<number | null>
}

export async function journalTick(ctx: BotContext, log: Logger, deps: JournalTickDeps): Promise<TickOutcome> {
  const cfg = parseJournalConfig(ctx.raw ?? {})
  if (!cfg.enabled) return 'off'
  const now = deps.now ?? Date.now()
  const notes = [...cfg.errors, ...cfg.warnings]
  if (notes.length && !(await throttled(join(ctx.stateDir, 'last_journal_config_warning'), 24 * 3_600_000))) {
    for (const n of notes) await log(`journal(${ctx.botName}): WARNING ${n}`)
  }
  if (cfg.errors.length) return 'misconfigured'

  const state = await readJournalState(ctx.seeyouraiHome, ctx.botName)
  let due = (state?.openExpires ?? Infinity) <= now
  for (const t of cfg.threads) due ||= await threadMayBeDue(ctx, cfg, state?.threads[t.id], t.id, now)
  due ||= topicsMayBeDue(state, cfg, now) && !(await anyThreadActive(ctx, cfg, now))
  if (!due) return 'idle'

  if (!machineLockFree(journalLockPath(ctx.seeyouraiHome))) return 'busy'
  const pct = await (deps.freeMemory ?? freeMemoryPct)().catch(() => null)
  if (lowMemory(pct, cfg)) {
    if (!(await throttled(join(ctx.stateDir, 'last_journal_low_memory'), 30 * 60_000))) {
      await log(`journal(${ctx.botName}): waiting — ${pct === null ? 'free memory unknown' : `only ${pct}% memory free`} (needs ${cfg.minFreeMemoryPct}%)`)
    }
    return 'low-memory'
  }
  deps.spawn(ctx.botName)
  return 'spawned'
}

// ------------------------------------------------------------------ worker

/** Every conversation already written down: the log's ids, and the journal's. */
async function knownIds(r: Run): Promise<Set<string>> {
  r.logged ??= await logIds(r.store, r.ctx.botName)
  return new Set([...r.logged.keys(), ...journalIds(await loadJournal(r))])
}

/** Finish what a crash or a failed write left between the log and the journal. */
async function finishPending(r: Run): Promise<void> {
  const p = r.state.pending
  if (!p) return
  const e = await findLogEntry(r.store, r.ctx.botName, p.when, p.id)
  if (e) await putInFiles(r, e)
  delete r.state.pending
  await saveState(r)
}

async function loadTold(r: Run): Promise<ToldItem[]> {
  const text = await r.store.read(r.ctx.botName, TOLD_FILE)
  if (text?.trim() && !isToldFile(text)) throw new JournalFileError(`memory/${TOLD_FILE} exists and was not written by the harness — move it away to enable the journal`)
  return parseTold(text ?? '')
}

/** Take out what has been open too long, when no conversation comes along to do it. */
async function dropExpired(r: Run): Promise<void> {
  if ((r.state.openExpires ?? Infinity) > r.now()) return
  r.state.openExpires = r.now() + 3_600_000 // the next try, if this one fails
  await saveState(r)
  const j = await loadJournal(r)
  if (j.open.length) await writeJournal(r, j)
  else delete r.state.openExpires
  await saveState(r)
}

/** A logged conversation → the two capped files. Doing it twice changes nothing. */
async function putInFiles(r: Run, e: LogEntry): Promise<void> {
  const { told, facts: said, gone, open, done, ...entry } = e
  // What the long-term index holds needs no place among the facts as well.
  const known = said.length ? await knownTopics(r.store, r.ctx.botName) : []
  const facts = said.filter(f => !coveredByTopic(f, known))
  if (entry.bullets.length || facts.length || gone.length || open.length || done.length) {
    const before = await loadJournal(r)
    const next = addEntry(before, entry, { facts, gone, open, done })
    if (next !== before) await writeJournal(r, next) // else it is there already, or too old to fit: the log has it
  }
  if (told.length) {
    const text = renderTold(addTold(await loadTold(r), told, e.when.slice(0, 10)))
    if (text !== (await r.store.read(r.ctx.botName, TOLD_FILE))) await r.store.write(r.ctx.botName, TOLD_FILE, text)
  }
}

type Noted = { ok: true; note: string } | Failed

/** Summarise ONE conversation and write it. The caller advances the cursor on ok. */
async function noteConversation(r: Run, thread: JournalThread, c: Conversation): Promise<Noted> {
  const id = entryId(thread.id, c)
  const when = localStamp(c.rows[0]!.at)
  let journal: Journal
  try {
    // Before paying for a summary: is the file ours, reachable, and not already holding this?
    await loadTold(r)
    await finishPending(r)
    journal = await loadJournal(r)
    if ((await knownIds(r)).has(id)) return { ok: true, note: 'already journaled' }
    if (!worthSummarising(c)) return { ok: true, note: 'nothing said' }
  } catch (err) {
    return { ok: false, kind: 'file', error: err instanceof Error ? err.message : String(err) }
  }
  // An older conversation (a backfill) cannot change what was said after it.
  const current = isCurrent(journal, when)
  const shown = { facts: journal.facts, open: current ? expireOpen(journal.open, r.now()).map(o => o.text) : [], topics: (await knownTopics(r.store, r.ctx.botName)).map(t => `${t.name}: ${t.state}`) }
  const user = userPrompt(c, `transcript-${randomBytes(12).toString('hex')}`, shown)
  const ans = await askModel(r, systemPrompt, user, r.cfg.model)
  if (!ans.ok) return ans
  const { cost } = ans
  const s = parseSummary(ans.text, shown)
  if (s.kind === 'invalid') return unusable(ans)
  if (s.kind === 'nothing') r.state.nothing = [...(r.state.nothing ?? []).filter(x => x !== id), id].slice(-MAX_NOTHING)
  if (s.kind === 'nothing') return { ok: true, note: `nothing worth remembering (${cost})` }
  try {
    r.state.pending = { id, when }
    noteLogged(r.state, id, when)
    await saveState(r)
    const { kind: _, ...notes } = s
    const e: LogEntry = { id, when, label: thread.label, ...notes, gone: current ? s.gone : [] }
    await appendLog(r.store, r.ctx.botName, e)
    r.logged?.set(id, when)
    await putInFiles(r, e) // reads the files again: the summary took seconds and the bot may have touched them
    delete r.state.pending
  } catch (err) {
    return { ok: false, kind: 'file', error: err instanceof Error ? err.message : String(err) }
  }
  return { ok: true, note: `${c.rows.length} rows, ${user.length} chars -> ${s.bullets.length} note(s), ${s.facts.length} fact(s), ${s.open.length} open, ${s.done.length} done, ${s.told.length} said (${cost})` }
}

/** Messages before the saved position that a journal run still reads: the context a conversation is shown with (CONTEXT_TURNS), with room for rows that carry no text. */
const SINCE_CONTEXT_MESSAGES = 40

const threadRows = async (ctx: BotContext, thread: string): Promise<Row[]> => toRows(await readThread(ctx.seeyouraiHome, ctx.botName, thread, 0))

/** Where to start a thread with no state: after its newest journaled row, else at its end (no automatic backfill). */
async function startingCursor(r: Run, thread: string, rows: readonly Row[], fallback?: Cursor): Promise<Cursor> {
  const ids = await knownIds(r)
  const i = rows.findLastIndex(row => ids.has(`${thread}/${row.id}`))
  if (i >= 0) {
    await r.log(`journal(${r.ctx.botName}): ${thread}: no saved position — recovered it from the log (${rows.length - 1 - i} newer rows)`)
    return { id: rows[i]!.id, at: rows[i]!.at }
  }
  if (fallback) return fallback
  const last = rows.at(-1)
  return last ? { id: last.id, at: last.at } : { id: null, at: r.now() }
}

async function ensureThread(r: Run, thread: string, rows: readonly Row[]): Promise<ThreadState> {
  const had = r.state.threads[thread]
  if (had && !had.unstarted) return had
  const ts: ThreadState = { cursor: await startingCursor(r, thread, rows, had?.cursor), failures: 0, outputFailures: 0, nextAttemptAt: 0 }
  r.state.threads[thread] = ts
  await saveState(r)
  await r.log(`journal(${r.ctx.botName}): ${thread}: journaling starts here (${rows.length} earlier rows left alone; backfill with --since)`)
  return ts
}

/** Work through one thread. Returns the number of conversations handled. */
async function runThread(r: Run, thread: JournalThread, budget: number, opts: { ignoreBackoff?: boolean }): Promise<number> {
  const st = await threadStat(r.ctx, thread.id) // BEFORE the read, so a later append is never taken as seen
  // With a saved position, only the rows from just before it on (the context a conversation is shown
  // with); a thread that grew for a year is not read again every tick. No position, or one that is
  // gone from the thread: the whole thread, as before.
  const saved = r.state.threads[thread.id]
  const savedId = saved && !saved.unstarted ? saved.cursor.id : null
  const tail = savedId ? await readThreadSince(r.ctx.seeyouraiHome, r.ctx.botName, thread.id, savedId, SINCE_CONTEXT_MESSAGES) : null
  const rows = tail ? toRows(tail) : await threadRows(r.ctx, thread.id)
  const now = r.now()
  if ((r.state.threads[thread.id]?.nextAttemptAt ?? 0) > now && !opts.ignoreBackoff) return 0
  const ts = await ensureThread(r, thread.id, rows)
  const quietMs = r.cfg.quietMinutes * 60_000
  const last = rows.at(-1)
  const lastAt = last && last.at <= now ? last.at : 0 // a timestamp in the future proves nothing
  if (!st || now - Math.max(lastAt, st.mtimeMs) < quietMs) return 0

  const { rows: pending, lost } = rowsAfter(rows, ts.cursor)
  if (lost) await r.log(`journal(${r.ctx.botName}): ${thread.id}: saved position is gone from the thread file — continuing by time (${pending.length} rows)`)
  let handled = 0
  const convs = splitConversations(pending, quietMs)
  for (const c of convs) {
    if (handled >= budget) return handled
    const res = await noteConversation(r, thread, { ...c, before: contextBefore(rows, c, quietMs) })
    handled++
    if (!res.ok && res.kind === 'wait') {
      // The machine is busy, not the journal broken: no failure, the next tick asks again.
      await r.log(`journal(${r.ctx.botName}): ${thread.id}: waiting: ${res.error}`)
      return budget
    }
    if (!res.ok) {
      if (!(res.kind === 'output' && ts.outputFailures + 1 >= MAX_OUTPUT_FAILURES)) {
        await recordFailure(r, thread.id, ts, res.kind, res.error)
        return handled
      }
      await r.log(`journal(${r.ctx.botName}): ${thread.id}: SKIPPING one conversation after ${MAX_OUTPUT_FAILURES} unusable answers (${c.rows.length} rows; still in the thread file)`)
    } else {
      await r.log(`journal(${r.ctx.botName}): ${thread.id}: ${res.note}`)
    }
    const end = c.rows.at(-1)!
    ts.cursor = { id: end.id, at: end.at }
    ts.failures = ts.outputFailures = ts.authFailures = ts.nextAttemptAt = 0
    await saveState(r)
  }
  ts.seen = st
  await saveState(r)
  return handled
}

export type WorkerOutcome = 'off' | 'misconfigured' | 'busy' | 'ran'

async function withRun<T>(ctx: BotContext, log: Logger, deps: JournalRunDeps, fn: (r: Run) => Promise<T>): Promise<T | 'busy'> {
  const release = tryMachineLock(journalLockPath(ctx.seeyouraiHome))
  if (!release) return 'busy'
  try {
    const cfg = parseJournalConfig(ctx.raw ?? {})
    const state = (await readJournalState(ctx.seeyouraiHome, ctx.botName)) ?? { v: 1 as const, threads: {}, wrote: false }
    return await fn({ ctx, cfg, log, deps, store: deps.store ?? storeFor(ctx), now: deps.now ?? Date.now, state })
  } finally {
    release()
  }
}

export async function journalWorker(
  ctx: BotContext, log: Logger, deps: JournalRunDeps, opts: { ignoreBackoff?: boolean } = {},
): Promise<WorkerOutcome> {
  const cfg = parseJournalConfig(ctx.raw ?? {})
  if (!cfg.enabled) return 'off'
  if (cfg.errors.length) return 'misconfigured'
  return withRun(ctx, log, deps, async r => {
    let budget = MAX_PER_RUN
    // A failure here comes back, with its backoff and alert, as soon as a thread has work.
    await finishPending(r).catch(err => log(`journal(${ctx.botName}): could not finish the last entry: ${err instanceof Error ? err.message : String(err)}`))
    await dropExpired(r).catch(err => log(`journal(${ctx.botName}): could not take out what is no longer open: ${err instanceof Error ? err.message : String(err)}`))
    for (const t of cfg.threads) {
      if (budget <= 0) break
      try {
        budget -= await runThread(r, t, budget, opts)
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        const ts = r.state.threads[t.id]
        if (ts) await recordFailure(r, t.id, ts, 'file', error)
        else {
          // No starting point could be worked out: hold this moment as the fallback and
          // look in the log again next time, so a lost position is still recovered.
          r.state.threads[t.id] = { cursor: { id: null, at: r.now() }, unstarted: true, failures: 0, outputFailures: 0, nextAttemptAt: 0 }
          await recordFailure(r, t.id, r.state.threads[t.id]!, 'file', error)
        }
      }
    }
    // Last, and never instead of a conversation: those left over go first.
    if (budget > 0 && topicsMayBeDue(r.state, cfg, r.now())) await topicsPass(r, { maxCalls: 1 })
    return 'ran' as const
  })
}

// ------------------------------------------------------------------ CLI

export interface JournalCommandOpts {
  dryRun?: boolean
  since?: string
  show?: boolean
  /** Archive the files and write them again from the threads. */
  rebuild?: boolean
  /** Do the daily pass now. */
  consolidate?: boolean
  /** The number of model calls the operator agreed to (--rebuild). */
  confirmCalls?: string
}

/** `YYYY-MM-DD` (local midnight) or a full ISO time → ms. */
export function parseSince(s: string): number {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  const t = d ? new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3])).getTime() : Date.parse(s)
  if (!Number.isFinite(t)) throw new Error(`--since '${s}' is not a date (YYYY-MM-DD)`)
  return t
}

const IMPORTS = [
  [JOURNAL_FILE, JOURNAL_IMPORT],
  [TOLD_FILE, TOLD_IMPORT],
  [TOPICS_FILE, TOPICS_IMPORT],
] as const

/** `missing`: import lines the index does not have (missingImports); all of them when it was not looked at. */
export function enableHint(bot: string, botDir: string, missing: readonly string[] = IMPORTS.map(x => x[1])): string {
  return (
    `The agent reads what the journal keeps (recent notes, what was already said, long-term topics) only if its memory index loads them. MISSING from ${join(botDir, 'memory', 'MEMORY.md')}, to be added there:\n` +
    missing.map(l => `    ${l}\n`).join('') +
    `(the harness never edits that file). Every note is also kept for good, by month, in memory/${TALK_LOG_DIR}/: not loaded, but the agent can search it. Check: seeyourai journal ${bot} --dry-run\n`
  )
}

/** The import lines the bot's memory index does not have. Without the daily pass there are no topics to load. */
export async function missingImports(store: MemoryStore, bot: string, daily = true): Promise<string[]> {
  const text = (await store.read(bot, 'MEMORY.md').catch(() => null)) ?? ''
  return IMPORTS
    .filter(([f]) => (daily || f !== TOPICS_FILE) && !new RegExp(`(^|\\s)@(?:\\./)?${f.replace('.', '\\.')}(\\s|$)`, 'm').test(text))
    .map(([, line]) => line)
}


/** Conversations since a date, at or before the cursor and not yet written down. An entry covers
 *  every row up to the one its id names, so one that was cut differently is not done again. */
function backfillOf(rows: readonly Row[], cursor: Cursor | null, since: number, thread: string, ids: Set<string>, logged: ReadonlyMap<string, string>, gapMs: number): Conversation[] {
  const after = cursor ? new Set(rowsAfter(rows, cursor).rows) : new Set<Row>()
  const index = new Map(rows.map((r, i) => [r, i]))
  const spans = rows.flatMap((r, i) => {
    const when = logged.get(`${thread}/${r.id}`)
    return when ? [{ end: i, when }] : []
  })
  return splitConversations(rows.filter(r => r.at >= since && !after.has(r)), gapMs)
    .map(c => ({ ...c, before: contextBefore(rows, c, gapMs) }))
    .filter(c => {
      if (!worthSummarising(c) || c.rows.some(r => ids.has(`${thread}/${r.id}`))) return false
      const [end, start] = [index.get(c.rows.at(-1)!)!, localStamp(c.rows[0]!.at)]
      return !spans.some(s => s.end >= end && s.when <= start)
    })
}

const chars = (cs: readonly Conversation[]) => cs.reduce((n, c) => n + c.rows.reduce((m, r) => m + r.text.length, 0), 0)

type Todo = { t: JournalThread; c: Conversation }[]

/** What a rebuild would summarise, oldest first, and which logged entries it could not bring back. */
async function planRebuild(ctx: BotContext, cfg: JournalConfig, store: MemoryStore, since: number, cursorOf: (thread: string) => Cursor | null) {
  const { files, entries } = await wholeLog(store, ctx.botName)
  // A heading with nothing under it: an operator removed what was said. It stays removed.
  const bare = entries.filter(e => !hasNotes(e))
  const removed = new Map(bare.map(e => [e.id, e.when]))
  const todo: Todo = []
  const again = new Set<string>()
  for (const t of cfg.threads) {
    const rows = await threadRows(ctx, t.id)
    todo.push(...backfillOf(rows, cursorOf(t.id), since, t.id, new Set(removed.keys()), removed, cfg.quietMinutes * 60_000).map(c => ({ t, c })))
    for (const row of rows) if (row.at >= since) again.add(`${t.id}/${row.id}`)
  }
  todo.sort((a, b) => a.c.rows[0]!.at - b.c.rows[0]!.at)
  return { files, bare, todo, entries: entries.length, archiveOnly: entries.filter(e => !again.has(e.id) && !removed.has(e.id)).length }
}

/**
 * Archive the bot's journal files (nothing is deleted) and write them again from the thread
 * files, oldest first. The cursors stay. One that stops part-way is carried on with a plain
 * `--since`; one that fails before writing anything puts the old files back.
 */
async function rebuild(r: Run, since: number, opts: JournalCommandOpts, say: (s: string) => void): Promise<boolean> {
  const bot = r.ctx.botName
  const { store } = r
  if (!store.moveOut || !store.moveIn) {
    say('this memory store cannot move files — nothing was changed')
    return false
  }
  // All of it is ours and readable, or nothing is touched.
  let plan: Awaited<ReturnType<typeof planRebuild>>
  const files: string[] = []
  try {
    await finishPending(r)
    await loadJournal(r)
    await loadTold(r)
    const topics = await loadTopics(store, bot, r.now(), r.state.topics?.wrote)
    for (const t of r.cfg.threads) await ensureThread(r, t.id, await threadRows(r.ctx, t.id))
    plan = await planRebuild(r.ctx, r.cfg, store, since, t => r.state.threads[t]!.cursor)
    for (const f of [JOURNAL_FILE, TOLD_FILE]) if ((await store.read(bot, f)) !== null) files.push(f)
    files.push(...topics.files, ...plan.files)
  } catch (err) {
    say(`FAILED: ${err instanceof Error ? err.message : String(err)} — nothing was changed`)
    return false
  }
  const { todo, bare } = plan
  if (opts.confirmCalls === undefined || Number(opts.confirmCalls) < todo.length) {
    say(`this would make ${todo.length} model call(s)${opts.confirmCalls === undefined ? '' : `, more than the ${opts.confirmCalls} agreed to`}; nothing was changed. See what it would do with --dry-run; to go ahead: --confirm-calls ${todo.length}`)
    return false
  }
  if (!todo.length) {
    say('there is no conversation to write again — nothing was changed')
    return false
  }

  const before = structuredClone(r.state)
  const root = join(journalDir(r.ctx.seeyouraiHome), 'archive')
  const archive = join(root, `${bot}-${localStamp(r.now()).replace(' ', '-').replace(':', '')}-${randomBytes(3).toString('hex')}`)
  const moved: string[] = []
  const putBack = async (): Promise<boolean> => {
    try {
      for (const f of moved) { // a new one, with nothing but headings
        if ((await store.read(bot, f)) === null) continue
        await mkdir(dirname(join(archive, 'unused', f)), { recursive: true, mode: 0o700 })
        await store.moveOut!(bot, f, join(archive, 'unused', f))
      }
      while (moved.length) {
        await store.moveIn!(bot, join(archive, moved.at(-1)!), moved.at(-1)!)
        moved.pop()
      }
      r.state = before
      await saveState(r)
      return true
    } catch (err) {
      say(`could not put everything back (${err instanceof Error ? err.message : String(err)}): still in ${archive}: ${moved.join(', ')}`)
      return false
    }
  }
  try {
    await mkdir(root, { recursive: true, mode: 0o700 })
    await mkdir(archive, { mode: 0o700 })
    await writeFile(join(archive, 'state.json'), `${JSON.stringify(before, null, 1)}\n`, { mode: 0o600, flag: 'wx' })
    r.state.nothing = bare.map(e => e.id)
    delete r.state.openExpires
    if (r.state.topics) {
      // The next daily pass makes them again from the new log.
      const { lastRun } = r.state.topics
      r.state.topics = { lastRun, dirty: true, failures: 0, outputFailures: 0, nextAttemptAt: 0 }
    }
    await saveState(r)
    for (const f of files) {
      await mkdir(dirname(join(archive, f)), { recursive: true, mode: 0o700 })
      await store.moveOut(bot, f, join(archive, f))
      moved.push(f)
    }
    for (const e of bare) await appendLog(store, bot, e)
    r.logged = undefined
  } catch (err) {
    say(`FAILED to archive: ${err instanceof Error ? err.message : String(err)}`)
    if (await putBack()) say('the old files are back in place')
    return false
  }
  say(`archived ${files.length} file(s) to ${archive}`)
  await r.log(`journal(${bot}): rebuild: ${files.length} file(s) moved to ${archive}; ${todo.length} conversation(s) to do`)

  let failed = 0
  let done = 0
  for (const { t, c } of todo) {
    const n = await noteConversation(r, t, c)
    await r.log(`journal(${bot}): rebuild ${t.id}: ${n.ok ? n.note : `FAILED: ${n.error}`}`)
    if (n.ok) {
      done++
      await saveState(r)
      continue
    }
    failed++
    say(`${t.id}: FAILED: ${n.error}`)
    if (n.kind !== 'output') break
  }
  await saveState(r)
  const wrote = (await wholeLog(store, bot).catch(() => null))?.entries.every(e => !hasNotes(e)) !== true // unreadable: something may be there
  say(`rebuild: ${done} of ${todo.length} conversation(s)${failed ? `, ${failed} FAILED` : ''}`)
  if (!failed) return true
  if (!wrote) {
    if (await putBack()) say(`nothing had been written, so the old files are back in place`)
  } else {
    say(`what was written so far is complete in itself. Carry on (up to ${MAX_BACKFILL} at a time): seeyourai journal ${bot} --since ${opts.since}`)
    say(`or go back: move the new ${JOURNAL_FILE}, ${TOLD_FILE}, ${TOPICS_FILE}, ${TOPICS_DIR}/ and ${TALK_LOG_DIR}/ (those there are) out of memory/ and the ones in ${archive} in`)
  }
  return false
}

export async function journalCommand(ctx: BotContext, log: Logger, deps: JournalRunDeps, opts: JournalCommandOpts): Promise<{ text: string; ok: boolean }> {
  const store = deps.store ?? storeFor(ctx)
  const bot = ctx.botName
  if (opts.show) {
    const text = await store.read(bot, JOURNAL_FILE)
    const told = await store.read(bot, TOLD_FILE)
    const topics = await store.read(bot, TOPICS_FILE)
    return { text: [text, told, topics].filter(x => x !== null).join('\n') || `${bot}: no journal yet\n`, ok: true }
  }
  const cfg = parseJournalConfig(ctx.raw ?? {})
  const since = opts.since === undefined ? null : parseSince(opts.since)
  let out = ''
  const say = (s: string) => { out += `${s}\n` }

  if (opts.rebuild && since === null) return { text: '--rebuild needs --since YYYY-MM-DD (how far back to write again)\n', ok: false }
  if (opts.consolidate && (opts.rebuild || since !== null)) return { text: '--consolidate does not go with --since or --rebuild\n', ok: false }
  if (opts.confirmCalls !== undefined && !opts.rebuild) return { text: '--confirm-calls goes with --rebuild\n', ok: false }
  if (opts.confirmCalls !== undefined && !/^\d{1,6}$/.test(opts.confirmCalls)) return { text: `--confirm-calls '${opts.confirmCalls}' is not a number\n`, ok: false }

  say(`${bot}: talk journal ${cfg.enabled ? 'ON' : 'OFF'} · quiet ${cfg.quietMinutes} min · model ${cfg.model} · threads ${cfg.threads.map(t => t.id).join(', ') || '(none)'}`)
  for (const e of cfg.errors) say(`ERROR: ${e}`)
  for (const w of cfg.warnings) say(`WARNING: ${w}`)
  const missing = cfg.enabled ? await missingImports(store, bot, cfg.daily) : []
  if (missing.length) out += enableHint(bot, ctx.botDir, missing)
  if (!cfg.enabled) say(`Enable: seeyourai agent config ${bot} set TALK_JOURNAL_THREADS=<thread,thread> && seeyourai agent config ${bot} set TALK_JOURNAL=on`)
  if (cfg.errors.length) return { text: out, ok: false }

  const quietMs = cfg.quietMinutes * 60_000
  const topicLines = async (state: JournalState | null) => {
    try {
      for (const l of await topicsReport(store, bot, cfg, state, (deps.now ?? Date.now)())) say(l)
      return true
    } catch (err) {
      say(`ERROR: ${err instanceof Error ? err.message : String(err)}`)
      return false
    }
  }
  if (opts.dryRun && opts.consolidate) {
    const ok = await topicLines(await readJournalState(ctx.seeyouraiHome, bot))
    return { text: out, ok }
  }
  if (opts.dryRun) {
    const state = await readJournalState(ctx.seeyouraiHome, bot)
    const text = await store.read(bot, JOURNAL_FILE).catch(err => { say(`ERROR: ${err instanceof Error ? err.message : String(err)}`); return null })
    const ids = new Set(state?.nothing ?? [])
    let logged = new Map<string, string>()
    try {
      logged = await logIds(store, bot)
      for (const id of logged.keys()) ids.add(id)
      const l = await logSummary(store, bot)
      say(`log: ${l.entries} entries in ${l.files} file(s) under memory/${TALK_LOG_DIR}/`)
    } catch (err) {
      say(`ERROR: ${err instanceof Error ? err.message : String(err)}`)
    }
    const j = text && isJournalFile(text) ? parseJournal(text) : emptyJournal()
    say(`file: ${text === null ? 'none' : `${Buffer.byteLength(text)} of ${JOURNAL_MAX_BYTES} bytes, ${j.recent.length} recent, ${j.earlier.length} earlier, ${j.open.length} open, ${j.facts.length} facts`}`)
    const told = await store.read(bot, TOLD_FILE).catch(err => { say(`ERROR: ${err instanceof Error ? err.message : String(err)}`); return null })
    say(`said: ${told === null ? 'none' : !isToldFile(told) ? 'ERROR: not written by the harness' : `${Buffer.byteLength(told)} of ${TOLD_MAX_BYTES} bytes, ${parseTold(told).length} item(s)`}`)
    await topicLines(state)
    for (const id of journalIds(j)) ids.add(id)
    for (const t of cfg.threads) {
      const rows = await threadRows(ctx, t.id)
      const ts = state?.threads[t.id]
      const pending = ts ? splitConversations(rowsAfter(rows, ts.cursor).rows, quietMs) : []
      const calls = pending.filter(worthSummarising)
      say(`${t.id}: ${rows.length} rows; ${ts ? `${pending.length} unjournaled conversation(s), ${calls.length} to summarise, ${chars(calls)} chars` : 'not started'}${ts?.failures ? `; ${ts.failures} failure(s), retry after ${localStamp(ts.nextAttemptAt)}` : ''}`)
      if (since !== null && !opts.rebuild) {
        const b = backfillOf(rows, ts?.cursor ?? null, since, t.id, ids, logged, quietMs)
        say(`${t.id}: backfill since ${localStamp(since)}: ${b.length} conversation(s), ${chars(b)} chars`)
      }
    }
    if (since !== null && !opts.rebuild) say(`a backfill makes one model call per conversation, newest ${MAX_BACKFILL} only`)
    if (since !== null && opts.rebuild) {
      const plan = await planRebuild(ctx, cfg, store, since, t => state?.threads[t]?.cursor ?? null).catch(() => null)
      if (!plan) return { text: out, ok: false } // the log's own error is above
      say(`rebuild since ${localStamp(since)}: ${plan.todo.length} model call(s), one per conversation, ${chars(plan.todo.map(x => x.c))} chars. Nothing has been changed.`)
      if (plan.archiveOnly) say(`${plan.archiveOnly} of the ${plan.entries} logged entries cannot be written again (older than that, or no longer in the thread files): afterwards they would be in the archive only`)
      say(`run: seeyourai journal ${bot} --rebuild --since ${opts.since} --confirm-calls ${plan.todo.length}`)
    }
    return { text: out, ok: true }
  }
  if (!cfg.enabled) return { text: out, ok: false }

  if (opts.consolidate) {
    const res = await withRun(ctx, log, deps, r => topicsPass(r, { maxCalls: Infinity, manual: true }))
    say({
      busy: 'another summary is running on this machine — try again in a minute',
      done: 'topics: done (see the harness log)',
      more: 'topics: not finished — run it again',
      nothing: 'topics: nothing to go through',
      active: 'a conversation is going on — nothing was started; try again when it is over',
      wait: 'topics: waiting, not enough free memory (see the harness log)',
      failed: 'topics: FAILED (see the harness log)',
    }[res])
    return { text: out, ok: res === 'done' || res === 'nothing' }
  }

  if (since === null) {
    const res = await journalWorker(ctx, log, deps, { ignoreBackoff: true })
    say(res === 'busy' ? 'another summary is running on this machine — try again in a minute' : 'done (see the harness log)')
    return { text: out, ok: res === 'ran' }
  }

  if (opts.rebuild) {
    const res = await withRun(ctx, log, deps, r => rebuild(r, since, opts, say))
    if (res === 'busy') say('another summary is running on this machine — nothing was changed; try again in a minute')
    return { text: out, ok: res === true }
  }

  const res = await withRun(ctx, log, deps, async r => {
    const todo: { t: JournalThread; c: Conversation }[] = []
    await finishPending(r)
    const ids = new Set([...(await knownIds(r)), ...(r.state.nothing ?? [])])
    for (const t of cfg.threads) {
      const rows = await threadRows(ctx, t.id)
      const ts = await ensureThread(r, t.id, rows)
      todo.push(...backfillOf(rows, ts.cursor, since, t.id, ids, r.logged!, quietMs).map(c => ({ t, c })))
    }
    todo.sort((a, b) => a.c.rows[0]!.at - b.c.rows[0]!.at)
    const skipped = Math.max(0, todo.length - MAX_BACKFILL)
    let failed = 0
    for (const { t, c } of todo.slice(skipped)) {
      const n = await noteConversation(r, t, c)
      await log(`journal(${bot}): backfill ${t.id}: ${n.ok ? n.note : `FAILED: ${n.error}`}`)
      if (n.ok) continue
      failed++
      say(`${t.id}: FAILED: ${n.error}`)
      if (n.kind !== 'output') break // not about this conversation; the rest would fail the same way
    }
    await saveState(r)
    say(`backfill: ${todo.length - skipped} conversation(s)${skipped ? `, ${skipped} older one(s) left out` : ''}${failed ? `, ${failed} FAILED (run again to retry)` : ''}`)
    return failed === 0
  })
  if (res === 'busy') say('another summary is running on this machine — try again in a minute')
  return { text: out, ok: res === true }
}
