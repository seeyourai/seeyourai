import { test, expect, describe } from 'bun:test'
import { rm, mkdir, writeFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/core/proc.ts'
import { autosync, formatStaleRoot, staleRootFiles } from '../src/brain/sync.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtemp } from './tmp'
import { syncContext } from '../src/commands/sync-context.ts'

const git = (dir: string, args: string[]) => execCapture(['git', '-C', dir, ...args])
const NOW = 1_800_000_000_000

// A brain repo with two agents (both have run: each holds a .watchdog), a shared/ tier and brain-root files.
async function brain() {
  const root = await mkdtemp(join(tmpdir(), 'syai-rootsync-'))
  const repo = join(root, 'brain')
  await mkdir(repo, { recursive: true })
  await git(repo, ['init', '--initial-branch=main'])
  await git(repo, ['config', 'user.email', 'test@example.com'])
  await git(repo, ['config', 'user.name', 'Test'])
  await git(repo, ['config', 'commit.gpgsign', 'false'])
  for (const a of ['agents/alpha', 'agents/beta']) {
    await mkdir(join(repo, a, '.watchdog'), { recursive: true })
    await writeFile(join(repo, a, 'note.md'), 'x')
  }
  await writeFile(join(repo, '.gitignore'), '.watchdog/\n')
  await mkdir(join(repo, 'shared'), { recursive: true })
  await writeFile(join(repo, 'shared', 's.md'), 's')
  await writeFile(join(repo, 'about-you.md'), 'v1')
  await mkdir(join(repo, 'boards', 'mac'), { recursive: true })
  await writeFile(join(repo, 'boards', 'mac', 'task.md'), 't1')
  await git(repo, ['add', '-A'])
  await git(repo, ['commit', '-m', 'initial', '--quiet'])
  const ctxOf = (name: string) => makeTestCtx(name, { botDir: join(repo, 'agents', name), gitSync: 'auto', stateDir: join(repo, 'agents', name, '.watchdog') })
  return { root, repo, ctxOf }
}
const log = async () => {}
const commits = async (repo: string) => Number((await git(repo, ['rev-list', '--count', 'HEAD'])).stdout.trim())

describe('brain-root files are synced by whichever agent syncs first', () => {
  test('an edited about-you.md and boards/ are committed once, even when the first agent by name never syncs', async () => {
    const { root, repo, ctxOf } = await brain()
    try {
      await writeFile(join(repo, 'about-you.md'), 'v2')
      await writeFile(join(repo, 'boards', 'mac', 'task.md'), 't2')
      await writeFile(join(repo, 'boards', 'mac', 'new.md'), 'n')
      expect(await commits(repo)).toBe(1)
      await autosync(syncContext(ctxOf('beta')), log, () => NOW) // alpha may be stopped: beta saves them
      expect(await commits(repo)).toBe(2)
      await autosync(syncContext(ctxOf('alpha')), log, () => NOW)
      expect(await commits(repo)).toBe(2)
      const shown = (await git(repo, ['show', '--name-only', '--format=', 'HEAD'])).stdout
      expect(shown).toContain('about-you.md')
      expect(shown).toContain('boards/mac/new.md')
      expect((await git(repo, ['status', '--porcelain'])).stdout).toBe('')
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('two agents syncing together make one commit', async () => {
    const { root, repo, ctxOf } = await brain()
    try {
      await writeFile(join(repo, 'about-you.md'), 'v2')
      await Promise.all([autosync(syncContext(ctxOf('alpha')), log, () => NOW), autosync(syncContext(ctxOf('beta')), log, () => NOW)])
      expect(await commits(repo)).toBe(2)
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('an unknown root file is never added', async () => {
    const { root, repo, ctxOf } = await brain()
    try {
      await writeFile(join(repo, 'about-you.md'), 'v2')
      await writeFile(join(repo, 'stray.txt'), 'x')
      await mkdir(join(repo, 'other'), { recursive: true })
      await writeFile(join(repo, 'other', 'f.md'), 'x')
      await autosync(syncContext(ctxOf('alpha')), log, () => NOW)
      expect((await git(repo, ['show', '--name-only', '--format=', 'HEAD'])).stdout.trim()).toBe('about-you.md')
      const status = (await git(repo, ['status', '--porcelain'])).stdout
      expect(status).toContain('?? stray.txt')
      expect(status).toContain('?? other/')
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('a media file or an over-size file under boards/ is held back, not committed', async () => {
    const { root, repo, ctxOf } = await brain()
    try {
      await writeFile(join(repo, 'boards', 'mac', 'shot.png'), 'x')
      await writeFile(join(repo, 'boards', 'mac', 'big.md'), Buffer.alloc(6 * 1024 * 1024))
      await writeFile(join(repo, 'boards', 'mac', 'ok.md'), 'ok')
      await autosync(syncContext(ctxOf('alpha')), log, () => NOW)
      const shown = (await git(repo, ['show', '--name-only', '--format=', 'HEAD'])).stdout
      expect(shown).toContain('boards/mac/ok.md')
      expect(shown).not.toContain('shot.png')
      expect(shown).not.toContain('big.md')
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})

describe('brain-check warning', () => {
  test('an edit older than a day is reported, a fresh one is not', async () => {
    const { root, repo, ctxOf } = await brain()
    try {
      const ctx = ctxOf('beta')
      expect(await staleRootFiles(ctx, NOW)).toEqual([])
      await writeFile(join(repo, 'about-you.md'), 'v2')
      await writeFile(join(repo, 'boards', 'mac', 'task.md'), 't2')
      const fresh = new Date(NOW - 3600_000)
      await utimes(join(repo, 'boards', 'mac', 'task.md'), fresh, fresh)
      const old = new Date(NOW - 3 * 24 * 3600_000)
      await utimes(join(repo, 'about-you.md'), old, old)
      const stale = await staleRootFiles(ctx, NOW)
      expect(stale).toEqual([{ path: 'about-you.md', days: 3 }])
      const text = formatStaleRoot(stale)
      expect(text).toContain('about-you.md')
      expect(text).not.toContain('Nothing is held back')
      expect(formatStaleRoot([])).toBe('')
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})
