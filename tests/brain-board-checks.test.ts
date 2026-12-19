// `agent brain-check`: instructions that name the board folder, and misnamed drafts. Invented agent, temp folders.

import { afterAll, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentChecks } from '../src/lib/bot/skill-checks.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function setup(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'syai-boardchk-')))
  temps.push(root)
  const botDir = join(root, 'helperbot')
  await mkdir(botDir, { recursive: true })
  for (const [f, t] of Object.entries(files)) {
    await mkdir(join(botDir, f, '..'), { recursive: true })
    await writeFile(join(botDir, f), t)
  }
  return { home: join(root, 'home'), botDir, userHome: join(root, 'demo-home'), builtIn: [], knows: () => true }
}

const card = (id: string) => `---\nid: ${id}\ntitle: Water the plants\nstatus: Draft\n---\n`

test('instructions and their imports that name the board folder are flagged', async () => {
  const o = await setup({
    'CLAUDE.md': 'Use the board.\n@rules/board.md\n',
    'rules/board.md': 'Edit cards in backlog/tasks/ directly.\n',
  })
  const found = (await agentChecks(o)).filter(f => f.text.includes('names the board folder'))
  expect(found.map(f => f.where)).toEqual(['rules/board.md'])
  expect(found[0]!.fix).toContain('seeyourai board')
})

test('instructions that use the command give nothing', async () => {
  const o = await setup({ 'CLAUDE.md': 'Run `seeyourai board list` for the board.\n' })
  expect((await agentChecks(o)).filter(f => f.check === 'board')).toEqual([])
})

test('drafts not named like the board names them are flagged', async () => {
  const o = await setup({
    'backlog/drafts/draft-3 - Water the plants.md': card('DRAFT-3'),
    'backlog/drafts/water plants.md': card('DRAFT-4'),
    'backlog/drafts/notes.txt': 'x',
  })
  const found = (await agentChecks(o)).filter(f => f.text.includes('not named the way the board names drafts'))
  expect(found.map(f => f.where)).toEqual(['backlog/drafts/notes.txt', 'backlog/drafts/water plants.md'])
})
