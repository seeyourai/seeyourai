// A job that merged another branch of its repo (src/workers/job-bundle.ts slimBundle): when everything after its start is too big to
// send, what the remote's branches had is left out, and whoever takes the bundle gets it from the remote or hears what is missing.
// Real git in throwaway folders, no sandbox (gitHere), no network.

import { describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { applyStart, bundleCountedFrom, bundleLostWhy, bundleNeeds, bundleNote, fetchFromRemote, fetchJobBundle, fetchMissing, makeJobBundle, makeUnfinishedBundle, SLIM_OVER_BYTES, type BundleGit, type MadeBundle } from '../src/workers/job-bundle.ts'
import { runLanding, writeLandInputs } from '../src/workers/job-landing.ts'
import { prepareJobWorktree } from '../src/workers/repo.ts'
import { resultWithoutCommitsNote } from '../src/workers/run-record.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { needs } from './helpers/capabilities.ts'
import { git, gitHere } from './helpers/copies.ts'
import { mkdtemp } from './tmp.ts'

const ID = 'j-0123456789'
const BRANCH = `job/${ID}`
/** Too small for the release branch, large enough for the job's own commits. */
const LIMIT = 30_000
const RELEASE_COMMITS = 5

const has = (dir: string, sha: string) => git(dir, 'cat-file', '-e', `${sha}^{commit}`).then(() => true, () => false)
const branches = (dir: string) => git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/job')
const okOf = (m: MadeBundle) => { if (m.kind !== 'ok') throw new Error(JSON.stringify(m)); return m }
const errorOf = (r: { ok: boolean; error?: string }) => { expect(r.ok).toBe(false); return r.error! }

/** Delete a branch on the remote so that its commits are really gone there, reflog and all. */
async function forget(src: string, branch: string) {
  await git(src, 'branch', '-q', '-D', branch)
  await git(src, 'reflog', 'expire', '--expire=now', '--all')
  await git(src, 'gc', '-q', '--prune=now')
}

/** A remote with `main` and a heavy `release`; a job's checkout made as the worker makes it; a starter's checkout that has only `main`. */
async function world(o: { withMain?: true; /** `main` moves on by so much after `topic`, where the job then starts. */ mainMoved?: number[] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'syai-remote-'))
  const src = join(root, 'origin')
  await mkdir(src)
  await git(src, 'init', '-q', '-b', 'main')
  const commit = async (dir: string, name: string, data: string | Buffer = `${name}\n`) => { await writeFile(join(dir, name), data); await git(dir, 'add', name); await git(dir, 'commit', '-q', '-m', name); return git(dir, 'rev-parse', 'HEAD') }
  const onBranch = async (branch: string, names: string[], bytes = 8000) => {
    await git(src, 'checkout', '-q', branch)
    let sha = ''
    for (const n of names) sha = await commit(src, n, bytes ? randomBytes(bytes) : undefined)
    await git(src, 'checkout', '-q', 'main')
    return sha
  }
  await commit(src, 'a.txt')
  await git(src, 'branch', 'release')
  await git(src, 'branch', 'topic')
  const mine = join(root, 'mine')
  await git(root, 'clone', '-q', '--single-branch', '-b', 'main', src, mine)
  await git(mine, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*')
  const release = await onBranch('release', Array.from({ length: RELEASE_COMMITS }, (_, i) => `r${i}.bin`))
  if (o.withMain) { await onBranch('topic', ['t.txt'], 0); await commit(src, 'm.txt') }
  let main = ''
  for (const [i, bytes] of (o.mainMoved ?? []).entries()) main = await onBranch('main', [`main${i}.bin`], bytes)
  const checkout = async (name: string) => {
    const jobDir = join(root, 'jobs', name)
    const got = await prepareJobWorktree({ home: join(root, 'home'), jobDir, repo: src, allowLocal: true, ...(o.withMain ? { ref: 'topic', withMain: true } : o.mainMoved ? { ref: 'topic' } : {}) })
    return { ...got, jobDir, base: await git(jobDir, 'rev-parse', 'HEAD') }
  }
  const job = await checkout('one')
  const out = join(root, 'out.bundle')
  const opts = { jobDir: job.jobDir, jobId: ID, baseSha: job.base, remoteTips: job.remoteTips, mainTip: job.mainTip, outFile: out, maxBytes: LIMIT, git: gitHere, ...(job.upstream ? { upstream: job.upstream } : {}) }
  const make = (more: object = {}) => makeJobBundle({ ...opts, ...more })
  const merge = (ref = 'origin/release', how = '--no-ff') => git(job.jobDir, 'merge', '-q', how, '--no-edit', ref)
  const take = (more: object = {}) => fetchJobBundle({ bundleFile: out, jobId: ID, repoDir: mine, ...more })
  return { root, src, mine, main, release, commit, onBranch, checkout, ...job, out, opts, make, merge, take, tip: () => git(job.jobDir, 'rev-parse', 'HEAD') }
}

describe('a job that merged a release branch', () => {
  test('too big as a whole: only its own commits travel, and the counts still cover everything after its start', async () => {
    const w = await world()
    await w.commit(w.jobDir, 'mine.txt')
    await w.merge()
    await w.commit(w.jobDir, 'more.txt')
    expect(await w.make({ remoteTips: [] })).toMatchObject({ kind: 'toobig' }) // as it was before
    const made = okOf(await w.make())
    expect(made).toMatchObject({ commits: RELEASE_COMMITS + 3, left: RELEASE_COMMITS, stat: { files: RELEASE_COMMITS + 2 } })
    expect(made.bytes).toBe((await stat(w.out)).size)
    expect(made.bytes).toBeLessThan(LIMIT)
    expect((await bundleNeeds(w.out))!.sort()).toEqual([w.base, w.release].sort())
    const note = bundleNote(made, { ok: true }, ID)
    expect(note).toContain(`${RELEASE_COMMITS} of them did not travel`)
    expect(resultWithoutCommitsNote({ result: `Over.${note}`, bundle: {} })).toBe('Over.')
  })

  needs('sandbox-exec').test('the same with git in its sandbox, as a worker runs it', async () => {
    const w = await world()
    await w.merge()
    expect(okOf(await w.make({ git: undefined }))).toMatchObject({ commits: RELEASE_COMMITS + 1, left: RELEASE_COMMITS })
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true })
  })

  test('small enough as a whole: nothing is left out, and it needs only the starting commit', async () => {
    const w = await world()
    await w.merge()
    const made = okOf(await w.make({ maxBytes: undefined }))
    expect(made.left).toBeUndefined()
    expect(await bundleNeeds(w.out)).toEqual([w.base])
    expect(await w.take()).toMatchObject({ ok: true })
  })

  test('a receiver that lacks the commits: told which, with the command that gets them, and no branch; then it works', async () => {
    const w = await world()
    await w.merge()
    await w.commit(w.jobDir, 'more.txt')
    okOf(await w.make())
    expect(await has(w.mine, w.release)).toBe(false)
    const command = `git fetch origin ${w.release}`
    expect(errorOf(await w.take())).toBe(`nothing was fetched: this checkout does not have 1 of the 2 commits this work builds on. They were left out as commits the remote has. Run this in the checkout, then try again: ${command}. If the remote does not have them, part of the work is missing`)
    expect(await branches(w.mine)).toBe('')
    const failing = errorOf(await w.take({ remoteFetch: async () => ({ code: 128, stdout: '', stderr: 'fatal: no way there' }) }))
    expect(failing).toContain('git fetch origin failed: fatal: no way there')
    expect(failing).toContain(command)
    expect(await branches(w.mine)).toBe('')
    await git(w.mine, ...command.split(' ').slice(1))
    expect(await w.take()).toMatchObject({ ok: true })
    expect(await git(w.mine, 'rev-parse', BRANCH)).toBe(await w.tip())
    expect(await git(w.mine, 'rev-list', '--count', BRANCH, '--not', w.base)).toBe(String(RELEASE_COMMITS + 2))
  })

  test('job fetch gets them from the remote by itself; a branch that is gone there is said, never half taken', async () => {
    const w = await world()
    await w.merge()
    await w.commit(w.jobDir, 'more.txt')
    okOf(await w.make())
    const copy = join(w.root, 'copy')
    await git(w.root, 'clone', '-q', '--mirror', '--no-hardlinks', w.src, copy)
    await forget(w.src, 'release')
    expect(errorOf(await w.take({ remoteFetch: fetchFromRemote }))).toContain('it is still missing after git fetch origin')
    expect(await branches(w.mine)).toBe('')
    await git(w.src, 'fetch', '-q', copy, 'refs/heads/release:refs/heads/release')
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true })
    expect(await git(w.mine, 'rev-parse', BRANCH)).toBe(await w.tip())
  })

  test('it only moved on to the release branch: that is still said and sent, not "none"', async () => {
    const w = await world()
    await w.merge('origin/release', '--ff-only')
    expect(okOf(await w.make())).toMatchObject({ commits: RELEASE_COMMITS, left: RELEASE_COMMITS - 1 })
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true, branches: [{ sha: w.release }] })
  })

  test('what the job itself fetched later is not on the worker\'s list, so it travels', async () => {
    const w = await world()
    const newer = await w.onBranch('release', ['later.txt'], 0)
    await git(w.jobDir, 'fetch', '-q', w.src, '+refs/heads/*:refs/remotes/origin/*')
    await w.merge()
    expect(okOf(await w.make())).toMatchObject({ commits: RELEASE_COMMITS + 2, left: RELEASE_COMMITS })
    expect((await bundleNeeds(w.out))!.sort()).toEqual([w.base, w.release].sort())
    await git(w.mine, 'fetch', '-q', 'origin', w.release)
    expect(await has(w.mine, newer)).toBe(false)
    expect(await w.take()).toMatchObject({ ok: true })
    expect(await has(w.mine, newer)).toBe(true)
  })

  test('--with-main: the merge made for the job travels, and both commits under it are named', async () => {
    const w = await world({ withMain: true })
    expect(w.upstream).toBeDefined()
    await w.merge()
    await w.commit(w.jobDir, 'more.txt')
    expect(okOf(await w.make())).toMatchObject({ commits: RELEASE_COMMITS + 2, left: RELEASE_COMMITS })
    expect((await bundleNeeds(w.out))!.sort()).toEqual([w.upstream!.from, w.upstream!.main, w.release].sort())
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true })
    expect(await has(w.mine, w.base)).toBe(true)
  })

  test('the unfinished commit goes on top in the same way', async () => {
    const w = await world()
    await w.merge()
    await writeFile(join(w.jobDir, 'half.txt'), 'half\n')
    const made = await makeUnfinishedBundle({ ...w.opts, timeoutSec: 60, ms: 20_000 })
    expect(made).toMatchObject({ kind: 'ok', unfinished: true, commits: RELEASE_COMMITS + 2, left: RELEASE_COMMITS })
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true })
    expect(await git(w.mine, 'show', `${BRANCH}:half.txt`)).toBe('half')
  })

  test('a checkout the job made shallow: what cannot be told apart is sent, or refused, never less than it says', async () => {
    const w = await world()
    await w.merge()
    const tip = await w.commit(w.jobDir, 'more.txt')
    await writeFile(join(w.jobDir, '.git', 'shallow'), `${w.release}\n`)
    okOf(await w.make())
    expect((await bundleNeeds(w.out))!.sort()).toEqual([w.base, w.release].sort())
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true })
    expect(await git(w.mine, 'rev-list', '--count', tip, '--not', w.base)).toBe(String(RELEASE_COMMITS + 2))
  })

  test('a shallow checkout that receives it: the command gets what it lacks', async () => {
    const w = await world()
    await w.merge()
    await w.commit(w.jobDir, 'more.txt')
    okOf(await w.make())
    const thin = join(w.root, 'thin')
    await git(w.root, 'clone', '-q', '--depth', '1', '-b', 'main', `file://${w.src}`, thin)
    expect(errorOf(await w.take({ repoDir: thin }))).toContain(`git fetch origin ${w.release}`)
    await git(thin, 'fetch', '-q', 'origin', w.release)
    expect(await w.take({ repoDir: thin })).toMatchObject({ ok: true })
  })
})

describe('a job that lies about what the remote has', () => {
  test('a remote ref on its own commit leaves nothing out', async () => {
    const w = await world()
    await w.merge()
    const tip = await w.commit(w.jobDir, 'mine.txt')
    for (const r of ['refs/remotes/origin/main', 'refs/remotes/origin/made-up', 'refs/remotes/upstream/main']) await git(w.jobDir, 'update-ref', r, tip)
    expect(okOf(await w.make())).toMatchObject({ commits: RELEASE_COMMITS + 2, left: RELEASE_COMMITS })
    expect(okOf(await w.make({ maxBytes: undefined })).left).toBeUndefined()
    expect(await w.take()).toMatchObject({ ok: true })
  })

  test('an object that says the release branch holds its own commit: the receiver is told that commits are missing', async () => {
    const w = await world()
    const hidden = await w.commit(w.jobDir, 'hidden.txt')
    await w.merge()
    await w.commit(w.jobDir, 'more.txt')
    // The commit object of the release branch, written again with the job's own commit as its parent.
    const body = (await git(w.jobDir, 'cat-file', 'commit', w.release)).replace(/^parent .*$/m, `parent ${hidden}`)
    const pack = (await git(w.jobDir, 'rev-parse', '--git-path', 'objects/pack'))
    for (const f of new Bun.Glob('*.pack').scanSync(join(w.jobDir, pack))) {
      const data = await readFile(join(w.jobDir, pack, f))
      for (const ext of ['pack', 'idx', 'rev']) await rm(join(w.jobDir, pack, f.replace(/pack$/, ext)), { force: true })
      const r = Bun.spawnSync(['git', 'unpack-objects', '-q'], { cwd: w.jobDir, stdin: data })
      expect(r.exitCode).toBe(0)
    }
    const file = join(w.jobDir, '.git', 'objects', w.release.slice(0, 2), w.release.slice(2))
    await chmod(file, 0o644)
    await writeFile(file, deflateSync(Buffer.from(`commit ${Buffer.byteLength(body)}\0${body}`)))
    // Its own commit is left out. The bundle says that it builds on it, and nobody has it.
    okOf(await w.make())
    expect(await bundleNeeds(w.out)).toContain(hidden)
    const said = errorOf(await w.take({ remoteFetch: fetchFromRemote }))
    expect(said).toContain(`git fetch origin ${hidden}`)
    expect(said).toContain('part of the work is missing')
    expect(await branches(w.mine)).toBe('')
  })

  test('a bundle whose header leaves out a commit it lacks makes no branch', async () => {
    const w = await world()
    await w.commit(w.jobDir, 'one.txt')
    await w.merge()
    await w.commit(w.jobDir, 'two.txt')
    okOf(await w.make())
    const data = await readFile(w.out)
    const line = Buffer.from(`-${w.release}`)
    const at = data.indexOf(line)
    await writeFile(w.out, Buffer.concat([data.subarray(0, at), data.subarray(data.indexOf(10, at) + 1)]))
    expect(errorOf(await w.take())).toContain('git fetch failed')
    expect(await branches(w.mine)).toBe('')
  })
})

describe('the others who take a bundle', () => {
  test('a reviewer starts at the commits when its checkout has the branch; without it, it is refused and stays where it was', async () => {
    const w = await world()
    await w.merge()
    const tip = await w.commit(w.jobDir, 'more.txt')
    okOf(await w.make())
    const r = await w.checkout('reviewer')
    const at = { parent: ID, commit: tip, file: w.out, readDeny: [], git: gitHere }
    expect(await applyStart({ ...at, jobDir: r.jobDir })).toBeNull()
    expect(await git(r.jobDir, 'rev-parse', 'HEAD')).toBe(tip)
    // What it reads is what is landed: the same files, whatever travelled.
    expect(await git(r.jobDir, 'diff', '--stat', w.base, tip)).toBe(await git(w.jobDir, 'diff', '--stat', w.base, tip))
    const before = await git(w.mine, 'rev-parse', 'HEAD')
    expect(await applyStart({ ...at, jobDir: w.mine })).toContain(`git fetch origin ${w.release}`)
    expect(await git(w.mine, 'rev-parse', 'HEAD')).toBe(before)
    expect(await branches(w.mine)).toBe('')
  })

  test('a landing gets what its checkout lacks, by id, and moves no other ref there', async () => {
    const w = await world()
    await w.merge()
    const tip = await w.commit(w.jobDir, 'more.txt')
    okOf(await w.make())
    const home = join(w.root, 'land')
    const file = join(w.root, 'land.sh')
    await writeFile(file, `#!/bin/sh\nexport GIT_CONFIG_GLOBAL=/dev/null\ngit diff --name-only "$LAND_BASE" "$LAND_COMMIT" > ${JSON.stringify(join(w.root, 'landed'))}\n`, { mode: 0o755 })
    const refs = () => git(w.mine, 'for-each-ref')
    const before = await refs()
    const run = { home, job: { id: ID, repo: w.src }, commit: tip, base: w.base, into: w.mine, file, signal: new AbortController().signal }
    await writeLandInputs(home, ID, w.out, 'a', 'b')
    expect(await runLanding({ ...run, remoteFetch: async () => ({ code: 128, stdout: '', stderr: 'fatal: no way there' }) })).toMatchObject({ ok: false, why: expect.stringContaining('no way there') })
    await writeLandInputs(home, ID, w.out, 'a', 'b')
    expect(await runLanding(run)).toMatchObject({ ok: true })
    expect(await readFile(join(w.root, 'landed'), 'utf8')).toBe(`${await git(w.jobDir, 'diff', '--name-only', w.base, tip)}\n`)
    expect(await refs()).toBe(before)
    expect(await fetchMissing()(w.mine, 'origin', [])).toMatchObject({ code: 1 })
  })
})

describe('a bundle that fits but is large', () => {
  const MB = 1024 * 1024
  /** More than SLIM_OVER_BYTES together. */
  const MOVED = [2 * MB, 2 * MB, 2 * MB]
  /** As a worker makes it: with its real limit. */
  const whole = { maxBytes: undefined }

  test('the default branch it merged stays behind; fetched, reviewed and counted from where the job began', async () => {
    const w = await world({ mainMoved: MOVED })
    expect(w.mainTip).toBe(w.main)
    await w.merge('origin/main')
    const tip = await w.commit(w.jobDir, 'mine.txt')
    const made = okOf(await w.make(whole))
    expect(made).toMatchObject({ commits: MOVED.length + 2, left: MOVED.length, stat: { files: MOVED.length + 1 } })
    expect(made.bytes).toBeLessThan(MB)
    expect((await bundleNeeds(w.out))!.sort()).toEqual([w.base, w.main].sort())
    expect(await bundleCountedFrom(w.out)).toBe(w.base)
    const r = await w.checkout('reviewer')
    expect(await applyStart({ parent: ID, commit: tip, file: w.out, readDeny: [], git: gitHere, jobDir: r.jobDir })).toBeNull()
    // The starter's checkout never fetched what main has now: it gets it before it says anything is missing.
    expect(await has(w.mine, w.main)).toBe(false)
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true })
    expect(await git(w.mine, 'rev-parse', BRANCH)).toBe(tip)
  })

  test('a checkout that follows only another branch, and a fetch by id alone, get them too', async () => {
    for (const remoteFetch of [fetchFromRemote, fetchMissing()]) {
      const w = await world({ mainMoved: MOVED })
      await w.merge('origin/main')
      expect(okOf(await w.make(whole)).left).toBe(MOVED.length)
      await git(w.mine, 'config', 'remote.origin.fetch', '+refs/heads/topic:refs/remotes/origin/topic')
      expect(await w.take({ remoteFetch })).toMatchObject({ ok: true })
    }
  })

  test('a branch the default branch does not hold travels, so deleting it loses nothing', async () => {
    const w = await world()
    await w.onBranch('release', ['heavy0.bin', 'heavy1.bin', 'heavy2.bin'], 2 * MB)
    await git(w.jobDir, 'fetch', '-q', w.src, '+refs/heads/*:refs/remotes/origin/*')
    const heavy = await git(w.jobDir, 'rev-parse', 'origin/release')
    await w.merge()
    // As if the branch had been there when the checkout was made.
    const made = okOf(await w.make({ ...whole, remoteTips: [...w.remoteTips, heavy] }))
    expect(made.left).toBeUndefined()
    expect(made.bytes).toBeGreaterThan(SLIM_OVER_BYTES)
    expect(await bundleNeeds(w.out)).toEqual([w.base])
    await forget(w.src, 'release')
    expect(await has(w.src, heavy)).toBe(false)
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true })
  })

  test('rebased onto the default branch: it names the one commit the whole bundle built on, not the start it left', async () => {
    const w = await world({ mainMoved: MOVED })
    await w.commit(w.jobDir, 'mine.txt')
    const start = await git(w.jobDir, 'commit-tree', '-p', w.base, '-m', 'a start the remote may lose', `${w.base}^{tree}`)
    await git(w.jobDir, 'checkout', '-q', '--detach', start)
    await w.commit(w.jobDir, 'mine.txt')
    await git(w.jobDir, 'rebase', '-q', '--onto', 'origin/main', start)
    expect(okOf(await w.make({ ...whole, baseSha: start, mainTip: undefined })).left).toBeUndefined()
    expect(await bundleNeeds(w.out)).toEqual([w.base])
    expect(okOf(await w.make({ ...whole, baseSha: start })).left).toBe(MOVED.length)
    expect((await bundleNeeds(w.out))!.sort()).toEqual([w.base, w.main].sort())
    expect(await bundleCountedFrom(w.out)).toBe(w.base)
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true })
  })

  test('a commit that is titled like the mark is not taken for it', async () => {
    const w = await world()
    const one = async (title: string) => { await writeFile(join(w.jobDir, 'n.txt'), title); await git(w.jobDir, 'add', '.'); await git(w.jobDir, 'commit', '-q', '-m', title); return git(w.jobDir, 'rev-parse', 'HEAD') }
    for (const title of ['counted-from', `counted-from ${w.base}`]) {
      await git(w.jobDir, 'checkout', '-q', '--detach', w.base)
      const titled = await one(title)
      await one('after')
      // Made by git alone, as an older worker does: it writes the titles beside the ids.
      await git(w.jobDir, 'update-ref', `refs/heads/${BRANCH}`, 'HEAD')
      await git(w.jobDir, 'bundle', 'create', w.out, `refs/heads/${BRANCH}`, '--not', titled)
      expect(await bundleNeeds(w.out)).toEqual([titled])
      expect((await readFile(w.out)).includes(`-${titled} ${title}\n`)).toBe(true)
      expect(await bundleCountedFrom(w.out)).toBeNull()
    }
  })

  test('the default branch is the one the remote has now, not the one of the first clone', async () => {
    const w = await world({ mainMoved: MOVED })
    await git(w.src, 'checkout', '-q', '-b', 'trunk', w.base)
    const trunk = await w.commit(w.src, 'trunk.txt')
    expect((await w.checkout('later')).mainTip).toBe(trunk)
    // Not on any branch: the remote does not say which one it is.
    await git(w.src, 'checkout', '-q', '--detach')
    expect((await w.checkout('unsure')).mainTip).toBeUndefined()
  })

  test('the merged branch is deleted afterwards: what was left out is still on the default branch', async () => {
    const w = await world({ mainMoved: MOVED })
    await git(w.src, 'branch', 'side', w.main)
    await git(w.jobDir, 'fetch', '-q', w.src, '+refs/heads/*:refs/remotes/origin/*')
    await w.merge('origin/side')
    expect(okOf(await w.make(whole)).left).toBe(MOVED.length)
    await forget(w.src, 'side')
    expect(await w.take({ remoteFetch: fetchFromRemote })).toMatchObject({ ok: true })
  })

  test('its own large commit travels; where leaving out would not halve it, all of it does', async () => {
    const w = await world({ mainMoved: MOVED })
    await w.merge('origin/main')
    await w.commit(w.jobDir, 'own.bin', randomBytes(2 * MB))
    const made = okOf(await w.make(whole))
    expect(made.left).toBe(MOVED.length)
    expect(made.bytes).toBeGreaterThan(2 * MB)
    await w.commit(w.jobDir, 'own2.bin', randomBytes(6 * MB))
    const all = okOf(await w.make(whole))
    expect(all.left).toBeUndefined()
    expect(await bundleNeeds(w.out)).toEqual([w.base])
  })

  test('under the size it is packed as ever, by the same calls', async () => {
    const w = await world({ mainMoved: [MB] })
    await w.merge('origin/main')
    const calls: string[] = []
    const spy: BundleGit = (args, o) => { if (args.includes('bundle')) calls.push(args.slice(0, 2).concat(args.slice(3)).join(' ')); return gitHere(args, o) }
    const made = okOf(await w.make({ ...whole, git: spy }))
    expect(made.left).toBeUndefined()
    expect(calls.filter(c => c.startsWith('bundle create'))).toEqual([`bundle create refs/heads/${BRANCH} --not ${w.base}`])
    expect(await bundleCountedFrom(w.out)).toBeNull()
  })
})

test('still too big without the remote\'s commits: how many, the largest files, where the work is and for how long', async () => {
  const w = await world()
  await w.merge()
  await w.commit(w.jobDir, 'video [1].bin', randomBytes(50_000))
  await w.commit(w.jobDir, 'video [1].bin', randomBytes(20_000))
  await w.commit(w.jobDir, 'small.bin', randomBytes(5_000))
  const made = await w.make()
  expect(made).toMatchObject({ kind: 'toobig', commits: RELEASE_COMMITS + 4, left: RELEASE_COMMITS, largest: [{ path: 'video ?1?.bin' }, { path: 'small.bin' }] })
  expect(await stat(w.out).then(() => true, () => false)).toBe(false)
  const kept = { computer: 'demo-host', dir: `/demo/jobs/.kept/${ID}`, days: 3 }
  const words = `4 commits, without the ${RELEASE_COMMITS} the repo's remote has; the largest files are video ?1?.bin (0.1 MB), small.bin (0.0 MB)`
  for (const said of [bundleLostWhy(made, null, [], kept)!, bundleNote(made, null, ID, kept)]) {
    expect(said).toContain(words)
    expect(said).toContain(`kept on demo-host at ${kept.dir} for 3 days`)
  }
  // Three long names never push out where the work is kept.
  const long = { kind: 'toobig' as const, commits: 1199, left: 1195, bytes: 60 * 1024 * 1024, largest: [1, 2, 3].map(() => ({ path: 'x'.repeat(60), bytes: 20 * 1024 * 1024 })) }
  expect(bundleLostWhy(long, null, [], kept)).toContain('for 3 days.')
  expect((await execCapture(['git', 'status', '--porcelain'], { cwd: w.jobDir })).stdout).toBe('')
})
