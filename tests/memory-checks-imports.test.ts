// brain-check: an @import counts as indexed; harness-written talk notes need no frontmatter;
// an agent's own avatar is not told to move.

import { afterAll, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { memoryChecks } from '../src/lib/bot/memory-checks.ts'
import { renderTold } from '../src/lib/talk/talk-told.ts'
import { emptyJournal, renderJournal } from '../src/lib/talk/talk-journal.ts'
import { renderIndex } from '../src/lib/talk/talk-topics.ts'
import { findHeld, formatHeld } from '../src/lib/bot/brain-guard.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const FACT = '---\nname: n\ndescription: d\nmetadata:\n  type: project\n---\nBody\n'

async function run(files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), 'syai-imp-'))
  temps.push(dir)
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true })
    await writeFile(join(dir, name), text)
  }
  return memoryChecks({ home: dir, botDir: dir, builtIn: [], knows: () => false, userHome: dir })
}
const unindexed = (f: { text: string; where: string }[]) => f.filter(x => /not in the memory index/.test(x.text)).map(x => x.where)
const noFm = (f: { text: string; where: string }[]) => f.filter(x => /no frontmatter/.test(x.text)).map(x => x.where)

test('a note imported by an @ line in the memory index counts as indexed', async () => {
  const found = await run({ 'memory/MEMORY.md': '@alpha.md\n', 'memory/alpha.md': FACT, 'memory/orphan.md': FACT })
  expect(unindexed(found)).toEqual(['memory/orphan.md'])
})

test('a note imported from the instruction file counts as indexed', async () => {
  const found = await run({ 'CLAUDE.md': '@memory/alpha.md\n', 'memory/MEMORY.md': '# Memory\n', 'memory/alpha.md': FACT, 'memory/orphan.md': FACT })
  expect(unindexed(found)).toEqual(['memory/orphan.md'])
})

test('an @ in code, backticks or an email address is not an import', async () => {
  const found = await run({
    'memory/MEMORY.md': 'Mail helperbot@alpha.md now\nUse `@beta.md` here\n```\n@gamma.md\n```\n',
    'memory/alpha.md': FACT, 'memory/beta.md': FACT, 'memory/gamma.md': FACT,
  })
  expect(unindexed(found).sort()).toEqual(['memory/alpha.md', 'memory/beta.md', 'memory/gamma.md'])
})

test('the three talk files the harness wrote need no frontmatter', async () => {
  const found = await run({
    'memory/MEMORY.md': '# Memory\n',
    'memory/talk-journal.md': renderJournal(emptyJournal()),
    'memory/talk-told.md': renderTold([]),
    'memory/talk-topics.md': renderIndex([], '2026-01-01'),
  })
  expect(noFm(found)).toEqual([])
})

test('a hand-written file with a talk file name still warns', async () => {
  const found = await run({
    'memory/MEMORY.md': '# Memory\n',
    'memory/talk-journal.md': 'my own notes\n',
    'memory/talk-told.md': 'my own notes\n',
    'memory/talk-topics.md': 'my own notes\n',
  })
  expect(noFm(found).sort()).toEqual(['memory/talk-journal.md', 'memory/talk-told.md', 'memory/talk-topics.md'])
})

test('a held-back avatar is not told to move; any other held file is', async () => {
  const text = formatHeld([
    { path: 'avatar.vrm', reason: 'over 5 MB (40.0 MB)', own: 'avatar' },
    { path: 'big.dat', reason: 'over 5 MB (9.0 MB)' },
  ])
  const avatarLine = text.split('\n').find(l => l.includes('avatar'))!
  expect(text).toContain('Move them there')
  expect(text).toMatch(/avatar\.vrm[\s\S]*not in git because of its size[\s\S]*copy/)
  expect(avatarLine).toBeTruthy()
  const only = formatHeld([{ path: 'avatar.vrm', reason: 'over 5 MB (40.0 MB)', own: 'avatar' }])
  expect(only).not.toMatch(/Move (them|it)/)
  expect(only).toContain('keep a copy')
})

test('findHeld marks the avatar in the agent folder, and only that', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'syai-held-'))
  temps.push(dir)
  await mkdir(join(dir, 'sub'))
  const big = Buffer.alloc(11 * 1024 * 1024)
  for (const f of ['avatar.vrm', 'sub/avatar.vrm', 'other.bin']) await writeFile(join(dir, f), big)
  const held = await findHeld(dir, dir, '', ['avatar.vrm', 'sub/avatar.vrm', 'other.bin'])
  expect(held.map(h => [h.path, h.own ?? null])).toEqual([['avatar.vrm', 'avatar'], ['sub/avatar.vrm', null], ['other.bin', null]])
})
