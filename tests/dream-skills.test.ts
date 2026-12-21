// Experience becomes skills: the dream finds three or more memory notes on one craft and proposes a skill through the
// change queue, once a night, never twice for the same notes, never when a skill already covers them, never on disk.
// Temp homes, invented agents and notes, a fake model: no real call.

import { tmpdir } from 'node:os'
import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { briefCounts, coveringSkill, findClusters, pickCluster, readMemoryNotes, readOwnSkills, stem, termsOf, type MemNote } from '../src/brain/skill-clusters.ts'
import { DREAM_SKILL_TRIGGER, NOT_A_SKILL, parseSkillAnswer, proposeSkillStep, readSkillLedger } from '../src/brain-care/dream-skills.ts'
import { dreamRead, formatDreamRead } from '../src/brain-care/dream-extract.ts'
import { acceptChange, changesDir, declineChange, listChanges } from '../src/brain/brain-changes.ts'
import { reviewRows, textOf } from '../src/brain/learning-review.ts'
import { learningEvents } from '../src/brain-care/learning-feed.ts'
import { fromLabel } from '../src/ui/learning-words.ts'
import { parseJournalConfig } from '../src/journal/notes.ts'
import type { Run } from '../src/journal/run.ts'
import type { OneshotRequest, OneshotResult } from '../src/lib/claude/claude-oneshot.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.parse('2026-12-15T03:17:00Z')
const DAY = 24 * 3600_000

const note = (slug: string, title: string, description: string, o: Partial<MemNote> = {}): MemNote =>
  ({ slug, title, description, type: 'feedback', topic: null, links: [], text: `---\nname: ${title}\ndescription: ${description}\n---\n\n${description}\n`, ...o })

const LOGO_NOTES = [
  note('logo-flat-shapes', 'Logos use flat shapes', 'A logo mark is flat vector shapes, no gradients or shadows'),
  note('logo-small-sizes', 'Check a logo at small sizes', 'Look at every logo mark at 16 and 32 pixels before showing it'),
  note('logo-one-idea', 'One idea per logo', 'A logo mark carries one idea; three amateur drafts are worse than one good one'),
]
const OTHER_NOTES = [
  note('release-friday', 'Releases go out on Friday', 'The weekly release is cut on Friday morning'),
  note('owner-timezone', 'Owner time zone', 'The owner lives in an eastern time zone', { type: 'user' }),
  note('mail-check', 'Mail is checked hourly', 'Mail is read once an hour by the tick'),
]

describe('finding a craft cluster', () => {
  test('words are cut to one form, and general words are dropped', () => {
    expect(stem('logos')).toBe('logo')
    expect(stem('drawing')).toBe('draw')
    expect(stem('stories')).toBe('story')
    expect([...termsOf('Always check the logos, agent')]).toEqual(['check', 'logo'])
  })

  test('three notes that share a word and a second tie are one cluster; unrelated notes are not in it', () => {
    const c = findClusters([...LOGO_NOTES, ...OTHER_NOTES])
    expect(c[0]).toMatchObject({ term: 'logo' })
    expect(c[0]!.slugs.sort()).toEqual(LOGO_NOTES.map(n => n.slug).sort())
    expect(c[0]!.label).toContain('mark')
  })

  test('two notes are not a cluster', () => {
    expect(findClusters([...LOGO_NOTES.slice(0, 2), ...OTHER_NOTES])).toEqual([])
  })

  test('a shared word alone is not enough: the notes must also be tied (another word, a link, or one topic index)', () => {
    const loose = [
      note('pixel-budget', 'Pixel budget', 'Images stay under one pixel budget'),
      note('pixel-font', 'Pixel font for games', 'Games use a pixel font'),
      note('pixel-phone', 'Phone screens', 'Phone pixel density is high'),
    ]
    expect(findClusters(loose)).toEqual([])
    const linked = loose.map((n, i) => ({ ...n, links: [loose[(i + 1) % 3]!.slug] }))
    expect(findClusters(linked)[0]).toMatchObject({ term: 'pixel' })
    const indexed = loose.map(n => ({ ...n, topic: 'graphics' }))
    expect(findClusters(indexed)[0]).toMatchObject({ term: 'pixel' })
  })

  test('notes about who the owner is are never a craft', () => {
    expect(findClusters(LOGO_NOTES.map(n => ({ ...n, type: 'user' })))).toEqual([])
  })

  test('notes about the state of a project (type project, or a decision- or vision- name) are not a craft', () => {
    expect(findClusters(LOGO_NOTES.map(n => ({ ...n, type: 'project' })))).toEqual([])
    expect(findClusters(LOGO_NOTES.map(n => ({ ...n, slug: `decision-${n.slug}` })))).toEqual([])
    expect(findClusters(LOGO_NOTES.map((n, i) => (i === 0 ? { ...n, slug: `vision-${n.slug}` } : n)))).toEqual([])
  })

  test('a word in more than one note in ten is too general to be a topic, once there are 30 notes', () => {
    const filler = Array.from({ length: 30 }, (_, i) => note(`demo-host-fact-${i}`, `Demo host fact ${i}`, `Widget ${i} detail`))
    const common = filler.map((n, i) => (i < 4 ? { ...n, description: `${n.description} logo mark` } : n))
    // "logo" is now in 7 of 33 notes (over 10%): the logo notes alone are no longer a topic of their own.
    expect(findClusters([...LOGO_NOTES, ...common]).some(c => c.term === 'logo')).toBe(false)
    expect(findClusters([...LOGO_NOTES, ...filler]).some(c => c.term === 'logo')).toBe(true)
  })

  test('two notes that keep being pasted into job briefs are enough', () => {
    const two = LOGO_NOTES.slice(0, 2)
    expect(findClusters(two)).toEqual([])
    const c = findClusters(two, { 'logo-flat-shapes': 2, 'logo-small-sizes': 3 })
    expect(c[0]).toMatchObject({ term: 'logo', briefs: 5 })
  })

  test('brief counts: only the agent\'s own jobs, once per brief', () => {
    const home = mkdtempSync('dream-skills-briefs-')
    const jobs = join(home, 'jobs')
    mkdirSync(jobs)
    writeFileSync(join(jobs, 'j-0000000001.json'), JSON.stringify({ agent: 'helperbot', prompt: 'Draw it. Follow [[logo-flat-shapes]] and logo-flat-shapes again.' }))
    writeFileSync(join(jobs, 'j-0000000002.json'), JSON.stringify({ startedBy: 'helperbot', agent: 'otherbot', prompt: 'see logo-flat-shapes' }))
    writeFileSync(join(jobs, 'j-0000000003.json'), JSON.stringify({ agent: 'otherbot', prompt: 'logo-flat-shapes' }))
    writeFileSync(join(jobs, 'j-0000000003.events.jsonl'), 'logo-flat-shapes\n')
    expect(briefCounts(jobs, 'helperbot', ['logo-flat-shapes', 'logo-small-sizes'])).toEqual({ 'logo-flat-shapes': 2 })
  })

  test('a skill that already covers the topic: no proposal', () => {
    const clusters = findClusters([...LOGO_NOTES, ...OTHER_NOTES])
    expect(coveringSkill(clusters[0]!, [{ name: 'drawing-logos', description: 'Use when making a brand mark' }])).not.toBeNull()
    expect(coveringSkill(clusters[0]!, [{ name: 'brand-work', description: 'Use when you draw a logo mark' }])).not.toBeNull()
    expect(coveringSkill(clusters[0]!, [{ name: 'cut-a-release', description: 'Use when shipping' }])).toBeNull()
    expect(pickCluster([...LOGO_NOTES, ...OTHER_NOTES], [{ name: 'drawing-logos', description: '' }], [])).toBeNull()
  })

  test('a cluster proposed before (same word, or half the same notes) is not picked again', () => {
    const all = [...LOGO_NOTES, ...OTHER_NOTES]
    expect(pickCluster(all, [], [{ term: 'logo', slugs: [] }])).toBeNull()
    expect(pickCluster(all, [], [{ term: 'brand', slugs: ['logo-flat-shapes', 'logo-small-sizes'] }])).toBeNull()
    expect(pickCluster(all, [], [{ term: 'release', slugs: ['release-friday'] }])).toMatchObject({ term: 'logo' })
  })
})

describe('the model\'s answer', () => {
  const c = { slugs: ['logo-flat-shapes', 'logo-small-sizes', 'logo-one-idea'] }
  test('the asked shape becomes a name, a description and a body that cites every note', () => {
    const a = parseSkillAnswer('NAME: drawing-logos\nDESCRIPTION: Use when drawing a logo or app icon\n---\n1. Flat shapes only [[logo-flat-shapes]]\n2. Check small sizes', c, new Set())
    expect(a).toMatchObject({ ok: true, name: 'drawing-logos', description: 'Use when drawing a logo or app icon' })
    if (a.ok) expect(a.body).toContain('Distilled from my notes: [[logo-flat-shapes]], [[logo-small-sizes]], [[logo-one-idea]].')
  })
  test('not a craft, a bad name, a taken name, a stray header, another shape', () => {
    expect(parseSkillAnswer(NOT_A_SKILL, c, new Set())).toMatchObject({ ok: false, notASkill: true })
    expect(parseSkillAnswer('NAME: ../../etc\nDESCRIPTION: x\n---\nbody', c, new Set())).toMatchObject({ ok: false, notASkill: false })
    expect(parseSkillAnswer('NAME: drawing-logos\nDESCRIPTION: x\n---\nbody', c, new Set(['drawing-logos']))).toMatchObject({ ok: false })
    expect(parseSkillAnswer('Here is a skill: be nice', c, new Set())).toMatchObject({ ok: false, notASkill: false })
    const h = parseSkillAnswer('NAME: drawing-logos\nDESCRIPTION: Use when x\n---\n---\nname: other\n---\nbody', c, new Set())
    expect(h.ok && h.body.startsWith('body')).toBe(true)
  })
})

type Ask = (req: OneshotRequest) => Promise<OneshotResult>
const ANSWER = 'NAME: drawing-logos\nDESCRIPTION: Use when drawing a logo, a brand mark or an app icon\n---\nDraw one good logo, not three drafts.\n1. Flat vector shapes [[logo-flat-shapes]]\n2. Check it at 16 and 32 pixels [[logo-small-sizes]]\n3. One idea per mark [[logo-one-idea]]'

function setup(o: { notes?: MemNote[]; skills?: { name: string; description: string }[] } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dream-skills-'))
  const botDir = join(home, 'checkouts', 'helperbot')
  mkdirSync(join(botDir, 'memory'), { recursive: true })
  // Its own repo: the memory's HEAD is looked up with git, and a temp folder inside a checkout would answer with that one's.
  Bun.spawnSync(['git', 'init', '-q', botDir])
  const notes = o.notes ?? [...LOGO_NOTES, ...OTHER_NOTES]
  for (const n of notes) writeFileSync(join(botDir, 'memory', `${n.slug}.md`), `---\nname: ${n.title}\ndescription: ${n.description}\nmetadata:\n  type: ${n.type}\n---\n\n${n.description}\n`)
  writeFileSync(join(botDir, 'memory', 'MEMORY.md'), notes.map(n => `- [${n.title}](${n.slug}.md)`).join('\n') + '\n')
  for (const s of o.skills ?? []) {
    mkdirSync(join(botDir, '.agents', 'skills', s.name), { recursive: true })
    writeFileSync(join(botDir, '.agents', 'skills', s.name, 'SKILL.md'), `---\nname: ${s.name}\ndescription: ${s.description}\n---\n\nsteps\n`)
  }
  const ctx = { seeyouraiHome: home, botName: 'helperbot', botDir, raw: { TELEGRAM_CHAT_ID: '1', BOT_LEARN_AUTO: 'on' }, botMailDir: join(home, 'mail') } as any
  return { home, botDir, ctx }
}
const fake = (answer = ANSWER) => {
  const calls: OneshotRequest[] = []
  const ask: Ask = async req => { calls.push(req); return { ok: true, text: answer, costUsd: 0.002, ms: 5 } }
  return { ask, calls }
}
const runOf = (ctx: any, ask: Ask): Run => ({ ctx, cfg: parseJournalConfig({}), log: (async () => {}) as any, deps: { ask, freeMemory: async () => 90 }, store: {} as any, now: () => NOW, state: { v: 1, threads: {}, wrote: false } } as Run)
const step = (ctx: any, ask: Ask, now = NOW) => proposeSkillStep(ctx, runOf(ctx, ask), { now, model: 'test-model', rand: () => 'f3nce' })

describe('a dream proposes a skill', () => {
  test('the proposal goes to the queue, queued for the owner, and nothing is written to the brain', async () => {
    const { home, botDir, ctx } = setup()
    const { ask, calls } = fake()
    const r = await step(ctx, ask)
    expect(r).toMatchObject({ proposed: 'drawing-logos' })
    expect(calls.length).toBe(1)
    expect(calls[0]!.user).toContain('<notes-f3nce>')
    expect(calls[0]!.user).toContain('### [[logo-one-idea]]')
    expect(calls[0]!.user).not.toContain('release-friday')
    const recs = await listChanges(home, 'helperbot')
    expect(recs).toHaveLength(1)
    expect(recs[0]).toMatchObject({ kind: 'skill', op: 'add', name: 'drawing-logos', state: 'queued', trust: 'trusted', trigger: DREAM_SKILL_TRIGGER, source: 'dream:memory' })
    expect(recs[0]!.auto).toBeUndefined()
    expect(recs[0]!.why).toContain('[[logo-flat-shapes]]')
    expect(recs[0]!.content).toStartWith('---\nname: drawing-logos\ndescription: "Use when drawing a logo')
    expect(existsSync(join(botDir, '.agents', 'skills'))).toBe(false)
    expect(existsSync(join(botDir, '.claude', 'skills'))).toBe(false)
    expect(readSkillLedger(home, 'helperbot')).toMatchObject([{ term: 'logo', outcome: 'proposed', change: recs[0]!.id }])
  })

  test('only when the owner accepts does the skill land in the agent\'s skills folder', async () => {
    const { home, botDir, ctx } = setup()
    await step(ctx, fake().ask)
    const [rec] = await listChanges(home, 'helperbot')
    const a = await acceptChange(rec!, { home, agentDir: botDir, now: () => NOW, git: async () => ({ ok: false, out: '' }) })
    expect(a.ok).toBe(true)
    expect(existsSync(join(botDir, '.agents', 'skills', 'drawing-logos', 'SKILL.md'))).toBe(true)
  })

  test('one a night: a second look the same day calls no model', async () => {
    const { home, ctx } = setup({ notes: [...LOGO_NOTES, ...OTHER_NOTES, note('icon-a', 'Icon grid', 'App icon on a square grid', { links: ['icon-b'] }), note('icon-b', 'Icon padding', 'App icon padding'), note('icon-c', 'Icon colors', 'App icon colors', { links: ['icon-a'] })] })
    await step(ctx, fake().ask)
    const second = fake()
    const r = await step(ctx, second.ask, NOW + 3600_000)
    expect(r.note).toContain('one skill a night')
    expect(second.calls.length).toBe(0)
    expect(await listChanges(home, 'helperbot')).toHaveLength(1)
  })

  test('declined: the same notes are never proposed again, even after the record is pruned', async () => {
    const { home, ctx } = setup()
    await step(ctx, fake().ask)
    const [rec] = await listChanges(home, 'helperbot')
    expect((await declineChange(home, rec!, 'not now', NOW + 1000)).ok).toBe(true)
    const later = fake()
    expect(await step(ctx, later.ask, NOW + 2 * DAY)).toMatchObject({ note: 'no new craft topic in memory or repeated work' })
    unlinkSync(join(changesDir(home, 'helperbot'), `${rec!.id}.json`))
    expect(await step(ctx, later.ask, NOW + 3 * DAY)).toMatchObject({ note: 'no new craft topic in memory or repeated work' })
    expect(later.calls.length).toBe(0)
  })

  test('a proposal still waiting blocks the next one', async () => {
    const { ctx } = setup()
    await step(ctx, fake().ask)
    const later = fake()
    expect(await step(ctx, later.ask, NOW + DAY)).toMatchObject({ note: 'a proposed skill still waits for review' })
    expect(later.calls.length).toBe(0)
  })

  test('a skill the agent already has covers the topic: no model call, no proposal', async () => {
    const { home, ctx } = setup({ skills: [{ name: 'drawing-logos', description: 'Use when drawing a logo' }] })
    expect(readOwnSkills(ctx.botDir)).toEqual([{ name: 'drawing-logos', description: 'Use when drawing a logo' }])
    const f = fake()
    expect(await step(ctx, f.ask)).toMatchObject({ note: 'no new craft topic in memory or repeated work' })
    expect(f.calls.length).toBe(0)
    expect(await listChanges(home, 'helperbot')).toEqual([])
  })

  test('the model says the notes are no craft: nothing is queued and the cluster is not asked about again', async () => {
    const { home, ctx } = setup()
    expect(await step(ctx, fake(NOT_A_SKILL).ask)).toMatchObject({ note: 'the model said the notes are not one craft' })
    expect(await listChanges(home, 'helperbot')).toEqual([])
    const later = fake()
    await step(ctx, later.ask, NOW + DAY)
    expect(later.calls.length).toBe(0)
  })

  test('a malformed answer leaves no mark: tried again another night', async () => {
    const { home, ctx } = setup()
    await step(ctx, fake('sure, here you go').ask)
    expect(readSkillLedger(home, 'helperbot')).toEqual([])
    expect((await step(ctx, fake().ask, NOW + DAY)).proposed).toBe('drawing-logos')
  })

  test('the memory reader: topic indexes, links, and no restart handoff or private note', () => {
    const { botDir } = setup()
    writeFileSync(join(botDir, 'memory', 'index-brand.md'), '- [Flat](logo-flat-shapes.md)\n')
    writeFileSync(join(botDir, 'memory', 'restart-handoff-today.md'), '---\nname: handoff logo logo\n---\n')
    writeFileSync(join(botDir, 'memory', 'secret-logo.md'), '---\nname: logo\nprivate: true\n---\n')
    writeFileSync(join(botDir, 'memory', 'logo-one-idea.md'), '---\nname: One idea\ndescription: one idea per logo\n---\nsee [[logo-flat-shapes]]\n')
    const notes = readMemoryNotes(botDir)
    expect(notes.map(n => n.slug)).not.toContain('restart-handoff-today')
    expect(notes.map(n => n.slug)).not.toContain('secret-logo')
    // Another spelling of the mark, or frontmatter that never closes, is private too; the mark in the body is not.
    writeFileSync(join(botDir, 'memory', 'secret-logo-2.md'), '---\nname: logo\nPrivate : true # family\n---\n')
    writeFileSync(join(botDir, 'memory', 'secret-logo-3.md'), '---\nname: logo\nmetadata: {type: user, private: on}\n---\n')
    writeFileSync(join(botDir, 'memory', 'secret-logo-4.md'), '---\nname: logo\nnever closed\n')
    writeFileSync(join(botDir, 'memory', 'logo-howto.md'), '---\nname: logo howto\n---\nWrite private: true to keep it home.\n')
    const again = readMemoryNotes(botDir).map(n => n.slug)
    for (const s of ['secret-logo-2', 'secret-logo-3', 'secret-logo-4']) expect(again).not.toContain(s)
    expect(again).toContain('logo-howto')
    expect(notes.find(n => n.slug === 'logo-flat-shapes')!.topic).toBe('brand')
    expect(notes.find(n => n.slug === 'logo-one-idea')!.links).toEqual(['logo-flat-shapes'])
  })
})

describe('in the dream and the Learning feed', () => {
  test('a dream with nothing new to read still proposes the skill, and says so', async () => {
    const { home, ctx } = setup()
    const { ask } = fake()
    const r = await dreamRead(ctx, (async () => {}) as any, { ask, freeMemory: async () => 90, now: () => NOW, rand: () => 'r4nd' })
    expect(r).toMatchObject({ outcome: 'skipped', skill: 'drawing-logos' })
    expect(formatDreamRead('helperbot', r)).toContain('skill proposed: drawing-logos')
    expect((await listChanges(home, 'helperbot'))[0]).toMatchObject({ kind: 'skill', state: 'queued' })
  })

  test('the review row and the feed say "New skill proposed", with the name and when to use it', async () => {
    const { home, ctx } = setup()
    await step(ctx, fake().ask)
    const recs = await listChanges(home, 'helperbot')
    expect(textOf(recs[0]!)).toBe('drawing-logos: Use when drawing a logo, a brand mark or an app icon')
    const [row] = reviewRows(recs, true)
    expect(row).toMatchObject({ kind: 'skill', trigger: 'dream-skill', state: 'queued' })
    expect(fromLabel(row!)).toBe('dreaming, from your agent\'s own notes')
    const ev = (await learningEvents(home, 'helperbot')).find(e => e.change === 'proposed')
    expect(ev?.text).toBe('New skill proposed: drawing-logos')
  })
})
