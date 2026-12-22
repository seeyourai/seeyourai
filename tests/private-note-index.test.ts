// A note that a git rule keeps private (.gitignore, or a filter such as git-crypt's) does not show its description in a memory index
// that git saves as plain text, and a flagged note's line leaves the index. Real git, invented data.

import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acceptChange, INDEX_SAYS_NOTHING, readChange, saveChange, type ChangeRecord } from '../src/brain/brain-changes.ts'
import { flagChange, restoreChange } from '../src/brain/flag.ts'
import { withoutNote } from '../src/brain/memory-index-links.ts'
import { promoteChange, quarantineChange } from '../src/brain/quarantine.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { withMachineLock } from '../src/lib/core/machine-lock.ts'
import { mkdtemp } from './tmp.ts'

const NOW = 1_800_000_000_000
const ID = 'c-000000b1'
const NAME = 'locker-code'
const HINT = 'The spare locker opens with plum-walnut-seven'
const AGENT = 'helperbot'
const FULL = `- [${NAME}](${NAME}.md) — ${HINT}\n`
const BARE = `- [${NAME}](${NAME}.md) — private note\n`

async function setup(o: { ignore?: string; attributes?: string; git?: false; index?: string | null; topic?: string } = {}) {
  const top = await mkdtemp(join(tmpdir(), 'syai-index-'))
  const agentDir = join(top, 'brain')
  const home = join(top, 'home')
  await mkdir(join(agentDir, 'memory'), { recursive: true })
  await mkdir(home)
  if (o.git !== false) expect((await execCapture(['git', '-C', agentDir, 'init', '--quiet'])).code).toBe(0)
  if (o.ignore) await writeFile(join(agentDir, '.gitignore'), o.ignore)
  if (o.attributes) await writeFile(join(agentDir, '.gitattributes'), o.attributes)
  const index = join(agentDir, 'memory', 'MEMORY.md')
  if (o.index !== null) await writeFile(index, o.index ?? '# Memory\n')
  const rec: ChangeRecord = {
    id: ID, agent: AGENT, kind: 'note', name: NAME, op: 'add', content: `---\ndescription: ${HINT}\n${o.topic ? `index: ${o.topic}\n` : ''}---\n\nBody.\n`,
    base: 'unknown', source: 'web:main#m-1 2026-12-15', worker: 'local', createdAt: NOW - 1000, state: 'queued', trust: 'trusted',
  }
  await saveChange(home, rec)
  const at = { home, agent: AGENT, agentDir, id: ID, now: NOW }
  const accept = async () => {
    const r = await acceptChange((await readChange(home, AGENT, ID))!, { home, agentDir, now: () => NOW })
    if (!r.ok) throw new Error(r.error)
    return r
  }
  return { home, agentDir, index, at, rec, accept, note: join(agentDir, 'memory', `${NAME}.md`), text: () => readFile(index, 'utf8') }
}

describe('the line an accepted note gets', () => {
  const ENC = 'filter=git-crypt diff=git-crypt'
  const NOTE = `memory/${NAME}.md`
  const INDEX = 'memory/MEMORY.md'
  const cases: [string, Parameters<typeof setup>[0], boolean][] = [
    ['no rule', {}, false],
    ['the note is ignored', { ignore: `${NOTE}\n` }, true],
    ['the note is encrypted', { attributes: `${NOTE} ${ENC}\n` }, true],
    ['the note and the index are both ignored', { ignore: 'memory/\n' }, false],
    ['the note and the index are both encrypted', { attributes: `* ${ENC}\n` }, false],
    ['encrypted, but the index is left out of it', { attributes: `memory/* ${ENC}\n${INDEX} !filter !diff\n` }, true],
    ['the note is ignored, the index only encrypted', { ignore: `${NOTE}\n`, attributes: `${INDEX} ${ENC}\n` }, true],
    ['the note is encrypted, the index never leaves the computer', { ignore: `${INDEX}\n`, attributes: `${NOTE} ${ENC}\n` }, false],
    ['two different filters', { attributes: `${NOTE} filter=veil\n${INDEX} filter=other\n` }, true],
    ['the filter is taken off, or "none"', { attributes: `* ${ENC}\n${NOTE} filter=none\n${INDEX} -filter\n` }, false],
    ['only the index is encrypted', { attributes: `${INDEX} ${ENC}\n` }, false],
    ['no git repository', { git: false, ignore: `${NOTE}\n` }, false],
  ]
  for (const [what, rules, hidden] of cases) {
    test(`${what}: ${hidden ? 'no description' : 'the description'}`, async () => {
      const t = await setup(rules)
      const r = await t.accept()
      expect(await t.text()).toBe(`# Memory\n${hidden ? BARE : FULL}`)
      expect(r.say).toBe(hidden ? INDEX_SAYS_NOTHING : undefined)
      // The note itself, and what the owner reads of the proposal, keep it.
      expect(await readFile(t.note, 'utf8')).toContain(HINT)
      expect((await readChange(t.home, AGENT, ID))!.content).toContain(HINT)
    })
  }

  test('a topic index is asked about by its own path', async () => {
    for (const [covers, hidden] of [['memory/MEMORY.md', true], ['memory/index-keys.md', false]] as const) {
      const t = await setup({ topic: 'keys', attributes: `${NOTE} ${ENC}\n${covers} ${ENC}\n` })
      const topic = join(t.agentDir, 'memory', 'index-keys.md')
      await writeFile(topic, '# Keys\n')
      await t.accept()
      expect(await readFile(topic, 'utf8')).toBe(`# Keys\n${hidden ? BARE : FULL}`)
      expect(await t.text()).toBe('# Memory\n')
    }
  })

  test('no index yet: one is made', async () => {
    const t = await setup({ index: null, ignore: `${NOTE}\n` })
    await t.accept()
    expect(await t.text()).toBe(BARE)
  })

  test('git is missing: as with no rule', async () => {
    const t = await setup({ ignore: `${NOTE}\n` })
    const path = process.env.PATH
    process.env.PATH = join(t.home, 'nothing-here')
    try { await t.accept() } finally { process.env.PATH = path }
    expect(await t.text()).toBe(`# Memory\n${FULL}`)
  })

  test('a line already there is not rewritten, nor added twice when a person gave it a title', async () => {
    const mine = `# Memory\n- [Locker](${NAME}.md "the code") - my own words\n`
    const t = await setup({ index: mine, ignore: `${NOTE}\n` })
    expect((await t.accept()).say).toBeUndefined()
    expect(await t.text()).toBe(mine)
  })

  test('a held note the owner keeps gets the same line and the same words', async () => {
    const t = await setup({ ignore: `${NOTE}\n` })
    const held = await quarantineChange({ ...t.rec, trust: 'untrusted', outside: 'mail' }, { home: t.home })
    if (!held.ok) throw new Error(held.error)
    expect(await promoteChange(held.rec, { home: t.home, agentDir: t.agentDir, now: () => NOW })).toMatchObject({ ok: true, say: INDEX_SAYS_NOTHING })
    expect(await t.text()).toBe(`# Memory\n${BARE}`)
  })

  test('it waits for the lock the owner\'s own changes take', async () => {
    const t = await setup()
    let done: Promise<unknown> | undefined
    await withMachineLock(join(t.home, 'locks', `brain-view-${AGENT}.lock`), async () => {
      done = t.accept()
      await Bun.sleep(100)
      expect(await t.text()).toBe('# Memory\n')
      await writeFile(t.index, '# Memory\n- [Other](other.md)\n')
    })
    await done
    expect(await t.text()).toBe(`# Memory\n- [Other](other.md)\n${FULL}`)
  })
})

describe('Flag and Restore', () => {
  test('the line goes with the note, and comes back', async () => {
    const t = await setup({ index: '# Memory\n- [Port](port.md) — 4300\n' })
    await t.accept()
    await chmod(t.index, 0o600)
    expect((await flagChange(t.at)).ok).toBe(true)
    expect(await t.text()).toBe('# Memory\n- [Port](port.md) — 4300\n')
    expect((await stat(t.index)).mode & 0o777).toBe(0o600)
    expect((await restoreChange(t.at)).ok).toBe(true)
    expect(await t.text()).toBe(`# Memory\n- [Port](port.md) — 4300\n${FULL}`)
  })

  test('a private note that had its description in the index comes back without it', async () => {
    const t = await setup()
    await t.accept()
    await writeFile(join(t.agentDir, '.gitignore'), `memory/${NAME}.md\n`)
    await flagChange(t.at)
    expect((await restoreChange(t.at)).ok).toBe(true)
    expect(await t.text()).toBe(`# Memory\n${BARE}`)
  })

  test('a line changed by hand goes from every index; a line with other notes keeps them', async () => {
    const t = await setup()
    await t.accept()
    const topic = join(t.agentDir, 'memory', 'index-keys.md')
    await writeFile(t.index, `# Memory\n* **[The code]( ./${NAME}.md 'plum (seven)' )**: ${HINT}\n- [Port](port.md), [code](${NAME}.md)\n- [Near](my-${NAME}.md)\n`)
    await writeFile(topic, `${FULL}- [Port](port.md)\n`)
    expect((await flagChange(t.at)).ok).toBe(true)
    expect(await t.text()).toBe(`# Memory\n- [Port](port.md), \n- [Near](my-${NAME}.md)\n`)
    expect(await readFile(topic, 'utf8')).toBe('- [Port](port.md)\n')
  })

  test('no index, an index that is a link, and one that is not text are left as they are', async () => {
    const t = await setup({ index: null })
    await t.accept()
    const other = join(t.home, 'elsewhere.md')
    await writeFile(other, FULL)
    await symlink(other, join(t.agentDir, 'memory', 'index-link.md'))
    const locked = Buffer.concat([Buffer.from('\0GITCRYPT\0'), Buffer.from([0xff, 0xfe, 0x80]), Buffer.from(`\n${FULL}`)])
    await writeFile(join(t.agentDir, 'memory', 'index-locked.md'), locked)
    await execCapture(['rm', t.index])
    expect((await flagChange(t.at)).ok).toBe(true)
    expect(existsSync(t.index)).toBe(false)
    expect(await readFile(other, 'utf8')).toBe(FULL)
    expect((await readFile(join(t.agentDir, 'memory', 'index-locked.md'))).equals(locked)).toBe(true)
  })

  test('after a crash between the move and the index, the same tap takes the line out', async () => {
    const t = await setup()
    await t.accept()
    const before = await readChange(t.home, AGENT, ID)
    await flagChange(t.at)
    await saveChange(t.home, before!)
    await writeFile(t.index, `# Memory\n${FULL}`)
    expect((await flagChange(t.at)).ok).toBe(true)
    expect(await t.text()).toBe('# Memory\n')
  })
})

describe('taking one note out of an index line', () => {
  for (const [line, left] of [
    ['- [A](a.md) — words', null],
    ['1. [A](<a.md>)', null],
    ['See [A](memory/a.md) for the code.', 'See  for the code.'],
    ['Never deploy on Monday. The port is 4300. See [A](a.md).', 'Never deploy on Monday. The port is 4300. See .'],
    ['- Never push on Monday (why: [A](a.md))', '- Never push on Monday (why: )'],
    ['## Doors ([[a]])', '## Doors ()'],
    ['- [ ] **[A](a.md)** — words', null],
    ['- [![i](a.md)](a.md) [C](c.md) is the port note', '-  [C](c.md) is the port note'],
    ['- [[a]] - words', null],
    ['- [a](a.md) — see [B](b.md)', null],
    ['- [B](b.md) and [the [old] A](a.md "x (y)") too', '- [B](b.md) and  too'],
    ['- [B](b.md) see [[a|that]]', '- [B](b.md) see '],
    ['- [B](b.md) — like [[a]], [A](a.md)', '- [B](b.md) — like , '],
    ['- [A](../shared/a.md)', '- [A](../shared/a.md)'],
    ['- [A](https://example.com/a.md)', '- [A](https://example.com/a.md)'],
    ['- a.md by name', '- a.md by name'],
  ] as const) test(line, () => expect(withoutNote(line, 'a')).toBe(left))
  test('a huge line with no opening bracket is quick', () => {
    const t = performance.now()
    withoutNote('](a.md) '.repeat(20_000), 'a')
    expect(performance.now() - t).toBeLessThan(1_500)
  })
})
