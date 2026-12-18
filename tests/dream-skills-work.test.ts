// Skills from repeated work: when an agent does the same kind of task the same way on three or more separate days (its
// job briefs, its session work), the dream proposes a skill made from those examples; notes stay a second signal.
// Temp homes, invented agents, briefs and notes, a fake model: no real call.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { areaOf, briefTitle, dayList, findWorkClusters, jobUnits, pathWords, pickWorkCluster, readWorkLog, recordSessionWork, relatedNotes, sessionPaths, sessionUnits, workLogPath, type WorkUnit } from '../src/lib/bot/work-clusters.ts'
import { DREAM_SKILL_TRIGGER, NOT_A_SKILL, parseSkillAnswer, proposeSkillStep, readSkillLedger } from '../src/commands/dream-skills.ts'
import { declineChange, listChanges } from '../src/lib/jobs/brain-changes.ts'
import { dropChange } from '../src/lib/jobs/quarantine.ts'
import { reviewRows } from '../src/lib/jobs/learning-review.ts'
import { learningEvents } from '../src/commands/activity-learning.ts'
import { fromLabel, learnedFrom } from '../src/ui/learning-words.ts'
import { parseJournalConfig } from '../src/lib/talk/talk-journal.ts'
import type { DreamItem } from '../src/lib/bot/dream-read.ts'
import type { MemNote } from '../src/lib/bot/skill-clusters.ts'
import type { Run } from '../src/commands/journal-run.ts'
import type { OneshotRequest, OneshotResult } from '../src/lib/claude/claude-oneshot.ts'
import { mkdtempSync } from './tmp'

const DAY = 24 * 3600_000
// Noon UTC: the same calendar day in every time zone a test machine is likely to be in.
const D1 = Date.parse('2026-12-03T12:00:00Z')
const at = (day: number, hour = 0) => D1 + day * DAY + hour * 3600_000
const NOW = at(12, 15)

let seq = 0
const job = (o: { prompt: string; at: number; agent?: string; startedBy?: string; paths?: string[]; result?: string }) => ({
  id: `j-${(++seq).toString(16).padStart(10, '0')}`, worker: 'this-computer', prompt: o.prompt, status: 'done', createdAt: o.at, endedAt: o.at + 3600_000,
  agent: o.agent ?? 'helperbot', ...(o.startedBy ? { startedBy: o.startedBy } : {}), result: o.result ?? 'Done: built and tested.',
  ...(o.paths ? { diffStat: { files: o.paths.length, insertions: 10, deletions: 2, top: o.paths.map(path => ({ path, add: 5, del: 1 })) } } : {}),
})

/** A game the agent keeps building levels for, on four separate days. */
const GAME_JOBS = [
  job({ prompt: 'Task DEMO-11: Space game: build level 2 with asteroid waves\n\nDescription:\nAdd the level file, tune the waves, run the level test.', at: at(0), paths: ['games/space/levels/level-2.ts', 'games/space/levels/waves.ts'] }),
  job({ prompt: 'Task DEMO-15: Space game: build level 3 with a boss fight\n\nDescription:\nAdd the level file and the boss, run the level test.', at: at(3), paths: ['games/space/levels/level-3.ts'] }),
  job({ prompt: 'Space game: build level 4, a timed escape\n\nAdd the level file and a timer; run the level test and record a clip.', at: at(6), paths: ['games/space/levels/level-4.ts'] }),
  job({ prompt: 'Task DEMO-21: Space game: build level 5 in a nebula\n\nDescription:\nAdd the level file, fog shader, run the level test.', at: at(9), paths: ['games/space/levels/level-5.ts', 'games/space/shaders/fog.ts'] }),
]
/** One-off tasks on separate days: nothing repeats. */
const ONE_OFFS = [
  job({ prompt: 'Fix the login button colour on the settings page', at: at(1) }),
  job({ prompt: 'Write the release notes for the spring update', at: at(4) }),
  job({ prompt: 'Rename the backup folder in the installer', at: at(7) }),
  job({ prompt: 'Answer the question about mail retries', at: at(8) }),
]

const unitsOf = (jobs: ReturnType<typeof job>[]): WorkUnit[] => {
  const home = mkdtempSync('work-units-')
  const dir = join(home, 'jobs')
  mkdirSync(dir)
  for (const j of jobs) writeFileSync(join(dir, `${j.id}.json`), JSON.stringify(j))
  return jobUnits(dir, 'helperbot')
}

describe('reading repeated work', () => {
  test('a brief\'s title loses its card id; a folder is its last two parts; general path words are dropped', () => {
    expect(briefTitle('Task DEMO-11: Space game: build level 2\n\nmore')).toBe('Space game: build level 2')
    expect(briefTitle('\n# Draw the logo\nbody')).toBe('Draw the logo')
    expect(areaOf('src/games/space/levels/one.ts')).toBe('space/levels')
    expect(areaOf('one.ts')).toBeNull()
    expect(pathWords(['src/games/space/levels/level-2.ts'])).toEqual(expect.arrayContaining(['space', 'level']))
    expect(pathWords(['src/lib/index.ts'])).toEqual([])
  })

  test('jobs: only the agent\'s own (sent, or carrying its brain), with their title, brief words, folders and result', () => {
    const u = unitsOf([...GAME_JOBS, job({ prompt: 'Space game level for someone else', at: at(2), agent: 'otherbot' }), job({ prompt: 'Space game: sent for helperbot', at: at(2), agent: 'otherbot', startedBy: 'helperbot' })])
    expect(u).toHaveLength(5)
    expect(u[0]).toMatchObject({ source: 'job', title: 'Space game: build level 2 with asteroid waves', areas: ['space/levels'] })
    expect(u[0]!.terms).toEqual(expect.arrayContaining(['space', 'game', 'level']))
    expect(u[0]!.text).toContain('What it reported: Done: built and tested.')
    expect(u.map(x => x.title)).not.toContain('Space game level for someone else')
  })

  test('session windows: the files a window worked on become a unit; a window seen before is not logged twice', () => {
    const home = mkdtempSync('work-log-')
    const items: DreamItem[] = [
      { source: 'session', cursor: 'session', ts: new Date(at(1)).toISOString(), id: 's1:2026-12-04T10:00:00.000Z:00', who: 'session', text: 'Read: games/space/levels/level-1.ts [ok] · Edit: games/space/levels/level-1.ts [ok] · Bash: bun test tests/space-level.test.ts [ok]' },
      { source: 'session', cursor: 'session', ts: new Date(at(1)).toISOString(), id: 's1:2026-12-04T10:00:00.000Z:01', who: 'session', text: 'Bash: git status [ok]' },
      { source: 'mail', cursor: 'mail', ts: new Date(at(1)).toISOString(), id: 'm1', text: 'hello' },
      { source: 'session', cursor: 'session', ts: new Date(at(1)).toISOString(), id: 's2:2026-12-04T13:00:00.000Z:00', who: 'session', text: 'Bash: git log [ok]' },
    ]
    expect(sessionPaths(items[0]!.text)).toEqual(['games/space/levels/level-1.ts', 'tests/space-level.test.ts'])
    const s = sessionUnits(items)
    expect(s).toHaveLength(1) // the window with no file is not work to learn from
    expect(s[0]).toMatchObject({ id: 'session:s1:2026-12-04T10:00:00.000Z', source: 'session', areas: ['space/levels'] })
    expect(recordSessionWork(home, 'helperbot', items, NOW)).toBe(1)
    expect(recordSessionWork(home, 'helperbot', items, NOW)).toBe(0)
    expect(readWorkLog(home, 'helperbot')).toHaveLength(1)
    expect(readFileSync(workLogPath(home, 'helperbot'), 'utf8').trim().split('\n')).toHaveLength(1)
  })
})

describe('finding repeated work', () => {
  test('the same kind of task on four separate days is one cluster, with its days', () => {
    const c = findWorkClusters(unitsOf([...GAME_JOBS, ...ONE_OFFS]))
    expect(c[0]).toMatchObject({ days: ['2026-12-03', '2026-12-06', '2026-12-09', '2026-12-12'] })
    expect(c[0]!.units).toHaveLength(4)
    expect(['space', 'game', 'level']).toContain(c[0]!.term)
    expect(c.some(x => x.units.some(u => u.title.includes('release notes')))).toBe(false)
    expect(dayList(c[0]!.days)).toBe('12-03, 12-06, 12-09 and 12-12')
  })

  test('one-off tasks on many days are not repeated work', () => {
    expect(findWorkClusters(unitsOf(ONE_OFFS))).toEqual([])
  })

  test('the same task three times on ONE day is not a habit', () => {
    const sameDay = GAME_JOBS.slice(0, 3).map((j, i) => ({ ...j, id: `${j.id}a`, createdAt: at(2, i) }))
    expect(findWorkClusters(unitsOf(sameDay))).toEqual([])
  })

  test('two days are not enough; a third day makes it repeated work', () => {
    expect(findWorkClusters(unitsOf([GAME_JOBS[0]!, GAME_JOBS[1]!, { ...GAME_JOBS[2]!, createdAt: at(3, 2) }]))).toEqual([])
    expect(findWorkClusters(unitsOf(GAME_JOBS.slice(0, 3)))).toHaveLength(1)
  })

  test('a shared word alone is not enough: the tasks must also be tied (another word, a brief word or a folder)', () => {
    const loose = [
      job({ prompt: 'Space heater spec review', at: at(0) }),
      job({ prompt: 'Free disk space on the box', at: at(3) }),
      job({ prompt: 'Space out the menu items', at: at(6) }),
    ]
    expect(findWorkClusters(unitsOf(loose))).toEqual([])
  })

  test('session windows on separate days count, alone or with jobs', () => {
    const win = (day: number, file: string): WorkUnit => ({ id: `session:s${day}`, source: 'session', at: at(day), title: '', terms: pathWords([file]), extra: [], areas: [areaOf(file)!], text: `Edit: ${file} [ok]` })
    const c = findWorkClusters([win(0, 'games/space/levels/level-1.ts'), win(2, 'games/space/levels/level-6.ts'), win(5, 'games/space/levels/level-7.ts')])
    expect(c[0]!.days).toHaveLength(3)
    expect(c[0]!.units.every(u => u.source === 'session')).toBe(true)
  })

  test('a skill that already covers it, or a cluster proposed before, is skipped', () => {
    const u = unitsOf(GAME_JOBS)
    expect(pickWorkCluster(u, [], [])).not.toBeNull()
    expect(pickWorkCluster(u, [{ name: 'building-game-levels', description: 'Use when building a space game level' }], [])).toBeNull()
    const c = pickWorkCluster(u, [], [])!
    expect(pickWorkCluster(u, [], [{ term: c.term, slugs: [] }])).toBeNull()
    expect(pickWorkCluster(u, [], [{ term: 'other', slugs: c.units.map(x => x.id) }])).toBeNull()
  })

  test('related notes: craft notes that share its word, the best match first', () => {
    const n = (slug: string, title: string, o: Partial<MemNote> = {}): MemNote => ({ slug, title, description: title, type: 'feedback', topic: null, links: [], text: title, ...o })
    const notes = [n('level-test-first', 'Run the level test before showing a level'), n('owner-likes-space', 'The owner likes space levels', { type: 'user' }), n('mail-hourly', 'Mail is read hourly')]
    expect(relatedNotes({ term: 'level', label: ['level', 'space'] }, notes).map(x => x.slug)).toEqual(['level-test-first'])
  })
})

type Ask = (req: OneshotRequest) => Promise<OneshotResult>
const WORK_ANSWER = 'NAME: building-game-levels\nDESCRIPTION: Use when building a new level for a game\n---\nBuild one level the way it worked before.\n1. Add the level file [2026-12-03]\n2. Run the level test before showing it [2026-12-06] [[level-test-first]]'
const NOTES_ANSWER = 'NAME: drawing-logos\nDESCRIPTION: Use when drawing a logo\n---\n1. Flat shapes [[logo-flat-shapes]]'
const LOGO_NOTES: [string, string][] = [
  ['logo-flat-shapes', 'A logo mark is flat vector shapes, no gradients'],
  ['logo-small-sizes', 'Look at every logo mark at 16 and 32 pixels'],
  ['logo-one-idea', 'A logo mark carries one idea'],
]

function setup(o: { jobs?: ReturnType<typeof job>[]; notes?: [string, string][]; skills?: { name: string; description: string }[] } = {}) {
  const home = mkdtempSync('dream-skills-work-')
  const botDir = join(home, 'checkouts', 'helperbot')
  mkdirSync(join(botDir, 'memory'), { recursive: true })
  mkdirSync(join(home, 'jobs'))
  for (const j of o.jobs ?? GAME_JOBS) writeFileSync(join(home, 'jobs', `${j.id}.json`), JSON.stringify(j))
  for (const [slug, d] of o.notes ?? [['level-test-first', 'Run the level test before showing a level'], ...LOGO_NOTES]) writeFileSync(join(botDir, 'memory', `${slug}.md`), `---\nname: ${d}\ndescription: ${d}\nmetadata:\n  type: feedback\n---\n\n${d}\n`)
  for (const s of o.skills ?? []) {
    mkdirSync(join(botDir, '.agents', 'skills', s.name), { recursive: true })
    writeFileSync(join(botDir, '.agents', 'skills', s.name, 'SKILL.md'), `---\nname: ${s.name}\ndescription: ${s.description}\n---\n\nsteps\n`)
  }
  const ctx = { seeyouraiHome: home, botName: 'helperbot', botDir, raw: { TELEGRAM_CHAT_ID: '1', BOT_LEARN_AUTO: 'off', LEARN_OWN_WORK_AUTO: 'off' }, botMailDir: join(home, 'mail') } as any
  return { home, botDir, ctx }
}
const fake = (answer: string) => {
  const calls: OneshotRequest[] = []
  const ask: Ask = async req => { calls.push(req); return { ok: true, text: answer, costUsd: 0.002, ms: 5 } }
  return { ask, calls }
}
const runOf = (ctx: any, ask: Ask): Run => ({ ctx, cfg: parseJournalConfig({}), log: (async () => {}) as any, deps: { ask, freeMemory: async () => 90 }, store: {} as any, now: () => NOW, state: { v: 1, threads: {}, wrote: false } } as Run)
const step = (ctx: any, ask: Ask, now = NOW) => proposeSkillStep(ctx, runOf(ctx, ask), { now, model: 'test-model', rand: () => 'f3nce' })

describe('the dream proposes a skill from repeated work', () => {
  test('repeated work is proposed, with "you did this N times" and its days; the examples and related notes are shown to the model', async () => {
    const { home, ctx } = setup()
    const f = fake(WORK_ANSWER)
    const r = await step(ctx, f.ask)
    expect(r).toMatchObject({ proposed: 'building-game-levels', from: 'work' })
    expect(f.calls).toHaveLength(1)
    const user = f.calls[0]!.user
    expect(user).toContain('<work-f3nce>')
    expect(user).toContain('### [2026-12-03] a job it sent: Space game: build level 2 with asteroid waves')
    expect(user).toContain('4 times, on 4 separate days')
    expect(user).toContain('### [[level-test-first]] (its note)')
    expect(user).not.toContain('logo-flat-shapes')
    expect(user).not.toContain('DEMO-11')
    expect(f.calls[0]!.system).toContain('the same kind of task')
    const [rec] = await listChanges(home, 'helperbot')
    // Its notes went into the prompt beside the work: their origin cannot be told, so it is held.
    expect(rec).toMatchObject({ kind: 'skill', name: 'building-game-levels', state: 'quarantined', trigger: DREAM_SKILL_TRIGGER, source: 'dream:work' })
    expect(rec!.why).toStartWith('you did this 4 times: 12-03, 12-06, 12-09 and 12-12')
    expect(rec!.why).toContain('[[level-test-first]]')
    expect(rec!.content).toContain('Distilled from my work on 2026-12-03, 2026-12-06, 2026-12-09, 2026-12-12, and my notes [[level-test-first]].')
    expect(readSkillLedger(home, 'helperbot')).toMatchObject([{ outcome: 'proposed', from: 'work', change: rec!.id }])
  })

  test('when both signals point at work, the repeated work wins; the notes cluster waits for another night', async () => {
    const { home, ctx } = setup()
    await step(ctx, fake(WORK_ANSWER).ask)
    const [rec] = await listChanges(home, 'helperbot')
    expect((await dropChange(rec!, { home, now: NOW + 1000 })).ok).toBe(true)
    // Dropped: the work is not proposed again, and the notes cluster comes next.
    const later = fake(NOTES_ANSWER)
    expect(await step(ctx, later.ask, NOW + DAY)).toMatchObject({ proposed: 'drawing-logos', from: 'notes' })
    expect(later.calls[0]!.user).toContain('<notes-f3nce>')
    const recs = await listChanges(home, 'helperbot')
    expect(recs.find(r => r.name === 'drawing-logos')).toMatchObject({ source: 'dream:memory' })
  })

  test('a declined repeated-work skill is never proposed again', async () => {
    const { home, ctx } = setup({ notes: [] })
    await step(ctx, fake(WORK_ANSWER).ask)
    const [rec] = await listChanges(home, 'helperbot')
    await declineChange(home, rec!, 'no', NOW + 1000)
    const later = fake(WORK_ANSWER)
    expect(await step(ctx, later.ask, NOW + 2 * DAY)).toMatchObject({ note: 'no new craft topic in memory or repeated work' })
    expect(later.calls).toHaveLength(0)
  })

  test('one-off tasks propose nothing (and with no notes on one craft, no model is called)', async () => {
    const { home, ctx } = setup({ jobs: ONE_OFFS, notes: [] })
    const f = fake(WORK_ANSWER)
    expect(await step(ctx, f.ask)).toMatchObject({ note: 'no new craft topic in memory or repeated work' })
    expect(f.calls).toHaveLength(0)
    expect(await listChanges(home, 'helperbot')).toEqual([])
  })

  test('a skill that already covers the repeated work: skipped, and the notes are next', async () => {
    const { ctx } = setup({ skills: [{ name: 'building-game-levels', description: 'Use when building a space game level' }] })
    const f = fake(NOTES_ANSWER)
    expect(await step(ctx, f.ask)).toMatchObject({ proposed: 'drawing-logos', from: 'notes' })
    expect(f.calls[0]!.user).not.toContain('Space game')
  })

  test('the model says it is not one craft: not asked about again', async () => {
    const { home, ctx } = setup({ notes: [] })
    expect(await step(ctx, fake(NOT_A_SKILL).ask)).toMatchObject({ note: 'the model said the notes are not one craft' })
    expect(readSkillLedger(home, 'helperbot')).toMatchObject([{ outcome: 'not-a-skill', from: 'work' }])
    const later = fake(WORK_ANSWER)
    await step(ctx, later.ask, NOW + DAY)
    expect(later.calls).toHaveLength(0)
  })

  test('the parser closes a repeated-work skill with its days', () => {
    const a = parseSkillAnswer(WORK_ANSWER, { slugs: [], days: ['2026-12-03', '2026-12-06'] }, new Set())
    expect(a.ok && a.body.endsWith('Distilled from my work on 2026-12-03, 2026-12-06.')).toBe(true)
  })

  test('the feed says it waits, with its title; where it came from says repeated work', async () => {
    const { home, ctx } = setup({ notes: [] })
    await step(ctx, fake(WORK_ANSWER).ask)
    const recs = await listChanges(home, 'helperbot')
    const [row] = reviewRows(recs, true)
    expect(fromLabel(row!)).toBe('dreaming, from work your agent kept repeating')
    expect(learnedFrom({ from: 'dream-skill', source: 'dream:work' })).toBe('A skill made from work I kept repeating, you accepted it')
    const ev = (await learningEvents(home, 'helperbot')).find(e => e.change === 'proposed')
    expect(ev?.text).toBe('Waiting on you · New skill: building game levels')
  })
})
