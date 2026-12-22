// What Codex is given as an agent's instructions (harness/shared/fit-instructions.ts, provisionWithin, codex/doc-room.ts): the
// imports filled in from CLAUDE.md or AGENTS.md, within the bytes Codex reads, every cut said, private files out. Names are invented.

import { beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CODEX_DOC_MAX_BYTES, codexDocRoom } from '../src/harness/codex/doc-room.ts'
import { provisionCodexFolder } from '../src/harness/codex/run.ts'
import { provisionWithin } from '../src/harness/shared/assemble-instructions.ts'
import { cutTo, fitPieces, shareRoom, type Piece } from '../src/harness/shared/fit-instructions.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

let top = '', dir = ''
const lines: string[] = []
const log = (l: string) => { lines.push(l) }
const put = (rel: string, text: string) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text) }
const made = () => readFileSync(join(dir, 'AGENTS.override.md'), 'utf8')
const bytes = (s: string) => Buffer.byteLength(s)
const RULES = { generated: `<rules>\n${'profile fact\n'.repeat(700)}</rules>`, own: '<rules>\nthe profile is in about-you.md\n</rules>' }

beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'codex-ins-'))
  dir = join(top, 'agents', 'helperbot')
  mkdirSync(join(top, '.git'), { recursive: true }); mkdirSync(dir, { recursive: true })
  lines.length = 0
})

test('an agent whose instructions are AGENTS.md gets its own index and the shared one, and AGENTS.md is untouched', async () => {
  mkdirSync(join(top, 'shared', 'memory'), { recursive: true })
  writeFileSync(join(top, 'shared', 'memory', 'MEMORY.md'), '- shared: ask before a deploy\n')
  const agents = '# helperbot\n@SOUL.md\n@memory/MEMORY.md\n@../../shared/memory/MEMORY.md\n'
  put('AGENTS.md', agents); put('SOUL.md', 'I am a helper.\n'); put('memory/MEMORY.md', '- the big model needs a yes\n')
  const ctx = makeTestCtx('helperbot', { botDir: dir, seeyouraiHome: join(top, 'home'), harnessDir: process.cwd(), stateDir: join(dir, '.watchdog'), childEnv: { CODEX_HOME: join(top, 'codex') } })
  expect(await provisionCodexFolder(ctx, async () => {}, { launcher: '/bin/seeyourai' })).toContain('AGENTS.override.md')
  for (const s of ['I am a helper.', 'the big model needs a yes', 'shared: ask before a deploy', "Never change applications without the owner's yes", 'made from AGENTS.md']) expect(made()).toContain(s)
  expect(made()).not.toContain('Cut here')
  expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(agents)
  expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toContain('AGENTS.override.md')
  // The imports are gone: so is the copy, and AGENTS.md is read as it is.
  put('AGENTS.md', '# helperbot\n')
  await provisionCodexFolder(ctx, async () => {}, { launcher: '/bin/seeyourai' })
  expect(existsSync(join(dir, 'AGENTS.override.md'))).toBe(false)
})

test('over the limit: the rules stay whole, a small import too; the big index is cut with a line that says where the rest is', async () => {
  put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n@memory/small.md\n- the last rule\n')
  put('memory/MEMORY.md', '- an index line\n'.repeat(5000)); put('memory/small.md', 'small and whole\n')
  expect(await provisionWithin(dir, CODEX_DOC_MAX_BYTES, log, RULES)).toBe('AGENTS.override.md')
  const t = made()
  expect(bytes(t)).toBeLessThanOrEqual(CODEX_DOC_MAX_BYTES)
  expect(bytes(t)).toBeGreaterThan(CODEX_DOC_MAX_BYTES - 1500)
  for (const s of ['- the last rule', 'small and whole', 'the profile is in about-you.md', '- an index line']) expect(t).toContain(s)
  expect(t).toMatch(new RegExp(`Cut here for length: \\d+ of the \\d+ bytes of memory/MEMORY\\.md are not shown\\. Read them in ${join(dir, 'memory/MEMORY.md')}`))
  expect(t.indexOf('Not shown whole: memory/MEMORY.md')).toBeLessThan(t.indexOf('# helperbot'))
  expect(t.trimEnd().endsWith('</rules>')).toBe(true)
  expect(lines.join('\n')).toContain('not shown whole: memory/MEMORY.md')
  expect(await provisionWithin(dir, CODEX_DOC_MAX_BYTES, log, RULES)).toBeNull()
})

test('just over because of the owner profile: the profile becomes its pointer and nothing of the agent is cut', async () => {
  put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n'); put('memory/MEMORY.md', '- an index line\n'.repeat(1700))
  await provisionWithin(dir, CODEX_DOC_MAX_BYTES, log, RULES)
  expect(made()).not.toContain('Cut here')
  expect(made()).not.toContain('profile fact')
  expect(made()).toContain('the profile is in about-you.md')
})

test('instructions too long on their own, with no imports, are cut with a line too, and the managed rules are still there', async () => {
  put('AGENTS.md', `# helperbot\n${'- a rule of its own\n'.repeat(3000)}`)
  await provisionWithin(dir, CODEX_DOC_MAX_BYTES, log, RULES)
  expect(bytes(made())).toBeLessThanOrEqual(CODEX_DOC_MAX_BYTES)
  expect(made()).toMatch(/Cut here for length: \d+ of the \d+ bytes of AGENTS\.md/)
  expect(made()).toContain('the profile is in about-you.md')
})

test('a file marked private stays out, also when an imported file imports it; a secret is masked', async () => {
  put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n@memory/party.md\n')
  put('memory/MEMORY.md', `- index\n@party.md\ntoken: sk-${'a1'.repeat(12)}\n`)
  put('memory/party.md', '---\nname: party\nmetadata:\n  private: true\n---\nthe surprise party\n')
  await provisionWithin(dir, CODEX_DOC_MAX_BYTES, log)
  expect(made()).toContain('- index')
  expect(made().split('memory/party.md skipped (it is marked private)')).toHaveLength(3)
  expect(made()).not.toContain('surprise party')
  expect(made()).not.toContain('a1a1a1')
})

test("a hand-written AGENTS.override.md is never replaced, nor one that is a link", async () => {
  put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n'); put('memory/MEMORY.md', 'index\n')
  put('AGENTS.override.md', 'my own words\n')
  await provisionWithin(dir, CODEX_DOC_MAX_BYTES, log)
  expect(made()).toBe('my own words\n')
  expect(lines.join()).toContain("AGENTS.override.md is the agent's own")
  Bun.spawnSync(['rm', join(dir, 'AGENTS.override.md')]); symlinkSync('CLAUDE.md', join(dir, 'AGENTS.override.md'))
  await provisionWithin(dir, CODEX_DOC_MAX_BYTES, log, RULES)
  expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('# helperbot\n@memory/MEMORY.md\n')
})

test('the room: what the folders above use is taken off, the owner\'s own limit counts, and too little is said', async () => {
  const codexHome = join(top, 'codex'); mkdirSync(codexHome)
  expect(await codexDocRoom(dir, codexHome)).toEqual({ bytes: 32768 })
  writeFileSync(join(top, 'AGENTS.md'), 'x'.repeat(1000)); writeFileSync(join(top, 'agents', 'AGENTS.md'), 'y'.repeat(50)); writeFileSync(join(top, 'agents', 'AGENTS.override.md'), 'z'.repeat(20))
  expect((await codexDocRoom(dir, codexHome)).bytes).toBe(32768 - 1020)
  writeFileSync(join(codexHome, 'config.toml'), 'project_doc_max_bytes = 65536\n')
  expect((await codexDocRoom(dir, codexHome)).bytes).toBe(65536 - 1020)
  writeFileSync(join(codexHome, 'config.toml'), 'project_doc_max_bytes = 2000\n')
  expect((await codexDocRoom(dir, codexHome)).note).toContain('raise project_doc_max_bytes')
  mkdirSync(join(dir, '.git'))
  writeFileSync(join(codexHome, 'config.toml'), 'not = = toml')
  expect(await codexDocRoom(dir, codexHome)).toEqual({ bytes: 32768 })
})

test('a great many imports: the rules stay whole, the limit holds, and the files left out are counted', () => {
  const rules = 'rule\n'.repeat(300)
  for (const [n, max] of [[20, 8192], [120, 32768], [160, 32768], [400, 32768]] as const) {
    const files: Piece[] = Array.from({ length: n }, (_, i) => ({ text: 'words\n'.repeat(200), file: { path: `/b/memory/note-${i}.md`, shown: `memory/note-${i}.md`, by: 'CLAUDE.md' } }))
    const r = fitPieces([...files, { text: rules, file: null }], max, { shown: 'CLAUDE.md', path: '/b/CLAUDE.md' })
    expect(bytes(r.text), `${n} in ${max}`).toBeLessThanOrEqual(max)
    expect(r.text).toContain(rules.trimEnd())
    expect(r.cut.length).toBe(n)
    const shown = files.filter(f => r.text.includes(`begin ${f.file!.shown} `)).length
    if (shown < n) expect(r.text).toContain(`${n - shown} more imported files`)
  }
})

test('fitting keeps to its limit whatever the sizes, cuts between characters, and never drops a part without a word', () => {
  expect(shareRoom([10, 500, 500], 410)).toEqual([10, 200, 200])
  expect(cutTo('é'.repeat(500), 301, 'a.md', '/b/a.md')).not.toContain('\uFFFD')
  const file = (n: number, size: number): Piece => ({ text: 'é line\n'.repeat(size), file: { path: `/b/f${n}.md`, shown: `f${n}.md`, by: 'CLAUDE.md' } })
  for (const [own, a, b] of [[10, 9000, 2], [2000, 3000, 3000], [9000, 10, 9000], [1, 1, 9000]] as const) {
    const pieces: Piece[] = [{ text: 'é rule\n'.repeat(own), file: null }, file(1, a), { text: 'middle', file: null }, file(2, b)]
    for (const max of [3000, 8000, 32768]) {
      const r = fitPieces(pieces, max, { shown: 'CLAUDE.md', path: '/b/CLAUDE.md' })
      expect(bytes(r.text), `${own} ${a} ${b} in ${max}`).toBeLessThanOrEqual(max)
      for (const name of r.cut) expect(r.text).toContain(`bytes of ${name} are not shown`)
      for (const [name, p] of [['f1.md', pieces[1]!], ['f2.md', pieces[3]!]] as const) if (!r.cut.includes(name)) expect(r.text).toContain(p.text.trimEnd())
    }
  }
})
