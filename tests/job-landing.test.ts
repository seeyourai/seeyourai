// LANDING: a job's reviewed commits, landed by the agent's own file on the primary (src/workers/job-landing.ts, job-files.ts;
// docs/design/copies-land-their-work.md). Proved here: off until the owner turns it on, that the verdict is read from the reviewer's
// record for exactly those commits, every wall and limit, that title and text are only ever files, and that every end is told.
// Real git, the real job service and a real landing file in temp homes; no model, no network, no ports.

import { describe, expect, test } from 'bun:test'
import { access, chmod, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { copiesWorld, git, REPO } from './helpers/copies.ts'
import { mkdtemp } from './tmp.ts'
import { tmpdir } from 'node:os'
import { authDir } from '../src/access/auth-store.ts'
import { LAND_LIMITS, landDir, landingFile, landText, loadLandings, runLanding, saveLandings, writeLandInputs } from '../src/workers/job-landing.ts'
import { packBundlePath } from '../src/workers/job-bundle.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createJobMail } from '../src/workers/job-mail.ts'
import { LAND_UNKNOWN, noticeText } from '../src/workers/job-notice.ts'
import { execGroup } from '../src/lib/core/proc.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { parseToolCall } from '../src/workers/job-tools.ts'
import { createJobToolsServer } from '../src/workers/job-tools-server.ts'
import { LOCAL_WORKER } from '../src/workers/local-jobs.ts'
import { bridgeRunner } from '../src/workers/tool-bridge.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'

const SHIP = 'Read it all.\nVERDICT: SHIP'
const LAND = { tool: 'land', title: 'Say hello', text: 'It says hello now.' }
/** Writes down what it was given, then says merged. */
const GOOD = `#!/bin/sh
export GIT_CONFIG_GLOBAL=/dev/null
{ echo "args=$#"; echo "branch=$LAND_BRANCH"; echo "commit=$LAND_COMMIT"; echo "base=$LAND_BASE"; echo "head=$(git rev-parse "$LAND_BRANCH")"; echo "key=$DEMO_KEY"; } > seen.txt
cat "$LAND_TITLE_FILE" > title.seen; cat "$LAND_TEXT_FILE" > text.seen
echo merged
`
/** Waits until the test lets it go. */
const SLOW = '#!/bin/sh\ntouch started\nwhile [ ! -e go ]; do sleep 0.05; done\n'

type J = { id: string; key: string; card: string }

async function world(o: { on?: boolean; script?: string } = {}) {
  const t = await copiesWorld()
  const into = join(t.home, 'checkout')
  await git(t.home, 'clone', '-q', t.src, into)
  await git(into, 'remote', 'set-url', 'origin', REPO)
  await mkdir(join(t.botDir, 'config'), { recursive: true })
  const script = async (s: string) => { await writeFile(landingFile(t.botDir), s); await chmod(landingFile(t.botDir), 0o755) }
  await script(o.script ?? GOOD)
  if (o.on !== false) await saveLandings(t.home, [{ agent: 'helperbot', repo: REPO, into }])
  /** The job's worker sends the commits up, then the call: as callWithCommits does. */
  const land = async (j: J, call: object = LAND, from = t.base) => { const p = await t.pack(j, j.key, from); if (!p.ok) throw new Error(p.error); return t.tool(j, call) }
  const over = async (j: J) => { for (let i = 0; i < 100; i++) { const r = await t.tool(j, { tool: 'land_wait', waitS: 1 }) as { ok: boolean; ended?: boolean; text?: string }; if (!r.ok || r.ended) return r; await Bun.sleep(20) } throw new Error('it never ended') }
  /** A job with one commit, reviewed. */
  const reviewed = async (words = SHIP): Promise<J & { commit: string }> => { const j = await t.start(); const commit = await t.commit(`change ${j.id}`); await t.review(j, words); return { ...j, commit } }
  const seen = (f: string) => readFile(join(into, f), 'utf8')
  const until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 400; i++) { if (await f()) return; await Bun.sleep(20) } throw new Error('it never came') }
  const has = (f: string) => access(join(into, f)).then(() => true, () => false)
  return { ...t, into, script, land, over, reviewed, seen, until, has }
}
const errorOf = (r: unknown) => { expect(r).toMatchObject({ ok: false }); return (r as { error: string }).error }

describe('landing', () => {
  test('a reviewed change lands: exactly its files, no arguments, no environment of ours, branch and files gone, told on the card', async () => {
    process.env.DEMO_KEY = 'not-for-you'
    try {
      const t = await world()
      const j = await t.reviewed()
      expect(await t.land(j)).toMatchObject({ ok: true, commit: j.commit })
      expect((await t.over(j)).text).toContain('Merged')
      const { tip } = (await t.job(j.id)).land!
      expect(tip).not.toBe(j.commit)
      expect(await t.seen('seen.txt')).toBe(`args=0\nbranch=job/${j.id}\ncommit=${tip}\nbase=${t.base}\nhead=${tip}\nkey=\n`)
      expect(await git(t.into, 'branch', '--list', 'job/*')).toBe('')
      expect((await readdir(join(t.home, 'jobs'))).filter(f => f.endsWith('.land'))).toEqual([])
      expect((await t.job(j.id)).land).toMatchObject({ state: 'landed', commit: j.commit, attempt: 1 })
      expect(errorOf(await t.land(j))).toContain('already landed')
      const card = await t.notes(j.card)
      expect(card).toContain('reviewed SHIP')
      expect(card).toContain(`Merged: commit ${j.commit.slice(0, 12)}`)
    } finally { delete process.env.DEMO_KEY }
  })

  test('title and text are files, whatever is in them', async () => {
    const t = await world()
    const j = await t.reviewed()
    const title = '$(touch pwned) `touch pwned`; touch pwned "\' --repo x'
    const text = 'line one\n$(touch pwned)\n\'; touch pwned; \''
    expect(await t.land(j, { tool: 'land', title, text })).toMatchObject({ ok: true })
    await t.over(j)
    expect(await t.seen('title.seen')).toBe(`${title}\n`)
    expect(await t.seen('text.seen')).toBe(`${text}\n`)
    expect(await t.has('pwned')).toBe(false)
  })

  test('the pull request it printed goes on the card only when it is in this repo', async () => {
    const t = await world({ script: '#!/bin/sh\necho https://github.com/demo/app/pull/7\necho https://github.com/other/app/pull/9\n' })
    const repo = 'https://github.com/demo/app'
    await git(t.into, 'remote', 'set-url', 'origin', repo)
    const pack = join(t.home, 'p.bundle')
    const commit = await t.commit('x')
    const id = 'j-0123456789'
    await git(t.src, 'update-ref', `refs/heads/job/${id}`, commit)
    await git(t.src, 'bundle', 'create', pack, `refs/heads/job/${id}`, '--not', t.base)
    await mkdir(join(t.home, 'jobs'), { recursive: true })
    await writeLandInputs(t.home, id, pack, 'a', 'b')
    const run = { home: t.home, job: { id, repo }, base: t.base, into: t.into, file: landingFile(t.botDir), signal: new AbortController().signal, remoteTip: t.landing.remoteTip }
    expect(await runLanding({ ...run, commit })).toEqual({ ok: true, url: `${repo}/pull/7` })
    // Commits that are not the reviewed ones are never handed to the file.
    await writeLandInputs(t.home, id, pack, 'a', 'b')
    expect(await runLanding({ ...run, commit: t.base })).toMatchObject({ ok: false, why: expect.stringContaining('not the ones that were reviewed') })
  })

  test('it stopped: the job hears why, as quoted data without secrets, and may try three times', async () => {
    const key = `sk-ant-api03-${'A1b2'.repeat(24)}`
    const t = await world({ script: `#!/bin/sh\necho "checks are red ${key}" >&2\nexit 3\n` })
    const j = await t.reviewed()
    for (let i = 1; i <= LAND_LIMITS.perJob; i++) {
      expect(await t.land(j)).toMatchObject({ ok: true })
      const text = (await t.over(j)).text!
      expect(text).toContain('Stopped, not merged: the landing file stopped (exit 3)')
      expect(text).toContain('> checks are red')
      expect(text).not.toContain('A1b2A1b2')
    }
    expect(errorOf(await t.land(j))).toContain('tried to land 3 times')
    expect(await t.notes(j.card)).toContain('Landing stopped, not merged')
  })
})

describe('a job that lost its worker and runs a second time', () => {
  /** Its record as job-lost.ts leaves it once the second run has begun (this world's jobs all run on this computer). */
  const secondRun = async (t: Awaited<ReturnType<typeof world>>, j: J) => {
    const { pack: _p, ...rest } = await t.job(j.id)
    await writeFile(join(t.home, 'jobs', `${j.id}.json`), JSON.stringify({ ...rest, interrupted: { at: t.clock.t, lost: { worker: 'demo-linux', at: t.clock.t } } }))
    t.clock.t += 1000
  }
  test('OWNER DECIDES holds for the whole job, also when the first run never collected it: the agent is told once, and the second run may not land', async () => {
    const t = await world()
    const j = await t.start()
    await t.commit('first run')
    await t.review(j, 'VERDICT: OWNER DECIDES')
    await secondRun(t, j)
    const told = async () => (await t.inbox()).filter(m => m.includes('OWNER DECIDES')).length
    expect(await told()).toBe(0)
    await t.jobs.sweepAll()
    expect(await told()).toBe(1)
    expect((await t.inbox()).join('\n')).toContain('they are not kept here')
    await t.commit('second run')
    await t.review(j, SHIP)
    expect(errorOf(await t.land(j))).toContain('OWNER DECIDES')
    await t.jobs.sweepAll()
    expect(await told()).toBe(1)
  })
  test('FIX FIRST about the first run\'s commits does not stop a second run whose commits are others, and its reviews are not the second one\'s', async () => {
    const t = await world()
    const j = await t.start()
    await t.commit('first run')
    const old = await t.review(j, 'VERDICT: FIX FIRST')
    expect(errorOf(await t.land(j))).toContain('FIX FIRST')
    await secondRun(t, j)
    await t.commit('second run')
    expect(errorOf(await t.land(j))).toContain('no reviewer has said SHIP')
    expect(await t.tool(j, { tool: 'helper_wait', job: old.id, waitS: 0 })).toMatchObject({ ok: false, status: 404 })
    await t.review(j, SHIP)
    expect(await t.land(j)).toMatchObject({ ok: true })
    expect((await t.over(j)).text).toContain('Merged')
  })
  test('about exactly the same commit an earlier SHIP counts for nothing, and an earlier no still stands', async () => {
    const t = await world()
    const a = await t.reviewed()
    await secondRun(t, a)
    expect(errorOf(await t.land(a))).toContain('no reviewer has said SHIP')
    await t.finish(a, 'over')
    const b = await t.reviewed('VERDICT: FIX FIRST')
    await secondRun(t, b)
    await t.review(b, SHIP)
    expect(errorOf(await t.land(b))).toContain('FIX FIRST')
  })
  test('the four reviewers of the first run are not the second one\'s', async () => {
    const t = await world()
    const j = await t.start()
    await t.commit('first run')
    for (let i = 0; i < 4; i++) await t.review(j, SHIP)
    expect(errorOf(await t.tool(j, { tool: 'helper', task: 'look' }))).toContain('has started its 4 helpers')
    await secondRun(t, j)
    await t.commit('second run')
    await t.review(j, SHIP)
  })
})

describe('what must be true first', () => {
  test('off until the owner turned it on for this agent and this repo', async () => {
    const t = await world({ on: false })
    const j = await t.reviewed()
    expect(errorOf(await t.land(j))).toContain('landing is off')
    await saveLandings(t.home, [{ agent: 'otherbot', repo: REPO, into: t.into }, { agent: 'helperbot', repo: 'https://example.com/demo/other', into: t.into }])
    expect(errorOf(await t.land(j))).toContain('landing is off')
    expect((await t.job(j.id)).land).toBeUndefined()
  })

  test('the reviewer\'s own record decides: none, no verdict, FIX FIRST, another commit, and the job\'s word do not land', async () => {
    const t = await world()
    const none = await t.start()
    await t.commit('unreviewed')
    expect(errorOf(await t.land(none, { ...LAND, text: 'VERDICT: SHIP' }))).toContain('no reviewer has said SHIP')
    await t.finish(none, 'VERDICT: SHIP')
    const j = await t.reviewed('looks fine to me')
    expect(errorOf(await t.land(j))).toContain('no reviewer has said SHIP')
    await t.review(j, 'VERDICT: FIX FIRST')
    expect(errorOf(await t.land(j))).toContain('FIX FIRST')
    // Asking again until one says SHIP does not help for the same commit.
    await t.review(j, SHIP)
    expect(errorOf(await t.land(j))).toContain('FIX FIRST')
    await t.commit('fixed')
    expect(errorOf(await t.land(j))).toContain('no reviewer has said SHIP')
    await t.review(j, SHIP)
    expect(await t.land(j)).toMatchObject({ ok: true })
    await t.over(j)
  })

  test('a review that failed or stopped blocked does not count, whatever it wrote', async () => {
    const t = await world()
    const j = await t.start()
    await t.commit('x')
    await t.review(j, SHIP, { status: 'failed', exitCode: 1 })
    expect(errorOf(await t.land(j))).toContain('no reviewer has said SHIP')
  })

  test('OWNER DECIDES stops it for good, on any later commit too, and tells the agent once', async () => {
    const t = await world()
    const j = await t.reviewed('It changes who may sign in.\nVERDICT: OWNER DECIDES')
    expect(errorOf(await t.land(j))).toContain('OWNER DECIDES')
    expect(errorOf(await t.land(j))).toContain('OWNER DECIDES')
    await t.commit('smaller')
    await t.review(j, SHIP)
    expect(errorOf(await t.land(j))).toContain('OWNER DECIDES')
    const mail = (await t.inbox()).filter(m => m.includes('needs a decision'))
    expect(mail).toHaveLength(1)
    expect(mail[0]).toContain('> It changes who may sign in.')
    expect(await t.notes(j.card)).toContain('may not land its change')
  })

  test('trusted computers only, asked again now: for the job and for its reviewer', async () => {
    const t = await world()
    const j = await t.reviewed()
    await t.pack(j)
    await saveTrustedComputers(t.home, [])
    expect(await t.tool(j, LAND)).toMatchObject({ ok: false, status: 403 })
    expect(await t.pack(j)).toMatchObject({ ok: false })
    // The reviewer's computer alone is not trusted any more: its SHIP does not count.
    await saveTrustedComputers(t.home, [LOCAL_WORKER])
    const helper = (await t.jobs.list()).find(x => x.parent === j.id)!
    const file = join(t.home, 'jobs', `${helper.id}.json`)
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), worker: 'demo-host' }))
    expect(errorOf(await t.tool(j, LAND))).toContain('no reviewer has said SHIP')
    expect((await t.job(j.id)).land).toBeUndefined()
  })

  test('a restricted agent, a job on outside input and a reviewer itself land nothing', async () => {
    const t = await world()
    const j = await t.reviewed()
    await t.pack(j)
    await t.setBot('PROVISIONED_PROFILE=demo\n')
    const restricted = await t.tool(j, LAND)
    await t.setBot()
    const file = join(t.home, 'jobs', `${j.id}.json`)
    const raw = JSON.parse(await readFile(file, 'utf8'))
    await writeFile(file, JSON.stringify({ ...raw, outside: 'mail' }))
    const outside = await t.tool(j, LAND)
    expect(restricted).toMatchObject({ ok: false, status: 403 })
    expect(outside).toMatchObject({ ok: false, status: 403 })
    await writeFile(file, JSON.stringify(raw))
    expect(await t.tool(j, { tool: 'helper', task: 'again' })).toMatchObject({ ok: true })
    expect(errorOf(await t.tool(await t.claim(), LAND))).toContain('a helper job starts nothing')
    expect(errorOf(await t.tool(j, LAND))).toContain('still looking')
  })

  test('the landing file: there, plain, executable, and written by nobody else', async () => {
    const t = await world()
    const j = await t.reviewed()
    const f = landingFile(t.botDir)
    await chmod(f, 0o644)
    expect(errorOf(await t.land(j))).toContain('not executable')
    await chmod(f, 0o777)
    expect(errorOf(await t.land(j))).toContain('written by others')
    await rm(f)
    expect(errorOf(await t.land(j))).toContain('not there')
    await writeFile(join(t.home, 'elsewhere'), GOOD, { mode: 0o755 })
    await symlink(join(t.home, 'elsewhere'), f)
    expect(errorOf(await t.land(j))).toContain('not a plain file')
    expect((await t.job(j.id)).land).toBeUndefined()
  })

  test('calls are checked; a secret in the text is refused', async () => {
    for (const bad of [{ tool: 'land' }, { tool: 'land', title: 'a' }, { tool: 'land', title: 'x'.repeat(201), text: 'a' }, { tool: 'land', title: 'a', text: 'x'.repeat(17_000) }]) expect(parseToolCall(bad).ok).toBe(false)
    expect(parseToolCall({ tool: 'land', title: ' a\nb ', text: 'c' })).toEqual({ ok: true, call: { tool: 'land', title: 'a b', text: 'c' } })
    const t = await world()
    const j = await t.reviewed()
    expect(await t.land(j, { ...LAND, text: `key sk-ant-api03-${'A1b2'.repeat(24)}` })).toMatchObject({ ok: false, status: 422 })
    expect(await t.tool(j, { tool: 'land_wait' })).toMatchObject({ ok: false, status: 404 })
  })
})

describe('while it lands', () => {
  test('one at a time in a repo; the job cannot end or start it twice meanwhile', async () => {
    const t = await world({ script: SLOW })
    const a = await t.reviewed()
    expect(await t.land(a)).toMatchObject({ ok: true })
    await t.until(() => t.has('started'))
    expect(errorOf(await t.land(a))).toContain('already landing')
    expect(errorOf(await t.tool(a, { tool: 'done', summary: 'merged' }))).toContain('is landing')
    const b = await t.reviewed()
    expect(errorOf(await t.land(b))).toContain('another change is landing')
    expect((await t.job(b.id)).land).toBeUndefined()
    await writeFile(join(t.into, 'go'), '')
    expect((await t.over(a)).text).toContain('Merged')
    expect(await t.land(b)).toMatchObject({ ok: true })
    expect((await t.over(b)).text).toContain('Merged')
  })

  test('cancelling the job stops it', async () => {
    const t = await world({ script: SLOW })
    const j = await t.reviewed()
    await t.land(j)
    await t.until(() => t.has('started'))
    await t.jobs.cancel(j.id, 'changed my mind', 'owner')
    await t.until(async () => (await t.job(j.id)).land!.state !== 'running')
    expect((await t.job(j.id)).land).toMatchObject({ state: 'unknown', why: 'it was cancelled while the landing file ran' })
    expect(await git(t.into, 'branch', '--list', 'job/*')).toBe('')
  })

  test('the job ended first: the agent is told how it ended', async () => {
    const t = await world({ script: SLOW })
    const j = await t.reviewed()
    await t.land(j)
    await t.until(() => t.has('started'))
    await t.finish(j, 'ran out of time', { status: 'failed', exitCode: 1 })
    await writeFile(join(t.into, 'go'), '')
    await t.until(async () => (await t.job(j.id)).land!.state === 'landed')
    await t.until(async () => (await t.inbox()).some(m => m.includes(`Job ${j.id}`) && m.includes(' merged')))
    expect(await t.notes(j.card)).toContain('Merged: commit')
  })

})

describe('what lands', () => {
  test('one commit: a file added and taken out again never reaches the history, and the message is the title and the text', async () => {
    const t = await world({ script: '#!/bin/sh\nexport GIT_CONFIG_GLOBAL=/dev/null\ngit log --format=%H "$LAND_BASE..$LAND_BRANCH" > log.txt\ngit log -1 --format=%B "$LAND_COMMIT" > msg.txt\ngit rev-parse "$LAND_COMMIT^{tree}" "$LAND_COMMIT^@" > shape.txt\ngit log --name-only --format= "$LAND_BASE..$LAND_BRANCH" > files.txt\n' })
    // A hook of the checkout's own is code too: making the commit runs none.
    await writeFile(join(t.into, '.git', 'hooks', 'reference-transaction'), `#!/bin/sh\ntouch ${join(t.home, 'hooked')}\n`, { mode: 0o755 })
    const j = await t.start()
    await writeFile(join(t.src, 'extra.txt'), 'not for anyone\n')
    await t.commit('add')
    await rm(join(t.src, 'extra.txt'))
    const commit = await t.commit('clean')
    await t.review(j, SHIP)
    expect(await t.land(j)).toMatchObject({ ok: true })
    expect((await t.over(j)).text).toContain('Merged')
    const { tip } = (await t.job(j.id)).land!
    expect(await t.seen('log.txt')).toBe(`${tip}\n`)
    expect(await t.seen('shape.txt')).toBe(`${await git(t.src, 'rev-parse', `${commit}^{tree}`)}\n${t.base}\n`)
    expect(await t.seen('files.txt')).toBe('a.txt\n')
    expect((await t.seen('msg.txt')).trim()).toBe('Say hello\n\nIt says hello now.')
    expect(await t.notes(j.card)).toContain(`as one commit ${tip!.slice(0, 12)}`)
    expect(await access(join(t.home, 'hooked')).then(() => true, () => false)).toBe(false)
  })

  test('a job started on a branch that is not merged lands nothing, though the checkout has its commits; once they are merged it does', async () => {
    const t = await world()
    const older = await t.commit('older, reviewed by nobody')
    // The checkout knows it, even as a remote branch: only the remote's default branch, asked now, counts.
    await git(t.into, 'fetch', '-q', t.src, `${older}:refs/remotes/origin/side`, `+${older}:refs/remotes/origin/main`)
    await git(t.src, 'push', '-q', t.upstream, `${older}:refs/heads/side`)
    const j = await t.start()
    await t.commit('mine')
    await t.review(j, SHIP, {}, older)
    expect(await t.land(j, LAND, older)).toMatchObject({ ok: true })
    expect((await t.over(j)).text).toContain('is not in the repo\'s default branch')
    expect((await t.job(j.id)).land!.state).toBe('stopped')
    expect(await t.has('seen.txt')).toBe(false)
    expect(await git(t.into, 'for-each-ref', 'refs/heads/job', 'refs/seeyourai')).toBe('')
    await git(t.src, 'push', '-q', t.upstream, `${older}:refs/heads/main`)
    expect(await t.land(j, LAND, older)).toMatchObject({ ok: true })
    expect((await t.over(j)).text).toContain('Merged')
  })

  test('a remote that cannot be asked lands nothing', async () => {
    const t = await world()
    const j = await t.reviewed()
    await rm(t.upstream, { recursive: true })
    await t.land(j)
    expect((await t.over(j)).text).toContain('default branch could not be fetched')
    expect(await t.has('seen.txt')).toBe(false)
  })

  test('a verdict about the same commit on another base does not count', async () => {
    const t = await world()
    const middle = await t.commit('middle')
    const j = await t.start()
    await t.commit('mine')
    // The reviewer was shown only what comes after `middle`.
    await t.review(j, SHIP, {}, middle)
    expect(errorOf(await t.land(j))).toContain('no reviewer has said SHIP')
    expect((await t.job(j.id)).land).toBeUndefined()
  })
})

describe('the dashboard died while it landed', () => {
  /** Another program with the same home, as after a restart. */
  const restarted = (t: Awaited<ReturnType<typeof world>>) => createJobService({ home: t.home, landing: t.landing, authDirPath: authDir(t.home), now: () => t.clock.t, log: () => {}, localEnabled: async () => true, botDir: async () => t.botDir, mail: createJobMail({ home: t.home, botsDir: join(t.home, 'bots') }) })
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  /** A landing that is on the record as running, by a program that is gone, with this process of its own. */
  async function left(script = '#!/bin/sh\nsleep 30 & echo $! > child\nwait\n') {
    const t = await world({ script })
    const j = await t.reviewed()
    const b = await t.reviewed()
    await t.pack(j)
    const child = Bun.spawn(['/bin/sh', '-c', script.slice(10)], { cwd: t.into, detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    const file = join(t.home, 'jobs', `${j.id}.json`)
    const raw = JSON.parse(await readFile(file, 'utf8'))
    await writeLandInputs(t.home, j.id, packBundlePath(t.home, j.id), 'a', 'b')
    const set = (more: object) => writeFile(file, JSON.stringify({ ...raw, land: { state: 'running', commit: j.commit, title: 'a', attempt: 1, file: 'f', pid: process.pid, pidStart: 1000, at: t.clock.t, ...more } }))
    await set({ proc: { pid: child.pid, start: 1000 } })
    return { t, j, b, child, set, again: restarted(t) }
  }

  test('what it left running is ended, all of it; then the state is unknown on the job, the card and the notice, and it lands no more', async () => {
    const { t, j, child, again } = await left()
    await t.until(async () => (await t.seen('child').catch(() => '')).trim() !== '')
    const inner = Number(await t.seen('child'))
    await again.sweepAll()
    await child.exited
    await t.until(async () => !alive(inner))
    const job = (await again.get(j.id))!
    expect(job.land).toMatchObject({ state: 'unknown' })
    expect(await stat(landDir(t.home, j.id)).catch(() => null)).toBeNull()
    expect(landText(job.land!)).toContain(LAND_UNKNOWN)
    expect(landText(job.land!)).not.toContain('not merged')
    expect(noticeText({ job, kind: 'done', events: [] })).toContain(LAND_UNKNOWN)
    expect(errorOf(await t.land(j))).toContain(LAND_UNKNOWN)
    await t.finish(j, 'I do not know')
    expect(await t.notes(j.card)).toContain(LAND_UNKNOWN)
  })

  test('until its end is sure the repo is busy: another change does not land beside it', async () => {
    const { t, j, b, child, again } = await left()
    // Its start cannot be read, so it may be somebody else's: it is waited for, not killed.
    t.starts.set(child.pid, null)
    await again.sweepAll()
    expect(alive(child.pid)).toBe(true)
    expect((await again.get(j.id))!.land!.state).toBe('running')
    expect(errorOf(await t.land(b))).toContain('another change is landing')
    process.kill(-child.pid, 'SIGKILL')
    await child.exited
    // What it had started can still be there for a moment (Linux: until init has reaped it): the next look settles it.
    await t.until(async () => { await again.sweepAll(); return (await again.get(j.id))!.land!.state === 'unknown' })
  })

  test('its number belongs to another process now: that one is left alone', async () => {
    const { t, j, child, again } = await left()
    t.starts.set(child.pid, 9999)
    await again.sweepAll()
    expect(alive(child.pid)).toBe(true)
    expect((await again.get(j.id))!.land!.state).toBe('unknown')
    process.kill(-child.pid, 'SIGKILL')
  })

  test('it died before the landing file ran: stopped, not merged, and never run by itself', async () => {
    const { t, j, child, set, again } = await left()
    process.kill(-child.pid, 'SIGKILL')
    await set({})
    await again.sweepAll()
    expect((await again.get(j.id))!.land).toMatchObject({ state: 'stopped', why: expect.stringContaining('before the landing file ran') })
    expect(await t.has('seen.txt')).toBe(false)
  })

  test('the process is on the record before the landing file runs', async () => {
    const t = await world()
    const file = (id: string) => join(t.home, 'jobs', `${id}.json`)
    const j = await t.reviewed()
    await t.script(`#!/bin/sh\ncp ${file(j.id)} record.txt\necho $$ > pid.txt\n`)
    await t.land(j)
    await t.over(j)
    expect(JSON.parse(await t.seen('record.txt')).land).toMatchObject({ state: 'running', proc: { pid: Number(await t.seen('pid.txt')), start: 1000 } })
  })

  test('a command that waits to be let go does not run when it is refused, or when who started it is gone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-gate-'))
    const r = await execGroup(['touch', join(dir, 'ran')], { timeoutMs: 5000, started: async () => { throw new Error('no') } })
    expect(r).toMatchObject({ ended: 'refused', ran: false, stderr: 'no' })
    // A program that starts one and is killed before it lets it go.
    const kid = Bun.spawn([process.execPath, '-e', `const { execGroup } = await import(${JSON.stringify(join(import.meta.dir, '../src/lib/core/proc.ts'))}); await execGroup(['touch', ${JSON.stringify(join(dir, 'ran'))}], { timeoutMs: 60000, started: async pid => { console.log(pid); await new Promise(() => {}) } })`], { stdout: 'pipe', stderr: 'ignore' })
    const { value } = await kid.stdout.getReader().read()
    const pid = Number(new TextDecoder().decode(value))
    kid.kill('SIGKILL')
    await kid.exited
    for (let i = 0; i < 100 && alive(pid); i++) await Bun.sleep(20)
    expect(alive(pid)).toBe(false)
    expect(await readdir(dir)).toEqual([])
    expect(await execGroup(['sh', '-c', 'echo hi; exit 3'], { timeoutMs: 5000, started: async () => {} })).toEqual({ code: 3, stdout: 'hi', stderr: '' })
  })

  test('a landing file that was killed or ran out of time may have merged', async () => {
    const t = await world({ script: '#!/bin/sh\nkill -9 $$\n' })
    const j = await t.reviewed()
    await t.land(j)
    expect((await t.over(j)).text).toContain(LAND_UNKNOWN)
    const b = await t.reviewed()
    await t.pack(b)
    await writeLandInputs(t.home, b.id, packBundlePath(t.home, b.id), 'a', 'b')
    await t.script('#!/bin/sh\nsleep 30\n')
    expect(await runLanding({ home: t.home, job: { id: b.id, repo: REPO }, commit: b.commit, base: t.base, into: t.into, file: landingFile(t.botDir), signal: new AbortController().signal, remoteTip: t.landing.remoteTip, timeoutMs: 300 })).toMatchObject({ ok: false, unknown: true })
  })
})

describe('the switch', () => {
  const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
  const agent = { access: 'full', via: 'loopback' } as const
  async function setup() {
    const t = await world({ on: false })
    const call = async (ctx: object, body?: object) => {
      // The owner signed in just now, by the world's clock.
      if (ctx === owner) ctx = { ...owner, proofAt: t.clock.t }
      const req = new Request('http://x/api/jobs/landing', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined)
      const res = (await jobRoutes(req, new URL(req.url), ctx, t.opts))!
      return { status: res.status, body: await res.json() as Record<string, unknown> }
    }
    return { t, call }
  }
  test('only the owner\'s signed-in session changes it; one agent and one repo at a time; kept private', async () => {
    const { t, call } = await setup()
    const allow = { action: 'allow', agent: 'helperbot', repo: 'git@example.com:demo/app.git', into: t.into }
    expect((await call(agent, allow)).status).toBeGreaterThanOrEqual(400)
    expect(await loadLandings(t.home)).toEqual([])
    expect(await call(owner, allow)).toEqual({ status: 200, body: { landings: [{ agent: 'helperbot', repo: REPO, into: t.into }] } })
    expect((await stat(join(t.home, 'job-landing.json'))).mode & 0o077).toBe(0)
    expect((await call(agent)).body).toEqual({ landings: [{ agent: 'helperbot', repo: REPO, into: t.into }] })
    // The network, with sign-in off: it names agents and folders.
    expect((await call({ access: 'full', via: 'perimeter', signIn: false } as never)).status).toBe(403)
    for (const bad of [{ ...allow, into: 'here' }, { ...allow, repo: 'file:///x' }, { ...allow, agent: '../x' }, { ...allow, action: 'x' }]) expect((await call(owner, bad)).status).toBe(400)
    expect((await call(owner, { ...allow, agent: 'nobot' })).status).toBe(404)
    await rm(landingFile(t.botDir))
    expect((await call(owner, allow)).body.missing).toContain('not there')
    expect((await call(agent, { ...allow, action: 'remove' })).status).toBeGreaterThanOrEqual(400)
    expect((await call(owner, { ...allow, action: 'remove' })).body).toEqual({ landings: [] })
    await writeFile(join(t.home, 'job-landing.json'), '{broken')
    expect(await loadLandings(t.home)).toEqual([])
  })
  test('the command: the owner allows, lists and removes; an agent only lists', async () => {
    const { t, call } = await setup()
    const out: string[] = []
    const deps = (as: 'owner' | 'agent') => ({
      home: t.home, port: 1, env: (as === 'agent' ? { BOT_NAME: 'helperbot' } : {}) as Record<string, string>, cwd: t.home, write: (s: string) => { out.push(s) }, owner: async () => 'ours' as const,
      fetch: async (_u: string, init?: RequestInit) => { const r = await call(agent, init?.body ? JSON.parse(String(init.body)) : undefined); return Response.json(r.body, { status: r.status }) },
      asOwnerCall: async (_w: string, _p: string, body: object) => { const r = await call(owner, body); return r.status < 400 ? { ok: true as const, body: r.body } : { ok: false as const, error: String(r.body.error) } },
    })
    const allow = ['landing', 'allow', REPO, '--agent', 'helperbot', '--into', 'checkout']
    expect(await runJobCli(allow, deps('agent'))).not.toBe(0)
    expect(out.join('')).toContain('only the owner')
    expect(await loadLandings(t.home)).toEqual([])
    expect(await runJobCli(allow, deps('owner'))).toBe(0)
    expect(await loadLandings(t.home)).toEqual([{ agent: 'helperbot', repo: REPO, into: t.into }])
    out.length = 0
    expect(await runJobCli(['landing', 'list'], deps('agent'))).toBe(0)
    expect(out.join('')).toBe(`helperbot  ${REPO}  through ${t.into}\n`)
    for (const bad of [['landing', 'allow', REPO], ['landing', 'allow', REPO, '--agent', 'helperbot'], ['landing', 'x']]) expect(await runJobCli(bad, deps('owner'))).not.toBe(0)
    expect(await runJobCli(['landing', 'remove', REPO, '--agent', 'helperbot'], deps('owner'))).toBe(0)
    expect(await loadLandings(t.home)).toEqual([])
  })
})

test('the tool: land waits for the end; {"wait":true} goes on waiting and starts nothing', async () => {
  const t = await world({ script: SLOW })
  const j = await t.reviewed()
  await t.pack(j)
  const dir = join(await mkdtemp(join(tmpdir(), 'syai-land-')), 'j.bridge')
  const runner = bridgeRunner(dir, call => t.jobs.tool(j.id, LOCAL_WORKER, j.key, call))
  let stop = false
  const pump = (async () => { while (!stop) { await runner.tick(); await Bun.sleep(5) } })()
  const sent: { id: number; result: { content: { text: string }[]; isError?: boolean } }[] = []
  const server = createJobToolsServer({ dir, waitS: 0, bridge: { pollMs: 5 } })
  void server.connect({ on: () => {} }, { write: s => (sent.push(JSON.parse(s)), true), once: () => {} })
  const call = async (id: number, args: object) => { await server.receive(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'land', arguments: args } })); return sent.find(m => m.id === id)!.result }
  expect((await call(1, { wait: true })).isError).toBe(true)
  const first = call(2, { title: 'Say hello', text: 'It does.' })
  await t.until(() => t.has('started'))
  const more = call(3, { wait: true })
  await writeFile(join(t.into, 'go'), '')
  expect((await first).content[0]!.text).toContain('Merged')
  expect((await more).content[0]!.text).toContain('Merged')
  expect((await t.job(j.id)).land!.attempt).toBe(1)
  stop = true
  await pump
})
