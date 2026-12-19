// brain-check: an agent whose harness reads the generated AGENTS.md is charged for that file once, and told when it is stale.

import { afterAll, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryChecks } from '../src/lib/bot/memory-checks.ts'
import { GENERATED_HEADER } from '../src/lib/harness/assemble-instructions.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function setup(agentsAge: 'fresh' | 'old'): Promise<{ text: string }[]> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-agy-'))
  temps.push(dir)
  await mkdir(join(dir, 'memory'))
  const big = 'x'.repeat(30 * 1024)
  await writeFile(join(dir, 'memory', 'MEMORY.md'), `# Index\n${big}\n`)
  await writeFile(join(dir, 'CLAUDE.md'), `# helperbot\n@memory/MEMORY.md\n`)
  await writeFile(join(dir, 'AGENTS.md'), `${GENERATED_HEADER}\n\n# helperbot\n# Index\n${big}\n`)
  const t = new Date(Date.now() + (agentsAge === 'fresh' ? 60_000 : -60_000))
  await utimes(join(dir, 'AGENTS.md'), t, t)
  return memoryChecks({ home: dir, botDir: dir, builtIn: [], knows: () => false, userHome: dir, harness: 'antigravity' })
}

test('generated AGENTS.md is counted once, and only it', async () => {
  const found = await setup('fresh')
  // 30 KB once is under the 50 KB warning; AGENTS.md plus the index it inlines would be 60 KB
  expect(found.filter(f => /reads .* at the start/.test(f.text))).toEqual([])
  expect(found.filter(f => /is stale/.test(f.text))).toEqual([])
})

test('a stale generated AGENTS.md is reported', async () => {
  const found = await setup('old')
  expect(found.filter(f => /AGENTS\.md is stale; it is rebuilt at the next launch/.test(f.text)).length).toBe(1)
})
