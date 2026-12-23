// `seeyourai dream <agent> --read`: reads the day since the cursors, one chunk at a time, through the talk
// journal's tool-less model call, and puts what is worth keeping into the brain-changes queue
// (docs/design/dreaming-reads-the-day.md, slices 3 and 4). Not wired into the nightly tick yet.
//
// Order that makes a crash safe: save the chunk's proposals, THEN move its cursors. A crash in between
// re-reads one chunk, and a proposal that repeats one already there is dropped.

import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import { authorsOf, chunkPrompt, extractSystemPrompt, indexTitles, isTrusted, noteContent, noteName, parseExtract, sourceOf, topicAbout, topicsOf, type Authors, type ExtractLine, type TopicNote } from '../brain/dream-extract.ts'
import { nextDreamState, type DreamCursor, type DreamLogLine, type DreamState } from '../brain/dream-log.ts'
import { appendDreamLog, dreamDir, readDreamState, writeDreamState } from '../brain/dream-log-file.ts'
import type { DreamReadPlan } from './dream-read.ts'
import type { DreamItem } from '../brain/dream-items.ts'
import { FsMemoryStore } from '../brain/memory-store.ts'
import { acceptChange, brainHead, CHANGE_LIMITS, DREAM_LIMITS, forgetHeld, inTurn, listChanges, makeChange, newChangeId, saveChange, type ChangeRecord, type Git } from '../brain/brain-changes.ts'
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
  /** For a test: the fence name source, and a hook that runs after a chunk's proposals are saved and before its cursors move. */
  rand?: () => string
  afterSaved?: (chunk: number) => void | Promise<void>
}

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
  /** Lines the answer had that were refused (a bad item number, a PREFERENCE not from the owner alone, text the cleaner refused) or that did not fit in the dream's share of the queue. */
  dropped: number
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

/** A memory file's text: a regular file (no link) that is plain text; a binary or still encrypted one reads as empty. */
function plainText(path: string): string {
  try {
    if (!lstatSync(path).isFile()) return ''
    const text = readFileSync(path, 'utf8')
    return /[\0\uFFFD]/.test(text) ? '' : text
  } catch { return '' }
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
 * it stood. Owner chunks and other chunks are read in time order of their first item, so a cursor may not jump over an item
 * of the other kind that is still waiting (it would be lost on a stop, and read twice if the cursor went back).
 */
export function cursorsAfter(fresh: readonly DreamItem[], done: ReadonlySet<DreamItem>): Record<string, DreamCursor> {
  const out: Record<string, DreamCursor> = {}
  const stopped = new Set<string>()
  for (const it of fresh) {
    if (stopped.has(it.cursor)) continue
    if (!done.has(it)) { stopped.add(it.cursor); continue }
    out[it.cursor] = it.source === 'mail' ? { ts: it.ts, id: it.id, file: it.id } : { ts: it.ts, ...(it.id ? { id: it.id } : {}) }
  }
  return out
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

type Saved = { ok: true; /** The text of each line from the owner's own words that was saved or queued (never outside input). */ texts: string[]; queued: number; accepted: number; leftForReview: number; quarantined: number; duplicates: number; dropped: number } | { ok: false; error: string }

/** Records for one chunk's kept lines. Queued for lines of an owner-only chunk, quarantined for everything else: `dream-own` when the whole chunk is the agent's own day, `dream` when anyone else is in it. A line with no room is dropped and counted. */
async function saveLines(ctx: BotContext, lines: readonly ExtractLine[], items: readonly DreamItem[], authors: Authors, ownerChunk: boolean, ownChunk: boolean, o: { now: number; git?: Git; auto?: boolean; autoLeft?: number }): Promise<Saved> {
  const home = ctx.seeyouraiHome
  const base = await brainHead(ctx.botDir, o.git)
  let queued = 0
  let accepted = 0
  let leftForReview = 0
  let held = 0
  let duplicates = 0
  let dropped = 0
  const texts: string[] = []
  const mine = new Set<string>()
  // Each line in a turn of its own, with the queue read again in it: the owner may be deciding, and waits for one line at most.
  for (const l of lines) {
    const failed = await inTurn(home, ctx.botName, async (): Promise<string | null> => {
      const name = noteName(l)
      const have = await listChanges(home, ctx.botName)
      if (have.some(r => r.name === name)) { duplicates++; return null }
      const trusted = isTrusted(items, l.items, authors, ownerChunk)
      const gone = trusted ? (dreamRoom(have).queued > 0 ? [] : null) : givesWay(have, ownChunk, mine)
      if (!gone) { dropped++; return null }
      const made = makeChange({
        id: newChangeId(), agent: ctx.botName, kind: 'note', name, op: 'add', content: noteContent(l),
        job: { id: 'dream', worker: LOCAL_WORKER, ...(base ? { brainBase: base } : {}), ...(trusted ? {} : { outside: ownChunk ? OWN_DAY_OUTSIDE : 'dream' }) }, now: o.now,
      })
      const rec: ChangeRecord = { ...made, source: sourceOf(items, l.items) }
      if (!trusted) {
        const q = await quarantineChange(rec, { home })
        if (!q.ok) return q.error
        for (const r of gone) await forgetHeld(home, r)
        mine.add(rec.id)
        held++
        return null
      }
      await saveChange(home, rec)
      texts.push(l.text)
      queued++
      // A line from the owner's own words is kept on its own (BOT_LEARN_AUTO); one that cannot be (exists, stale, secret) waits in To review.
      if (o.auto && accepted < (o.autoLeft ?? Infinity)) {
        const a = await acceptChange(rec, { home, agentDir: ctx.botDir, now: () => o.now, ...(o.git ? { git: o.git } : {}) })
        if (a.ok) { await saveChange(home, { ...a.rec, auto: true }); queued--; accepted++ } else { leftForReview++; if (a.rec.state !== 'queued') await saveChange(home, rec) }
      }
      return null
    })
    if (failed !== null) return { ok: false, error: failed }
  }
  return { ok: true, texts, queued, accepted, leftForReview, quarantined: held, duplicates, dropped }
}

/** Reads the day now: plan, then each chunk through the model, save, move the cursors. One run at a time per agent. */
export async function dreamRead(ctx: BotContext, log: Logger, deps: DreamReadDeps, opts: { backfill?: boolean } = {}): Promise<DreamReadResult> {
  const home = ctx.seeyouraiHome
  const agent = ctx.botName
  const now = deps.now ?? Date.now
  const empty: DreamReadResult = { outcome: 'ok', chunks: 0, kept: 0, queued: 0, accepted: 0, leftForReview: 0, quarantined: 0, duplicates: 0, dropped: 0, behind: 0, chars: 0, costUsd: 0 }
  mkdirSync(dreamDir(home, agent), { recursive: true, mode: 0o700 })
  const release = tryMachineLock(lockPath(home, agent))
  if (!release) {
    let since = ''
    try { since = hhmm(Number(readFileSync(runningPath(home, agent), 'utf8'))) } catch { /* unknown */ }
    return { ...empty, outcome: 'busy', note: `already dreaming${since ? ` since ${since}` : ''}` }
  }
  const startedAt = now()
  try {
    writeFileSync(runningPath(home, agent), String(startedAt), { mode: 0o600 })
    const prev = readDreamState(home, agent)
    // Read once, so the plan and the trust check agree even if a person is added mid-run.
    const soloOwner = await soloOwnerOf(home)
    const plan: DreamReadPlan = await gatherDreamPlan(ctx, startedAt, { backfill: opts.backfill, soloOwner })
    const result: DreamReadResult = { ...empty, since: plan.since ?? undefined, behind: plan.behind }
    // The session windows of work tonight, kept as short lines so the skill step can see work repeat across days
    // (brain/work-clusters.ts). A window seen before is not added twice; a failure only logs.
    try { recordSessionWork(home, agent, plan.fresh, startedAt) } catch (e) { await log(`dream work log for ${agent}: ${e instanceof Error ? e.message : String(e)}`) }
    const finish = (outcome: DreamReadResult['outcome'], note?: string): DreamReadResult => {
      const r = { ...result, outcome, ...(note ? { note } : {}) }
      const line: DreamLogLine = {
        startedAt: new Date(startedAt).toISOString(), finishedAt: new Date(now()).toISOString(), outcome: outcome === 'failed' ? 'failed' : outcome === 'deferred' ? 'deferred' : 'ok',
        counts: plan.counts, ...(plan.gaps.length ? { gaps: plan.gaps } : {}),
        read: { chunks: r.chunks, chars: r.chars, kept: r.kept, queued: r.queued, ...(r.accepted ? { accepted: r.accepted } : {}), ...(r.leftForReview ? { leftForReview: r.leftForReview } : {}), quarantined: r.quarantined, ...(r.dropped ? { dropped: r.dropped } : {}), behind: r.behind, ...(r.costUsd ? { costUsd: Number(r.costUsd.toFixed(4)) } : {}), ms: now() - startedAt, ...(note ? { note } : {}), ...(r.skill ? { skill: r.skill } : {}) },
      }
      appendDreamLog(home, agent, line)
      return r
    }
    const cfg = parseJournalConfig(ctx.raw)
    const run: Run = { ctx, cfg, log, deps: { ask: deps.ask, freeMemory: deps.freeMemory }, store: new FsMemoryStore(b => (b === agent ? ctx.botDir : undefined)), now, state: { v: 1, threads: {}, wrote: false } }
    // Experience becomes skills (brain-care/dream-skills.ts): at most one skill proposal a night, from the memory as it is, so it runs on a quiet day too. A failure only logs.
    const skillStep = async (): Promise<void> => {
      try {
        const s = await proposeSkillStep(ctx, run, { now: now(), model: cfg.model, ...(deps.git ? { git: deps.git } : {}), ...(deps.rand ? { rand: deps.rand } : {}) })
        result.costUsd += s.costUsd
        if (s.proposed) result.skill = s.proposed
      } catch (e) { await log(`dream skill step for ${agent}: ${e instanceof Error ? e.message : String(e)}`) }
    }
    if (plan.skip) { await skillStep(); return finish('skipped', 'nothing new') }

    const authors: Authors = authorsOf(ctx.raw, ctx.telegramChatId, soloOwner)
    const titles = memoryTitles(ctx.botDir)
    const topics = memoryTopics(ctx.botDir)
    const notes = topicNotes(ctx.botDir, topics)
    const system = (guidance: string): string => extractSystemPrompt(guidance, topics, notes.some(t => t.about))
    const rand = deps.rand ?? (() => randomBytes(12).toString('hex'))
    // The marker stays where it was until every chunk is read: a source with no cursor yet must not be skipped by a half-done run.
    const marker = prev?.readUpTo ?? new Date(0).toISOString()
    let state: DreamState = prev ?? nextDreamState(null, { startedAt: 0, outcome: 'deferred' })
    const save = (cursors: Record<string, DreamCursor>, done: boolean, outcome: 'ok' | 'failed' | 'deferred') => {
      const next = nextDreamState(state, { startedAt, finishedAt: now(), outcome, cursors })
      state = done ? next : { ...next, readUpTo: marker }
      writeDreamState(home, agent, state)
    }
    const done = new Set<DreamItem>()
    /** Items not yet read: the rest of the plan and what the cap leaves. */
    const left = (): number => plan.fresh.length - done.size
    /** Sources with a chunk that waits for room: their later chunks wait too, so no cursor has to jump over it. (In a thread the owner shares with others, an owner chunk read before it may be read again: its lines have the same names, so nothing is saved twice.) */
    const waiting = new Set<string>()
    const savedTexts: string[] = []
    // The day's message to the owner: one more call, only when a line was saved or queued. A failure only logs.
    // A second run the same day merges its lines with the day's earlier ones, so the message covers the whole day.
    const writeDayDigest = async (): Promise<void> => {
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
    for (let i = 0; i < plan.groups.length; i++) {
      const chunk = plan.groups[i]!
      const ownerChunk = plan.ownerChunks[i] ?? false
      const ownChunk = plan.ownChunks[i] ?? false
      // No room in the queue for what this chunk could make: no model call, and it waits for the next run. The other chunks are still read.
      const have = await listChanges(home, agent)
      const room = ownerChunk ? dreamRoom(have).queued > 0 : givesWay(have, ownChunk) !== null
      if (!room || chunk.some(it => waiting.has(it.cursor))) {
        for (const it of chunk) waiting.add(it.cursor)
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
      if (!ans.ok || !parsed) {
        save({}, false, 'failed')
        return finish('failed', `chunk ${i + 1}: ${ans.ok ? 'no answer' : ans.error}`)
      }
      result.costUsd += ans.costUsd ?? 0
      if (!parsed.nothing && parsed.recognised === 0) {
        save({}, false, 'failed')
        return finish('failed', `chunk ${i + 1}: the answer had no usable lines`)
      }
      result.chars += prompt.user.length
      const saved = await saveLines(ctx, parsed.lines, chunk, authors, ownerChunk, ownChunk, { now: now(), git: deps.git, auto: learnAutoOf(ctx.raw), autoLeft: DREAM_LIMITS.queued - result.accepted })
      if (!saved.ok) { save({}, false, 'failed'); return finish('failed', `chunk ${i + 1}: ${saved.error}`) }
      await deps.afterSaved?.(i)
      result.chunks++
      savedTexts.push(...saved.texts)
      result.kept += parsed.lines.length
      result.queued += saved.queued
      result.accepted += saved.accepted
      result.leftForReview += saved.leftForReview
      result.quarantined += saved.quarantined
      result.duplicates += saved.duplicates
      result.dropped += saved.dropped + parsed.dropped
      for (const it of chunk) done.add(it)
      result.behind = left()
      save(cursorsAfter(plan.fresh, done), false, 'deferred')
    }
    if (waiting.size) {
      result.behind = left()
      save({}, false, 'deferred')
      await writeDayDigest()
      return finish('deferred', `the change queue is full (the dream may hold ${DREAM_LIMITS.queued} waiting and ${DREAM_LIMITS.quarantined} held): decide some first`)
    }
    // Everything the plan held is read. Only with nothing left behind does the marker move to the start of this run.
    if (plan.behind === 0) save({}, true, 'ok')
    else save({}, false, 'deferred')
    await writeDayDigest()
    await skillStep()
    return finish('ok')
  } finally {
    rmSync(runningPath(home, agent), { force: true })
    release()
  }
}

/** The counts, as the lines the command prints. */
export function formatDreamRead(agent: string, r: DreamReadResult): string {
  if (r.outcome === 'busy') return `${agent}: ${r.note}\n`
  if (r.outcome === 'skipped') return `${agent}: nothing new to read${r.skill ? `; skill proposed: ${r.skill} (waits for review)` : ''}\n`
  const lines = [
    `Dream read for ${agent}: ${r.outcome === 'ok' ? 'done' : r.outcome === 'deferred' ? `DEFERRED (${r.note})` : `FAILED (${r.note})`}`,
    `  chunks read:   ${r.chunks}`,
    `  lines kept:    ${r.kept}`,
    `  saved:         ${r.accepted}`,
    `  queued:        ${r.queued}`,
    ...(r.leftForReview ? [`  left for review: ${r.leftForReview}`] : []),
    `  quarantined:   ${r.quarantined}`,
    ...(r.duplicates ? [`  already there: ${r.duplicates}`] : []),
    ...(r.dropped ? [`  dropped:       ${r.dropped}`] : []),
    `  behind:        ${r.behind} items`,
    ...(r.skill ? [`  skill proposed: ${r.skill} (waits for review)`] : []),
  ]
  return `${lines.join('\n')}\n`
}
