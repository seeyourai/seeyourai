// A clone's folder is kept, not deleted, when it holds git work that exists nowhere else (src/lib/jobs/unsaved-work.ts).
// Real git in throwaway folders; nothing touches a real home. git runs here without the sandbox (the test passes its own git).
// Run from the repo root: env -u TMUX -u TMUX_PANE bun test tests/unsaved-work.test.ts

import { describe, expect, test } from 'bun:test'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { safeGitArgs, type BundleGit } from '../src/lib/jobs/job-bundle.ts'
import { findUnsavedWork, unsavedWorkWords } from '../src/lib/jobs/unsaved-work.ts'
import { keepJobDir } from '../src/lib/jobs/workspace.ts'
import { execCapture } from '../src/lib/system/proc.ts'
import { mkdtemp } from './tmp.ts'

async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await execCapture(['git', '-c', 'gc.auto=0', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd })
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}
const commit = async (dir: string, file: string, msg: string) => { await writeFile(join(dir, file), `${msg}\n`); await git(dir, 'add', file); await git(dir, 'commit', '-q', '-m', msg) }
const plainGit: BundleGit = (args, o) => execCapture(['git', ...safeGitArgs({ fileOk: false }), ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...(o.isolate && o.cwd ? { GIT_DIR: join(o.cwd, '.git') } : {}) } })

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'syai-unsaved-'))
  const origin = join(root, 'origin')
  await mkdir(origin)
  await git(origin, 'init')
  await commit(origin, 'a.txt', 'first')
  const folder = join(root, 'folder')
  await mkdir(folder)
  return { root, origin, folder }
}
const scan = (dir: string) => findUnsavedWork(dir, { git: plainGit })

describe('findUnsavedWork', () => {
  test('a folder with no repository is not kept', async () => {
    const w = await world()
    await writeFile(join(w.folder, 'notes.txt'), 'hi')
    expect((await scan(w.folder)).keep).toBe(false)
  })
  test('a clone with nothing new is not kept', async () => {
    const w = await world()
    await git(w.folder, 'clone', '-q', '--no-hardlinks', w.origin, join(w.folder, 'demo-repo'))
    expect((await scan(w.folder)).keep).toBe(false)
  })
  test('commits no remote branch has: kept (a repo a few levels down)', async () => {
    const w = await world()
    const repo = join(w.folder, 'work', 'demo-repo')
    await mkdir(join(w.folder, 'work'))
    await git(w.folder, 'clone', '-q', '--no-hardlinks', w.origin, repo)
    await commit(repo, 'b.txt', 'second')
    const r = await scan(w.folder)
    expect(r.keep).toBe(true)
    expect(r.why).toContain('1 commit that no remote branch has')
  })
  test('stashed work, with every commit pushed: kept', async () => {
    const w = await world()
    const repo = join(w.folder, 'demo-repo')
    await git(w.folder, 'clone', '-q', '--no-hardlinks', w.origin, repo)
    await writeFile(join(repo, 'a.txt'), 'changed, then stashed')
    await git(repo, 'stash', '-q')
    expect((await scan(w.folder)).keep).toBe(true)
  })
  test('a repository made in the folder itself, with a commit: kept', async () => {
    const w = await world()
    await git(w.folder, 'init')
    await commit(w.folder, 'a.txt', 'mine')
    expect((await scan(w.folder)).keep).toBe(true)
  })
  test('an empty new repository is not kept', async () => {
    const w = await world()
    await git(w.folder, 'init')
    expect((await scan(w.folder)).keep).toBe(false)
  })
  test('a changed tracked file: kept; an untracked one alone: not', async () => {
    const w = await world()
    const repo = join(w.folder, 'demo-repo')
    await git(w.folder, 'clone', '-q', '--no-hardlinks', w.origin, repo)
    await writeFile(join(repo, 'new.txt'), 'x')
    expect((await scan(w.folder)).keep).toBe(false)
    await writeFile(join(repo, 'a.txt'), 'changed\n')
    const r = await scan(w.folder)
    expect(r.keep).toBe(true)
    expect(r.why).toContain('changes to tracked files')
  })
  test('a commit that is on a remote branch is not kept', async () => {
    const w = await world()
    const repo = join(w.folder, 'demo-repo')
    await git(w.folder, 'clone', '-q', '--no-hardlinks', w.origin, repo)
    await commit(repo, 'b.txt', 'second')
    await git(repo, 'update-ref', 'refs/remotes/origin/extra', 'HEAD')
    expect((await scan(w.folder)).keep).toBe(false)
  })
  test('a repository that cannot be judged is kept: a link in its .git, a config that names a program, no git', async () => {
    const w = await world()
    const repo = join(w.folder, 'demo-repo')
    await git(w.folder, 'clone', '-q', '--no-hardlinks', w.origin, repo)
    expect((await scan(w.folder)).keep).toBe(false)
    await git(repo, 'config', 'core.fsmonitor', '/bin/echo')
    const cfg = await scan(w.folder)
    expect(cfg.keep).toBe(true)
    expect(cfg.why).toContain('was not looked at')
    await git(repo, 'config', '--unset', 'core.fsmonitor')
    await symlink(w.root, join(repo, '.git', 'objects', 'info', 'elsewhere'))
    expect((await scan(w.folder)).keep).toBe(true)
    // git that cannot run at all: kept, never "nothing found"
    const broken: BundleGit = async () => ({ code: 127, stdout: '', stderr: 'no sandbox' })
    const w2 = await world()
    await git(w2.folder, 'clone', '-q', '--no-hardlinks', w2.origin, join(w2.folder, 'demo-repo'))
    expect((await findUnsavedWork(w2.folder, { git: broken })).keep).toBe(true)
  })
  test('a .git that is a link or a file is kept without running git', async () => {
    const w = await world()
    const repo = join(w.folder, 'demo-repo')
    await mkdir(repo)
    await symlink(join(w.origin, '.git'), join(repo, '.git'))
    let ran = 0
    const spy: BundleGit = async () => { ran++; return { code: 0, stdout: '', stderr: '' } }
    const r = await findUnsavedWork(w.folder, { git: spy })
    expect(r.keep).toBe(true)
    expect(ran).toBe(0)
  })
  test('links are not followed and node_modules is skipped; a repo too deep is not found', async () => {
    const w = await world()
    const other = join(w.root, 'other')
    await mkdir(other)
    await git(other, 'init')
    await commit(other, 'a.txt', 'elsewhere')
    await symlink(other, join(w.folder, 'link'))
    await mkdir(join(w.folder, 'node_modules', 'pkg'), { recursive: true })
    await git(join(w.folder, 'node_modules', 'pkg'), 'init')
    await commit(join(w.folder, 'node_modules', 'pkg'), 'a.txt', 'dep')
    const deep = join(w.folder, 'a', 'b', 'c', 'd')
    await mkdir(deep, { recursive: true })
    await git(deep, 'init')
    await commit(deep, 'a.txt', 'too deep')
    expect((await scan(w.folder)).keep).toBe(false)
  })
})

describe('keeping the folder', () => {
  test('keepJobDir moves it aside and the words say where', async () => {
    const w = await world()
    const root = join(w.root, 'jobs')
    await mkdir(join(root, 'j-0123456789'), { recursive: true })
    await writeFile(join(root, 'j-0123456789', 'f.txt'), 'x')
    const k = await keepJobDir(w.root, 'j-0123456789', [], root)
    expect(k.kept).toBe(true)
    if (!k.kept) return
    const words = unsavedWorkWords('demo-repo has 2 commits that no remote branch has', { computer: 'demo-host', dir: k.dir, days: 3 })
    expect(words).toContain('kept on demo-host')
    expect(words).toContain(k.dir)
    expect(unsavedWorkWords('x', null)).toContain('could not be kept')
  })
})
