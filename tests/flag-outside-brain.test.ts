// A flagged note leaves the brain's repository: a .gitignore or .gitattributes line that names the note by its own path does not cover
// it under another name, so inside the brain the next sync would commit it as plain text. Real git, a bare remote on disk, invented data.

import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rename, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acceptChange, fileText, readChange, saveChange, type ChangeRecord } from '../src/brain/brain-changes.ts'
import { flagChange, restoreChange } from '../src/brain/flag.ts'
import { autosync } from '../src/brain/sync.ts'
import { syncContext } from '../src/commands/sync-context.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtemp } from './tmp.ts'

const NOW = 1_800_000_000_000
const ID = 'c-000000a1'
const NAME = 'locker-code'
const SECRET = 'The spare locker opens with plum-walnut-seven.'
const AGENT = 'helperbot'

async function setup(o: { dataInBrain?: boolean } = {}) {
  const top = await mkdtemp(join(tmpdir(), 'syai-flag-'))
  const agentDir = join(top, 'brain')
  const home = o.dataInBrain ? join(agentDir, 'home') : join(top, 'home')
  await mkdir(join(agentDir, 'memory'), { recursive: true })
  await mkdir(home, { recursive: true })
  const at = { home, agent: AGENT, agentDir, id: ID, now: NOW }
  const live = join(agentDir, 'memory', `${NAME}.md`)
  const store = join(home, 'data', AGENT, 'flagged-notes')
  const kept = join(store, `${NAME}-${ID}.md`)
  const old = join(agentDir, 'memory', '.flagged', `${NAME}-${ID}.md`)
  const learn = async (): Promise<ChangeRecord> => {
    const r = await acceptChange({
      id: ID, agent: AGENT, kind: 'note', name: NAME, op: 'add', content: `---\ndescription: Where the locker code is\n---\n\n${SECRET}\n`,
      base: 'unknown', source: 'web:main#m-1 2026-12-15', worker: 'local', createdAt: NOW - 1000, state: 'queued', trust: 'trusted',
    }, { home, agentDir, now: () => NOW })
    if (!r.ok) throw new Error(r.error)
    await saveChange(home, r.rec)
    return r.rec
  }
  const rec = () => readChange(home, AGENT, ID)
  return { top, home, agentDir, at, live, store, kept, old, learn, rec }
}

/** The brain as a git repository with a bare remote on disk, and the real sync. */
async function withGit(t: Awaited<ReturnType<typeof setup>>, rules: Record<string, string>) {
  const bare = join(t.top, 'remote.git')
  const git = async (dir: string, ...args: string[]) => {
    const r = await execCapture(['git', '-C', dir, ...args])
    if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
    return r.stdout
  }
  await git(t.top, 'init', '--quiet', '--bare', '--initial-branch=main', bare)
  await git(t.agentDir, 'init', '--quiet', '--initial-branch=main')
  for (const [k, v] of [['user.email', 'test@example.com'], ['user.name', 'Test'], ['commit.gpgsign', 'false'],
    ['filter.veil.clean', "tr 'a-zA-Z' 'n-za-mN-ZA-M'"], ['filter.veil.smudge', "tr 'a-zA-Z' 'n-za-mN-ZA-M'"]]) await git(t.agentDir, 'config', k!, v!)
  await writeFile(join(t.agentDir, '.gitignore'), `.watchdog/\n${rules.ignore ?? ''}`)
  if (rules.attributes) await writeFile(join(t.agentDir, '.gitattributes'), rules.attributes)
  await git(t.agentDir, 'add', '-A')
  await git(t.agentDir, 'commit', '--quiet', '-m', 'initial')
  await git(t.agentDir, 'remote', 'add', 'origin', bare)
  await git(t.agentDir, 'push', '--quiet', '-u', 'origin', 'main')
  const ctx = syncContext(makeTestCtx(AGENT, { botDir: t.agentDir, gitSync: 'auto', stateDir: join(t.agentDir, '.watchdog') }))
  let n = 0
  /** A sync that has something to commit, checked to have reached the remote. */
  const sync = async () => {
    await writeFile(join(t.agentDir, 'memory', 'other.md'), `edit ${++n}\n`)
    await autosync(ctx, async () => {}, () => NOW)
    expect(await git(bare, 'show', 'main:memory/other.md')).toContain(`edit ${n}`)
  }
  const everything = () => git(bare, 'log', '--all', '-p', '--text', '--format=%H')
  const files = async () => (await git(bare, 'ls-tree', '-r', '--name-only', 'main')).split('\n')
  return { sync, everything, files }
}

const crossDisk = async () => { throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' }) }

describe('a flagged note and the brain\'s git rules', () => {
  test('a note ignored by its exact path is in no commit after Flag and a sync', async () => {
    const t = await setup()
    const g = await withGit(t, { ignore: `memory/${NAME}.md\n` })
    await t.learn()
    await g.sync()
    expect(await g.everything()).not.toContain(SECRET)
    expect((await flagChange(t.at)).ok).toBe(true)
    await g.sync()
    expect(await g.everything()).not.toContain(SECRET)
    expect((await g.files()).filter(f => f.includes(NAME))).toEqual([])
  })

  test('a note encrypted by its exact path is never committed as plain text after Flag and a sync', async () => {
    const t = await setup()
    const g = await withGit(t, { attributes: `memory/${NAME}.md filter=veil\n` })
    await t.learn()
    await g.sync()
    // The rule works: the note is in the remote, and its text is not.
    expect(await g.files()).toContain(`memory/${NAME}.md`)
    expect(await g.everything()).not.toContain(SECRET)
    expect((await flagChange(t.at)).ok).toBe(true)
    await g.sync()
    expect(await g.everything()).not.toContain(SECRET)
    expect((await g.files()).filter(f => f.includes(NAME))).toEqual([])
  })

  test('a data folder inside the brain\'s repository: refused, unless git ignores it', async () => {
    const t = await setup({ dataInBrain: true })
    const g = await withGit(t, {})
    const n = await t.learn()
    expect(await flagChange(t.at)).toMatchObject({ ok: false, status: 409 })
    expect(await readFile(t.live, 'utf8')).toBe(fileText(n))
    expect((await t.rec())?.flagged).toBeUndefined()
    await writeFile(join(t.agentDir, '.gitignore'), '.watchdog/\nhome/\n')
    expect((await flagChange(t.at)).ok).toBe(true)
    await g.sync()
    expect((await g.files()).filter(f => f.includes(NAME))).toEqual([])
  })
})

describe('where a flagged note is kept', () => {
  test('in the agent\'s data folder, private, with nothing new in the brain; Restore puts it back', async () => {
    const t = await setup()
    const n = await t.learn()
    expect((await flagChange(t.at)).ok).toBe(true)
    expect(await readFile(t.kept, 'utf8')).toBe(fileText(n))
    expect((await stat(t.store)).mode & 0o777).toBe(0o700)
    expect((await stat(t.kept)).mode & 0o777).toBe(0o600)
    expect((await readdir(join(t.agentDir, 'memory'))).sort()).toEqual(['MEMORY.md'])
    expect((await restoreChange(t.at)).ok).toBe(true)
    expect(await readFile(t.live, 'utf8')).toBe(fileText(n))
    expect((await stat(t.live)).mode & 0o777).toBe(0o644)
    expect(await readdir(t.store)).toEqual([])
  })

  test('a data folder that is a link to another place works; a link in place of the flagged folder is refused', async () => {
    const t = await setup()
    const n = await t.learn()
    await mkdir(join(t.top, 'other-disk'))
    await symlink(join(t.top, 'other-disk'), join(t.home, 'data-link'))
    await rename(join(t.home, 'data'), join(t.top, 'other-disk', 'data'))
    await symlink(join(t.top, 'other-disk', 'data'), join(t.home, 'data'))
    await mkdir(join(t.top, 'elsewhere'))
    await symlink(join(t.top, 'elsewhere'), t.store)
    expect(await flagChange(t.at)).toMatchObject({ ok: false, status: 409 })
    expect(await readFile(t.live, 'utf8')).toBe(fileText(n))
    expect(await readdir(join(t.top, 'elsewhere'))).toEqual([])
    await rename(t.store, `${t.store}-moved`)
    expect((await flagChange(t.at)).ok).toBe(true)
    expect(await readFile(t.kept, 'utf8')).toBe(fileText(n))
  })

  test('a note flagged by an older version comes back from memory/.flagged', async () => {
    const t = await setup()
    const n = await t.learn()
    await mkdir(join(t.agentDir, 'memory', '.flagged'))
    await rename(t.live, t.old)
    await saveChange(t.home, { ...n, flagged: { at: NOW } })
    await writeFile(t.live, 'a new note\n')
    expect(await restoreChange(t.at)).toMatchObject({ ok: false, status: 409 })
    expect(await readFile(t.live, 'utf8')).toBe('a new note\n')
    expect(await readFile(t.old, 'utf8')).toBe(fileText(n))
    await rename(t.live, join(t.top, 'gone.md'))
    expect((await restoreChange(t.at)).ok).toBe(true)
    expect(await readFile(t.live, 'utf8')).toBe(fileText(n))
    expect(existsSync(t.old)).toBe(false)
    expect((await t.rec())?.flagged).toBeUndefined()
  })
})

describe('the data folder on another disk', () => {
  test('Flag and Restore copy, then remove the old file', async () => {
    const t = await setup()
    const n = await t.learn()
    expect((await flagChange({ ...t.at, move: crossDisk })).ok).toBe(true)
    expect(existsSync(t.live)).toBe(false)
    expect(await readFile(t.kept, 'utf8')).toBe(fileText(n))
    expect((await stat(t.kept)).mode & 0o777).toBe(0o600)
    expect((await restoreChange({ ...t.at, move: crossDisk })).ok).toBe(true)
    expect(await readFile(t.live, 'utf8')).toBe(fileText(n))
    expect(existsSync(t.kept)).toBe(false)
  })

  test('Restore never writes over a note that took the name', async () => {
    const t = await setup()
    await t.learn()
    await flagChange(t.at)
    // It appears after the first look, just before the copy.
    const taken = async () => { await writeFile(t.live, 'a new note\n'); return crossDisk() }
    expect(await restoreChange({ ...t.at, move: taken })).toMatchObject({ ok: false, status: 409, error: 'a note with that name is there now' })
    expect(await readFile(t.live, 'utf8')).toBe('a new note\n')
    expect(existsSync(t.kept)).toBe(true)
  })

  test('a note edited while it is copied stays, and no copy is left', async () => {
    const t = await setup()
    await t.learn()
    const edited = async () => { await writeFile(t.live, 'edited by the agent\n'); return crossDisk() }
    expect(await flagChange({ ...t.at, move: edited })).toMatchObject({ ok: false, status: 409 })
    expect(await readFile(t.live, 'utf8')).toBe('edited by the agent\n')
    expect(existsSync(t.kept)).toBe(false)
    expect((await t.rec())?.flagged).toBeUndefined()
  })

  test.skipIf(process.getuid?.() === 0)('the old file cannot be removed: it stays, and the copy goes', async () => {
    const t = await setup()
    const n = await t.learn()
    await chmod(join(t.agentDir, 'memory'), 0o500)
    try { await expect(flagChange({ ...t.at, move: crossDisk })).rejects.toThrow() } finally { await chmod(join(t.agentDir, 'memory'), 0o700) }
    expect(await readFile(t.live, 'utf8')).toBe(fileText(n))
    expect(existsSync(t.kept)).toBe(false)
    expect((await t.rec())?.flagged).toBeUndefined()
  })
})

describe('after a crash, the same tap finishes the job', () => {
  test('Flag: half a copy, a whole copy, or a moved note whose record was not saved', async () => {
    const t = await setup()
    const n = await t.learn()
    await mkdir(t.store, { recursive: true })
    for (const left of [fileText(n).slice(0, 20), fileText(n)]) {
      await writeFile(t.kept, left)
      expect((await flagChange(t.at)).ok).toBe(true)
      expect(await readFile(t.kept, 'utf8')).toBe(fileText(n))
      expect((await restoreChange(t.at)).ok).toBe(true)
    }
    await rename(t.live, t.kept)
    expect((await flagChange(t.at)).ok).toBe(true)
    expect((await t.rec())?.flagged).toEqual({ at: NOW })
  })

  test('Flag never writes over a different file', async () => {
    const t = await setup()
    const n = await t.learn()
    await mkdir(t.store, { recursive: true })
    await writeFile(t.kept, 'something else\n')
    expect(await flagChange(t.at)).toMatchObject({ ok: false, status: 409 })
    expect(await readFile(t.kept, 'utf8')).toBe('something else\n')
    expect(await readFile(t.live, 'utf8')).toBe(fileText(n))
  })

  test('Restore: the note is back but the kept copy or the record is not done', async () => {
    const t = await setup()
    const n = await t.learn()
    await flagChange(t.at)
    await writeFile(t.live, fileText(n))
    expect((await restoreChange(t.at)).ok).toBe(true)
    expect(existsSync(t.kept)).toBe(false)
    await saveChange(t.home, { ...n, flagged: { at: NOW } })
    expect((await restoreChange(t.at)).ok).toBe(true)
    expect((await t.rec())?.flagged).toBeUndefined()
    expect(await readFile(t.live, 'utf8')).toBe(fileText(n))
  })
})
