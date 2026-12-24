// `seeyourai dream <agent> --read`: reads the day since the cursors, one chunk at a time, through the talk
// journal's tool-less model call, and puts what is worth keeping into the brain-changes queue
// (docs/design/dreaming-reads-the-day.md, slices 3 and 4). The nightly tick starts it (schedules/fire-dreaming.ts).
//
// What makes a stop safe: a chunk's outside lines are held, THEN one write of state.json says the chunk is read and holds its
// owner lines, which wait there for the check at the end. A stop in between re-reads one chunk, and a line that is there
// already is not saved again.

import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import { CHECK_LINES, droppedWords, SELF_SAVES, type DropCounts, type DropWhy } from '../brain/dream-check.ts'
import { authorsOf, chunkPrompt, extractSystemPrompt, indexTitles, isOwnerItem, isTrusted, noteContent, noteName, parseExtract, sourceOf, topicAbout, topicsOf, type Authors, type ExtractLine, type TopicNote } from '../brain/dream-extract.ts'
import { nextDreamState, type DreamCursor, type DreamLogLine, type DreamState, type PendingLine, type SeenItem } from '../brain/dream-log.ts'
import { appendDreamLog, dreamDir, readDreamState, writeDreamState } from '../brain/dream-log-file.ts'
import { cursorOn, isAfter, noPlaceGap, seenOf, skippedGap, type DreamReadPlan } from './dream-read.ts'
import { checkLines } from './dream-check.ts'
import { plainText } from './plain-text.ts'
import type { DreamItem } from '../brain/dream-items.ts'
import { FsMemoryStore } from '../brain/memory-store.ts'
import { acceptChange, brainHead, CHANGE_LIMITS, deleteChange, DREAM_LIMITS, forgetHeld, inTurn, listChanges, makeChange, newChangeId, saveChange, type ChangeRecord, type Git } from '../brain/brain-changes.ts'
import { learnAutoOf } from './learn-auto.ts'
import { cleanDigest, digestSystemPrompt, digestUser, mergeDigestTexts, readDigestTexts, writeDigest } from '../brain/learning-digest.ts'
import { localDay } from '../brain/learning-review.ts'
import { frameworkWrites, ownEditTexts, scanOwnEdits } from '../brain/own-edits.ts'
import { LOCAL_WORKER } from '../workers/index.ts'
import { fromOwnDay, lapsesIn, OWN_DAY_OUTSIDE } from '../brain/own-held.ts'
import { quarantineChange } from '../brain/quarantine.ts'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import { parseJournalConfig } from '../journal/index.ts'
import type { Logger } from '../lib/core/log.ts'
import { askModel, type JournalRunDeps, type Run } from '../journal/run.ts'
import { proposeSkillStep } from './dream-skills.ts'
import { recordSessionWork } from '../brain/work-clusters.ts'
import { gatherDreamPlan, soloOwnerOf } from './dream-plan.ts'

const lockPath = (home: string, agent: string): string => join(dreamDir(home, agent), '.lock')
const runningPath = (home: string, agent: string): string => join(dreamDir(home, agent), '.running')

const hhmm = (ms: number): string => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }

export interface DreamReadDeps extends Pick<JournalRunDeps, 'ask' | 'freeMemory'> {
  now?: () => number
  git?: Git
  /** For a test: the fence name source, and hooks that run after a chunk's outside lines are held and before it counts as read, and after each write of the state. */
  rand?: () => string
  afterSaved?: (chunk: number) => void | Promise<void>
  afterState?: () => void
}

/** What became of one line. */
export type Became = 'saved' | 'queued' | 'review' | 'held' | 'there' | 'waiting' | DropWhy

/** One line of the run, for whoever plays a night again. */
export interface ReadLine { kind: PendingLine['kind']; text: string; topic?: string; source: string; became: Became }

export interface DreamReadResult {
  outcome: 'ok' | 'failed' | 'busy' | 'skipped' | 'deferred'
  since?: string
  chunks: number
  kept: number
  queued: number
  /** Saved on their own from the owner's own words (BOT_LEARN_AUTO). */
  accepted: number
  /** Owner-only lines that could not be saved on their own and wait in To review (counted in `queued`). */
  leftForReview: number
  quarantined: number
  duplicates: number
  /** Lines not saved, `why` with the number of each. */
  dropped: number
  why: DropCounts
  /** Lines from the owner's own words that still wait for the check: the next run asks about them again. */
  waiting: number
  /** What was not read, in words. */
  gaps: string[]
  /** Every line of the run and what became of it. Not logged: it holds what was said. */
  lines: ReadLine[]
  behind: number
  chars: number
  costUsd: number
  note?: string
  /** The skill proposed tonight from repeated work or memory notes on one craft (brain-care/dream-skills.ts), waiting for the owner. */
  skill?: string
}

/** The titles of what the agent already remembers: its index files, `memory/MEMORY.md` and `memory/index-*.md`. */
export function memoryTitles(botDir: string): string[] {
  const dir = join(botDir, 'memory')
  let names: string[] = []
  try { names = readdirSync(dir).filter(n => n === 'MEMORY.md' || /^index-[\w-]+\.md$/.test(n)).sort() } catch { return [] }
  const read = (n: string) => { try { return readFileSync(join(dir, n), 'utf8') } catch { return '' } }
  const text = names.map(read).join('\n')
  // A note file no index links yet is still known: listed by its name, so the extract does not propose it again.
  let all: string[] = []
  try { all = readdirSync(dir).filter(n => /\.md$/.test(n) && n !== 'MEMORY.md' && !/^index-/.test(n) && !/^history-index\.md$/.test(n)).sort() } catch { /* none */ }
  const unlisted = all.map(n => n.replace(/\.md$/, '')).filter(slug => !text.includes(`(${slug}.md)`) && !text.includes(`(./${slug}.md)`))
    .map(slug => `- [${slug}](${slug}.md)`)
  return indexTitles([text, ...unlisted].join('\n'))
}

/** The topics the agent keeps an index for: its regular `memory/index-<topic>.md` files (a link is not one). */
export function memoryTopics(botDir: string): string[] {
  try { return topicsOf(readdirSync(join(botDir, 'memory'), { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name)) } catch { return [] }
}

/** Each topic with what it holds (brain/dream-extract.ts topicAbout). */
export function topicNotes(botDir: string, topics: readonly string[]): TopicNote[] {
  const memory = plainText(join(botDir, 'memory', 'MEMORY.md'))
  return topics.map(name => {
    const about = topicAbout(name, memory, plainText(join(botDir, 'memory', `index-${name}.md`)))
    return about ? { name, about } : { name }
  })
}

/**
 * The cursor each source moves to after the chunks done so far: its last item in the unbroken run of done items from where
 * it stood. Chunks are read by kind, not in time order, so a cursor may not jump over an item that is still waiting (it would be
 * lost on a stop); what is read beyond the cursor is kept by name until the cursor passes it (seenAfter), so it is not read twice.
 */
export function cursorsAfter(fresh: readonly DreamItem[], done: ReadonlySet<DreamItem>): Record<string, DreamCursor> {
  const out: Record<string, DreamCursor> = {}
  const stopped = new Set<string>()
  for (const it of fresh) {
    if (stopped.has(it.cursor)) continue
    if (!done.has(it)) { stopped.add(it.cursor); continue }
    out[it.cursor] = cursorOn(it)
  }
  return out
}

/** What is read and lies past its cursor. */
export function seenAfter(before: readonly SeenItem[], done: ReadonlySet<DreamItem>, cursors: Readonly<Record<string, DreamCursor>>): SeenItem[] {
  return [...before, ...[...done].map(seenOf)].filter(([cursor, ts, id]) => isAfter({ ts, id }, cursors[cursor]))
}

/** What the dream may still add to the queue: its own share, never the last slots jobs need. */
export function dreamRoom(have: readonly ChangeRecord[]): { queued: number; held: number } {
  const mine = (r: ChangeRecord) => r.name.startsWith('dream-')
  const waiting = have.filter(r => r.state === 'queued' || r.state === 'stale')
  const held = have.filter(r => r.state === 'quarantined')
  const room = (cap: number, limit: number, all: number, own: number) => Math.max(0, Math.min(cap - own, limit - DREAM_LIMITS.reserve - all))
  return {
    queued: room(DREAM_LIMITS.queued, CHANGE_LIMITS.queued, waiting.length, waiting.filter(mine).length),
    held: room(DREAM_LIMITS.quarantined, CHANGE_LIMITS.quarantined, held.length, held.filter(mine).length),
  }
}

/**
 * The held notes that give way to one more, oldest first (often none); null = there is no place. A note nobody has to decide never
 * stands in the way of the next night, or a full share would stop the read for two weeks with nobody asked to clear it. Notes
 * for the agent to sort have a number of their own, and the oldest of them goes first. `spare`: saved from the chunk being read.
 */
export function givesWay(have: readonly ChangeRecord[], ownDay: boolean, spare: ReadonlySet<string> = new Set()): ChangeRecord[] | null {
  const held = have.filter(r => r.state === 'quarantined')
  const out: ChangeRecord[] = []
  const own = held.filter(fromOwnDay)
  if (ownDay && own.length >= DREAM_LIMITS.ownDay) {
    const oldest = own.find(r => !spare.has(r.id))
    if (!oldest) return null
    out.push(oldest)
  }
  const lapsing = held.filter(r => lapsesIn(r) !== null && !spare.has(r.id))
  while (dreamRoom(have.filter(r => !out.includes(r))).held === 0) {
    const oldest = lapsing.shift()
    if (!oldest) return null
    out.push(oldest)
  }
  return out
}

/** Items of the owner's that a waiting line keeps, for the check to read. A line that cites more says how many. */
const PENDING_ITEMS = 8
/** A line whose check gave no usable answer on this many runs is dropped, so one odd line cannot stop the rest for good. */
const CHECK_TRIES = 3
/** Notes saved by themselves within this long are one night's: a run that is started again saves no second five. */
const ONE_NIGHT_MS = 12 * 60 * 60 * 1000

/** How a line is filed: `self` saves itself, `queue` waits for the owner, a label is held as outside input under it. */
type Way = 'self' | 'queue' | 'dream' | typeof OWN_DAY_OUTSIDE

/** Is a note of this name there already? The same words from outside, held or dropped, never stand in the way of the owner's own. */
const isThere = (have: readonly ChangeRecord[], name: string, trusted: boolean): boolean => have.some(r => r.name === name && (!trusted || !r.outside || r.state === 'accepted'))

/**
 * Files one line, in a turn of its own with the queue read again in it: the owner may be deciding, and waits for one line at
 * most. `spare`: held notes of the chunk being read, which do not give way. `preview`: says what would happen and writes nothing.
 */
async function fileLine(ctx: BotContext, l: Pick<PendingLine, 'kind' | 'text' | 'topic' | 'source'>, way: Way, o: { now: number; git?: Git; base?: string; spare: Set<string>; preview?: boolean }): Promise<Became> {
  const home = ctx.seeyouraiHome
  const run = async (): Promise<Became> => {
    const name = noteName(l)
    const have = await listChanges(home, ctx.botName)
    if (isThere(have, name, way !== 'dream' && way !== OWN_DAY_OUTSIDE)) return 'there'
    const outside = way === 'dream' || way === OWN_DAY_OUTSIDE ? way : null
    const gone = outside ? givesWay(have, way === OWN_DAY_OUTSIDE, o.spare) : []
    if (!gone) return 'crowded'
    if (way === 'queue' && dreamRoom(have).queued === 0) return 'full'
    if (o.preview) return outside ? 'held' : way === 'queue' ? 'queued' : 'saved'
    const made = makeChange({
      id: newChangeId(), agent: ctx.botName, kind: 'note', name, op: 'add', content: noteContent(l),
      job: { id: 'dream', worker: LOCAL_WORKER, ...(o.base ? { brainBase: o.base } : {}), ...(outside ? { outside } : {}) }, now: o.now,
    })
    const rec: ChangeRecord = { ...made, source: l.source }
    if (outside) {
      const q = await quarantineChange(rec, { home })
      if (!q.ok) throw new Error(q.error)
      for (const r of gone) await forgetHeld(home, r)
      o.spare.add(rec.id)
      return 'held'
    }
    await saveChange(home, rec)
    if (way === 'queue') return 'queued'
    const a = await acceptChange(rec, { home, agentDir: ctx.botDir, now: () => o.now, ...(o.git ? { git: o.git } : {}) })
    if (a.ok) { await saveChange(home, { ...a.rec, auto: true }); return 'saved' }
    // One that cannot save itself (the file exists, stale, a secret) waits in To review, when there is room.
    if (dreamRoom(have).queued === 0) { await deleteChange(home, ctx.botName, rec.id); return 'full' }
    if (a.rec.state !== 'queued') await saveChange(home, rec)
    return 'review'
  }
  return o.preview ? run() : inTurn(home, ctx.botName, run)
}

/** A trusted line as it waits for the check: with the text of what it cites, so it can still be judged on another night. */
function pendingOf(l: ExtractLine, items: readonly DreamItem[], authors: Authors): PendingLine {
  const cited = l.items.map(n => items[n - 1]!)
  return {
    kind: l.kind, text: l.text, ...(l.topic ? { topic: l.topic } : {}), source: sourceOf(items, l.items),
    items: cited.slice(0, PENDING_ITEMS).map(it => ({ ts: it.ts, who: isOwnerItem(it, authors) ? 'owner' : 'agent', text: it.text })),
    ...(cited.length > PENDING_ITEMS ? { more: cited.length - PENDING_ITEMS } : {}),
  }
}

export interface DreamReadOpts {
  /** All the history there is, oldest first, over as many runs as it takes. */
  backfill?: boolean
  /**
   * Plays a night again: the model is asked, and nothing at all is written (no note, record, cursor, log line, digest or skill).
   * `lines` of the result says what each line would have become. With `now` in the past, nothing later than it is read; the
   * notes and the queue are the home's as they are. `projectsRoot`: where the session transcripts are.
   */
  preview?: boolean
  projectsRoot?: string
}

/** Reads the day now: plan, then each chunk through the model, save, move the cursors; then the check. One run at a time per agent. */
export async function dreamRead(ctx: BotContext, log: Logger, deps: DreamReadDeps, opts: DreamReadOpts = {}): Promise<DreamReadResult> {
  const home = ctx.seeyouraiHome
  const agent = ctx.botName
  const now = deps.now ?? Date.now
  const preview = opts.preview === true
  const backfill = opts.backfill === true
  const empty: DreamReadResult = { outcome: 'ok', chunks: 0, kept: 0, queued: 0, accepted: 0, leftForReview: 0, quarantined: 0, duplicates: 0, dropped: 0, why: {}, waiting: 0, gaps: [], lines: [], behind: 0, chars: 0, costUsd: 0 }
  if (!preview) mkdirSync(dreamDir(home, agent), { recursive: true, mode: 0o700 })
  const release = preview ? () => {} : tryMachineLock(lockPath(home, agent))
  if (!release) {
    let since = ''
    try { since = hhmm(Number(readFileSync(runningPath(home, agent), 'utf8'))) } catch { /* unknown */ }
    return { ...empty, outcome: 'busy', note: `already dreaming${since ? ` since ${since}` : ''}` }
  }
  const startedAt = now()
  /** Set once there is something to log a stop with. */
  let failed: ((note: string) => DreamReadResult) | null = null
  try {
    if (!preview) writeFileSync(runningPath(home, agent), String(startedAt), { mode: 0o600 })
    const prev = readDreamState(home, agent)
    // Read once, so the plan and the trust check agree even if a person is added mid-run.
    const soloOwner = await soloOwnerOf(home)
    const plan: DreamReadPlan = await gatherDreamPlan(ctx, startedAt, { backfill, soloOwner, ...(preview ? { until: startedAt } : {}), ...(opts.projectsRoot ? { projectsRoot: opts.projectsRoot } : {}) })
    const result: DreamReadResult = { ...empty, why: {}, lines: [], gaps: [...plan.gaps], since: plan.since ?? undefined, behind: plan.behind }
    // The session windows of work tonight, kept as short lines so the skill step can see work repeat across days
    // (brain/work-clusters.ts). A window seen before is not added twice; a failure only logs.
    if (!preview) try { recordSessionWork(home, agent, plan.fresh, startedAt) } catch (e) { await log(`dream work log for ${agent}: ${e instanceof Error ? e.message : String(e)}`) }

    // The marker stays where it was until every chunk is read: a source with no cursor yet must not be skipped by a half-done run.
    const marker = prev?.readUpTo ?? new Date(0).toISOString()
    let state: DreamState = prev ?? nextDreamState(null, { startedAt: 0, outcome: 'deferred' })
    /** One write of the whole state. `caughtUp`: nothing before this run is left to read, so the marker moves to its start. */
    let caughtUp = false
    const save = (outcome: 'ok' | 'failed' | 'deferred', o: { cursors?: Record<string, DreamCursor>; seen?: SeenItem[]; pending?: PendingLine[] } = {}) => {
      const next = nextDreamState(state, { startedAt, finishedAt: now(), outcome, ...o, ...(backfill ? { backfill: { at: new Date(now()).toISOString(), ...(caughtUp ? {} : { unfinished: true as const }) } } : {}) })
      // A source with no cursor that an unfinished backfill has not come to yet is found by the marker, so a night leaves that too.
      state = caughtUp && (backfill || !state.backfill?.unfinished) ? next : { ...next, readUpTo: marker }
      if (preview) return
      writeDreamState(home, agent, state)
      deps.afterState?.()
    }

    const finish = (outcome: DreamReadResult['outcome'], note?: string): DreamReadResult => {
      const waiting = state.pending?.length ?? 0
      const said = [note, waiting && outcome === 'failed' ? `${waiting} ${waiting === 1 ? 'line waits' : 'lines wait'} for the check on the next run` : ''].filter(Boolean).join('; ')
      const r: DreamReadResult = { ...result, outcome, waiting, ...(said ? { note: said } : {}) }
      const why = droppedWords(r.why)
      const line: DreamLogLine = {
        startedAt: new Date(startedAt).toISOString(), finishedAt: new Date(now()).toISOString(), outcome: outcome === 'failed' ? 'failed' : outcome === 'deferred' ? 'deferred' : 'ok',
        counts: plan.counts, ...(r.gaps.length ? { gaps: r.gaps } : {}),
        read: { chunks: r.chunks, chars: r.chars, kept: r.kept, queued: r.queued, ...(r.accepted ? { accepted: r.accepted } : {}), ...(r.leftForReview ? { leftForReview: r.leftForReview } : {}), quarantined: r.quarantined, ...(r.dropped ? { dropped: r.dropped } : {}), ...(why ? { droppedWhy: why } : {}), ...(waiting ? { waiting } : {}), behind: r.behind, ...(r.costUsd ? { costUsd: Number(r.costUsd.toFixed(4)) } : {}), ms: now() - startedAt, ...(said ? { note: said } : {}), ...(r.skill ? { skill: r.skill } : {}) },
      }
      if (!preview) appendDreamLog(home, agent, line)
      return r
    }
    failed = note => finish('failed', note)
    const cfg = parseJournalConfig(ctx.raw)
    const run: Run = { ctx, cfg, log, deps: { ask: deps.ask, freeMemory: deps.freeMemory }, store: new FsMemoryStore(b => (b === agent ? ctx.botDir : undefined)), now, state: { v: 1, threads: {}, wrote: false } }
    const rand = deps.rand ?? (() => randomBytes(12).toString('hex'))
    // Experience becomes skills (brain-care/dream-skills.ts): at most one skill proposal a night, from the memory as it is, so it runs on a quiet day too. A failure only logs.
    const skillStep = async (): Promise<void> => {
      if (preview) return
      try {
        const s = await proposeSkillStep(ctx, run, { now: now(), model: cfg.model, ...(deps.git ? { git: deps.git } : {}), ...(deps.rand ? { rand: deps.rand } : {}) })
        result.costUsd += s.costUsd
        if (s.proposed) result.skill = s.proposed
      } catch (e) { await log(`dream skill step for ${agent}: ${e instanceof Error ? e.message : String(e)}`) }
    }

    const auto = learnAutoOf(ctx.raw)
    const savedTexts: string[] = []
    const drop = (why: DropWhy, n = 1): void => { if (n) { result.dropped += n; result.why[why] = (result.why[why] ?? 0) + n } }
    /** Counts what became of a line. */
    const tally = (l: Pick<PendingLine, 'kind' | 'text' | 'topic' | 'source'>, became: Became): Became => {
      result.lines.push({ kind: l.kind, text: l.text, ...(l.topic ? { topic: l.topic } : {}), source: l.source, became })
      switch (became) {
        case 'saved': result.accepted++; savedTexts.push(l.text); break
        case 'queued': result.queued++; savedTexts.push(l.text); break
        case 'review': result.queued++; result.leftForReview++; savedTexts.push(l.text); break
        case 'held': result.quarantined++; break
        case 'there': result.duplicates++; break
        case 'waiting': break
        default: drop(became)
      }
      return became
    }
    const filing = async () => ({ now: now(), base: await brainHead(ctx.botDir, deps.git), spare: new Set<string>(), preview, ...(deps.git ? { git: deps.git } : {}) })

    /**
     * The lines from the owner's own words, all of them at the end: through the check once, and at most a night's few save
     * themselves. The words for what went wrong, or null. A check that failed saves nothing and its lines stay in the state.
     */
    const settle = async (): Promise<string | null> => {
      const all = state.pending ?? []
      if (!all.length) return null
      const o = await filing()
      // Turned off since they were read: the owner decides, as for any other line.
      if (!auto) {
        for (const l of all) tally(l, await fileLine(ctx, l, 'queue', o))
        save('deferred', { pending: [] })
        return null
      }
      const have = await listChanges(home, agent)
      const lines = all.filter(l => { if (!isThere(have, noteName(l), true)) return true; tally(l, 'there'); return false })
      if (lines.length) {
        const c = await checkLines(run, ctx.botDir, lines, rand)
        result.costUsd += c.costUsd
        if (!c.ok) {
          // They wait, but not without end: neither a line no check can answer nor a long row of nights without a model keeps more than one check can show.
          const tried = lines.map(l => (c.asked ? { ...l, tries: (l.tries ?? 0) + 1 } : l)).sort((a, b) => b.items[0]!.ts.localeCompare(a.items[0]!.ts))
          const still = tried.filter(l => (l.tries ?? 0) < CHECK_TRIES).slice(0, CHECK_LINES)
          for (const l of tried) tally(l, still.includes(l) ? 'waiting' : (l.tries ?? 0) < CHECK_TRIES ? 'unread' : 'unchecked')
          save('failed', { pending: still })
          return `the check of ${lines.length} ${lines.length === 1 ? 'line' : 'lines'} from the owner's own words failed (${c.error}), so none was saved`
        }
        for (const l of c.left) tally(l, 'unread')
        const keep: { line: PendingLine; at: number }[] = []
        for (const { line, verdict } of c.judged) if ('keep' in verdict) keep.push({ line, at: verdict.keep }); else tally(line, verdict.drop)
        // What a backfill run saved is not the night's.
        const from = Math.max(now() - ONE_NIGHT_MS, Date.parse(state.backfill?.at ?? '') || 0)
        const tonight = have.filter(r => r.auto && r.name.startsWith('dream-') && (r.decidedAt ?? 0) > from).length
        let room = backfill ? DREAM_LIMITS.queued : SELF_SAVES - tonight
        for (const { line } of keep.sort((a, b) => a.at - b.at)) {
          if (room <= 0) { tally(line, 'over'); continue }
          if (tally(line, await fileLine(ctx, line, 'self', o)) === 'saved') room--
        }
      }
      save('deferred', { pending: [] })
      return null
    }

    // The day's message to the owner: one more call, only when a line was saved or queued. A failure only logs.
    // A second run the same day merges its lines with the day's earlier ones, so the message covers the whole day.
    const writeDayDigest = async (): Promise<void> => {
      if (preview) return
      try {
        const day = localDay(startedAt)
        // What the agent wrote straight into its own brain today is part of what it learned (brain/own-edits.ts).
        scanOwnEdits({ home, agent, agentDir: ctx.botDir, now: now(), framework: frameworkWrites(await listChanges(home, agent)) })
        const own = ownEditTexts(home, agent, day)
        if (savedTexts.length === 0 && own.length === 0) return
        const texts = mergeDigestTexts(readDigestTexts(home, agent, day), [...savedTexts, ...own])
        const ans = await askModel(run, digestSystemPrompt, digestUser(texts), cfg.model)
        if (ans.ok) {
          result.costUsd += ans.costUsd ?? 0
          const text = cleanDigest(ans.text)
          if (text) writeDigest(home, agent, { day, text, at: now(), lines: texts.length, texts })
          else await log(`dream digest for ${agent}: the answer was empty`)
        } else await log(`dream digest for ${agent}: ${ans.error}`)
      } catch (e) { await log(`dream digest for ${agent}: ${e instanceof Error ? e.message : String(e)}`) }
    }

    if (plan.skip && !state.pending?.length) {
      // Only things too old to read: said once, not every night. Or a backfill with nothing left: it is finished.
      if (backfill ? state.backfill?.unfinished : Object.keys(plan.ends).length) { caughtUp = true; save('ok', { cursors: plan.ends, seen: seenAfter(state.seen ?? [], new Set(), { ...state.cursors, ...plan.ends }) }) }
      await skillStep()
      return finish('skipped', 'nothing new')
    }

    const authors: Authors = authorsOf(ctx.raw, ctx.telegramChatId, soloOwner)
    const titles = memoryTitles(ctx.botDir)
    const topics = memoryTopics(ctx.botDir)
    const notes = topicNotes(ctx.botDir, topics)
    const system = (guidance: string): string => extractSystemPrompt(guidance, topics, notes.some(t => t.about))
    const done = new Set<DreamItem>()
    const seenBefore = state.seen ?? []
    /** Items not yet read: the rest of the plan and what the cap leaves. */
    const left = (): number => plan.fresh.length - done.size
    /** A chunk of a backfill waits for a place; a night's is skipped for good, and counted here. */
    let waits = false
    const noPlace = { owner: 0, own: 0, rest: 0 }
    /** A chunk nobody could answer ends the reading, and it is read again next time. The owner's lines from before it are checked all the same: a stranger's odd mail must not keep them out night after night. */
    const stopAt = async (i: number, error: string): Promise<DreamReadResult> => {
      const wrong = await settle()
      save('failed')
      if (savedTexts.length) await writeDayDigest()
      return finish('failed', [`chunk ${i + 1}: ${error}`, ...(wrong ? [wrong] : [])].join('; '))
    }
    for (let i = 0; i < plan.groups.length; i++) {
      const chunk = plan.groups[i]!
      const kind = plan.kinds[i]!
      const ownerChunk = kind === 'owner'
      const ownChunk = plan.ownChunks[i]!
      // No place for what this chunk could make: no model call. The owner's words are read every night, whatever waits or is held.
      const have = await listChanges(home, agent)
      if (ownerChunk ? backfill && !auto && dreamRoom(have).queued === 0 : givesWay(have, ownChunk) === null) {
        if (backfill) waits = true
        else noPlace[kind] += chunk.length
        continue
      }
      const prompt = chunkPrompt(chunk, authors, titles, rand, notes)
      let ans = await askModel(run, system, prompt.user, cfg.model)
      let parsed = ans.ok ? parseExtract(ans.text, chunk, authors, ownerChunk, topics) : null
      if (ans.ok && parsed && !parsed.nothing && parsed.recognised === 0) {
        result.costUsd += ans.costUsd ?? 0
        // One more try for an answer with no line of any shape in it; then the cursor stays and the chunk is read again next time.
        ans = await askModel(run, system, prompt.user, cfg.model)
        parsed = ans.ok ? parseExtract(ans.text, chunk, authors, ownerChunk, topics) : null
      }
      result.behind = left()
      if (!ans.ok || !parsed) return await stopAt(i, ans.ok ? 'no answer' : ans.error)
      result.costUsd += ans.costUsd ?? 0
      if (!parsed.nothing && parsed.recognised === 0) return await stopAt(i, 'the answer had no usable lines')
      result.chars += prompt.user.length
      // A line from the owner's own words waits for the check, or goes to To review when nothing saves itself; the rest is held.
      const pending: PendingLine[] = [...(state.pending ?? [])]
      const o = await filing()
      for (const l of parsed.lines) {
        const p = pendingOf(l, chunk, authors)
        if (!isTrusted(chunk, l.items, authors, ownerChunk)) tally(p, await fileLine(ctx, p, ownChunk ? OWN_DAY_OUTSIDE : 'dream', o))
        else if (!auto) tally(p, await fileLine(ctx, p, 'queue', o))
        else if (pending.some(x => noteName(x) === noteName(p))) tally(p, 'there')
        else pending.push(p)
      }
      await deps.afterSaved?.(i)
      result.chunks++
      result.kept += parsed.lines.length
      drop('refused', parsed.dropped)
      for (const it of chunk) done.add(it)
      result.behind = left()
      // A night's cursors stay where they are until it is over: who wrote in a thread is judged from what lies after them, and a
      // run that goes on must judge it as this one did. A backfill's follow it, as there is no end to how much it reads.
      const cursors = backfill ? cursorsAfter(plan.fresh, done) : {}
      save('deferred', { cursors, seen: seenAfter(seenBefore, done, { ...state.cursors, ...cursors }), pending })
    }
    if (backfill) {
      result.behind = left()
      // Everything the plan held is read. Only with nothing left behind does the marker move to the start of this run.
      caughtUp = plan.behind === 0 && !waits
    } else {
      // A night ends caught up: what it did not read is skipped for good, and said.
      caughtUp = true
      result.behind = 0
      result.gaps.push(...skippedGap(plan.skipped), ...noPlaceGap(noPlace))
      // What it read is behind the cursors now, except in a source left to an unfinished backfill.
      save('deferred', { cursors: plan.ends, seen: seenAfter(state.seen ?? [], new Set(), { ...state.cursors, ...plan.ends }) })
    }
    const wrong = await settle()
    save(wrong ? 'failed' : caughtUp ? 'ok' : 'deferred')
    await writeDayDigest()
    if (wrong) return finish('failed', wrong)
    if (waits) return finish('deferred', `the change queue is full (the dream may hold ${DREAM_LIMITS.queued} waiting and ${DREAM_LIMITS.quarantined} held): decide some first`)
    await skillStep()
    return finish('ok')
  } catch (e) {
    // A stop nobody planned is on record too: a night that saved nothing never looks like a quiet one.
    failed?.(`stopped: ${e instanceof Error ? e.message : String(e)}`)
    throw e
  } finally {
    if (!preview) rmSync(runningPath(home, agent), { force: true })
    release()
  }
}

/** The counts, as the lines the command prints. */
export function formatDreamRead(agent: string, r: DreamReadResult): string {
  if (r.outcome === 'busy') return `${agent}: ${r.note}\n`
  const gaps = r.gaps.map(g => `  not read:      ${g}`)
  if (r.outcome === 'skipped') return `${[`${agent}: nothing new to read${r.skill ? `; skill proposed: ${r.skill} (waits for review)` : ''}`, ...gaps].join('\n')}\n`
  const lines = [
    `Dream read for ${agent}: ${r.outcome === 'ok' ? 'done' : r.outcome === 'deferred' ? `DEFERRED (${r.note})` : `FAILED (${r.note})`}`,
    `  chunks read:   ${r.chunks}`,
    `  lines kept:    ${r.kept}`,
    `  saved:         ${r.accepted}`,
    `  queued:        ${r.queued}`,
    ...(r.leftForReview ? [`  left for review: ${r.leftForReview}`] : []),
    `  quarantined:   ${r.quarantined}`,
    ...(r.duplicates ? [`  already there: ${r.duplicates}`] : []),
    ...(r.dropped ? [`  dropped:       ${r.dropped} (${droppedWords(r.why)})`] : []),
    ...(r.waiting ? [`  wait for the check: ${r.waiting}`] : []),
    `  behind:        ${r.behind} items`,
    ...gaps,
    ...(r.skill ? [`  skill proposed: ${r.skill} (waits for review)`] : []),
  ]
  return `${lines.join('\n')}\n`
}
