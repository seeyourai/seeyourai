// JOBS ON CLAUDE CLOUD (workers/cloud). A fake start call and a fake GitHub answer, a local bare repo stands for the remote, and the
// "session" is the status script the task carries, run with git in a clone of that repo. No network, no real home, no sleeps.

import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { computerLabel } from '../src/lib/core/local-worker.ts'
import { addCloudRoutine, changeCloudAccount, cloudStartCheck, loadCloudAccounts, removeCloudAccount, type CloudAsk } from '../src/workers/cloud/accounts.ts'
import { STARTS_PER_ROUTINE_HOUR } from '../src/workers/cloud/limits.ts'
import { cloudGit, parseState } from '../src/workers/cloud/protocol.ts'
import { sessionLink } from '../src/workers/cloud/start.ts'
import { loadToClear } from '../src/workers/cloud/to-clear.ts'
import { textRefusal, TEXT_MAX_CHARS } from '../src/workers/cloud/text.ts'
import { cloudRows, withCloudWaits } from '../src/workers/cloud/rows.ts'
import { cloudJobsWords } from '../src/workers/cloud/view.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { ADDRESS, allText, fakeCloud, MIN, ok, remoteRepo, REPO, session, setup, temp, TOKEN } from './cloud-kit.ts'

// Real git in every step.
setDefaultTimeout(90_000)

describe('one job from start to finish', () => {
  test('starts once, shows progress, brings the commits and the report back', async () => {
    const t = await setup()
    const id = await t.create()
    await t.runner.tick()
    expect(t.cloud.fired.length).toBe(1)
    expect(t.cloud.fired[0]!.auth).toBe(`Bearer ${TOKEN}`)
    expect(t.cloud.fired[0]!.text).toContain('Fix the cart total')
    expect(t.cloud.fired[0]!.text).toContain(t.repo.base)
    expect((await t.get(id)).status).toBe('running')

    const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
    expect((await s.status('working', 'claimed')).code).toBe(0)
    await t.pass(1)
    await s.commit('cart.ts', `fix the total\n\n${'Co-Authored'}-By: someone <x@example.com>`)
    await s.status('working', 'tests pass')
    await t.pass(1)
    const events = await t.jobs.events(id, 0)
    expect(events!.events.map(e => ('text' in e ? e.text : 'url' in e ? e.url : ''))).toEqual([sessionLink('session_EXAMPLE1'), 'The session: claimed', 'The session: tests pass'])

    await s.report('Fixed the total. All tests pass.')
    await s.status('done', 'finished')
    await t.pass(1)
    const job = await t.get(id)
    expect(job).toMatchObject({ status: 'done', outcome: 'done', billing: 'plan' })
    expect(job.result).toContain('Fixed the total')
    expect(job.result).toContain('cost is not known')
    expect(job.result).toContain('Warning: its commit messages')
    expect(job.bundle).toMatchObject({ commits: 1, branches: [`job/${id}`] })
    expect(await readdir(join(t.home, 'cloud', 'runs'))).toEqual([])
    // Its work is here: the session is on the owner's list to clear.
    expect(await loadToClear(t.home)).toEqual([{ session: 'session_EXAMPLE1', account: 'main', job: id, title: 'Fix the cart total', endedAt: job.endedAt! }])
    // The token is in its own file and nowhere else: no record, event, run file or log.
    const rest = (await allText(t.home)).replace(await readFile(join(authDir(t.home), 'cloud-accounts.json'), 'utf8'), '')
    expect(rest).not.toContain(TOKEN)
    expect(t.logs.join('\n')).not.toContain(TOKEN)
    expect((await stat(join(authDir(t.home), 'cloud-accounts.json'))).mode & 0o777).toBe(0o600)
  })

  test('a restart in the middle loses nothing and starts no second session', async () => {
    const t = await setup()
    const id = await t.create()
    await t.runner.tick()
    const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
    await s.status('working', 'claimed')
    await s.commit('a.ts')
    const { runner: again, jobs } = t.restart()
    expect((await jobs.get(id))!.status).toBe('running')
    await t.tick(60, again)
    await s.status('done', 'finished')
    await t.tick(4, again)
    expect(t.cloud.fired.length).toBe(1)
    expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 1 } })
  })

  test('GitHub out of reach stops the quiet time', async () => {
    const t = await setup()
    const id = await t.create()
    await t.runner.tick()
    const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
    await s.status('working', 'claimed')
    await t.pass(1)
    t.cut(true)
    await t.pass(90)
    expect((await t.get(id)).status).toBe('running')
  })

  test('quiet: a note at 20 minutes, one mail at 40, failed at 60 with the pushed commits kept', async () => {
    const t = await setup()
    const id = await t.create('Fix the cart total', { agent: 'helperbot' })
    await t.runner.tick()
    const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
    await s.status('working', 'claimed')
    await s.commit('a.ts')
    await t.pass(39)
    expect(t.mails).toEqual([])
    await t.pass(5)
    expect(t.mails.length).toBe(1)
    await t.pass(20)
    expect(await t.get(id)).toMatchObject({ status: 'failed', reason: 'the session went quiet for an hour', bundle: { commits: 1 } })
    expect(t.mails.length).toBe(1)
  })

  test('cancel ends it here, keeps the commits, and says the session cannot be stopped', async () => {
    const t = await setup()
    const id = await t.create()
    await t.runner.tick()
    const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
    await s.status('working', 'claimed')
    await s.commit('a.ts')
    await t.jobs.cancel(id)
    await t.runner.tick()
    const job = await t.get(id)
    expect(job).toMatchObject({ status: 'cancelled', bundle: { commits: 1 } })
    expect(job.result).toContain('Nothing can stop a session from here')
  })
})

describe('starting', () => {
  test('a lost answer or a 500: it waits 15 minutes for a claim, then calls once more, then fails', async () => {
    for (const answer of ['lost', '500'] as const) {
      const t = await setup()
      t.cloud.answers.push(answer, answer)
      const id = await t.create()
      await t.runner.tick()
      await t.pass(14)
      expect(t.cloud.fired.length).toBe(1)
      await t.pass(2)
      expect(t.cloud.fired.length).toBe(2)
      await t.pass(17)
      expect(t.cloud.fired.length).toBe(2)
      expect(await t.get(id)).toMatchObject({ status: 'failed', reason: 'no session claimed the job, after two starts' })
      expect(await allText(t.home)).not.toContain(`error echoing ${TOKEN}`)
    }
  })

  test('a lost answer whose session claimed the job is not asked again', async () => {
    const t = await setup()
    t.cloud.answers.push('lost')
    await t.create()
    await t.runner.tick()
    await (await session(t.repo.bare, t.cloud.fired[0]!.text)).status('working', 'claimed')
    await t.pass(30)
    expect(t.cloud.fired.length).toBe(1)
  })

  test('a 429 waits for Retry-After; a 401 fails with the reason and no token', async () => {
    const t = await setup()
    t.cloud.answers.push('429')
    await t.create()
    await t.runner.tick()
    await t.pass(4)
    expect(t.cloud.fired.length).toBe(1)
    await t.pass(2)
    expect(t.cloud.fired.length).toBe(2)

    const u = await setup()
    u.cloud.answers.push('401')
    const id = await u.create()
    await u.runner.tick()
    const job = await u.get(id)
    expect(job.status).toBe('failed')
    expect(job.reason).toContain('401')
    expect(JSON.stringify(job)).not.toContain(TOKEN)
  })

  test('at most the account\'s number at once, and past the start limit a job stays queued', async () => {
    const t = await setup({ maxAtOnce: 2 })
    const ids = [await t.create(), await t.create(), await t.create()]
    await t.runner.tick()
    expect(t.cloud.fired.length).toBe(2)
    expect((await Promise.all(ids.map(t.get))).filter(j => j.status === 'queued').length).toBe(1)

    const u = await setup()
    await mkdir(join(u.home, 'cloud'), { recursive: true })
    await writeFile(join(u.home, 'cloud', 'starts.json'), JSON.stringify(Array.from({ length: STARTS_PER_ROUTINE_HOUR }, () => ({ at: 1_800_000_000_000, account: 'main', repo: REPO }))))
    const id = await u.create()
    await u.runner.tick()
    expect((await u.get(id)).status).toBe('queued')
    expect(u.cloud.fired.length).toBe(0)
    u.advance(61 * MIN)
    await u.runner.tick()
    expect(u.cloud.fired.length).toBe(1)
  })

  test('a repo that turned public, or cannot be told, is not started', async () => {
    for (const value of [false, undefined]) {
      const t = await setup()
      t.cloud.github.private = value
      const id = await t.create()
      await t.runner.tick()
      expect(t.cloud.fired.length).toBe(0)
      expect((await t.get(id)).status).toBe('failed')
    }
  })

  test('a task with a secret, a home path, a computer of ours or too much text is not sent', async () => {
    for (const prompt of [`use ${TOKEN}`, `look in /${'Users'}/alexis/notes`, 'copy it from demo-host', `ssh ${[100, 101, 102, 103].join('.')}`, 'x'.repeat(TEXT_MAX_CHARS)]) {
      const t = await setup()
      const id = await t.create(prompt)
      await t.runner.tick()
      expect(t.cloud.fired.length).toBe(0)
      expect((await t.get(id)).status).toBe('failed')
    }
    expect(textRefusal('a'.repeat(TEXT_MAX_CHARS), { brief: 'ok', names: [], token: TOKEN })).toBeNull()
  })
})

describe('the start route', () => {
  test('--on cloud.main makes a job there; nothing lands there by itself; the token is in no answer', async () => {
    const t = await setup()
    const post = async (body: object) => {
      const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), { access: 'full', via: 'session', signIn: true }, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null }))!
      return { status: res.status, text: await res.text() }
    }
    const made = await post({ on: 'cloud.main', repo: REPO, prompt: 'Fix the cart total' })
    expect(made.status).toBe(201)
    expect(JSON.parse(made.text).job).toMatchObject({ worker: 'cloud.main', timeoutSec: 7200 })
    expect(made.text).not.toContain(TOKEN)
    expect((await post({ on: 'cloud.other', repo: REPO, prompt: 'x' })).status).toBe(404)
    expect(await post({ on: 'cloud.main', prompt: 'x' })).toMatchObject({ status: 400, text: expect.stringContaining('--repo') })
    expect(await post({ on: 'cloud.main', repo: REPO, prompt: 'x', web: true })).toMatchObject({ status: 400 })
    expect((await post({ repo: REPO, prompt: 'x' })).text).not.toContain('cloud.main')
    expect((await post({ on: 'local', not: 'cloud.main', prompt: 'x' })).text).not.toContain('no computer called')
  })
})

describe('the claim', () => {
  test('two sessions given the same names at the same moment: exactly one gets the job; a late one is refused', async () => {
    for (let round = 0; round < 3; round++) {
      const t = await setup()
      await t.create()
      await t.runner.tick()
      const text = t.cloud.fired[0]!.text
      const [a, b, late] = [await session(t.repo.bare, text), await session(t.repo.bare, text), await session(t.repo.bare, text)]
      const both = await Promise.all([a.status('working', 'claimed'), b.status('working', 'claimed')])
      expect(both.map(r => r.code === 0).sort()).toEqual([false, true])
      expect((await late.status('working', 'claimed')).code).toBe(3)
    }
  })
})

describe('a branch is not to be believed', () => {
  /** A started, claimed job, and a way to push any status commit over its status branch. */
  async function claimed() {
    const t = await setup()
    const id = await t.create()
    await t.runner.tick()
    const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
    await s.status('working', 'claimed')
    await t.pass(1)
    const branch = `claude/sya-${id}-1-status`
    const push = async (files: Record<string, string>, o: { orphan?: boolean; mode?: string } = {}) => {
      await ok(['git', 'fetch', '--quiet', 'origin', branch], s.dir, s.home)
      let tree = ''
      for (const [name, content] of Object.entries(files)) {
        await writeFile(join(s.home, 'blob'), content)
        tree += `${o.mode ?? '100644'} blob ${await ok(['git', 'hash-object', '-w', join(s.home, 'blob')], s.dir, s.home)}\t${name}\n`
      }
      await writeFile(join(s.home, 'tree'), tree)
      const sha = await ok(['bash', '-c', `git commit-tree "$(git mktree < "$1")" ${o.orphan ? '' : '-p FETCH_HEAD'} -m forged`, 'x', join(s.home, 'tree')], s.dir, s.home)
      await ok(['git', 'push', '--quiet', '--force', 'origin', `${sha}:refs/heads/${branch}`], s.dir, s.home)
      await t.pass(1)
      return t.get(id)
    }
    return { t, id, s, push }
  }
  const state = (id: string, more: object = {}) => JSON.stringify({ v: 1, job: id, start: 1, seq: 9, state: 'done', note: '', question: null, work: null, ...more })

  test('a status that is wrong in any way fails the job', async () => {
    const cases: [string, (id: string) => Record<string, string>, { orphan?: boolean; mode?: string }, RegExp][] = [
      ['not JSON', () => ({ 'state.json': '{' }), {}, /not JSON/],
      ['another job', () => ({ 'state.json': state('j-aaaaaaaa') }), {}, /another job/],
      ['too large', id => ({ 'state.json': state(id, { note: 'x'.repeat(9000) }) }), {}, /over 8 KB/],
      ['a huge report', id => ({ 'state.json': state(id), 'report.md': 'x'.repeat(70_000) }), {}, /over 64 KB/],
      ['a link', id => ({ 'state.json': state(id) }), { mode: '120000' }, /not a plain file/],
      ['rewritten', id => ({ 'state.json': state(id) }), { orphan: true }, /rewritten/],
      ['a commit that is not the tip', id => ({ 'state.json': state(id, { work: 'a'.repeat(40) }) }), {}, /not the tip/],
      ['a work name that is no commit', id => ({ 'state.json': state(id, { work: '--upload-pack=x' }) }), {}, /bad work commit/],
    ]
    for (const [what, files, o, reason] of cases) {
      const c = await claimed()
      const job = await c.push(files(c.id), o)
      expect(`${what}: ${job.status} ${job.reason}`).toMatch(reason)
      expect(job.status).toBe('failed')
    }
  })

  test('a deleted status branch fails the job', async () => {
    const c = await claimed()
    await ok(['git', 'push', '--quiet', 'origin', `:refs/heads/claude/sya-${c.id}-1-status`], c.s.dir, c.s.home)
    await c.t.pass(1)
    expect(await c.t.get(c.id)).toMatchObject({ status: 'failed', reason: 'its status branch was deleted' })
  })

  test('work not based on the commit it was given fails, and its commits are kept', async () => {
    const c = await claimed()
    await ok(['git', 'checkout', '--quiet', '--orphan', 'other'], c.s.dir, c.s.home)
    await ok(['git', 'commit', '--quiet', '-m', 'unrelated'], c.s.dir, c.s.home)
    await ok(['git', 'push', '--quiet', 'origin', `HEAD:refs/heads/${c.s.branch}`], c.s.dir, c.s.home)
    await c.s.status('done', 'finished')
    await c.t.pass(1)
    const job = await c.t.get(c.id)
    expect(job.status).toBe('failed')
    expect(job.reason).toContain('not based on')
    expect(job.bundle).toBeDefined()
  })

  test('a question is bounded', () => {
    const q = (text: string) => parseState(state('j-abc123', { state: 'asking', question: { id: 'c1', text } }), 'j-abc123', 1).ok
    expect(q('which one?')).toBe(true)
    expect(q('x'.repeat(2001))).toBe(false)
  })
})

describe('the accounts', () => {
  const add = async (home: string, cloud = fakeCloud(), more: { mainNotProtected?: boolean; address?: string } = {}) =>
    addCloudRoutine(authDir(home), { account: 'main', repo: REPO, address: ADDRESS, token: TOKEN, ...more }, { githubToken: null, fetch: cloud.fetch, now: 1 })

  test('only a private repo; an unprotected default branch needs the owner to say so; only Anthropic\'s address', async () => {
    const home = await temp('accounts')
    const cloud = fakeCloud()
    cloud.github.private = false
    expect(await add(home, cloud, { mainNotProtected: true })).toMatchObject({ ok: false, error: expect.stringContaining('public') })
    cloud.github.private = undefined
    expect(await add(home, cloud)).toMatchObject({ ok: false, error: expect.stringContaining('could not be told') })
    cloud.github.private = true
    cloud.github.protected = false
    expect(await add(home, cloud)).toMatchObject({ ok: false, error: expect.stringContaining('--main-not-protected') })
    expect(await loadCloudAccounts(authDir(home))).toEqual([])
    expect(await add(home, cloud, { mainNotProtected: true })).toMatchObject({ ok: true })
    expect(await add(home, fakeCloud(), { address: 'https://evil.example.com/v1/claude_code/routines/x/fire' })).toMatchObject({ ok: false })
    expect((await loadCloudAccounts(authDir(home)))![0]).toMatchObject({ name: 'main', maxAtOnce: 5, routines: [{ repo: REPO, mainNotProtected: true }] })
  })

  test('the command: an agent cannot add; the owner can; the list shows the flag and never the token', async () => {
    const home = await temp('cli')
    const cloud = fakeCloud()
    cloud.github.protected = false
    let out = ''
    const run = (args: string[], env: NodeJS.ProcessEnv = {}) => runWorkerCli(['cloud', ...args], {
      home, env, write: s => { out += s }, tailnet: { status: async () => null } as never, fetch: cloud.fetch, githubToken: async () => null,
      ownerCheck: async () => null, terminal: { isTTY: true, ask: async () => TOKEN },
    })
    const args = ['add', 'main', '--repo', REPO, '--address', ADDRESS, '--main-not-protected']
    expect(await run(args, { BOT_NAME: 'helperbot' })).toBe(1)
    expect(await loadCloudAccounts(authDir(home))).toEqual([])
    expect(await run(args)).toBe(0)
    expect(await run(['list'])).toBe(0)
    expect(out).toContain('cloud.main')
    expect(out).toContain('NOT protected')
    expect(out).not.toContain(TOKEN)
    expect(await run(['remove', 'main'])).toBe(0)
    expect(await loadCloudAccounts(authDir(home))).toEqual([])
  })

  test('what a cloud job cannot have is refused when it is made', async () => {
    const home = await temp('check')
    await add(home)
    const account = (await loadCloudAccounts(authDir(home)))![0]!
    const ask: CloudAsk = { repo: `${REPO}.git`, setup: false, web: false, hosts: false, withMain: false, memory: false, apiKey: false, outside: false, helper: false, goesOn: false }
    expect(cloudStartCheck(account, ask)).toMatchObject({ ok: true })
    for (const more of [{ repo: undefined }, { repo: 'https://github.com/example/other' }, { harness: 'codex' }, { model: 'opus' }, { tierModel: 'sonnet' }, { setup: true }, { web: true }, { hosts: true }, { withMain: true }, { memory: true }, { apiKey: true }, { outside: true }, { helper: true }, { goesOn: true }]) {
      expect(cloudStartCheck(account, { ...ask, ...more })).toMatchObject({ ok: false })
    }
    expect(computerLabel('cloud.main')).toBe('Claude cloud · main')
  })
})

/** A repo whose main has `n` commits. */
async function longRepo(n: number): Promise<{ bare: string; base: string }> {
  const home = await temp('long-home')
  const repo = await remoteRepo(home)
  const dir = await temp('long')
  await ok(['git', 'clone', '--quiet', repo.bare, dir], home, home)
  await ok(['bash', '-c', 'for i in $(seq 1 "$1"); do git commit --quiet --allow-empty -m "c$i"; done', 'x', String(n - 1)], dir, home)
  await ok(['git', 'push', '--quiet', 'origin', 'main'], dir, home)
  return { bare: repo.bare, base: await ok(['git', 'rev-parse', 'HEAD'], dir, home) }
}

/** A started and claimed job with its session. */
async function working(o: Parameters<typeof setup>[0] = {}) {
  const t = await setup(o)
  const id = await t.create()
  await t.runner.tick()
  const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
  expect((await s.status('working', 'claimed')).code).toBe(0)
  return { t, id, s }
}
type Setup = Awaited<ReturnType<typeof setup>>
const events = async (t: Setup, id: string) => (await t.jobs.events(id, 0))!.events.map(e => 'text' in e ? e.text : '')
const copies = async (home: string) => readdir(join(home, 'cloud', 'repos')).catch(() => [] as string[])
/** The job's bundle put into a clone that has only main: how many commits it adds there. Throws when it cannot be. */
async function landed(t: Setup, id: string): Promise<number> {
  const dir = await temp('landed'), file = join(await temp('bundle'), 'b.bundle')
  await writeFile(file, (await t.jobs.getBundle(id))!)
  await ok(['git', 'clone', '--quiet', '--no-local', '--single-branch', t.repo.bare, dir], t.gitHome, t.gitHome)
  await ok(['git', 'fetch', '--quiet', file, `refs/heads/job/${id}:refs/heads/landed`], dir, t.gitHome)
  return Number(await ok(['git', 'rev-list', '--count', `${t.repo.base}..landed`], dir, t.gitHome))
}
const isCodeFetch = (args: string[]) => args.includes('fetch') && args.some(a => a.includes('claude/sya-') && !a.includes('-status:'))
const broken = { code: 128, stdout: '', stderr: 'early EOF' }
const until = async (there: () => unknown) => { while (!there()) await new Promise(r => setTimeout(r, 5)) }

describe('only what is needed is fetched', () => {
  test('a base deep in 600 commits: the history is not taken, and the bundle builds on it', async () => {
    const { t, id, s } = await working({ repo: await longRepo(600) })
    for (let i = 0; i < 3; i++) await s.commit(`a${i}.ts`)
    await t.pass(1)
    const [copy] = await copies(t.home)
    expect(Number(await ok(['git', 'rev-list', '--count', '--all'], join(t.home, 'cloud', 'repos', copy!), t.gitHome))).toBeLessThan(100)
    await s.status('done', 'finished')
    await t.pass(1)
    expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 3 } })
    expect(await landed(t, id)).toBe(3)
  })

  test('more work than the first step, with a merge of a branch from far below the base', async () => {
    const { t, id, s } = await working({ repo: await longRepo(600) })
    await ok(['git', 'checkout', '--quiet', '-b', 'side', `${t.repo.base}~120`], s.dir, s.home)
    await writeFile(join(s.dir, 'side.ts'), 'x\n')
    await ok(['git', 'add', '.'], s.dir, s.home)
    await ok(['git', 'commit', '--quiet', '-m', 'side'], s.dir, s.home)
    await ok(['git', 'checkout', '--quiet', '-b', s.branch, t.repo.base], s.dir, s.home)
    await ok(['bash', '-c', 'for i in $(seq 1 60); do git commit --quiet --allow-empty -m "w$i"; done'], s.dir, s.home)
    await ok(['git', 'merge', '--quiet', '--no-ff', '-m', 'merge side', 'side'], s.dir, s.home)
    await ok(['git', 'push', '--quiet', 'origin', s.branch], s.dir, s.home)
    await s.status('done', 'finished')
    await t.pass(1)
    expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 62 } })
    expect(await landed(t, id)).toBe(62)
  })

  test('unrelated work, and work on an older commit, are not based on the base; their commits are kept', async () => {
    for (const from of ['unrelated', 'older']) {
      const { t, id, s } = await working({ repo: await longRepo(600) })
      await ok(['git', 'checkout', '--quiet', ...(from === 'older' ? ['-b', 'other', `${t.repo.base}~2`] : ['--orphan', 'other'])], s.dir, s.home)
      await ok(['git', 'commit', '--quiet', '--allow-empty', '-m', 'elsewhere'], s.dir, s.home)
      await ok(['git', 'push', '--quiet', 'origin', `HEAD:refs/heads/${s.branch}`], s.dir, s.home)
      await s.status('done', 'finished')
      await t.pass(1)
      expect(await t.get(id)).toMatchObject({ status: 'failed', reason: expect.stringContaining('not based on'), bundle: { commits: 1 } })
    }
  })

  test('a done is read though the work cannot be fetched: said once, tried 5 times, then failed with the report', async () => {
    const { t, id, s } = await working()
    await s.commit('a.ts')
    await s.report('All tests pass.')
    await s.status('done', 'finished')
    t.fault.git = args => isCodeFetch(args) ? Promise.resolve(broken) : null
    await t.tick(12)
    expect((await t.get(id)).status).toBe('running')
    expect((await events(t, id)).filter(e => e === 'GitHub answers, but the branch could not be fetched: trying again').length).toBe(1)
    await t.tick(9)
    const job = await t.get(id)
    expect(job).toMatchObject({ status: 'failed', reason: expect.stringContaining(`${s.branch} could not be fetched, 5 times`) })
    expect(job.result).toContain('All tests pass.')
    // Its session is on the owner's list all the same, with the branch; it said it was finished, so it does not run on.
    const listed = await loadToClear(t.home)
    expect(listed).toMatchObject([{ session: 'session_EXAMPLE1', job: id, notBack: { repo: REPO, branch: s.branch } }])
    expect(listed[0]!.mayRun).toBeUndefined()
  })

  test('the commits did not come back, whatever ended the job: the session is listed with its branch', async () => {
    const listed = async (t: { home: string }) => (await loadToClear(t.home)).map(x => [x.notBack?.branch, x.mayRun])
    // Cancelled while GitHub cannot be read.
    const a = await working()
    await a.s.commit('a.ts')
    a.t.cut(true)
    await a.t.jobs.cancel(a.id)
    await a.t.pass(1)
    expect((await a.t.get(a.id)).status).toBe('cancelled')
    expect(await listed(a.t)).toEqual([[a.s.branch, true]])
    // It says done and names its commit, and from then on GitHub cannot be read.
    const b = await working()
    await b.s.commit('a.ts')
    await b.s.status('done', 'finished')
    b.t.fault.git = args => { if (args.includes('fetch')) b.t.cut(true); return null }
    await b.t.pass(6)
    expect(await b.t.get(b.id)).toMatchObject({ status: 'failed', commitsLost: expect.stringContaining(b.s.branch) })
    expect(await listed(b.t)).toEqual([[b.s.branch, undefined]])
    // The account was taken away under it.
    const c = await working()
    await c.s.commit('a.ts')
    await removeCloudAccount(authDir(c.t.home), 'main')
    await c.t.jobs.sweepAll()
    await c.t.pass(1)
    expect((await c.t.get(c.id)).status).toBe('failed')
    expect(await listed(c.t)).toEqual([[c.s.branch, true]])
  })

  test('a fetch that works again within the 5 brings the job home', async () => {
    const { t, id, s } = await working()
    await s.commit('a.ts')
    await s.status('done', 'finished')
    t.fault.git = args => isCodeFetch(args) ? Promise.resolve(broken) : null
    await t.pass(3)
    delete t.fault.git
    await t.pass(1)
    expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 1 } })
  })

  test('the code is given 10 minutes, and a long fetch does not make a job look lost', async () => {
    const { t, id, s } = await working()
    await s.commit('a.ts')
    const { runner, jobs } = t.restart()
    let release = () => {}, limit = 0
    const held = new Promise<void>(r => { release = r })
    t.fault.git = (args, c) => {
      if (!isCodeFetch(args)) return null
      limit = c.timeoutMs!
      return held.then(() => broken)
    }
    t.advance(20_000)
    const long = runner.tick()
    await until(() => limit)
    await t.tick(30, runner)
    expect((await jobs.get(id))!.status).toBe('running')
    expect(limit).toBe(10 * MIN)
    release()
    await long
  })

  test('a bad object in the old history does not stop the fetch; one the session pushed is refused', async () => {
    const home = await temp('old-home')
    const repo = await remoteRepo(home)
    const dir = await temp('old')
    await ok(['git', 'clone', '--quiet', repo.bare, dir], home, home)
    /** A commit on top of `parent` with a time zone git's check refuses. */
    const bad = async (cwd: string, who: string, parent: string) => {
      const tree = await ok(['git', 'rev-parse', `${parent}^{tree}`], cwd, who)
      await writeFile(join(cwd, '.git', 'bad'), `tree ${tree}\nparent ${parent}\nauthor a <a@example.com> 1 +051800\ncommitter a <a@example.com> 1 +051800\n\nold\n`)
      return ok(['git', 'hash-object', '-t', 'commit', '--literally', '-w', '.git/bad'], cwd, who)
    }
    const old = await bad(dir, home, repo.base)
    await ok(['git', 'push', '--quiet', 'origin', `${old}:refs/heads/main`], dir, home)
    const oldRepo = { bare: repo.bare, base: old }

    const a = await working({ repo: oldRepo })
    await a.s.commit('a.ts')
    await a.s.status('done', 'finished')
    await a.t.pass(1)
    expect(await a.t.get(a.id)).toMatchObject({ status: 'done', bundle: { commits: 1 } })

    const b = await working({ repo: oldRepo })
    await ok(['git', 'push', '--quiet', 'origin', `${await bad(b.s.dir, b.s.home, old)}:refs/heads/${b.s.branch}`], b.s.dir, b.s.home)
    await b.s.status('done', 'finished')
    await b.t.pass(1)
    const job = await b.t.get(b.id)
    expect(job).toMatchObject({ status: 'failed', reason: expect.stringContaining('git object') })
    expect(job.bundle).toBeUndefined()
  })
})

describe('size and leftovers', () => {
  test('a job that brings more than the cap fails with that reason', async () => {
    const { t, id, s } = await working({ maxBringBytes: 200_000 })
    await s.commit('a.ts')
    // Random, so it does not pack away.
    await writeFile(join(s.dir, 'big.bin'), Buffer.concat(Array.from({ length: 6 }, () => crypto.getRandomValues(new Uint8Array(65_536)))))
    await s.commit('big.ts')
    await ok(['git', 'add', 'big.bin'], s.dir, s.home)
    await ok(['git', 'commit', '--quiet', '-m', 'big'], s.dir, s.home)
    await ok(['git', 'push', '--quiet', 'origin', s.branch], s.dir, s.home)
    await s.status('done', 'finished')
    await t.pass(1)
    const job = await t.get(id)
    expect(job.status).toBe('failed')
    expect(job.reason).toContain('more than')
    expect(job.reason).toContain(`The work is on GitHub, on the branch claude/sya-${id}-1`)
    expect(job.reason).not.toContain('may still go on')
    expect(job.bundle).toBeUndefined()
  })

  test('the fetch is stopped while it runs', async () => {
    const { t, id, s } = await working({ maxBringBytes: 200_000 })
    await s.commit('a.ts')
    let stopped = false
    t.fault.git = (args, c) => !isCodeFetch(args) ? null : writeFile(join(c.cwd!, 'objects', 'pack', 'tmp_pack_x'), 'x'.repeat(300_000)).then(() => new Promise(done => {
      const late = setTimeout(() => done(broken), 3000)
      c.signal?.addEventListener('abort', () => { stopped = true; clearTimeout(late); done({ ...broken, code: 137 }) })
    }))
    await t.pass(1)
    expect(stopped).toBe(true)
    expect(await t.get(id)).toMatchObject({ status: 'failed', reason: expect.stringContaining('more than') })
  })

  test('the lock a killed fetch leaves in the copy does not stop the next one', async () => {
    const { t, id, s } = await working()
    await s.commit('a.ts')
    await s.status('done', 'finished')
    let killed = 0
    t.fault.git = (args, c) => args.includes('--depth=1') && !killed++ ? writeFile(join(c.cwd!, 'shallow.lock'), '').then(() => ({ ...broken, code: 137 })) : null
    await t.pass(3)
    expect(killed).toBeGreaterThan(1)
    expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 1 } })
  })

  test('a base whose fetch was killed before its history was marked as cut is fetched again', async () => {
    const { t, id, s } = await working({ repo: await longRepo(5) })
    await s.commit('a.ts')
    await s.status('done', 'finished')
    let fetches = 0
    // What a kill leaves on a small repo: the commit is there, its parents are not, and nothing says so.
    t.fault.git = (args, c) => {
      if (!args.includes('--depth=1') || fetches++) return null
      return (async () => {
        await ok(['git', ...args], c.cwd!, t.gitHome)
        await ok(['git', 'update-ref', '-d', args.at(-1)!.split(':')[1]!], c.cwd!, t.gitHome)
        await rm(join(c.cwd!, 'shallow'))
        return { ...broken, code: 137 }
      })()
    }
    await t.pass(3)
    expect(fetches).toBe(2)
    expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 1 } })
    expect(await landed(t, id)).toBe(1)
  })

  test('a base commit that a killed fetch left without its files is fetched again', async () => {
    const { t, id, s } = await working()
    await s.commit('a.ts')
    await s.status('done', 'finished')
    let fetches = 0
    // The first commit of a repo has no parent to miss: only its files say that the fetch was not done.
    t.fault.git = (args, c) => {
      if (!args.includes('--depth=1') || fetches++) return null
      return (async () => {
        const file = join(await temp('commit'), 'c')
        await writeFile(file, `${await ok(['git', 'cat-file', 'commit', t.repo.base], t.repo.bare, t.gitHome)}\n`)
        expect(await ok(['git', 'hash-object', '-t', 'commit', '-w', file], c.cwd!, t.gitHome)).toBe(t.repo.base)
        return { ...broken, code: 137 }
      })()
    }
    await t.pass(3)
    expect(fetches).toBe(2)
    expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 1 } })
    expect(await landed(t, id)).toBe(1)
  })

  test('a hung ssh does not hold a look past its time limit', async () => {
    const ssh = join(await temp('ssh'), 'ssh')
    await writeFile(ssh, '#!/bin/sh\nsleep 20\n', { mode: 0o755 })
    const from = Date.now()
    const r = await cloudGit(['ls-remote', '--', 'ssh://demo-host.invalid/x'], { timeoutMs: 500, env: { GIT_SSH_COMMAND: ssh, GIT_SSH_VARIANT: 'simple' } })
    expect(r.code).not.toBe(0)
    expect(Date.now() - from).toBeLessThan(10_000)
  })

  test('the copy of a repo goes when its last run ends', async () => {
    const t = await setup()
    await t.create()
    await t.create()
    await t.runner.tick()
    const [a, b] = [await session(t.repo.bare, t.cloud.fired[0]!.text), await session(t.repo.bare, t.cloud.fired[1]!.text)]
    for (const s of [a, b]) await s.status('working', 'claimed')
    await t.pass(1)
    await a.status('done', 'finished')
    await t.pass(1)
    expect((await t.get(a.job)).status).toBe('done')
    expect((await copies(t.home)).length).toBe(1)
    await b.status('done', 'finished')
    await t.pass(1)
    expect((await t.get(b.job)).status).toBe('done')
    expect(await copies(t.home)).toEqual([])
  })
})

describe('ticks and ends', () => {
  test('a tick started while the start call hangs makes no second start', async () => {
    const t = await setup()
    await t.create()
    let release = () => {}
    const held = new Promise<void>(r => { release = r })
    const real = t.cloud.fetch
    t.cloud.fetch = async (url, init) => { const r = await real(url, init); if (url === ADDRESS) await held; return r }
    const r = t.newRunner()
    const one = r.tick()
    await until(() => t.cloud.fired.length)
    t.advance(20_000)
    await r.tick()
    expect(t.cloud.fired.length).toBe(1)
    release()
    await one
  })

  test('a tick that begins before a start is written down does not start again after it', async () => {
    const t = await setup()
    await t.create()
    let check = () => {}, beat = () => {}, checking = false, slow = false
    const atGithub = new Promise<void>(r => { check = r }), atService = new Promise<void>(r => { beat = r })
    const real = t.cloud.fetch
    t.cloud.fetch = async (url, init) => { if (url.startsWith('https://api.github.com')) { checking = true; await atGithub } return real(url, init) }
    const r = t.runnerWith({ ...t.jobs, report: async (...a: Parameters<typeof t.jobs.report>) => { if (slow && !a[4].length) await atService; return t.jobs.report(...a) } })
    const one = r.tick()
    await until(() => checking)
    slow = true
    const two = r.tick()
    await new Promise(done => setTimeout(done, 100))
    check()
    await one
    beat()
    await two
    expect(t.cloud.fired.length).toBe(1)
  })

  for (const what of ['cancelled', 'handed over to a new dashboard'] as const) {
    test(`a job ${what} while GitHub is asked about its repo leaves no extra session`, async () => {
      const t = await setup()
      const id = await t.create()
      let answer = () => {}, asked = 0
      const slow = new Promise<void>(r => { answer = r })
      const real = t.cloud.fetch
      t.cloud.fetch = async (url, init) => { if (url.startsWith('https://api.github.com') && !asked++) await slow; return real(url, init) }
      const old = t.newRunner()
      const one = old.tick()
      await until(() => asked)
      const next = what === 'cancelled' ? old : t.restart().runner
      if (what === 'cancelled') await t.jobs.cancel(id)
      else { old.stop(); await t.tick(1, next) }
      answer()
      await one
      await t.tick(2, next)
      expect(t.cloud.fired.length).toBe(what === 'cancelled' ? 0 : 1)
      expect((await t.get(id)).status).toBe(what === 'cancelled' ? 'cancelled' : 'running')
      if (what === 'cancelled') expect(await loadToClear(t.home)).toEqual([])
    })
  }

  test('an end that is refused is tried again for 10 minutes', async () => {
    for (const passing of [true, false]) {
      const t = await setup()
      const id = await t.create()
      let refuse = true
      const r = t.runnerWith({ ...t.jobs, finish: (...a: Parameters<typeof t.jobs.finish>) => refuse ? Promise.resolve({ ok: false as const, error: 'disk full', status: 500 }) : t.jobs.finish(...a) })
      await r.tick()
      const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
      await s.report('All tests pass.')
      await s.status('done', 'finished')
      await t.pass(3, r)
      expect(await readdir(join(t.home, 'cloud', 'runs'))).toEqual([`${id}.json`])
      if (passing) {
        refuse = false
        await t.tick(1, r)
        expect((await t.get(id)).result).toContain('All tests pass.')
      } else await t.pass(9, r)
      expect(await readdir(join(t.home, 'cloud', 'runs'))).toEqual([])
    }
  })
})

describe('the small ones', () => {
  test('a note is one line', () => {
    const got = parseState(JSON.stringify({ v: 1, job: 'j-abc123', start: 1, seq: 1, state: 'working', note: 'one\r\ntwo\u001b[31m\u0007\u2028three' }), 'j-abc123', 1)
    expect(got.ok && got.status.note).toBe('one two[31m three')
  })

  test('what the text check refuses, and what it does not', () => {
    const check = (brief: string, names: string[] = []) => textRefusal(brief, { brief, names, token: TOKEN })
    const at = (user: string, host: string) => `${user}${'@'}${host}`
    for (const fine of [
      'run it on a mac and on linux', `use ${at('logo', '2x.png')}`, 'the builder computer', `ssh ${[10, 0, 0, 5].join('.')} and ${[192, 168, 1, 4].join('.')} and ${[172, 16, 0, 1].join('.')}`,
      ...['runner', 'user', 'ubuntu', 'root', 'node', 'someone', 'you', 'me', '<name>'].map(u => `see /${'home'}/${u}/x`), `it is in /${'home'}/user.`,
      `write to ${at('a', 'example.com')}, ${at('b', 'mail.example.org')}, ${at('c', 'x.invalid')}, ${at('d', 'y.test')}, ${at('noreply', 'vendor.io')}, ${at('123+x', 'users.noreply.github.com')}, clone ${at('git', 'github.com')}:example/shop, use react${'@'}18.2.0`,
    ]) expect([fine, check(fine, ['mac', 'linux', 'builder'])]).toEqual([fine, null])
    const found: [string, string[], RegExp, string][] = [
      ['copy from demo-host', ['demo-host'], /computer/, 'demo-host'],
      ['copy from studio12', ['studio12'], /computer/, 'studio12'],
      ['copy from workshop', ['workshop'], /computer/, 'workshop'],
      [`ssh ${[100, 64, 0, 9].join('.')}`, [], /private address/, [100, 64, 0, 9].join('.')],
      [`open demo-host.tail0.${'ts'}.net`, [], /private address/, 'tail0'],
      [`see /${'home'}/alexis/x and /${'home'}/me/y`, [], /home folder/, 'alexis'],
      [`see /${'home'}/me/y then /${'Users'}/alexis`, [], /home folder/, 'alexis'],
      [`see /${'var/home'}/alexis/x`, [], /home folder/, 'alexis'],
      [`see C:${'\\Users'}\\alexis\\x`, [], /home folder/, 'alexis'],
      [`ping ${['fd7a', '115c', 'a1e0'].join(':')}::9`, [], /private address/, '115c'],
      [`mail ${at('alexis', 'vendor.io')}`, [], /email address/, 'vendor'],
      [`use ${TOKEN}`, [], /secret/, TOKEN],
    ]
    for (const [brief, names, kind, value] of found) {
      const why = check(brief, names)!
      expect(why).toMatch(kind)
      expect(why).not.toContain(value)
    }
  })

  test('only the https and git@ spellings of a repo are taken', async () => {
    const home = await temp('spell')
    await addCloudRoutine(authDir(home), { account: 'main', repo: REPO, address: ADDRESS, token: TOKEN }, { githubToken: null, fetch: fakeCloud().fetch, now: 1 })
    const account = (await loadCloudAccounts(authDir(home)))![0]!
    const takes = (repo: string) => cloudStartCheck(account, { repo, setup: false, web: false, hosts: false, withMain: false, memory: false, apiKey: false, outside: false, helper: false, goesOn: false }).ok
    const ssh = `${'git'}${'@'}github.com`
    expect([REPO, `${ssh}:example/shop.git`].map(takes)).toEqual([true, true])
    expect([REPO.replace('https', 'http'), REPO.replace('https', 'ssh'), `ssh://${ssh}/example/shop`].map(takes)).toEqual([false, false, false])
  })

  test('the owner is asked in full when the default branch is not protected', async () => {
    const home = await temp('sheet')
    const cloud = fakeCloud()
    cloud.github.protected = false
    const asked: string[] = []
    for (const more of [['--main-not-protected'], []]) await runWorkerCli(['cloud', 'add', 'main', '--repo', REPO, '--address', ADDRESS, ...more], {
      home, env: {}, write: () => {}, tailnet: { status: async () => null } as never, fetch: cloud.fetch, githubToken: async () => null,
      ownerCheck: async what => { asked.push(what); return 'no' }, terminal: { isTTY: true, ask: async () => TOKEN },
    })
    expect(asked[0]).toContain('and accept that a session could push to its default branch')
    expect(asked[1]).not.toContain('accept')
  })
})

describe('an account switched off for jobs', () => {
  test('a job that names it waits and says why, through a restart; nothing starts until the owner switches it on', async () => {
    const t = await setup({ maxAtOnce: 3 })
    await changeCloudAccount(authDir(t.home), 'main', { maxAtOnce: 0 })
    const id = await t.create()
    await t.runner.tick()
    await t.pass(300)
    expect(t.cloud.fired.length).toBe(0)
    const rows = await cloudRows({ home: t.home, authFolder: authDir(t.home) }, await t.jobs.list(), true)
    expect(rows.cloud![0]).toMatchObject({ off: true, maxAtOnce: 3, waiting: 1 })
    expect(cloudJobsWords(rows.cloud![0]!)).toBe('Off: takes no jobs · 1 waiting')
    const [seen] = await withCloudWaits({ home: t.home, authFolder: authDir(t.home) }, [await t.get(id)], async () => 0, Date.now())
    expect(JSON.stringify(seen)).toContain('switched off')
    const { runner: again, jobs } = t.restart()
    await t.tick(4, again)
    expect((await jobs.get(id))!.status).toBe('queued')
    expect(t.cloud.fired.length).toBe(0)
    await changeCloudAccount(authDir(t.home), 'main', { takesJobs: true })
    await t.tick(2, again)
    expect(t.cloud.fired.length).toBe(1)
  })

  test('a job taken before the switch, with no session yet, starts none until it is on again, and its log says so once', async () => {
    const t = await setup()
    t.cloud.answers.push('429')
    const id = await t.create()
    await t.runner.tick()
    expect(t.cloud.fired.length).toBe(1)
    await changeCloudAccount(authDir(t.home), 'main', { takesJobs: false })
    await t.pass(12)
    expect(t.cloud.fired.length).toBe(1)
    const said = JSON.stringify((await t.jobs.events(id, 0))!.events).split('Not started yet: ').slice(1)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/^[^"]*main[^"]* is switched off\. It starts when the owner switches it on again/)
    expect(said[0]).not.toContain('its repo')
    await changeCloudAccount(authDir(t.home), 'main', { takesJobs: true })
    await t.pass(2)
    expect(t.cloud.fired.length).toBe(2)
  })

  test('a running job finishes, and the terminal switches it by 0 and a number; an agent cannot', async () => {
    const t = await setup()
    const id = await t.create()
    await t.runner.tick()
    const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
    await s.status('working', 'claimed')
    const out: string[] = []
    const cli = (args: string[], env: Record<string, string> = {}) => { out.length = 0; return runWorkerCli(args, { home: t.home, env, write: (x: string) => { out.push(x) }, ownerCheck: async () => null } as never) }
    expect(await cli(['slots', 'cloud.main', '0'], { BOT_NAME: 'helperbot' })).toBe(1)
    expect((await loadCloudAccounts(authDir(t.home)))![0]!.off).toBeUndefined()
    expect(await cli(['slots', 'cloud.main', '0'])).toBe(0)
    expect(out.join('')).toContain('cloud.main: Off: takes no jobs · 1 still running')
    await s.commit('a.ts')
    await s.status('done', 'finished')
    await t.pass(2)
    expect((await t.get(id)).status).toBe('done')
    expect(await cli(['slots', 'cloud.main', '5'])).toBe(0)
    expect((await loadCloudAccounts(authDir(t.home)))![0]).toMatchObject({ maxAtOnce: 5 })
    expect((await loadCloudAccounts(authDir(t.home)))![0]!.off).toBeUndefined()
  })
})

const noise = (kb: number) => Buffer.concat(Array.from({ length: kb / 64 }, () => crypto.getRandomValues(new Uint8Array(65_536))))
const CAP = 200_000

/** A main whose past weighs more than the cap, while its last commit weighs little. */
async function heavyRepo(): Promise<{ bare: string; base: string }> {
  const home = await temp('heavy-home')
  const repo = await remoteRepo(home)
  const dir = await temp('heavy')
  await ok(['git', 'clone', '--quiet', repo.bare, dir], home, home)
  await writeFile(join(dir, 'old.bin'), noise(384))
  await ok(['git', 'add', '.'], dir, home)
  await ok(['git', 'commit', '--quiet', '-m', 'heavy'], dir, home)
  await ok(['git', 'rm', '--quiet', 'old.bin'], dir, home)
  await ok(['git', 'commit', '--quiet', '-m', 'light again'], dir, home)
  await ok(['bash', '-c', 'for i in $(seq 1 20); do git commit --quiet --allow-empty -m "c$i"; done'], dir, home)
  await ok(['git', 'push', '--quiet', 'origin', 'main'], dir, home)
  return { bare: repo.bare, base: await ok(['git', 'rev-parse', 'HEAD'], dir, home) }
}
type Session = Awaited<ReturnType<typeof session>>
/** The work branch from `base`, with a merge whose side parent is older than it (as a release branch holds them), one new file, and pushed. */
async function oldMerge(s: Session, base: string, more?: Buffer) {
  await ok(['git', 'checkout', '--quiet', '-B', s.branch, base], s.dir, s.home)
  const merge = await ok(['git', 'commit-tree', `${base}^{tree}`, '-p', base, '-p', `${base}~10`, '-m', 'old merge'], s.dir, s.home)
  await ok(['git', 'reset', '--quiet', '--hard', merge], s.dir, s.home)
  await writeFile(join(s.dir, 'new.bin'), more ?? Buffer.from('x\n'))
  await ok(['git', 'add', '.'], s.dir, s.home)
  await ok(['git', 'commit', '--quiet', '-m', 'new'], s.dir, s.home)
  await ok(['git', 'push', '--quiet', 'origin', s.branch], s.dir, s.home)
}

describe('the repo\'s own past does not count', () => {
  test('a merge of an old commit: the job comes home with only its own commits', async () => {
    const { t, id, s } = await working({ repo: await heavyRepo(), maxBringBytes: CAP })
    await oldMerge(s, t.repo.base)
    await t.pass(1)
    expect((await t.get(id)).status).toBe('running')
    // Later work is still counted from what came, not from the history.
    await s.commit('later.ts')
    await s.status('done', 'finished')
    await t.pass(1)
    expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 3 } })
    expect(await landed(t, id)).toBe(3)
  })

  test('the same when the work is first seen with the end', async () => {
    const { t, id, s } = await working({ repo: await heavyRepo(), maxBringBytes: CAP })
    await oldMerge(s, t.repo.base, noise(64))
    await s.status('done', 'finished')
    await t.pass(1)
    expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 2 } })
  })

  test('work that is itself too big is stopped, also over an old merge', async () => {
    const { t, id, s } = await working({ repo: await heavyRepo(), maxBringBytes: CAP })
    await oldMerge(s, t.repo.base, noise(384))
    await t.pass(1)
    const job = await t.get(id)
    expect(job.status).toBe('failed')
    expect(job.reason).toContain('more than')
    expect(job.reason).toContain(`on the branch ${s.branch}, and the session may still go on`)
    expect(job.bundle).toBeUndefined()
  })

  test('a big history of its own is stopped', async () => {
    const { t, id, s } = await working({ repo: await heavyRepo(), maxBringBytes: CAP })
    await ok(['git', 'checkout', '--quiet', '--orphan', 'other'], s.dir, s.home)
    await writeFile(join(s.dir, 'big.bin'), noise(384))
    await ok(['git', 'add', '.'], s.dir, s.home)
    await ok(['git', 'commit', '--quiet', '-m', 'elsewhere'], s.dir, s.home)
    await ok(['git', 'push', '--quiet', 'origin', `HEAD:refs/heads/${s.branch}`], s.dir, s.home)
    await s.status('done', 'finished')
    await t.pass(1)
    const job = await t.get(id)
    expect(job).toMatchObject({ status: 'failed', reason: expect.stringContaining('more than') })
    expect(job.bundle).toBeUndefined()
  })

  test('foreign histories merged in, one after the other over the same branch, add up and are stopped', async () => {
    const { t, id, s } = await working({ repo: await heavyRepo(), maxBringBytes: CAP })
    let pushes = 0
    while ((await t.get(id)).status === 'running' && pushes < 8) {
      pushes++
      await ok(['git', 'checkout', '--quiet', '--orphan', `other${pushes}`], s.dir, s.home)
      await writeFile(join(s.dir, 'big.bin'), noise(128))
      await ok(['git', 'add', '.'], s.dir, s.home)
      await ok(['git', 'commit', '--quiet', '-m', `elsewhere ${pushes}`], s.dir, s.home)
      const merge = await ok(['git', 'commit-tree', 'HEAD^{tree}', '-p', t.repo.base, '-p', 'HEAD', '-m', 'joined'], s.dir, s.home)
      await ok(['git', 'push', '--quiet', '--force', 'origin', `${merge}:refs/heads/${s.branch}`], s.dir, s.home)
      await t.pass(1)
    }
    expect((await t.get(id)).reason).toContain('more than')
    // 200 KB in all, and one fetch that was not counted.
    expect(pushes).toBeLessThanOrEqual(3)
  })

  test('the first fetch is stopped at the limit and the history does not come the first time: the job still comes home', async () => {
    const { t, id, s } = await working({ repo: await heavyRepo(), maxBringBytes: CAP })
    await oldMerge(s, t.repo.base)
    let tries = 0, here = false
    t.fault.git = (args, c) => {
      if (args.some(a => a.startsWith('--depth=2'))) {
        if (++tries === 1) return Promise.resolve({ code: 128, stdout: '', stderr: 'the connection was lost' })
        here = true
        return null
      }
      if (here || args[0] !== 'fetch' || !args.at(-1)!.startsWith(`+refs/heads/${s.branch}:`)) return null
      // As a real one: it grows past the limit, is ended, and leaves nothing behind.
      const part = join(c.cwd!, 'part')
      return writeFile(part, noise(400)).then(() => new Promise<void>(done => c.signal!.addEventListener('abort', () => done())))
        .then(() => rm(part)).then(() => ({ code: 137, stdout: '', stderr: '' }))
    }
    await t.pass(3)
    expect([tries, here, (await t.get(id)).status]).toEqual([2, true, 'running'])
    await s.status('done', 'finished')
    await t.pass(2)
    expect((await t.get(id)).status).toBe('done')
    expect(await landed(t, id)).toBe(2)
  })

  test('a cancel ends the fetch of the history, and the session is told', async () => {
    const { t, id, s } = await working({ repo: await heavyRepo(), maxBringBytes: CAP })
    await oldMerge(s, t.repo.base)
    let held = false, ended = false
    t.fault.git = (args, c) => {
      if (!args.some(a => a.startsWith('--depth=2'))) return null
      held = true
      return new Promise(done => c.signal!.addEventListener('abort', () => { ended = true; done({ code: 137, stdout: '', stderr: '' }) }))
    }
    const step = t.pass(1)
    while (!held) await Bun.sleep(5)
    await t.jobs.cancel(id)
    await step
    expect(ended).toBe(true)
    delete t.fault.git
    await t.pass(1)
    expect((await t.get(id)).status).toBe('cancelled')
    // What the session had made still comes home.
    expect(await landed(t, id)).toBe(2)
  })

  test('two jobs with different bases in one copy, each with an old merge', async () => {
    for (const order of [[0, 1], [1, 0]]) {
      const { t, id, s } = await working({ repo: await heavyRepo(), maxBringBytes: CAP })
      // main moves on, and a second job starts from there.
      const dir = await temp('moved')
      await ok(['git', 'clone', '--quiet', t.repo.bare, dir], t.gitHome, t.gitHome)
      await ok(['git', 'commit', '--quiet', '--allow-empty', '-m', 'moved'], dir, t.gitHome)
      await ok(['git', 'push', '--quiet', 'origin', 'main'], dir, t.gitHome)
      const moved = await ok(['git', 'rev-parse', 'HEAD'], dir, t.gitHome)
      const second = await t.create('And the tests')
      await t.runner.tick()
      const other = await session(t.repo.bare, t.cloud.fired[1]!.text)
      await other.status('working', 'claimed')
      const jobs = [{ id, s, base: t.repo.base }, { id: second, s: other, base: moved }]
      for (const i of order) {
        await oldMerge(jobs[i]!.s, jobs[i]!.base)
        await t.pass(1)
      }
      for (const j of jobs) await j.s.status('done', 'finished')
      await t.pass(1)
      for (const j of jobs) expect(await t.get(j.id)).toMatchObject({ status: 'done', bundle: { commits: 2 } })
    }
  })
})
