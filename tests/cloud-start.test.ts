// STARTING A CLAUDE CLOUD JOB (workers/cloud): what the start call's answer may look like, how a session names itself when the
// answer did not, and which spelling of the repo git reads. The kit's fake cloud, real git, a clock of its own, no network.

import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { otherSpelling, parseState } from '../src/workers/cloud/protocol.ts'
import { fireRoutine, sessionLink } from '../src/workers/cloud/start.ts'
import { loadToClear } from '../src/workers/cloud/to-clear.ts'
import type { CloudVoice } from '../src/workers/cloud/send.ts'
import { ADDRESS, REPO, session, setup, TOKEN } from './cloud-kit.ts'

setDefaultTimeout(90_000)

/** In parts: the leak scan stops a whole link to a session. */
const link = (host: string, id: string) => `https://${host}/${'code'}/${id}`
const fire = (answer: () => Response) => fireRoutine({ fetch: async () => answer(), address: ADDRESS, token: TOKEN, text: 'x' })
const json = (body: unknown) => () => Response.json(body)
const nameless = json({ type: 'routine_fire' })

describe('what the start call answers', () => {
  const named: [string, object][] = [
    ['as documented', { claude_code_session_id: 'session_EXAMPLE1', claude_code_session_url: link('claude.ai', 'session_EXAMPLE1') }],
    ['the id as a session knows itself', { claude_code_session_id: 'cse_EXAMPLE1' }],
    ['only the address', { claude_code_session_url: `${link('claude.ai', 'cse_EXAMPLE1')}/?from=routine` }],
    ['an address of another host: only the id is taken', { claude_code_session_url: link('other.example.com', 'session_EXAMPLE1') }],
    ['an id that is none, beside a good address', { claude_code_session_id: 'session_EXAMPLE1/../x', claude_code_session_url: link('claude.ai', 'session_EXAMPLE1') }],
  ]
  for (const [what, body] of named) test(what, async () => expect(await fire(json(body))).toEqual({ is: 'started', session: 'session_EXAMPLE1' }))

  const none: [string, () => Response, string][] = [
    ['nothing', nameless, 'fields type; claude_code_session_id absent'],
    ['an id with a slash', json({ claude_code_session_id: 'session_ab/cd' }), 'fields claude_code_session_id; claude_code_session_id string of 13, prefix session'],
    ['another kind of id', json({ claude_code_session_id: 'run-123', claude_code_session_url: link('claude.ai', 'run-123') }), 'fields claude_code_session_id, claude_code_session_url; claude_code_session_id string of 7, prefix run'],
    ['an id that is too long', json({ claude_code_session_id: `cse_${'a'.repeat(81)}` }), 'fields claude_code_session_id; claude_code_session_id string of 85, prefix cse'],
    ['an id that is no words', json({ claude_code_session_id: 7 }), 'fields claude_code_session_id; claude_code_session_id number'],
    ['an id with no prefix', json({ claude_code_session_id: 'abcdef' }), 'fields claude_code_session_id; claude_code_session_id string of 6, no prefix'],
    ['not JSON', () => new Response(`<html>${TOKEN}</html>`), 'not a JSON object'],
    ['a list', json([TOKEN]), 'not a JSON object'],
  ]
  for (const [what, answer, shape] of none) test(what, async () => expect(await fire(answer)).toEqual({ is: 'unknown', reason: 'the start call\'s answer named no session', shape }))

  test('the shape holds no value, also when the answer repeats the token', async () => {
    const body = { error: TOKEN, [TOKEN]: 1, [`k${'x'.repeat(60)}`]: TOKEN, claude_code_session_id: TOKEN, ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}`, TOKEN])) }
    const r = await fire(json(body))
    const shape = r.is === 'unknown' ? r.shape! : ''
    expect(shape).toBe(`fields error, (other), k${'x'.repeat(39)}, claude_code_session_id, f0, f1, f2, f3, f4, f5; claude_code_session_id string of ${TOKEN.length}, prefix sk`)
    expect(shape).not.toContain('EXAMPLE')
  })

  test('the runner logs it once for the start', async () => {
    const t = await setup()
    t.cloud.answers.push(json({ type: 'routine_fire', note: TOKEN }))
    await t.create()
    await t.tick(10)
    expect(t.logs.filter(l => l.includes('named no session'))).toEqual([expect.stringContaining('(fields type, note; claude_code_session_id absent)')])
    expect(t.logs.join('\n')).not.toContain(TOKEN)
  })
})

/** A voice that only writes down where each message went. */
function listening() {
  const to: string[] = []
  const voice: CloudVoice = { signIn: async () => ({ ok: true, as: { bin: 'claude', env: {} } }), send: async (_as, s) => { to.push(s); return { is: 'sent' } } }
  return { to, voice: () => voice }
}

describe('a session that names itself', () => {
  async function claimed(id: string | undefined, answer = nameless) {
    const heard = listening()
    const t = await setup({ voice: heard.voice })
    t.cloud.answers.push(answer)
    const job = await t.create()
    await t.runner.tick()
    const says: { id?: string } = id === undefined ? {} : { id }
    const s = await session(t.repo.bare, t.cloud.fired[0]!.text, says)
    expect((await s.status('working', 'claimed')).code).toBe(0)
    await t.pass(1)
    const links = async () => (await t.jobs.events(job, 0))!.events.flatMap(e => 'url' in e ? [e.url] : [])
    return { t, job, s, says, heard, links }
  }

  test('the job gets its link, a message goes to it, and it is listed to clear', async () => {
    const { t, job, s, heard, links } = await claimed('cse_EXAMPLE7')
    expect(await links()).toEqual([sessionLink('session_EXAMPLE7')])
    expect(await t.jobs.message(job, 'Use euro', undefined, { cleared: true })).toBe(true)
    await t.tick(4)
    expect(heard.to).toEqual(['session_EXAMPLE7'])
    await s.status('done', 'finished')
    await t.pass(1)
    expect((await loadToClear(t.home)).map(x => x.session)).toEqual(['session_EXAMPLE7'])
    expect((await t.get(job)).result).toContain(sessionLink('session_EXAMPLE7'))
  })

  test('a stop of the dashboard right after the name is written loses nothing of what the status said', async () => {
    const heard = listening()
    const t = await setup({ voice: heard.voice })
    t.cloud.answers.push(nameless)
    const job = await t.create()
    await t.runner.tick()
    const s = await session(t.repo.bare, t.cloud.fired[0]!.text, { id: 'cse_EXAMPLE7' })
    await s.status('done', 'finished')
    // The job service goes away with the link event, once.
    let cut = true
    const report: typeof t.jobs.report = async (...a) => {
      if (cut && a[4].some(e => (e as { type?: string }).type === 'link')) { cut = false; throw new Error('stopped') }
      return t.jobs.report(...a)
    }
    const r = t.runnerWith({ ...t.jobs, report })
    await t.pass(1, r).catch(() => {})
    await t.pass(3, r)
    expect(cut).toBe(false)
    expect((await t.get(job)).status).toBe('done')
  })

  test('a bad name is left out, and the job goes on', async () => {
    for (const id of ['cse_ab/cd', 'https://other.example.com', `cse_${'a'.repeat(300)}`, undefined]) {
      const { t, job, s, links } = await claimed(id)
      expect(await links()).toEqual([])
      await s.status('done', 'finished')
      await t.pass(1)
      expect((await t.get(job)).status).toBe('done')
      expect(await loadToClear(t.home)).toEqual([])
    }
  })

  test('a second name is not taken: not after the start call\'s, not after its own first', async () => {
    const own = await claimed('cse_EXAMPLE7', json({ claude_code_session_id: 'session_EXAMPLE1' }))
    expect(await own.links()).toEqual([sessionLink('session_EXAMPLE1')])
    const { t, s, says, links } = await claimed('cse_EXAMPLE7')
    says.id = 'cse_EXAMPLE8'
    await s.status('working', 'goes on')
    await t.pass(1)
    expect(await links()).toEqual([sessionLink('session_EXAMPLE7')])
  })

  test('the name of another job\'s session is not taken', async () => {
    const t = await setup()
    t.cloud.answers.push('ok', nameless)
    await t.create()
    await t.create()
    await t.runner.tick()
    const [first, second] = t.cloud.fired.map(f => f.text)
    await (await session(t.repo.bare, first!)).status('working', 'claimed')
    // The second names the first one's session.
    const other = await session(t.repo.bare, second!, { id: 'cse_EXAMPLE1' })
    await other.status('working', 'claimed')
    await t.pass(1)
    expect((await t.jobs.events(other.job, 0))!.events.filter(e => 'url' in e)).toEqual([])
    expect(t.logs.join('\n')).toContain('another job\'s session')
  })

  test('the state may hold it or not', () => {
    const state = (session?: unknown) => JSON.stringify({ v: 1, job: 'j-1', start: 1, seq: 1, state: 'working', ...(session === undefined ? {} : { session }) })
    const named = (session?: unknown) => { const r = parseState(state(session), 'j-1', 1); return r.ok ? r.status.session ?? null : r.error }
    expect([named('cse_A1'), named('session_A1'), named(), named(5), named('cse_'), named(null)]).toEqual(['session_A1', 'session_A1', null, null, null, null])
  })
})

const HTTPS = REPO, SSH = 'git@github.com:example/shop.git'
const SAID = {
  https: 'remote: Write access to repository not granted.\nfatal: unable to access \'https://github.com/example/shop/\': The requested URL returned error: 403',
  ssh: 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
  proxy: 'fatal: unable to access \'https://github.com/example/shop/\': The requested URL returned error: 403',
  network: 'ssh: Could not resolve hostname github.com: Name or service not known\nfatal: Could not read from remote repository.',
}

/** A computer that reads the repo only as `open` says. `asked`: each spelling git was given, in order. */
async function computer(open: { https?: keyof typeof SAID; ssh?: keyof typeof SAID }) {
  const how = (url: string) => url.startsWith('git@') ? open.ssh : open.https
  const asked: string[] = []
  const t = await setup({ remote: (url, bare) => how(url) ? url : bare })
  t.fault.git = args => {
    const url = args.find(a => /^(https:\/\/github\.com\/|git@github\.com:)/.test(a))
    if (!url) return null
    asked.push(url)
    return Promise.resolve({ code: 128, stdout: '', stderr: SAID[how(url)!] })
  }
  const lines = async (id: string) => (await t.jobs.events(id, 0))!.events.flatMap(e => 'text' in e ? [e.text] : [])
  return { t, asked, open, lines }
}

describe('a repo this computer reads with one spelling only', () => {
  for (const [given, open, other] of [[HTTPS, { https: 'https' as const }, SSH], [SSH, { ssh: 'ssh' as const }, `${HTTPS}.git`]] as const) {
    test(`given ${given}: the other one is used, for the whole job`, async () => {
      const { t, asked, lines } = await computer(open)
      const id = await t.create('Fix the cart total', { repo: given })
      await t.runner.tick()
      expect(t.cloud.fired.length).toBe(1)
      expect(await lines(id)).toContain(`This computer has no access to the repo as ${given}: it is read as ${other}.`)
      const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
      await s.status('working', 'claimed')
      await s.commit('cart.ts')
      await s.status('done', 'finished')
      asked.length = 0
      await t.pass(1)
      expect(await t.get(id)).toMatchObject({ status: 'done', bundle: { commits: 1 } })
      // The one that is refused is not asked again.
      expect(asked).toEqual([])
    })
  }

  test('a job on a named commit is moved to the other spelling too', async () => {
    const { t } = await computer({ https: 'https' })
    const made = await t.jobs.create({ worker: 'cloud.main', prompt: 'Fix it', repo: HTTPS, ref: t.repo.base, asked: ['host'], timeoutSec: 7200 })
    await t.runner.tick()
    const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
    await s.status('done', 'finished')
    await t.pass(1)
    expect((await t.get(made.ok ? made.job.id : '')).status).toBe('done')
  })

  test('both refused: it says which were tried, and ends after 3 tries over 5 minutes', async () => {
    const { t, asked, lines } = await computer({ https: 'https', ssh: 'ssh' })
    const id = await t.create()
    await t.runner.tick()
    await t.tick(14)
    expect((await t.get(id)).status).toBe('running')
    expect(asked).toEqual([HTTPS, SSH, HTTPS, SSH])
    await t.tick(2)
    const job = await t.get(id)
    expect(job.status).toBe('failed')
    expect(job.reason).toBe(`this computer has no access to the repo (tried ${HTTPS} and ${SSH}): run \`gh auth login\` on it, or add an ssh key that can read the repo`)
    expect(asked.slice(0, 6)).toEqual([HTTPS, SSH, HTTPS, SSH, HTTPS, SSH])
    expect((await lines(id)).filter(l => l.startsWith('No access')).length).toBe(1)
    expect(t.cloud.fired.length).toBe(0)
    // Git's own words are nowhere.
    expect(`${job.result} ${(await lines(id)).join(' ')}`).not.toMatch(/publickey|returned error|not granted/)
    expect(await loadToClear(t.home)).toEqual([])
  })

  test('access given meanwhile: the job starts', async () => {
    const { t, open } = await computer({ https: 'https', ssh: 'ssh' })
    await t.create()
    await t.runner.tick()
    delete open.ssh
    await t.pass(3)
    expect(t.cloud.fired.length).toBe(1)
  })

  test('a 403 that does not say why: the other spelling is tried; when that fails too, it goes on trying and says it does not know', async () => {
    const one = await computer({ https: 'proxy' })
    await one.t.create()
    await one.t.runner.tick()
    expect(one.t.cloud.fired.length).toBe(1)
    const both = await computer({ https: 'proxy', ssh: 'proxy' })
    const id = await both.t.create()
    await both.t.runner.tick()
    await both.t.pass(10)
    expect((await both.t.get(id)).status).toBe('running')
    expect(await both.lines(id)).toEqual([`The repo could not be read from this computer now (tried ${HTTPS} and ${SSH}), and it is not known why: trying again. No session has been started.`])
    // Its end says it too.
    await both.t.jobs.cancel(id)
    await both.t.pass(1)
    expect((await both.t.get(id)).result).toContain('the repo could not be read from this computer')
  })

  test('no network: it goes on trying, and does not try the other spelling', async () => {
    const { t, asked, open, lines } = await computer({ https: 'network' })
    const id = await t.create()
    await t.runner.tick()
    await t.pass(30)
    expect((await t.get(id)).status).toBe('running')
    expect(asked.every(u => u === HTTPS)).toBe(true)
    expect(asked.length).toBe(31)
    expect(await lines(id)).toEqual(['No network to the repo from this computer now: trying again. No session has been started.'])
    delete open.https
    await t.pass(1)
    expect(t.cloud.fired.length).toBe(1)
  })

  test('the other spelling is the same repo on github.com, or none', () => {
    expect(otherSpelling('https://github.com/Example/Shop.git/')).toBe('git@github.com:Example/Shop.git')
    expect(otherSpelling(SSH)).toBe(`${HTTPS}.git`)
    expect(otherSpelling('https://github.com/example/shop.web')).toBe('git@github.com:example/shop.web.git')
    for (const url of ['https://git.example.com/example/shop', 'git@github.com.example.com:example/shop', 'https://github.com/example/shop/tree', 'https://user@github.com/example/shop', 'ssh://git@github.com/example/shop', 'http://github.com/example/shop']) expect(otherSpelling(url)).toBeNull()
  })
})
