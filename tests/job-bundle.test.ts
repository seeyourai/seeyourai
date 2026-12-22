// A repo job's commits, brought back (src/workers/job-bundle.ts): packing, the size cap, what a bundle may hold, and the fetch.
// Real git in throwaway folders; nothing touches a real home.
// Run from the repo root: env -u TMUX -u TMUX_PANE -u TELEGRAM_BOT_TOKEN -u TELEGRAM_CHAT_ID -u NOTIFY_CMD bun test tests/job-bundle.test.ts

import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { generateKeyPairSync } from 'node:crypto'
import { link, lstat, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { BUNDLE_MAX_REFS, untrustedGitDir, bundleNote, checkBundleRefs, commitsReadyLine, fetchFromRemote, fetchJobBundle, headOf, inspectBundle, jobRefName, bundleLostWhy, makeJobBundle, repoKey, safeGitArgs, sandboxedGit, type BundleGit } from '../src/workers/job-bundle.ts'
import { runSandboxed, sandboxKind } from '../src/workers/job-sandbox.ts'
import { prepareJobWorktree } from '../src/workers/repo.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { mkdtemp } from './tmp.ts'
import { eventLine } from '../src/workers/job-words.ts'

const ID = 'j-0123456789'
const SHA = 'a'.repeat(40)

async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await execCapture(['git', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd })
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}
const commit = async (dir: string, file: string, msg: string) => { await writeFile(join(dir, file), `${msg}\n`); await git(dir, 'add', file); await git(dir, 'commit', '-q', '-m', msg) }

/** A "repo" with one commit, a job checkout cloned from it, and the starter's own checkout cloned from it. */
async function world() {
  const root = await mkdtemp(join(tmpdir(), 'syai-bundle-'))
  const origin = join(root, 'origin')
  await mkdir(origin)
  await git(origin, 'init')
  await commit(origin, 'a.txt', 'first')
  const jobDir = join(root, 'job')
  const mine = join(root, 'mine')
  await git(root, 'clone', '-q', '--no-hardlinks', origin, jobDir)
  await git(root, 'clone', '-q', origin, mine)
  const base = (await git(jobDir, 'rev-parse', 'HEAD')).trim()
  return { root, origin, jobDir, mine, base, out: join(root, 'out.bundle') }
}

describe('what a bundle may hold', () => {
  test('only this job\'s own branches', () => {
    const ok = (ref: string) => checkBundleRefs(ID, [{ sha: SHA, ref }])
    expect(ok(`refs/heads/job/${ID}`).ok).toBe(true)
    expect(ok(`refs/heads/job/${ID}-fix-latch`).ok).toBe(true)
    for (const bad of ['HEAD', 'refs/heads/main', 'refs/tags/v1', `refs/heads/job/j-aaaaaaaaaa`, `refs/heads/job/${ID}/x`, `refs/heads/job/${ID}-..x`, `refs/heads/job/${ID}x`, 'refs/remotes/origin/main']) {
      expect(ok(bad).ok).toBe(false)
    }
  })
  test('no refs, too many, a repeat, or a sha that is not one', () => {
    expect(checkBundleRefs(ID, []).ok).toBe(false)
    const many = Array.from({ length: BUNDLE_MAX_REFS + 1 }, (_, i) => ({ sha: SHA, ref: `refs/heads/job/${ID}-b${i}` }))
    expect(checkBundleRefs(ID, many).ok).toBe(false)
    expect(checkBundleRefs(ID, [{ sha: SHA, ref: jobRefName(ID) }, { sha: SHA, ref: jobRefName(ID) }]).ok).toBe(false)
    expect(checkBundleRefs(ID, [{ sha: 'zz', ref: jobRefName(ID) }]).ok).toBe(false)
  })
  test('repo URLs compare by host and path', () => {
    expect(repoKey('git@example.com:org/app.git')).toBe(repoKey('https://example.com/org/app'))
    expect(repoKey('https://user:pw@Example.com/org/App.git/')).toBe(repoKey('ssh://git@example.com/org/app'))
    expect(repoKey('https://example.com/org/other')).not.toBe(repoKey('https://example.com/org/app'))
  })
})

needs('sandbox-exec').describe('packing a job\'s commits', () => {
  test('two commits come back as the one ref job/<id>; a side branch the job made is not sent', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    await commit(w.jobDir, 'c.txt', 'third')
    const tip = (await git(w.jobDir, 'rev-parse', 'HEAD')).trim()
    await git(w.jobDir, 'checkout', '-q', '-b', 'side/idea', w.base)
    await commit(w.jobDir, 'd.txt', 'side work')
    await git(w.jobDir, 'checkout', '-q', '--detach', tip)
    const made = await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })
    expect(made.kind).toBe('ok')
    if (made.kind !== 'ok') return
    expect(made.commits).toBe(2)
    const seen = await inspectBundle(w.out, ID)
    expect(seen.ok && seen.refs.map(r => `${r.ref} ${r.sha}`)).toEqual([`refs/heads/job/${ID} ${tip}`])
    expect((await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })).ok).toBe(true)
    expect((await git(w.mine, 'rev-parse', `job/${ID}`)).trim()).toBe(tip)
    expect(await git(w.mine, 'for-each-ref', '--format=%(refname)', 'refs/heads/job')).toBe(`refs/heads/job/${ID}`)
    expect(commitsReadyLine(ID, { commits: 2 })).toBe(`2 commits ready: seeyourai job fetch ${ID}`)
  })
  test('a job that added nothing sends nothing', async () => {
    const w = await world()
    expect((await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).kind).toBe('none')
    expect(bundleNote({ kind: 'none' }, null, ID)).toBe('')
  })
  test('over the size limit the commits are not sent and the result says so', async () => {
    const w = await world()
    await writeFile(join(w.jobDir, 'big.bin'), Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 251)))
    await git(w.jobDir, 'add', '.')
    await git(w.jobDir, 'commit', '-q', '-m', 'big')
    const made = await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out, maxBytes: 100 })
    expect(made.kind).toBe('toobig')
    expect(await stat(w.out).then(() => true, () => false)).toBe(false)
    expect(bundleNote(made, null, ID)).toContain('NOT sent')
    // The same commit under the real limit goes.
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).toMatchObject({ kind: 'ok' })
  })
  test('a checkout whose .git is not a plain folder is refused, and its hooks never run', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    const marker = join(w.root, 'hook-ran')
    await mkdir(join(w.jobDir, '.git', 'hooks'), { recursive: true })
    for (const hook of ['reference-transaction', 'pre-auto-gc', 'post-checkout']) {
      await writeFile(join(w.jobDir, '.git', 'hooks', hook), `#!/bin/sh\necho ${hook} >> ${JSON.stringify(marker)}\n`, { mode: 0o755 })
    }
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).toMatchObject({ kind: 'ok' })
    expect(await readFile(marker, 'utf8').catch(() => 'never')).toBe('never')
    // A config that names a program for git to run is refused outright.
    await git(w.jobDir, 'config', 'core.fsmonitor', `touch ${marker}`)
    expect((await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).kind).toBe('failed')
    expect(await readFile(marker, 'utf8').catch(() => 'never')).toBe('never')
    const gitfile = await mkdtemp(join(tmpdir(), 'syai-bundle-gf-'))
    await writeFile(join(gitfile, '.git'), 'gitdir: /somewhere/else\n')
    expect((await makeJobBundle({ jobDir: gitfile, jobId: ID, baseSha: w.base, outFile: w.out })).kind).toBe('failed')
    expect(await headOf(gitfile)).toBeNull()
  })
})

describe('a job cannot make the worker bundle another repository (links planted in its .git)', () => {
  /** The reviewer's probe: a victim repo the sandbox hides from the job, with a secret on a branch of its own. */
  async function victim(root: string) {
    const v = join(root, 'victim')
    await mkdir(v)
    await git(v, 'init')
    await commit(v, 'a.txt', 'victim first')
    await git(v, 'checkout', '-q', '-b', 'private-feature')
    await commit(v, 'secret.txt', 'TOP-SECRET-VALUE')
    await git(v, 'gc', '-q')
    return v
  }
  test('objects/pack and packed-refs linked to the victim: refused, nothing bundled, no secret reaches the starter', async () => {
    const w = await world()
    const v = await victim(w.root)
    await commit(w.jobDir, 'mine.txt', 'my honest commit')
    await rm(join(w.jobDir, '.git', 'objects', 'pack'), { recursive: true, force: true })
    await symlink(join(v, '.git', 'objects', 'pack'), join(w.jobDir, '.git', 'objects', 'pack'))
    await rm(join(w.jobDir, '.git', 'packed-refs'), { force: true })
    await symlink(join(v, '.git', 'packed-refs'), join(w.jobDir, '.git', 'packed-refs'))
    expect(await untrustedGitDir(join(w.jobDir, '.git'))).toContain('symbolic link')
    const made = await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })
    expect(made.kind).toBe('failed')
    expect(await stat(w.out).then(() => true, () => false)).toBe(false)
    expect(await git(w.mine, 'for-each-ref', 'refs/heads/job')).toBe('')
    expect(bundleNote(made, null, ID)).toContain('could not be packed')
  })
  test('commondir, alternates, http-alternates, a linked refs folder and a hard-linked file are each refused', async () => {
    for (const plant of [
      async (w: Awaited<ReturnType<typeof world>>, v: string) => writeFile(join(w.jobDir, '.git', 'commondir'), `${join(v, '.git')}\n`),
      async (w: Awaited<ReturnType<typeof world>>, v: string) => { await mkdir(join(w.jobDir, '.git', 'objects', 'info'), { recursive: true }); await writeFile(join(w.jobDir, '.git', 'objects', 'info', 'alternates'), `${join(v, '.git', 'objects')}\n`) },
      async (w: Awaited<ReturnType<typeof world>>, v: string) => { await mkdir(join(w.jobDir, '.git', 'objects', 'info'), { recursive: true }); await writeFile(join(w.jobDir, '.git', 'objects', 'info', 'http-alternates'), `${v}\n`) },
      async (w: Awaited<ReturnType<typeof world>>, v: string) => { await rm(join(w.jobDir, '.git', 'refs', 'heads'), { recursive: true, force: true }); await symlink(join(v, '.git', 'refs', 'heads'), join(w.jobDir, '.git', 'refs', 'heads')) },
      async (w: Awaited<ReturnType<typeof world>>, v: string) => { await link(join(v, 'secret.txt'), join(w.jobDir, '.git', 'smuggled')) },
    ]) {
      const w = await world()
      const v = await victim(w.root)
      await commit(w.jobDir, 'mine.txt', 'my honest commit')
      await plant(w, v)
      const made = await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })
      expect(made.kind).toBe('failed')
      expect(await stat(w.out).then(() => true, () => false)).toBe(false)
    }
  }, 20_000) // five whole repos, each committed and bundled
  needs('sandbox-exec').test('an honest clone with commits passes the walk, and the victim\'s branch is never in the bundle', async () => {
    const w = await world()
    const v = await victim(w.root)
    await commit(w.jobDir, 'mine.txt', 'my honest commit')
    expect(await untrustedGitDir(join(w.jobDir, '.git'))).toBeNull()
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).toMatchObject({ kind: 'ok' })
    const text = (await readFile(w.out)).toString('latin1')
    expect(text).not.toContain('private-feature')
    expect(await git(v, 'rev-parse', 'private-feature')).not.toBe('')
  })
})

describe('the walk of a job\'s .git survives git\'s own housekeeping', () => {
  const noSleep = () => { const waits: number[] = []; return { waits, sleep: async (ms: number) => { waits.push(ms) } } }
  /** An lstat that reports one named entry missing for its first `times` looks (a lock file git removed mid-walk). */
  const flaky = (name: string, times: number) => { let n = 0; return (async (p: string, ...rest: unknown[]) => { if (p.endsWith(name) && n++ < times) throw new Error('ENOENT'); return (lstat as (...a: unknown[]) => unknown)(p, ...rest) }) as typeof lstat }
  test('an entry that vanishes on the first walk and is back on the second passes', async () => {
    const w = await world()
    const gd = join(w.jobDir, '.git')
    await writeFile(join(gd, 'maintenance.lock'), '')
    const s = noSleep()
    expect(await untrustedGitDir(gd, { sleep: s.sleep, lstat: flaky('maintenance.lock', 1) })).toBeNull()
    expect(s.waits.length).toBe(1)
  })
  test('an entry that vanishes on every walk refuses after three attempts', async () => {
    const w = await world()
    const gd = join(w.jobDir, '.git')
    await writeFile(join(gd, 'maintenance.lock'), '')
    const s = noSleep()
    expect(await untrustedGitDir(gd, { sleep: s.sleep, lstat: flaky('maintenance.lock', 99) })).toContain('maintenance.lock vanished while it was checked')
    expect(s.waits.length).toBe(2)
  })
  test('a symbolic link refuses on the first attempt, with no wait', async () => {
    const w = await world()
    const gd = join(w.jobDir, '.git')
    await symlink(w.root, join(gd, 'sneaky'))
    const s = noSleep()
    expect(await untrustedGitDir(gd, { sleep: s.sleep })).toContain('symbolic link')
    expect(s.waits).toEqual([])
  })
})

describe('a hostile or broken bundle is refused', () => {
  /** A bundle made by hand, naming whatever refs we like. */
  async function hostile(w: Awaited<ReturnType<typeof world>>, ref: string) {
    await commit(w.jobDir, 'evil.txt', 'evil')
    await git(w.jobDir, 'update-ref', ref, 'HEAD')
    await git(w.jobDir, 'bundle', 'create', w.out, ref, '--not', w.base)
  }
  for (const ref of ['refs/heads/main', 'refs/tags/v9', 'refs/heads/job/j-aaaaaaaaaa']) {
    test(`a ref outside this job's own branches (${ref})`, async () => {
      const w = await world()
      await hostile(w, ref)
      const mainBefore = (await git(w.mine, 'rev-parse', 'main')).trim()
      const r = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })
      expect(r.ok).toBe(false)
      expect(!r.ok && r.error).toContain('refused')
      expect((await git(w.mine, 'rev-parse', 'main')).trim()).toBe(mainBefore)
      expect((await git(w.mine, 'for-each-ref', '--format=%(refname)')).split('\n').filter(x => x.includes('evil') || x.includes('v9') || x.includes('job/'))).toEqual([])
      expect((await inspectBundle(w.out, ID)).ok).toBe(false)
    })
  }
  test('something that is not a bundle at all', async () => {
    const w = await world()
    await writeFile(w.out, 'this is not a bundle\n')
    expect((await inspectBundle(w.out, ID)).ok).toBe(false)
    expect((await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })).ok).toBe(false)
  })
  test('a bundle that does not verify here (it builds on a commit this checkout lacks)', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'unpublished base')
    const lost = (await git(w.jobDir, 'rev-parse', 'HEAD')).trim()
    await commit(w.jobDir, 'c.txt', 'on top')
    await git(w.jobDir, 'update-ref', jobRefName(ID), 'HEAD')
    await git(w.jobDir, 'bundle', 'create', w.out, jobRefName(ID), '--not', lost)
    const r = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toContain('does not have the commit the job started from: run git fetch in this checkout first')
    expect(await git(w.mine, 'for-each-ref', 'refs/heads/job')).toBe('')
  })
  needs('sandbox-exec').test('a checkout that is only behind its remote is fetched once, and then the commits land', async () => {
    const w = await world()
    // The repo moved on after this checkout was cloned; the job started from the newer commit.
    await commit(w.origin, 'b.txt', 'published later')
    await git(w.jobDir, 'pull', '-q', '--ff-only')
    const start = (await git(w.jobDir, 'rev-parse', 'HEAD')).trim()
    await commit(w.jobDir, 'c.txt', 'job work')
    const tip = (await git(w.jobDir, 'rev-parse', 'HEAD')).trim()
    expect((await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: start, outFile: w.out })).kind).toBe('ok')
    const calls: string[] = []
    const r = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine, expectRepo: w.origin, remoteFetch: async (cwd, remote) => { calls.push(remote); return fetchFromRemote(cwd, remote) } })
    expect(r.ok).toBe(true)
    expect(calls).toEqual(['origin'])
    expect((await git(w.mine, 'rev-parse', `job/${ID}`)).trim()).toBe(tip)
  })
  test('still missing after one fetch: it says to run git fetch first, and fetches only once', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'unpublished base')
    const lost = (await git(w.jobDir, 'rev-parse', 'HEAD')).trim()
    await commit(w.jobDir, 'c.txt', 'on top')
    await git(w.jobDir, 'update-ref', jobRefName(ID), 'HEAD')
    await git(w.jobDir, 'bundle', 'create', w.out, jobRefName(ID), '--not', lost)
    let calls = 0
    const r = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine, remoteFetch: async (cwd, remote) => { calls++; return fetchFromRemote(cwd, remote) } })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toBe('this checkout does not have the commit the job started from (it is still missing after git fetch origin): run git fetch in this checkout first, then try again')
    expect(calls).toBe(1)
    expect(await git(w.mine, 'for-each-ref', 'refs/heads/job')).toBe('')
  })
  test('a fetch that fails says so, and what to do', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'unpublished base')
    const lost = (await git(w.jobDir, 'rev-parse', 'HEAD')).trim()
    await commit(w.jobDir, 'c.txt', 'on top')
    await git(w.jobDir, 'update-ref', jobRefName(ID), 'HEAD')
    await git(w.jobDir, 'bundle', 'create', w.out, jobRefName(ID), '--not', lost)
    const r = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine, remoteFetch: async () => ({ code: 128, stdout: '', stderr: 'fatal: could not read from remote repository' }) })
    expect(!r.ok && r.error).toContain('git fetch origin failed: fatal: could not read from remote repository')
    expect(!r.ok && r.error).toContain('run git fetch in this checkout first')
  })
  needs('sandbox-exec').test('a cut-off bundle', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })
    const bytes = await readFile(w.out)
    await writeFile(w.out, bytes.subarray(0, bytes.length - 40))
    const r = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })
    expect(r.ok).toBe(false)
    expect(await git(w.mine, 'for-each-ref', 'refs/heads/job')).toBe('')
  })
})

describe('fetching into the starter\'s own checkout', () => {
  needs('sandbox-exec').test('main and the current branch do not move; hooks do not run; fetching again changes nothing', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    await commit(w.jobDir, 'c.txt', 'third')
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).toMatchObject({ kind: 'ok' })
    await git(w.mine, 'checkout', '-q', '-b', 'my-work')
    await commit(w.mine, 'mine.txt', 'my own commit')
    const marker = join(w.root, 'mine-hook-ran')
    await mkdir(join(w.mine, '.git', 'hooks'), { recursive: true })
    for (const hook of ['reference-transaction', 'post-checkout', 'post-merge', 'pre-auto-gc']) {
      await writeFile(join(w.mine, '.git', 'hooks', hook), `#!/bin/sh\necho ${hook} >> ${JSON.stringify(marker)}\n`, { mode: 0o755 })
    }
    const before = { main: await git(w.mine, 'rev-parse', 'main'), mine: await git(w.mine, 'rev-parse', 'my-work'), head: await git(w.mine, 'symbolic-ref', 'HEAD'), status: await git(w.mine, 'status', '--porcelain') }
    const r = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })
    expect(r.ok).toBe(true)
    expect(await git(w.mine, 'rev-parse', 'main')).toBe(before.main)
    expect(await git(w.mine, 'rev-parse', 'my-work')).toBe(before.mine)
    expect(await git(w.mine, 'symbolic-ref', 'HEAD')).toBe(before.head)
    expect(await git(w.mine, 'status', '--porcelain')).toBe(before.status)
    expect((await git(w.mine, 'for-each-ref', '--format=%(refname)', 'refs/heads')).split('\n').sort()).toEqual(['refs/heads/job/' + ID, 'refs/heads/main', 'refs/heads/my-work'].sort())
    expect((await git(w.mine, 'rev-parse', `job/${ID}`)).trim()).toBe((await git(w.jobDir, 'rev-parse', 'HEAD')).trim())
    expect(await readFile(marker, 'utf8').catch(() => 'never')).toBe('never')
    expect((await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })).ok).toBe(true)
  })
  test('a job/<id> branch that already differs is not overwritten', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })
    await git(w.mine, 'branch', `job/${ID}`, 'main')
    const r = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })
    expect(r.ok).toBe(false)
    expect((await git(w.mine, 'rev-parse', `job/${ID}`)).trim()).toBe(w.base)
  })
  needs('sandbox-exec').test('with a repo named, a checkout of another repo is refused; a folder that is no checkout is refused', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })
    await git(w.mine, 'remote', 'set-url', 'origin', 'https://example.com/org/app.git')
    const wrong = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine, expectRepo: 'https://example.com/org/other.git' })
    expect(wrong.ok).toBe(false)
    expect(await git(w.mine, 'for-each-ref', 'refs/heads/job')).toBe('')
    expect((await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine, expectRepo: 'git@example.com:org/app.git' })).ok).toBe(true)
    const plain = await mkdtemp(join(tmpdir(), 'syai-bundle-plain-'))
    expect((await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: plain })).ok).toBe(false)
  })
})

describe('fetch does not trust the checkout\'s own config, and never creates or guesses a folder', () => {
  test('insteadOf plus core.sshCommand in the target checkout runs nothing', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })
    const marker = join(w.root, 'ssh-ran')
    await git(w.mine, 'config', 'core.sshCommand', `sh -c "echo ran >> ${marker}" #`)
    await git(w.mine, 'config', `url.ssh://evil.example.com/.insteadOf`, '/')
    await git(w.mine, 'config', 'protocol.ext.allow', 'always')
    await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })
    expect(await readFile(marker, 'utf8').catch(() => 'never')).toBe('never')
  })
  needs('sandbox-exec').test('a folder that does not exist is not created; a subfolder of a checkout is refused unless the caller is its own cwd', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).toMatchObject({ kind: 'ok' })
    const nope = join(w.root, 'not-yet')
    const r = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: nope })
    expect(r.ok).toBe(false)
    expect(await stat(nope).then(() => true, () => false)).toBe(false)
    const sub = join(w.mine, 'sub')
    await mkdir(sub)
    const inner = await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: sub })
    expect(inner.ok).toBe(false)
    expect(!inner.ok && inner.error).toContain('inside the checkout')
    expect((await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: sub, allowSubdir: true })).ok).toBe(true)
  })
  test('a plain folder inside someone else\'s repo is not taken for a checkout of its own', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })
    const under = join(w.mine, 'vendored')
    await mkdir(under)
    expect((await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: under })).ok).toBe(false)
    expect(await git(w.mine, 'for-each-ref', 'refs/heads/job')).toBe('')
  })
})

needs('sandbox-exec').describe('the owner route: POST /api/jobs/<id>/fetch', () => {
  async function rig() {
    const home = await mkdtemp(join(tmpdir(), 'syai-fetchroute-'))
    const dir = authDir(home)
    await mkdir(dir, { recursive: true })
    const spki = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
    await writeFile(join(dir, 'workers.json'), JSON.stringify({ workers: [{ name: 'demo-linux', tokenHash: await digest('demo-linux'), nodeId: 'n-1', publicKey: spki, createdAt: 1 }], invites: [] }))
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, log: () => {} })
    const call = async (ctx: object, id: string, body: object) => {
      const req = new Request(`http://x/api/jobs/${id}/fetch`, { method: 'POST', body: JSON.stringify(body) })
      const r = (await jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false } as never))!
      return { status: r.status, body: (await r.json()) as Record<string, any> }
    }
    return { home, jobs, call }
  }
  test('only the owner\'s signed-in session; the checkout must be the job\'s repo; then the branch lands', async () => {
    const t = await rig()
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).toMatchObject({ kind: 'ok' })
    const made = await t.jobs.create({ worker: 'demo-linux', prompt: 'go', repo: 'https://example.com/org/app.git' })
    if (!made.ok) throw new Error(made.error)
    const claimed = await t.jobs.claimNext('demo-linux', 0)
    if (!claimed) throw new Error('not claimed')
    const id = claimed.job.id
    // The bundle was made for ID; remake it for this job's id.
    await git(w.jobDir, 'update-ref', '-d', `refs/heads/job/${ID}`)
    expect((await makeJobBundle({ jobDir: w.jobDir, jobId: id, baseSha: w.base, outFile: w.out })).kind).toBe('ok')
    const put = await t.jobs.putBundle(id, 'demo-linux', claimed.jobKey, { file: w.out }, 1)
    expect(put.ok).toBe(true)
    const owner = { access: 'full', via: 'session', signIn: true }
    expect((await t.call({ access: 'full', via: 'loopback' }, id, { into: w.mine })).status).toBe(403)
    expect((await t.call(owner, id, { into: 'relative/path' })).status).toBe(400)
    // This checkout's origin is a different repo: refused, nothing written.
    await git(w.mine, 'remote', 'set-url', 'origin', 'https://example.com/org/other.git')
    const wrong = await t.call(owner, id, { into: w.mine })
    expect(wrong.status).toBe(409)
    expect(await git(w.mine, 'for-each-ref', 'refs/heads/job')).toBe('')
    await git(w.mine, 'remote', 'set-url', 'origin', 'git@example.com:org/app.git')
    const ok = await t.call(owner, id, { into: w.mine })
    expect(ok.status).toBe(200)
    expect(ok.body.branches[0].branch).toBe(`job/${id}`)
    expect((await git(w.mine, 'rev-parse', `job/${id}`)).trim()).toBe((await git(w.jobDir, 'rev-parse', 'HEAD')).trim())
  })
})

describe('the bundle step runs in a sandbox (C1, T1)', () => {
  test('C1: a promisor remote with an upload-pack command, and an object HEAD needs deleted, runs nothing', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    const marker = join(w.root, 'upload-pack-ran')
    const evil = join(w.root, 'evil.sh')
    await writeFile(evil, `#!/bin/sh\necho ran >> ${JSON.stringify(marker)}\nexit 1\n`, { mode: 0o755 })
    await git(w.jobDir, 'config', 'extensions.partialclone', 'origin')
    await git(w.jobDir, 'config', 'remote.origin.promisor', 'true')
    await git(w.jobDir, 'config', 'remote.origin.uploadpack', evil)
    await git(w.jobDir, 'config', 'remote.origin.url', w.origin)
    const tree = (await git(w.jobDir, 'rev-parse', 'HEAD^{tree}')).trim()
    await rm(join(w.jobDir, '.git', 'objects', tree.slice(0, 2), tree.slice(2)), { force: true })
    const made = await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })
    expect(made.kind).not.toBe('ok')
    expect(await readFile(marker, 'utf8').catch(() => 'never')).toBe('never')
  })
  test('C1 (second layer): with the config check bypassed, the sandbox still keeps the command from running or reaching out', async () => {
    if (!sandboxKind()) return
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    const marker = join(w.root, 'upload-pack-ran')
    const evil = join(w.root, 'evil.sh')
    await writeFile(evil, `#!/bin/sh\necho ran >> ${JSON.stringify(marker)}\nexit 1\n`, { mode: 0o755 })
    const r = await runSandboxed([evil], { cwd: w.jobDir, readDeny: [], writeDirs: [w.jobDir], env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } })
    expect(await readFile(marker, 'utf8').catch(() => 'never')).toBe('never')
    expect(r.ran && r.code === 0).toBe(false)
  })
  test('C1 (third layer): the sandboxed git itself, told to lazy-fetch the missing object, runs the command nowhere', async () => {
    if (!sandboxKind()) return
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    const marker = join(w.root, 'upload-pack-ran')
    const evil = join(w.root, 'evil.sh')
    await writeFile(evil, `#!/bin/sh\necho ran >> ${JSON.stringify(marker)}\nexit 1\n`, { mode: 0o755 })
    await git(w.jobDir, 'config', 'extensions.partialclone', 'origin')
    await git(w.jobDir, 'config', 'remote.origin.promisor', 'true')
    await git(w.jobDir, 'config', 'remote.origin.uploadpack', evil)
    const tree = (await git(w.jobDir, 'rev-parse', 'HEAD^{tree}')).trim()
    await rm(join(w.jobDir, '.git', 'objects', tree.slice(0, 2), tree.slice(2)), { force: true })
    const out = await mkdtemp(join(tmpdir(), 'syai-bundle-out-'))
    const sg = sandboxedGit({ jobDir: w.jobDir, outDir: out, readDeny: [] })
    const r = await sg(['cat-file', '-p', tree], { cwd: w.jobDir, isolate: true })
    expect(r.code).not.toBe(0)
    expect(await readFile(marker, 'utf8').catch(() => 'never')).toBe('never')
  })
  needs('sandbox-exec').test('T1: a read of a place the job could not read is denied inside the sandbox, even through a link planted late', async () => {
    if (!sandboxKind()) return
    const w = await world()
    const victim = join(w.root, 'victim')
    await mkdir(victim)
    await writeFile(join(victim, 'secret.txt'), 'victim data')
    await symlink(victim, join(w.jobDir, 'late-link'))
    const r = await runSandboxed(['git', 'hash-object', join(w.jobDir, 'late-link', 'secret.txt')], { cwd: w.jobDir, readDeny: [victim], writeDirs: [w.jobDir], env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } })
    expect(r.ran && r.stdout.includes('victim data')).toBe(false)
    expect(r.ran && r.code === 0).toBe(false)
    expect(r.ran && /not permitted|denied|cannot|no such/i.test(r.stderr)).toBe(true)
    // Sanity: the same read outside the deny list works, so the refusal above is the sandbox and not a broken command.
    const ok = await runSandboxed(['git', 'hash-object', join(w.jobDir, 'a.txt')], { cwd: w.jobDir, readDeny: [victim], writeDirs: [w.jobDir], env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } })
    expect(ok.ran && ok.code === 0).toBe(true)
    // And it cannot write outside the folders it was given.
    const w2 = await runSandboxed(['git', 'init', '-q', join(w.root, 'outside')], { cwd: w.jobDir, readDeny: [], writeDirs: [w.jobDir], env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } })
    expect(w2.ran && w2.code === 0).toBe(false)
    expect(await stat(join(w.root, 'outside')).catch(() => 'never')).toBe('never')
  })
  test('no sandbox, no bundle: the step refuses rather than run git unsandboxed', async () => {
    if (sandboxKind()) return
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    expect((await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).kind).toBe('failed')
  })
  test('a config that slips past a text match is still refused: include.path, and a key on its section\'s own line', async () => {
    if (!sandboxKind()) return
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    const marker = join(w.root, 'ran')
    const inc = join(w.root, 'more.cfg')
    await writeFile(inc, `[core]\n\tfsmonitor = touch ${marker}\n`)
    await git(w.jobDir, 'config', 'include.path', inc)
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).toMatchObject({ kind: 'failed' })
    await git(w.jobDir, 'config', '--unset', 'include.path')
    const cfg = join(w.jobDir, '.git', 'config')
    await writeFile(cfg, (await readFile(cfg, 'utf8')) + `[remote "o"] promisor = true\n`)
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).toMatchObject({ kind: 'failed' })
    expect(await readFile(marker, 'utf8').catch(() => 'never')).toBe('never')
  })
  test('a key ending in .cmd (trailer.x.cmd, mergetool.x.cmd) and submodule.<name>.update are refused', async () => {
    if (!sandboxKind()) return
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    for (const [key, value] of [['trailer.x.cmd', 'true'], ['mergetool.x.cmd', 'true'], ['submodule.demo.update', '!true']] as [string, string][]) {
      await git(w.jobDir, 'config', key, value)
      expect([key, await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })]).toEqual([key, expect.objectContaining({ kind: 'failed' })])
      await git(w.jobDir, 'config', '--unset', key)
    }
  })
  needs('sandbox-exec').test('the sandbox runs git and nothing else: perl, node and sh are refused', async () => {
    if (sandboxKind() !== 'seatbelt') return
    const w = await world()
    const spec = { cwd: w.jobDir, readDeny: [], writeDirs: [w.jobDir], env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } }
    expect((await runSandboxed(['git', '--version'], spec)).ran && (await runSandboxed(['git', '--version'], spec) as { code: number }).code).toBe(0)
    for (const cmd of [['/usr/bin/perl', '-e', '1'], [Bun.which('node') ?? '/usr/bin/node', '-e', '1'], ['/bin/sh', '-c', 'true'], [process.execPath, '-e', '1']]) {
      const r = await runSandboxed(cmd, spec)
      expect([cmd[0], r.ran && r.code === 0]).toEqual([cmd[0], false])
    }
  })
})

describe('a lost bundle is said plainly, never "no commits"', () => {
  needs('sandbox-exec').test('the real case: a job checkout made the way the worker makes it, inside a home the sandbox hides, still packs its two commits', async () => {
    const root = await mkdtemp(join(tmpdir(), 'syai-real-'))
    const origin = join(root, 'origin')
    await mkdir(origin)
    await git(origin, 'init')
    await commit(origin, 'a.txt', 'first')
    const home = join(root, 'home')
    const jobDir = join(home, 'jobs', ID)
    await mkdir(jobDir, { recursive: true })
    const steps: string[] = []
    // A signal makes the worker's git run through execGroup: the step line must still carry the short hash.
    await prepareJobWorktree({ home, jobDir, repo: origin, ref: 'main', allowLocal: true, signal: new AbortController().signal, onStep: t => steps.push(t) })
    expect(steps.some(t => /^Checked out main at [0-9a-f]{7,}$/.test(t))).toBe(true)
    const base = (await headOf(jobDir))!
    expect(base).toMatch(/^[0-9a-f]{40}$/)
    // The job's checkout never starts detached housekeeping, and the bundler's config check accepts those keys.
    expect((await git(jobDir, 'config', '--local', '--get-regexp', '^(gc|maintenance)\\.')).trim().split('\n').sort().join('|')).toBe('gc.auto 0|gc.autodetach false|maintenance.auto false')
    await commit(jobDir, 'b.txt', 'second')
    await commit(jobDir, 'c.txt', 'third')
    // The worker's private places include the folder that holds the jobs (the home); the job's own folder is allowed back in.
    const made = await makeJobBundle({ jobDir, jobId: ID, baseSha: base, outFile: join(home, 'run', 'x.bundle'), readDeny: [home, join(home, 'worker')] })
    expect(made).toMatchObject({ kind: 'ok', commits: 2 })
  })
  test('a git that cannot run is "failed" with a reason, never "none"', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    const broken = async () => ({ code: 128, stdout: '', stderr: 'fatal: not allowed here' })
    const made = await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out, git: broken })
    expect(made.kind).toBe('failed')
    expect(made.kind === 'failed' && made.why).toContain('not allowed here')
    const unreadable = async (args: string[]) => args[0] === 'rev-parse' ? { code: 0, stdout: w.base, stderr: '' } : { code: 128, stdout: '', stderr: 'fatal: bad object' }
    const m2 = await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out, git: unreadable })
    expect(m2.kind).toBe('failed')
  })
  needs('sandbox-exec').test('no new commits is still "none"; the words name the cause', async () => {
    const w = await world()
    expect((await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out })).kind).toBe('none')
    expect(bundleLostWhy({ kind: 'failed', why: 'x' }, null)).toStartWith('the worker could not pack the commits: x')
    expect(bundleLostWhy({ kind: 'none' }, null)).toBeNull()
    expect(bundleLostWhy({ kind: 'ok', commits: 1, bytes: 1, file: 'f' }, { ok: true })).toBeNull()
    expect(bundleLostWhy({ kind: 'ok', commits: 1, bytes: 1, file: 'f' }, { ok: false, error: 'boom' })).toContain('boom')
  })
})

describe('text from a job is printed clean', () => {
  test('an 8-bit CSI and other control bytes become spaces in every kind of event line', () => {
    expect(eventLine({ type: 'text', text: 'a\u009b31mred\u001b[0m\u007fz' })).toBe('a 31mred [0m z')
    expect(eventLine({ type: 'error', text: 'x\u009by' })).toBe('[error] x y')
    expect(eventLine({ type: 'tool', text: 'Bash\u0000' })).toBe('(Bash )')
    expect(eventLine({ type: 'tool', text: '$ bun test\u001b[2J' })).toBe('$ bun test [2J')
  })
  test('a job secret echoed in git\'s stderr does not reach the reason; controls are stripped there too', () => {
    const why = bundleLostWhy({ kind: 'failed', why: 'fatal: bad object s3cr3t-token-value\u009b2J' }, null, ['s3cr3t-token-value'])
    expect(why).not.toContain('s3cr3t-token-value')
    expect(why).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/)
    expect(why).toContain('the worker could not pack the commits')
  })
})

/** Real git without the sandbox (the sandbox cannot nest inside a test run), told the one repository as the worker does. */
const plainGit: BundleGit = (args, o) => execCapture(['git', ...safeGitArgs({ fileOk: false }), ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...(o.isolate && o.cwd ? { GIT_DIR: join(o.cwd, '.git') } : {}) } })

describe('work is never thrown away: a branch named job, local clones, a kept checkout', () => {
  test('a branch the job named "job" does not block packing', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    await git(w.jobDir, 'branch', 'job')
    const tip = (await git(w.jobDir, 'rev-parse', 'HEAD')).trim()
    const made = await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out, git: plainGit })
    expect(made).toMatchObject({ kind: 'ok', commits: 1 })
    const seen = await inspectBundle(w.out, ID)
    expect(seen.ok && seen.refs.map(r => `${r.ref} ${r.sha}`)).toEqual([`refs/heads/job/${ID} ${tip}`])
  })
  test('packing changes nothing of the job\'s: not a branch, a ref, the index, or a file it is working on', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    for (const b of ['job', 'side']) await git(w.jobDir, 'branch', b)
    await writeFile(join(w.jobDir, 'staged.txt'), 'staged\n')
    await git(w.jobDir, 'add', 'staged.txt')
    await writeFile(join(w.jobDir, 'b.txt'), 'half done\n')
    const state = async () => [await git(w.jobDir, 'for-each-ref'), await git(w.jobDir, 'symbolic-ref', 'HEAD'), (await readFile(join(w.jobDir, '.git', 'index'))).toString('hex'), await readFile(join(w.jobDir, 'b.txt'), 'utf8'), (await readdir(join(w.jobDir, '.git'), { recursive: true })).sort()]
    const before = await state()
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out, git: plainGit })).toMatchObject({ kind: 'ok', commits: 1 })
    expect(await state()).toEqual(before)
    // And what was packed can be fetched where it is wanted.
    expect(await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })).toMatchObject({ ok: true })
  })
  test('a branch named job/<id>/x does not block packing either', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    await git(w.jobDir, 'branch', `job/${ID}/x`)
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out, git: plainGit })).toMatchObject({ kind: 'ok' })
  })
  test('a local clone (hard-linked objects, every link inside the job folder) is packed', async () => {
    const w = await world()
    const inner = join(w.jobDir, 'sub-clone')
    await git(w.root, 'clone', '-q', w.jobDir, inner) // hard-links the objects
    const obj = join(w.jobDir, '.git', 'objects')
    // Make a link of an object file of the job's own inside the job folder: both links are in the folder.
    expect(await untrustedGitDir(join(w.jobDir, '.git'))).toBeNull()
    await commit(w.jobDir, 'b.txt', 'second')
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out, git: plainGit })).toMatchObject({ kind: 'ok' })
    expect((await lstat(obj)).isDirectory()).toBe(true)
  })
  test('an object hard-linked to a file OUTSIDE the job folder is still refused', async () => {
    const w = await world()
    await commit(w.jobDir, 'b.txt', 'second')
    const objs = (await git(w.jobDir, 'rev-parse', 'HEAD:b.txt')).trim()
    const loose = join(w.jobDir, '.git', 'objects', objs.slice(0, 2), objs.slice(2))
    await link(loose, join(w.root, 'planted-outside'))
    expect(await untrustedGitDir(join(w.jobDir, '.git'))).toContain('hard link')
    const made = await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out, git: plainGit })
    expect(made.kind).toBe('failed')
  })
  test('a local clone in the job\'s own temp folder, beside its checkout, does not lose the commits', async () => {
    const w = await world()
    const tmpDir = join(w.root, 'job-tmp')
    await mkdir(tmpDir)
    await commit(w.jobDir, 'b.txt', 'second')
    await git(w.root, 'clone', '-q', w.jobDir, join(tmpDir, 'scratch')) // git hard-links the objects of a local clone
    const tip = (await git(w.jobDir, 'rev-parse', 'HEAD')).trim()
    const loose = join(w.jobDir, '.git', 'objects', tip.slice(0, 2), tip.slice(2))
    expect((await lstat(loose)).nlink).toBe(2)
    expect(await makeJobBundle({ jobDir: w.jobDir, tmpDir, jobId: ID, baseSha: w.base, outFile: w.out, git: plainGit })).toMatchObject({ kind: 'ok', commits: 1 })
    expect(await fetchJobBundle({ bundleFile: w.out, jobId: ID, repoDir: w.mine })).toMatchObject({ ok: true })
    expect((await git(w.mine, 'rev-parse', `job/${ID}`)).trim()).toBe(tip)
  })
  test('a package manager\'s hard links in the checkout (to its store outside) do not stop the commits', async () => {
    const w = await world()
    const store = join(w.root, 'store')
    await mkdir(store)
    await writeFile(join(store, 'index.js'), 'module.exports = 1\n')
    await mkdir(join(w.jobDir, 'node_modules', 'demo'), { recursive: true })
    await link(join(store, 'index.js'), join(w.jobDir, 'node_modules', 'demo', 'index.js'))
    await commit(w.jobDir, 'b.txt', 'second')
    expect(await makeJobBundle({ jobDir: w.jobDir, jobId: ID, baseSha: w.base, outFile: w.out, git: plainGit })).toMatchObject({ kind: 'ok', commits: 1 })
  })
  // The attack: another repository's pack, linked into the job's own .git, would let a commit of the job reach its objects.
  for (const how of ['alone', 'with a second link in the temp folder', 'with the temp folder swapped for a link to the other repository', 'with the temp folder swapped for a link to the checkout'] as const) {
    test(`another repository's pack hard-linked into .git is refused and nothing is sent (${how})`, async () => {
      const w = await world()
      const other = join(w.root, 'other')
      const tmpDir = join(w.root, 'job-tmp')
      await mkdir(other)
      await git(other, 'init')
      await commit(other, 'secret.txt', 'TOP-SECRET-VALUE')
      await git(other, 'gc', '-q')
      const secret = (await git(other, 'rev-parse', 'HEAD')).trim()
      const packs = join(other, '.git', 'objects', 'pack')
      const own = join(w.jobDir, '.git', 'objects', 'pack')
      await mkdir(own, { recursive: true })
      if (!how.startsWith('with the temp')) await mkdir(tmpDir)
      for (const f of await readdir(packs)) {
        await link(join(packs, f), join(own, f))
        if (how === 'with a second link in the temp folder') await link(join(packs, f), join(tmpDir, f))
      }
      if (how.endsWith('other repository')) await symlink(packs, tmpDir)
      if (how.endsWith('the checkout')) await symlink(w.jobDir, tmpDir)
      await git(w.jobDir, 'checkout', '-q', '--detach', secret) // the planted pack works: the job's HEAD is the other repository's commit
      const made = await makeJobBundle({ jobDir: w.jobDir, tmpDir, jobId: ID, baseSha: w.base, outFile: w.out, git: plainGit })
      expect(made).toMatchObject({ kind: 'failed', why: expect.stringContaining('is a hard link to a file outside the job\'s folder') })
      expect(await lstat(w.out).catch(() => null)).toBeNull()
    })
  }
  test('a hard link outside .git/objects is refused even when its other link is inside the job folder', async () => {
    const w = await world()
    await writeFile(join(w.jobDir, 'x.txt'), 'x')
    await link(join(w.jobDir, 'x.txt'), join(w.jobDir, '.git', 'twin'))
    expect(await untrustedGitDir(join(w.jobDir, '.git'))).toContain('twin is a hard link')
  })
  test('the words say where the checkout was kept, or that it could not be', () => {
    const kept = { computer: 'demo-host', dir: '/demo/jobs/.kept/j-1', days: 3 }
    expect(bundleNote({ kind: 'failed', why: 'x' }, null, ID, kept)).toContain('kept on demo-host at /demo/jobs/.kept/j-1 for 3 days')
    expect(bundleLostWhy({ kind: 'failed', why: 'x' }, null, [], kept)).toContain('kept on demo-host')
    expect(bundleNote({ kind: 'failed', why: 'x' }, null, ID)).not.toContain('gone with the checkout')
  })
})
