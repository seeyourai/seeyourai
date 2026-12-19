// brain-check: retired notes among the first 40 index links take package slots.

import { afterAll, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryChecks } from '../src/lib/bot/memory-checks.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function check(count: number, retiredAt: number | null): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-retired-'))
  temps.push(dir)
  await mkdir(join(dir, 'memory'))
  let index = ''
  for (let i = 0; i < count; i++) {
    await writeFile(join(dir, 'memory', `n-${i}.md`), `---\nname: n${i}\ndescription: d\nmetadata:\n  type: project\n---\nBody\n`)
    index += `- [n${i}](n-${i}.md) - hook${i === retiredAt ? ' 🗄️ closed' : ''}\n`
  }
  await writeFile(join(dir, 'memory', 'MEMORY.md'), index)
  const found = await memoryChecks({ home: dir, botDir: dir, builtIn: [], knows: () => false, userHome: dir })
  return found.filter(f => /retired notes take package slots/.test(f.text)).map(f => f.text)
}

test('warns when more than 40 notes are linked and one of the first 40 is retired', async () => {
  expect((await check(45, 3)).length).toBe(1)
})
test('quiet when the retired note is below the first 40, or 40 or fewer are linked', async () => {
  expect(await check(45, 42)).toEqual([])
  expect(await check(30, 3)).toEqual([])
  expect(await check(45, null)).toEqual([])
})
