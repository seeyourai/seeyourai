// brain-check: notes listed in a topic index linked from MEMORY.md count as indexed; the length rule is for pointer lines only.

import { afterAll, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryChecks } from '../src/lib/bot/memory-checks.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const FACT = '---\nname: n\ndescription: d\nmetadata:\n  type: project\n---\nBody\n'

async function run(files: Record<string, string>): Promise<{ where: string; text: string }[]> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-topic-'))
  temps.push(dir)
  await mkdir(join(dir, 'memory'))
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, 'memory', name), text)
  return memoryChecks({ home: dir, botDir: dir, builtIn: [], knows: () => false, userHome: dir })
}
const unindexed = (f: { text: string; where: string }[]) => f.filter(x => /not in the memory index/.test(x.text))

for (const [label, link] of [
  ['a markdown link', '- [Topics](index-demo.md) - demo notes'],
  ['a backticked ./memory path', 'Demo notes: `./memory/index-demo.md`'],
  ['a backticked memory/ path', 'Demo notes: `memory/index-demo.md`'],
  ['a bare relative path', 'See index-demo.md'],
  ['a history index', '- [Old](history-index.md) - closed notes'],
]) {
  test(`a note in a topic index linked by ${label} counts as indexed`, async () => {
    const topic = label === 'a history index' ? 'history-index.md' : 'index-demo.md'
    const found = await run({ 'MEMORY.md': `${link}\n`, [topic]: '- [Alpha](alpha.md) - helperbot fact\n', 'alpha.md': FACT, 'orphan.md': FACT })
    expect(unindexed(found).map(f => f.where)).toEqual(['memory/orphan.md'])
  })
}

test('a note named in no index is still warned about', async () => {
  const found = await run({ 'MEMORY.md': '- [Topics](index-demo.md) - x\n', 'index-demo.md': '# Index\n', 'lonely.md': FACT })
  expect(unindexed(found).map(f => f.where)).toEqual(['memory/lonely.md'])
})

const longLine = (target: string) => `- [Title](${target}) — ${'word '.repeat(70)}`
const longWarn = (f: { text: string }[]) => f.filter(x => /over 300 characters/.test(x.text))

test('the 300-character rule skips headers, paragraphs and lines pointing at an index file', async () => {
  const found = await run({
    'MEMORY.md': ['# ' + 'H'.repeat(400), 'P'.repeat(400), longLine('index-demo.md'), longLine('history-index.md')].join('\n') + '\n',
    'index-demo.md': '# Index\n',
    'history-index.md': '# Index\n',
  })
  expect(longWarn(found)).toEqual([])
})

test('the 300-character rule still flags a long fact-pointer line', async () => {
  const found = await run({ 'MEMORY.md': longLine('alpha.md') + '\n', 'alpha.md': FACT })
  expect(longWarn(found).length).toBe(1)
  expect(longWarn(found)[0]!.text).toContain('line 1')
})

test('a fact note named like a topic index is flagged and not treated as an index', async () => {
  const found = await run({ 'MEMORY.md': '- [Topics](index-demo.md) - x\n', 'index-demo.md': '- [Pointers](index-pointers-need-paths.md) - rule\n', 'index-pointers-need-paths.md': FACT + '- [Hidden](hidden.md) - x\n', 'hidden.md': FACT })
  expect(found.filter(f => /looks like a fact note/.test(f.text)).map(f => f.where)).toEqual(['memory/index-pointers-need-paths.md'])
  expect(unindexed(found).map(f => f.where)).toEqual(['memory/hidden.md'])
})

test('a real topic index without frontmatter is not flagged as misnamed', async () => {
  const found = await run({ 'MEMORY.md': '- [Topics](index-demo.md) - x\n', 'index-demo.md': '- [Alpha](alpha.md) - x\n', 'alpha.md': FACT })
  expect(found.filter(f => /looks like a fact note/.test(f.text))).toEqual([])
})

const FM_INDEX = '---\nname: i\ndescription: d\nmetadata:\n  type: reference\n---\n- [A](a.md) - x\n- [B](b.md) - x\n- [C](c.md) - x\n'

test('an index with frontmatter linked from MEMORY.md gets one remove-frontmatter finding and its notes stay indexed', async () => {
  const found = await run({ 'MEMORY.md': '- [Old](history-index.md) - closed\n', 'history-index.md': FM_INDEX, 'a.md': FACT, 'b.md': FACT, 'c.md': FACT })
  expect(unindexed(found)).toEqual([])
  expect(found.filter(f => /looks like a fact note/.test(f.text))).toEqual([])
  const hit = found.filter(f => /is an index but has frontmatter/.test(f.text))
  expect(hit.map(f => f.where)).toEqual(['memory/history-index.md'])
})

test('a fact note named foo-index.md with frontmatter and no links still gets the rename finding', async () => {
  const found = await run({ 'MEMORY.md': '- [Foo](foo-index.md) - x\n', 'foo-index.md': FACT })
  expect(found.filter(f => /looks like a fact note/.test(f.text)).map(f => f.where)).toEqual(['memory/foo-index.md'])
  expect(found.filter(f => /is an index but has frontmatter/.test(f.text))).toEqual([])
})

test('a note linked as [[slug]] from an indexed note counts as found, through a chain, and a loop ends', async () => {
  const found = await run({
    'MEMORY.md': '- [Topics](index-demo.md) - x\n',
    'index-demo.md': '- [Alpha](alpha.md) - helperbot fact\n',
    'alpha.md': FACT + 'See [[beta]] and [[alpha]].\n',
    'beta.md': FACT + 'Also [[gamma|the third]] and [[alpha]].\n',
    'gamma.md': FACT + 'Back to [[beta#part]].\n',
    'orphan.md': FACT,
  })
  expect(unindexed(found).map(f => f.where)).toEqual(['memory/orphan.md'])
})

test('a note that only an unindexed note links to still warns, and the fix says a link from an indexed note is enough', async () => {
  const found = await run({
    'MEMORY.md': '- [Topics](index-demo.md) - x\n',
    'index-demo.md': '- [Alpha](alpha.md) - fact\n',
    'alpha.md': FACT,
    'stray.md': FACT + 'See [[other]].\n',
    'other.md': FACT,
  })
  const w = unindexed(found)
  expect(w.map(f => f.where).sort()).toEqual(['memory/other.md', 'memory/stray.md'])
  expect((w[0] as { fix?: string }).fix).toContain('[[slug]] link from a note that is already indexed is enough')
})

test('a [[slug]] link in the main index itself counts', async () => {
  const found = await run({ 'MEMORY.md': '- [[alpha]] - fact\n', 'alpha.md': FACT, 'orphan.md': FACT })
  expect(unindexed(found).map(f => f.where)).toEqual(['memory/orphan.md'])
})
