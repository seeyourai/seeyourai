// A repo job on Linux can use git, and what it made comes back: the git files it may not write are made real before it starts (a
// sandbox placeholder for a missing one stops git), what a placeholder leaves behind is told from a planted pointer, and a refusal
// to pack the commits never loses the files. Real git in throwaway folders; nothing touches a real home.
// Run from the repo root: env -u TMUX -u TMUX_PANE -u TELEGRAM_BOT_TOKEN -u TELEGRAM_CHAT_ID -u NOTIFY_CMD bun test tests/job-linux-git.test.ts

import { describe, expect, test } from 'bun:test'
import { chmod, cp, link, lstat, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/core/proc.ts'
import { makeJobBundle, safeGitArgs, untrustedGitDir, type BundleGit } from '../src/workers/job-bundle.ts'
import { GIT_WRITE_DENY, gitWriteDeny, jobEnv, jobSettings, makeGitDenyReal, sandboxGitDeny, jobEnvFile, jobTmpDir } from '../src/workers/job-command.ts'
import { OUTPUT_DIR_NAME } from '../src/workers/job-outputs.ts'
import { findUnsavedWork } from '../src/workers/unsaved-work.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, RunDeps, WorkerJobPayload } from '../src/workers/worker-types.ts'
import { can, needs } from './helpers/capabilities.ts'
import { mkdtemp } from './tmp.ts'

/** What the sandbox may not write inside the checkout (the list also closes the shared temp folders of other programs). */
const inCheckout = (r: { cwd: string; settings: { sandbox: { filesystem: { denyWrite: string[] } } } | null }): string[] => r.settings!.sandbox.filesystem.denyWrite.filter(p => p.startsWith(`${r.cwd}/`))
/** The script Claude Code runs before each of a job's commands: never the job's to write either. */
const envFile = (dir: string): string => jobEnvFile(jobTmpDir(dir))

const ID = 'j-0123456789'
/** git as a job runs it (jobEnv: no global config, no hooks, the neutral identity). */
const gitIn = (cwd: string, ...args: string[]) => execCapture(['git', ...args], { cwd, env: jobEnv({ PATH: process.env.PATH, HOME: tmpdir() }) })
async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await gitIn(cwd, ...args)
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}
/** The worker's git on the job's folder, with its real arguments and isolation but no sandbox around it (one cannot start inside a job). */
const workerGit: BundleGit = (args, o) => execCapture(['git', ...safeGitArgs({ fileOk: false }), ...args], {
  cwd: o.cwd, env: { PATH: process.env.PATH, HOME: tmpdir(), LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...(o.isolate ? { GIT_DIR: join(o.cwd!, '.git') } : {}) },
})

/** A repo, a job's checkout of it with one commit of its own (`packed`), made once: each test gets its own copy, with no git to wait for. */
let made: Promise<{ root: string; base: string }> | null = null
async function makeOnce() {
  const root = await mkdtemp(join(tmpdir(), 'syai-linux-git-'))
  const origin = join(root, 'origin')
  await mkdir(origin)
  await git(origin, 'init', '-q', '-b', 'main')
  await writeFile(join(origin, 'a.txt'), 'first\n')
  await git(origin, 'add', 'a.txt')
  await git(origin, 'commit', '-q', '-m', 'first')
  await git(root, 'clone', '-q', '--no-hardlinks', origin, 'job')
  await cp(join(root, 'job'), join(root, 'packed'), { recursive: true })
  await commit(join(root, 'packed'), 'b.txt')
  return { root, base: await git(join(root, 'job'), 'rev-parse', 'HEAD') }
}
/** `withCommit`: the job already made one commit. */
async function world(withCommit = false) {
  const m = await (made ??= makeOnce())
  const root = await mkdtemp(join(tmpdir(), 'syai-linux-git-'))
  const job = join(root, 'job')
  await cp(join(m.root, withCommit ? 'packed' : 'job'), job, { recursive: true })
  await cp(join(m.root, 'origin'), join(root, 'origin'), { recursive: true })
  return { root, origin: join(root, 'origin'), job, gd: join(job, '.git'), base: m.base }
}
const commit = async (dir: string, name: string) => { await writeFile(join(dir, name), 'x\n'); await git(dir, 'add', name); await git(dir, 'commit', '-q', '-m', name) }
const there = (p: string) => lstat(p).then(() => true, () => false)
const pack = (w: Awaited<ReturnType<typeof world>>) => makeJobBundle({ jobDir: w.job, jobId: ID, baseSha: w.base, outFile: join(w.root, 'out.bundle'), git: workerGit })

describe('the git files a job may not write are made real, so git works', () => {
  test('why: git stops at a commondir it cannot read anything from (a sandbox placeholder), and works with the one the worker makes', async () => {
    const w = await world()
    await writeFile(join(w.gd, 'commondir'), '')
    const r = await gitIn(w.job, 'status')
    expect(r.code).not.toBe(0)
    expect(r.stderr).toContain('commondir')
    await rm(join(w.gd, 'commondir'))
    await makeGitDenyReal(w.job)
    expect(await git(w.job, 'status', '--porcelain')).toBe('')
  })
  test('git behaves as without them: commit, branch, stash, rebase, gc, fsck, fetch, clone, bundle', async () => {
    const w = await world()
    await makeGitDenyReal(w.job)
    await commit(w.job, 'b.txt')
    await git(w.job, 'switch', '-q', '-c', 'side', w.base)
    await commit(w.job, 'c.txt')
    await git(w.job, 'rebase', '-q', 'main')
    await writeFile(join(w.job, 'a.txt'), 'changed\n')
    await git(w.job, 'stash')
    await git(w.job, 'stash', 'pop')
    await git(w.job, 'checkout', '-q', '--', 'a.txt')
    for (const args of [['pack-refs', '--all'], ['gc', '-q'], ['fsck'], ['fetch', '-q'], ['clone', '-q', '.', join(w.root, 'again')], ['bundle', 'create', join(w.root, 'b'), 'HEAD']]) await git(w.job, ...args)
    expect(await git(w.job, 'rev-list', '--count', 'HEAD')).toBe('3')
    expect(await git(w.job, 'rev-parse', '--git-dir')).toBe('.git')
    expect(await git(w.job, 'worktree', 'list')).not.toContain('\n')
    expect(await git(w.job, 'status', '--porcelain')).toBe('')
  })
  test('after it, every protected file of .git exists, so on Linux each one is still denied by name; running it twice changes nothing', async () => {
    const w = await world()
    await rm(join(w.gd, 'hooks'), { recursive: true, force: true })
    await makeGitDenyReal(w.job)
    await makeGitDenyReal(w.job)
    expect(await sandboxGitDeny(w.job, 'linux')).toEqual(GIT_WRITE_DENY.filter(f => f !== '.gitmodules').map(f => join(w.job, f)))
    expect(await readFile(join(w.gd, 'commondir'), 'utf8')).toBe('.\n')
    expect(await there(join(w.job, '.gitmodules'))).toBe(false)
    await writeFile(join(w.job, '.gitmodules'), '')
    expect(await sandboxGitDeny(w.job, 'linux')).toEqual(gitWriteDeny(w.job))
  })
  test('macOS denies every name, there or not; Linux names none that is missing, and a job without a repo gets no .git', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-linux-norepo-'))
    await makeGitDenyReal(dir)
    expect(await there(join(dir, '.git'))).toBe(false)
    expect(await sandboxGitDeny(dir, 'darwin')).toEqual(gitWriteDeny(dir))
    expect(await sandboxGitDeny(dir, 'linux')).toEqual([])
  })
  test('the file tools stay refused all of them, whatever the command sandbox is given', () => {
    const s = jobSettings({ jobDir: '/w/j', privateDirs: [], sandboxGitDeny: [] }) as { permissions: { deny: string[] }; sandbox: { filesystem: { denyWrite: string[] } } }
    expect(s.sandbox.filesystem.denyWrite).toEqual([envFile('/w/j')])
    for (const f of gitWriteDeny('/w/j')) expect(s.permissions.deny).toEqual(expect.arrayContaining([`Edit(/${f})`, `Write(/${f})`]))
  })
})

describe('what a placeholder leaves is told from a planted pointer', () => {
  test.each([
    ['the files the worker made', async (gd: string) => makeGitDenyReal(join(gd, '..'))],
    ['empty files', async (gd: string) => { await writeFile(join(gd, 'commondir'), ''); await writeFile(join(gd, 'objects', 'info', 'alternates'), '') }],
    ['an empty file nobody may read', async (gd: string) => { await writeFile(join(gd, 'commondir'), ''); await chmod(join(gd, 'commondir'), 0) }],
    ['empty folders', async (gd: string) => { await mkdir(join(gd, 'commondir')); await mkdir(join(gd, 'objects', 'info', 'alternates')) }],
  ] as const)('%s: pass, and the commits are packed', async (_what, leave) => {
    const w = await world(true)
    await mkdir(join(w.gd, 'objects', 'info'), { recursive: true })
    await leave(w.gd)
    expect(await untrustedGitDir(w.gd)).toBeNull()
    expect(await pack(w)).toMatchObject({ kind: 'ok', commits: 1 })
  })
  test('one that names any place is still refused: each byte counts, and so does where it is', async () => {
    const plants: [string, (w: Awaited<ReturnType<typeof world>>) => Promise<unknown>][] = [
      ['commondir', w => writeFile(join(w.gd, 'commondir'), `${join(w.origin, '.git')}\n`)],
      ['commondir', w => writeFile(join(w.gd, 'commondir'), '..')], // as long as the worker's own
      ['commondir', w => writeFile(join(w.gd, 'commondir'), './../../origin/.git\n')],
      ['commondir', w => writeFile(join(w.gd, 'commondir'), '\n')],
      ['commondir', async w => { await mkdir(join(w.gd, 'commondir')); await writeFile(join(w.gd, 'commondir', 'x'), '') }],
      ['commondir', async w => { await writeFile(join(w.root, 'own'), '.\n'); await link(join(w.root, 'own'), join(w.gd, 'commondir')) }],
      ['objects/info/alternates', w => writeFile(join(w.gd, 'objects', 'info', 'alternates'), `${join(w.origin, '.git', 'objects')}\n`)],
      ['objects/info/alternates', w => writeFile(join(w.gd, 'objects', 'info', 'alternates'), '.\n')],
      ['objects/info/http-alternates', w => writeFile(join(w.gd, 'objects', 'info', 'http-alternates'), 'https://example.com/x\n')],
      ['refs/commondir', w => writeFile(join(w.gd, 'refs', 'commondir'), '.\n')],
    ]
    for (const [name, plant] of plants) {
      const w = await world(true)
      await mkdir(join(w.gd, 'objects', 'info'), { recursive: true })
      await plant(w)
      expect(await untrustedGitDir(w.gd)).toBe(`${name} points git elsewhere`)
      expect((await pack(w)).kind).toBe('failed')
    }
    const upper = await world()
    await writeFile(join(upper.gd, 'COMMONDIR'), `${join(upper.origin, '.git')}\n`)
    expect(await untrustedGitDir(upper.gd)).toBe('COMMONDIR points git elsewhere')
    const w = await world()
    await symlink(join(w.origin, '.git'), join(w.gd, 'commondir'))
    expect(await untrustedGitDir(w.gd)).toBe('commondir is a symbolic link')
  })
  test('a planted pointer beside an empty leftover: refused, and nothing is removed', async () => {
    const w = await world()
    await writeFile(join(w.gd, 'commondir'), '')
    await mkdir(join(w.gd, 'objects', 'info'), { recursive: true })
    await writeFile(join(w.gd, 'objects', 'info', 'alternates'), `${join(w.origin, '.git', 'objects')}\n`)
    expect((await pack(w)).kind).toBe('failed')
    expect(await there(join(w.gd, 'commondir'))).toBe(true)
  })
  test('a folder left by a stopped worker is judged the same way: unsent commits keep it, none lets it go', async () => {
    const w = await world()
    await writeFile(join(w.gd, 'commondir'), '')
    expect(await findUnsavedWork(w.job, { git: workerGit })).toEqual({ keep: false, why: '' })
    await makeGitDenyReal(w.job)
    await commit(w.job, 'b.txt')
    expect((await findUnsavedWork(w.job, { git: workerGit })).why).toContain('1 commit that no remote branch has')
  })
})

/** Run a repo job whose agent is a shell script (`body`, started in the checkout), with real git around it. */
async function runRepoJob(body: string, platform?: NodeJS.Platform) {
  const w = await world()
  const home = join(w.root, 'home')
  const user = join(w.root, 'user')
  await mkdir(home); await mkdir(user)
  const fake = join(user, 'fake-sdk')
  await writeFile(fake, `#!/bin/bash
SEEN=${JSON.stringify(user)}
cat > /dev/null
while [ $# -gt 0 ]; do [ "$1" = "--cwd" ] && CWD="$2"; [ "$1" = "--settings" ] && cp "$2" "$SEEN/settings.json"; shift; done
cd "$CWD"; pwd > "$SEEN/cwd"
(${body}) > "$SEEN/out" 2>&1
echo '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"apiKeyHelper","claude_code_version":"2.1.337"}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Did it.","total_cost_usd":0.01,"usage":{"input_tokens":10,"output_tokens":5}}'
`)
  await chmod(fake, 0o755)
  const calls: string[] = []
  const finished: Record<string, unknown>[] = []
  const lnk: JobLink = {
    report: async () => ({ cancel: false }),
    sendFile: async f => { calls.push(`file ${f.name} ${f.data.toString()}`); return { ok: true } },
    sendBundle: async b => { calls.push(`bundle ${b.commits}`); return { ok: true } },
    finish: async b => { calls.push('finish'); finished.push(b as never) },
  }
  const d = {
    home, tailnet: {} as never, claudeBin: '/bin/true', userHome: user, botDirs: [], toolServer: null, allowLocalRepo: true,
    env: { PATH: process.env.PATH, HOME: user }, jobSdk: [fake], apiKey: async () => ({ key: 'sk-ant-fake-example-key-0002', from: 'this computer' }),
    beat: () => () => {}, log: () => {}, jobSandbox: async () => ({ ok: true }), ...(platform ? { platform } : {}),
  } as unknown as RunDeps
  const payload: WorkerJobPayload = { id: ID, prompt: 'fix the latch', timeoutSec: 60, jobKey: 'k', runner: 'agent-sdk', repo: w.origin, files: true }
  await runJob(payload, lnk, d, () => {})
  const read = (n: string) => readFile(join(user, n), 'utf8').then(s => s.trim(), () => '')
  return { calls, end: finished[0]!, out: await read('out'), cwd: await read('cwd'), settings: JSON.parse(await read('settings.json') || 'null') as { sandbox: { filesystem: { denyWrite: string[] } } } | null }
}

describe('the end of a repo job', () => {
  test('commits that are refused do not take the returned files with them', async () => {
    const r = await runRepoJob(`echo shot > ${OUTPUT_DIR_NAME}/page.png; rm -f .git/commondir; echo /somewhere/else > .git/commondir`)
    expect(r.calls).toEqual(['file page.png shot\n', 'finish'])
    expect(r.end).toMatchObject({ status: 'done', commitsLost: expect.stringMatching(/could not pack the commits.*Do not run git in it/) })
    expect(r.end).not.toHaveProperty('filesLeft')
  })
  // Packing the commits runs git in a sandbox of its own on a Mac, which a job's sandbox cannot start.
  const packs = process.platform === 'darwin' ? needs('sandbox-exec').test : test
  packs('the commits go first, then the files: a stopped job has little time left', async () => {
    const r = await runRepoJob(`echo shot > ${OUTPUT_DIR_NAME}/page.png; echo x > new.txt; git add new.txt; git -c user.name=a -c user.email=a@example.com commit -qm x`)
    expect(r.calls).toEqual(['bundle 1', 'file page.png shot\n', 'finish'])
  })
  test.skipIf(!can('sandbox-exec') && !can('bwrap'))('commits come back when the job cloned its checkout into its own temp folder (git hard-links the copy)', async () => {
    const r = await runRepoJob(`. "$CLAUDE_ENV_FILE"; echo x > new.txt; git add new.txt; git -c user.name=a -c user.email=a@example.com commit -qm x; git clone -q . "$TMPDIR/scratch" && ls -l .git/objects/$(git rev-parse HEAD | cut -c1-2)`)
    expect(r.out).toMatch(/^-\S+\s+2 /m)
    expect(r.calls).toEqual(['bundle 1', 'finish'])
    expect(r.end).not.toHaveProperty('commitsLost')
  })
  test('the limits on returned files hold there too: a link is left out and said', async () => {
    const r = await runRepoJob(`echo shot > ${OUTPUT_DIR_NAME}/page.png; ln -s /etc/hosts ${OUTPUT_DIR_NAME}/hosts.txt; echo /somewhere/else > .git/commondir`)
    expect(r.calls).toEqual(['file page.png shot\n', 'finish'])
    expect(r.end.filesLeft).toEqual([{ name: 'hosts.txt', why: 'it is a link' }])
  })
  test('on Linux the job starts with the files made and named, and its git answers', async () => {
    const r = await runRepoJob('git status --porcelain && git log --oneline | wc -l && cat .git/commondir', 'linux')
    expect(r.out.split('\n').map(l => l.trim())).toEqual(['1', '.'])
    expect(inCheckout(r)).toEqual([...GIT_WRITE_DENY.filter(f => f !== '.gitmodules').map(f => join(r.cwd, f)), envFile(r.cwd)])
  })
  test('on macOS nothing is put in .git, and every name is denied', async () => {
    const r = await runRepoJob('ls .git', 'darwin')
    expect(r.out.split('\n')).not.toContain('commondir')
    expect(inCheckout(r)).toEqual([...gitWriteDeny(r.cwd), envFile(r.cwd)])
  })
})

needs('bwrap').describe('real bubblewrap, mounting as Claude Code\'s sandbox does', () => {
  const run = (dir: string, mounts: string[], script: string) => execCapture(['bwrap', '--unshare-all', '--die-with-parent', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--bind', dir, dir, ...mounts, '--chdir', dir, 'sh', '-c', script], { env: jobEnv({ PATH: process.env.PATH, HOME: tmpdir() }) })
  test('a placeholder for a missing commondir stops git; real files mounted read-only do not, and cannot be written, replaced or removed', async () => {
    const w = await world()
    expect((await run(w.job, ['--ro-bind', '/dev/null', join(w.gd, 'commondir')], 'git status')).code).not.toBe(0)
    // What bubblewrap itself left at the name is empty: not a planted pointer.
    expect(await untrustedGitDir(w.gd)).toBeNull()
    await rm(join(w.gd, 'commondir'), { force: true })
    await makeGitDenyReal(w.job)
    const mounts = (await sandboxGitDeny(w.job, 'linux')).flatMap(f => ['--ro-bind', f, f])
    const r = await run(w.job, mounts, 'echo b > b.txt && git add b.txt && git commit -qm b && git status --porcelain && echo GIT-OK; for f in commondir config config.worktree objects/info/alternates hooks/x; do (echo x > .git/$f) 2>/dev/null && echo "WROTE $f"; done; for f in commondir objects/info/alternates; do rm -f .git/$f 2>/dev/null && echo "REMOVED $f"; mv .git/$f .git/moved 2>/dev/null && echo "MOVED $f"; done; echo END')
    expect(r.stdout.trim().split('\n')).toEqual(['GIT-OK', 'END'])
    expect(await untrustedGitDir(w.gd)).toBeNull()
    expect(await pack(w)).toMatchObject({ kind: 'ok', commits: 1 })
  })
})
