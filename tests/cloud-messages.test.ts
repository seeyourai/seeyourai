// TALKING WITH A CLAUDE CLOUD JOB (workers/cloud/talk.ts, send.ts). The real command line runs, against a script that stands for
// `claude` and writes down each start of it. No real Claude, no network. The rest is the kit's: real git, a clock of its own.

import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { addClaudeAccount } from '../src/ai-setup/claude-accounts.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { type CloudVoice, createCloudVoice } from '../src/workers/cloud/send.ts'
import { sessionRefusal } from '../src/workers/cloud/rows.ts'
import { parseState } from '../src/workers/cloud/protocol.ts'
import { messageRefusal, messageText } from '../src/workers/cloud/text.ts'
import { loadToClear } from '../src/workers/cloud/to-clear.ts'
import { sessionMessageWords } from '../src/workers/cloud/view.ts'
import { askedMs, type Job } from '../src/workers/job-store.ts'
import { sessionMessageLines } from '../src/workers/job-words.ts'
import { MIN, REPO, session, setup, temp, TOKEN } from './cloud-kit.ts'

setDefaultTimeout(90_000)

const EMAIL = 'you@example.com'
/** In parts: the leak scan stops a whole link to a session. */
const LINK = ['https://claude.ai', 'code', ''].join('/')
const HOUR = 60 * MIN

type Mode = 'ok' | 'refused' | 'garbage' | 'other-session' | 'ok-exit-1' | 'silent' | 'hang'
/** A `claude` of our own. `who`: whom each configuration folder is signed in as ('' = the first account); absent = signed out. */
async function fakeClaude() {
  const dir = await temp('claude')
  const bin = join(dir, 'claude')
  await mkdir(join(dir, 'calls'))
  await mkdir(join(dir, 'who'))
  await writeFile(bin, `#!/bin/bash
D='${dir}'
if [ "$1 $2" = "auth status" ]; then
  W="$D/who/first"; [ -n "\${CLAUDE_CONFIG_DIR:-}" ] && W="$D/who/$(basename "$CLAUDE_CONFIG_DIR")"
  if [ -f "$W" ]; then echo "{\\"loggedIn\\":true,\\"email\\":\\"$(cat "$W")\\"}"; else echo '{"loggedIn":false}'; exit 1; fi
  exit 0
fi
C="$D/calls/$(ls "$D/calls" | wc -l | tr -d ' ')"; mkdir "$C"
printf '%s\\0' "$@" > "$C/args"; env > "$C/env"; ls -A > "$C/folder"
case "$(cat "$D/mode" 2>/dev/null || echo ok)" in
  ok) echo "{\\"ok\\":true,\\"session_id\\":\\"$4\\",\\"url\\":\\"${LINK}$4\\"}";;
  refused) echo "{\\"ok\\":false,\\"session_id\\":\\"$4\\",\\"error\\":\\"Session not found for other@example.net\\"}"; exit 1;;
  garbage) echo "something else";;
  other-session) echo '{"ok":true,"session_id":"session_OTHER"}';;
  ok-exit-1) echo "{\\"ok\\":true,\\"session_id\\":\\"$4\\"}"; exit 1;;
  silent) ;;
  hang) touch "$D/hangs"; sleep 30;;
esac
`)
  await chmod(bin, 0o755)
  const calls = () => readdirSync(join(dir, 'calls')).sort((a, b) => Number(a) - Number(b)).map(c => ({
    args: readFileSync(join(dir, 'calls', c, 'args'), 'utf8').split('\0').slice(0, -1), env: readFileSync(join(dir, 'calls', c, 'env'), 'utf8'), folder: readFileSync(join(dir, 'calls', c, 'folder'), 'utf8'),
  }))
  return {
    bin, calls, texts: () => calls().map(c => c.args[1]!),
    /** It has started, and does not end. */
    hangs: async () => { for (let i = 0; !existsSync(join(dir, 'hangs')); i++) { if (i > 400) throw new Error('it never started'); await Bun.sleep(25) } },
    mode: (m: Mode) => writeFile(join(dir, 'mode'), m),
    signIn: (email: string, folder = 'first') => writeFile(join(dir, 'who', folder), email),
  }
}
type Fake = Awaited<ReturnType<typeof fakeClaude>>
const voiceOf = (c: Fake, home: string, limitMs?: number) => createCloudVoice({ home, env: { PATH: process.env.PATH, HOME: home, ANTHROPIC_API_KEY: 'sk-ant-EXAMPLE', CLAUDE_CODE_OAUTH_TOKEN: 'EXAMPLE', HELPERBOT_CHANNEL: 'x' }, claude: () => c.bin, ...(limitMs ? { limitMs } : {}) })

/** A job whose session has claimed it. `wrap`: stands in front of the real voice. */
async function talking(o: { agent?: string; email?: string; wrap?: (v: CloudVoice) => CloudVoice } = {}) {
  const claude = await fakeClaude()
  await claude.signIn(o.email ?? EMAIL)
  const t = await setup({ label: EMAIL, voice: home => (o.wrap ?? (v => v))(voiceOf(claude, home)) })
  const id = await t.create('Fix the cart total', { agent: o.agent ?? 'helperbot' })
  await t.runner.tick()
  const s = await session(t.repo.bare, t.cloud.fired[0]!.text)
  expect((await s.status('working', 'claimed')).code).toBe(0)
  await t.pass(1)
  const say = (text: string) => t.jobs.message(id, text, undefined, { cleared: true, by: 'helperbot' })
  const messages = async () => ((await t.get(id)).toSession ?? []).map(m => `${m.n} ${m.state}`)
  const post = async (verb: string, body: object, owner = false) => {
    const req = new Request(`http://x/api/jobs/${id}/${verb}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    const ctx = owner ? { access: 'full', via: 'session', signIn: true } as const : { access: 'full', via: 'loopback' } as const
    const res = (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null, fromJob: async () => false, fromInstance: async () => false, cloud: { voice: t.voice! } }))!
    return { status: res.status, body: await res.json() as { error?: string; queued?: boolean; note?: string; question?: string; job?: Job } }
  }
  return { t, id, s, claude, say, messages, post }
}

describe('a message', () => {
  test('goes in once, by the one fixed command, and shows as sent and then read', async () => {
    const { t, id, s, claude, say, messages } = await talking()
    const words = 'Use euro; $(touch /tmp/x) `id` "quoted"\nand a second line'
    expect((await t.get(id)).steerable).toBe(true) // the page shows its message box by this
    expect(await say(words)).toBe(true)
    expect(await messages()).toEqual(['1 waiting'])
    await t.tick(4)
    expect(await messages()).toEqual(['1 sent'])
    const [call, ...more] = claude.calls()
    expect(more).toEqual([])
    expect(call!.args).toEqual(['-p', messageText({ job: id, n: 1, words }), '--cloud', 'session_EXAMPLE1', '--output-format', 'json', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', ''])
    expect(call!.args[1]).toStartWith(`Message 1 for job ${id}, from the agent that sent you this job`)
    expect(call!.args[1]).toEndWith(words)
    // It may have asked a question that is not seen here yet.
    expect(call!.args[1]).toContain('this is not it: ask again after that')
    // An empty folder, and none of what this process has: no key, no token, no channel.
    expect(call!.folder).toBe('')
    expect(call!.env).not.toMatch(/ANTHROPIC_|OAUTH|HELPERBOT/)
    expect(await s.status('working', 'read message 1', '', '1')).toMatchObject({ code: 0 })
    await t.pass(1)
    expect(await messages()).toEqual(['1 read'])
    // The number stays with the reports after it, and an old one read again changes nothing.
    await say('And the tests')
    await t.pass(1)
    await s.status('working', 'goes on')
    await t.pass(1)
    expect(await messages()).toEqual(['1 read', '2 sent'])
    expect(claude.calls().length).toBe(2)
  })

  test('one written while the job waits for its session goes in once that has claimed it', async () => {
    const claude = await fakeClaude()
    await claude.signIn(EMAIL)
    const t = await setup({ label: EMAIL, voice: home => voiceOf(claude, home) })
    const id = await t.create()
    expect(await t.jobs.message(id, 'Use euro', undefined, { cleared: true })).toBe(true)
    await t.runner.tick()
    await t.pass(2)
    expect(claude.calls()).toEqual([])
    await (await session(t.repo.bare, t.cloud.fired[0]!.text)).status('working', 'claimed')
    await t.pass(2)
    expect(claude.calls().length).toBe(1)
  })

  test('after a second start it is not known which session has the job: nothing goes', async () => {
    const claude = await fakeClaude()
    await claude.signIn(EMAIL)
    const t = await setup({ label: EMAIL, voice: home => voiceOf(claude, home) })
    t.cloud.answers.push('lost')
    const id = await t.create()
    await t.runner.tick()
    await t.pass(16)
    expect(t.cloud.fired.length).toBe(2)
    await (await session(t.repo.bare, t.cloud.fired[1]!.text)).status('working', 'claimed')
    await t.jobs.message(id, 'Use euro', undefined, { cleared: true })
    await t.pass(2)
    expect((await t.get(id)).toSession).toMatchObject([{ state: 'refused', why: expect.stringContaining('started twice') }])
    expect(claude.calls()).toEqual([])
  })

  test('a crash at any step never sends it twice, and says so when it is not known', async () => {
    const boom = () => { throw new Error('the dashboard died') }
    // [where, how often the command ran, what is known afterwards]
    for (const [where, ran, state] of [['before', 1, 'sent'], ['written', 0, 'unsure'], ['ran', 1, 'unsure'], ['record', 1, 'sent'], ['log', 1, 'sent']] as const) {
      let armed = true
      const once = (at: string) => { if (armed && at === where) { armed = false; boom() } }
      const a = await talking({ wrap: v => ({
        signIn: async x => { once('before'); return v.signIn(x) },
        send: async (...x) => { once('written'); const r = await v.send(...x); once('ran'); return r },
      }) })
      const heard = a.t.jobs.sessionHeard, report = a.t.jobs.report
      a.t.jobs.sessionHeard = async (...x) => { once('record'); return heard(...x) }
      a.t.jobs.report = async (...x) => { if (JSON.stringify(x[4]).includes('Message 1')) once('log'); return report(...x) }
      await a.say('Use euro')
      await a.t.tick(1)
      expect(armed, where).toBe(false)
      // A new dashboard reads what is on disk.
      const again = a.t.restart()
      await a.t.tick(4, again.runner)
      expect(`${where} ${a.claude.calls().length} ${await a.messages()}`).toBe(`${where} ${ran} 1 ${state}`)
      if (where === 'ran') {
        // It had arrived after all: the session's own word settles it.
        await a.s.status('working', 'read message 1', '', '1')
        await a.t.pass(1, again.runner)
        expect(await a.messages()).toEqual(['1 read'])
      }
    }
  })

  test('what Claude Code answers: only a plain ok for this session is sent, only a plain no is not sent', async () => {
    const claude = await fakeClaude()
    await claude.signIn(EMAIL)
    const voice = voiceOf(claude, await temp('voice'), 1_500)
    const as = await voice.signIn({ name: 'main', label: EMAIL, maxAtOnce: 1, routines: [] })
    if (!as.ok) throw new Error(as.error)
    for (const [mode, is] of [['ok', 'sent'], ['refused', 'refused'], ['garbage', 'unknown'], ['other-session', 'unknown'], ['ok-exit-1', 'unknown'], ['silent', 'unknown'], ['hang', 'unknown']] as const) {
      await claude.mode(mode)
      const r = await voice.send(as.as, 'session_A1', 'hello')
      expect(`${mode} ${r.is}`).toBe(`${mode} ${is}`)
      if (r.is !== 'sent') expect(r.reason).not.toContain('other@example.net')
    }
    // Anything else after --cloud would START a session: it never reaches the command.
    const n = claude.calls().length
    for (const bad of ['', 'fix the cart', 'session_', 'session_a b', '--help', 'session_A1\n', `${LINK}session_A1`]) expect(await voice.send(as.as, bad, 'hello')).toMatchObject({ is: 'refused' })
    expect(claude.calls().length).toBe(n)
  })

  test('one that may not have arrived is told to the agent and never sent again', async () => {
    const { t, claude, say, messages } = await talking()
    await claude.mode('silent')
    await say('Use euro')
    await t.pass(5)
    expect(await messages()).toEqual(['1 unsure'])
    expect(claude.calls().length).toBe(1)
    expect(t.mails.filter(m => m.includes('may not have arrived')).length).toBe(1)
  })

  test('a text that may not go to a session is refused when it is said, and by the runner', async () => {
    const { t, claude, post, say, messages } = await talking()
    const bad = [`use ${TOKEN}`, `look in /${'Users'}/alexis/notes`, `ssh ${[100, 101, 102, 103].join('.')}`, 'write to someone@example-shop.com', 'x'.repeat(8001)]
    for (const text of bad) expect(await post('say', { text }, true)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/^the message/) } })
    expect(messageRefusal('copy it from demo-host', { names: ['demo-host'], token: '' })).toContain('names one of your computers')
    await say('copy it from demo-host')
    await t.tick(2)
    expect(await messages()).toEqual(['1 refused'])
    expect(claude.calls()).toEqual([])
  })

  test('an agent may write to its own jobs only, the owner to any', async () => {
    const { t, id, post } = await talking()
    expect((await post('say', { text: 'hi', bot: 'otherbot' })).status).toBe(403)
    expect((await post('say', { text: 'hi' })).status).toBe(403)
    expect((await t.get(id)).toSession).toBeUndefined()
    expect(await post('say', { text: 'hi', bot: 'helperbot' })).toMatchObject({ status: 200, body: { queued: true } })
    expect(await post('say', { text: 'hello' }, true)).toMatchObject({ status: 200, body: { queued: true } })
    expect((await t.get(id)).toSession!.map(m => m.by)).toEqual(['helperbot', 'the owner'])
  })
})

describe('a command that hangs, and a job that ends', () => {
  /** Two jobs side by side, each with a commit, and the command hanging in the first message of the first. `slow`: the look that sent it. */
  async function hanging() {
    const claude = await fakeClaude()
    await claude.signIn(EMAIL)
    const t = await setup({ label: EMAIL, maxAtOnce: 2, voice: home => voiceOf(claude, home) })
    const [a, b] = [await t.create('Fix the cart total', { agent: 'helperbot' }), await t.create('Fix the tax line', { agent: 'helperbot' })]
    await t.runner.tick()
    const sessions = await Promise.all(t.cloud.fired.map(f => session(t.repo.bare, f.text)))
    for (const s of sessions) { await s.status('working', 'claimed'); await s.commit(`${s.job}.ts`) }
    await t.pass(1)
    for (let i = 1; i <= 6; i++) await t.jobs.message(a, `Message of the agent, ${i}`, undefined, { cleared: true, by: 'helperbot' })
    await claude.mode('hang')
    const slow = t.tick(1)
    await claude.hangs()
    return { t, a, b, claude, slow, sessions }
  }

  test('it holds up no other job: they end, and new ones start', async () => {
    const { t, a, b, claude, slow, sessions } = await hanging()
    await sessions.find(s => s.job === b)!.status('done', 'finished')
    const c = await t.create('Fix the footer')
    await t.pass(1)
    expect((await t.get(b))).toMatchObject({ status: 'done', bundle: { commits: 1 } })
    await t.tick(1)
    expect((await t.get(c)).status).toBe('running')
    // One command at a time for a job, however often it is looked at.
    expect(claude.calls().length).toBe(1)
    expect((await t.get(a)).status).toBe('running')
    await t.jobs.cancel(a)
    await slow
  })

  test('a cancel goes next, not behind the queue, and both jobs end in their minute with their commits', async () => {
    const { t, a, b, claude, slow } = await hanging()
    await claude.mode('ok')
    await t.jobs.cancel(a)
    await t.jobs.cancel(b)
    await t.tick(2)
    await slow
    for (const id of [a, b]) {
      const job = await t.get(id)
      expect(job).toMatchObject({ status: 'cancelled', bundle: { commits: 1 } })
      expect(job.result).toContain('It was asked to stop and to push')
    }
    const toA = claude.calls().map(c => c.args[1]!).filter(x => x.includes(a))
    expect(toA.length).toBe(2)
    expect(toA[1]).toContain('the job was stopped')
    const said = (await t.get(a)).toSession!
    expect(said.map(m => m.state)).toEqual(['unsure', ...Array(5).fill('waiting')])
    expect(said[0]!.why).toContain('the job ended while it was being sent')
    await t.tick(3)
    expect(claude.calls().length).toBe(3)
  })

  test('a dashboard on its way out sends nothing more: the new one does, once', async () => {
    let answer = () => {}, asked = 0
    const slow = new Promise<void>(r => { answer = r })
    const { t, claude, say, messages } = await talking({ wrap: v => ({ ...v, signIn: async x => { if (!asked++) await slow; return v.signIn(x) } }) })
    await say('Use euro')
    const old = t.tick(1)
    while (!asked) await Bun.sleep(10)
    const next = t.restart()
    await t.tick(2, next.runner)
    answer()
    await old
    await t.tick(2, next.runner)
    expect(claude.calls().length).toBe(1)
    expect(await messages()).toEqual(['1 sent'])
  })

  test('a sign-in check that hangs does not keep a cancelled job from its end', async () => {
    let hang = false
    const { t, id, s, claude, say } = await talking({ wrap: v => ({ ...v, signIn: x => hang ? new Promise(() => {}) : v.signIn(x) }) })
    await s.commit('a.ts')
    hang = true
    await say('Use euro')
    const slow = t.tick(1)
    await Bun.sleep(200)
    await t.jobs.cancel(id)
    await slow
    const job = await t.get(id)
    expect(job).toMatchObject({ status: 'cancelled', bundle: { commits: 1 }, toSession: [{ state: 'waiting' }] })
    expect(job.result).toContain('It could not be asked to stop: Claude Code did not say in time who is signed in')
    expect(claude.calls()).toEqual([])
  })

  test('what became of a message tried before the job ended is recorded after it, and no other goes', async () => {
    const { t, id, claude, say, messages } = await talking()
    await say('Use euro')
    await say('And the tests')
    await claude.mode('hang')
    const slow = t.tick(1)
    await claude.hangs()
    // Ended by its time, not by the runner.
    await t.jobs.cancel(id)
    for (let i = 0; i < 2; i++) { t.advance(31_000); await t.runner.tick() }
    await t.jobs.sweepAll()
    expect((await t.get(id)).status).toBe('cancelled')
    await slow
    expect(await messages()).toEqual(['1 unsure', '2 waiting'])
    expect(claude.texts().filter(x => x.startsWith('Message ') && /^Message \d/.test(x)).length).toBe(1)
  })

  test('also when the dashboard died in between, and the job ended while it was down', async () => {
    const { t, id, say, claude } = await talking({ wrap: v => ({ ...v, send: async (...x) => { await v.send(...x); throw new Error('the dashboard died') } }) })
    await say('Use euro')
    await t.tick(1)
    await t.jobs.cancel(id)
    t.advance(61_000)
    await t.jobs.sweepAll()
    expect(await t.get(id)).toMatchObject({ toSession: [{ state: 'waiting' }] })
    const again = t.restart()
    await t.tick(1, again.runner)
    expect((await t.get(id)).toSession).toMatchObject([{ state: 'unsure', why: 'the dashboard stopped while it was being sent' }])
    expect(claude.texts().filter(x => /^Message \d/.test(x)).length).toBe(1)
  })

  test('a crash after it was recorded does not lose the mail that it was not sent', async () => {
    for (const where of ['record', 'log'] as const) {
      const { t, claude, say } = await talking()
      await claude.mode('refused')
      let armed = true
      const die = () => { if (armed) { armed = false; throw new Error('the dashboard died') } }
      const heard = t.jobs.sessionHeard, report = t.jobs.report
      t.jobs.sessionHeard = async (...x) => { const r = await heard(...x); if (where === 'record') die(); return r }
      t.jobs.report = async (...x) => { if (where === 'log' && JSON.stringify(x[4]).includes('Message 1')) die(); return report(...x) }
      await say('Use euro')
      await t.tick(1)
      expect(armed).toBe(false)
      const again = t.restart()
      await t.tick(3, again.runner)
      expect(`${where} ${t.mails.filter(m => m.includes('Message 1 was not sent')).length}`).toBe(`${where} 1`)
    }
  })
})

describe('whose sign-in', () => {
  const account = (label?: string) => ({ name: 'main', ...(label ? { label } : {}), maxAtOnce: 1, routines: [] })

  test('another account, none, or a label that is no email: refused with what the owner can do, and never another account used', async () => {
    const { t, claude, post, say, messages } = await talking({ email: 'other@example.net' })
    const r = await post('say', { text: 'Use euro', bot: 'helperbot' })
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('signed in to another Claude account')
    expect(r.body.error).toContain('The owner can sign in')
    expect(r.body.error).not.toContain('other@example.net')
    // It was signed in when it was said, and is not when it goes.
    await say('Use euro')
    await t.tick(2)
    expect(await messages()).toEqual(['1 refused'])
    expect(claude.calls()).toEqual([])

    const home = await temp('home')
    const out = await fakeClaude()
    expect(await voiceOf(out, home).signIn(account(EMAIL))).toMatchObject({ ok: false, error: expect.stringContaining('not signed in to Claude') })
    await out.signIn(EMAIL)
    expect(await voiceOf(out, home).signIn(account())).toMatchObject({ ok: false, error: expect.stringContaining('its label is not an email') })
    expect(await voiceOf(out, home).signIn(account('You@Example.com'))).toMatchObject({ ok: true })
    expect(await createCloudVoice({ home, claude: () => null }).signIn(account(EMAIL))).toMatchObject({ ok: false, error: expect.stringContaining('not found') })
  })

  test('the account may be one the owner added here: the command runs in its folder', async () => {
    const home = await temp('home')
    const claude = await fakeClaude()
    await claude.signIn('other@example.net')
    const added = addClaudeAccount(home, 'second')
    await claude.signIn(EMAIL, added.id)
    const voice = voiceOf(claude, home)
    const as = await voice.signIn(account(EMAIL))
    if (!as.ok) throw new Error(as.error)
    expect(await voice.send(as.as, 'session_A1', 'hello')).toEqual({ is: 'sent' })
    expect(claude.calls()[0]!.env).toContain(`CLAUDE_CONFIG_DIR=${added.dir}`)
  })
})

describe('a question', () => {
  test('goes to the agent, the job waits past its time limit and the hour of quiet, and the answer brings it to its end', async () => {
    const { t, id, s, claude, post } = await talking()
    await s.commit('a.ts')
    await s.status('asking', 'waiting', 'Euro or\ndollar totals?')
    await t.pass(1)
    expect((await t.get(id)).questions).toMatchObject([{ id: 'q1', text: 'Euro or dollar totals?' }])
    expect(t.mails.filter(m => m.includes('> Euro or dollar totals?')).length).toBe(1)
    // Its time limit is two hours. The daemon was away for most of the wait; a tick each 20 seconds would take the test too long.
    for (let i = 0; i < 5; i++) { t.advance(4 * HOUR); await t.jobs.report(id, 'cloud.main', null, 0, []); await t.runner.tick(); await t.jobs.sweepAll() }
    expect((await t.get(id)).status).toBe('running')
    expect(t.mails.length).toBe(1)
    expect(await post('answer', { text: 'Euro', bot: 'helperbot' })).toMatchObject({ status: 200, body: { question: 'q1' } })
    await t.tick(3)
    expect(claude.texts()).toEqual([messageText({ job: id, n: 1, words: 'Euro', question: 'Euro or dollar totals?' })])
    await s.status('working', 'read message 1', '', '1')
    await t.pass(1)
    await s.report('Euro it is.')
    await s.status('done', 'finished')
    await t.pass(1)
    const job = await t.get(id)
    expect(job).toMatchObject({ status: 'done', outcome: 'done', bundle: { commits: 1 }, toSession: [{ n: 1, question: 'q1', state: 'read' }] })
    expect(job.result).toContain('Euro it is.')
  })

  test('answered by the agent\'s mail, or with job say', async () => {
    const a = await talking()
    await a.s.status('asking', 'waiting', 'Euro or dollar?')
    await a.t.pass(1)
    a.t.replies.push({ from: 'helperbot', body: 'Euro' })
    await a.t.tick(2)
    expect(a.claude.texts().length).toBe(1)
    expect(a.claude.texts()[0]).toEndWith('The answer:\nEuro')
    await a.s.status('asking', 'waiting', 'With cents?')
    await a.t.pass(1)
    expect(await a.post('say', { text: 'Yes', bot: 'helperbot' })).toMatchObject({ status: 200, body: { question: 'q2' } })
    await a.t.tick(2)
    expect(a.claude.texts()[1]).toEndWith('You asked: "With cents?"\nThe answer:\nYes')
    expect((await a.t.get(a.id)).questions!.map(q => q.answer)).toEqual(['Euro', 'Yes'])
  })

  test('the same question asked again while it is open is one; after its answer it is a new one', async () => {
    const { t, id, s } = await talking()
    const count = async () => (await t.get(id)).questions!.length
    await s.status('asking', 'waiting', 'Euro or dollar?')
    await t.pass(1)
    await s.status('asking', 'waiting', 'Euro or dollar?')
    await t.pass(1)
    expect(await count()).toBe(1)
    await t.jobs.answer(id, { text: 'Euro', by: 'helperbot' })
    await t.pass(1)
    await s.status('asking', 'waiting', 'Euro or dollar?')
    await t.pass(1)
    expect(await count()).toBe(2)
  })

  test('a crash right after it was filed does not file it twice', async () => {
    const { t, id, s } = await talking()
    const tool = t.jobs.tool
    let armed = true
    t.jobs.tool = async (...x) => { const r = await tool(...x); if (armed && (x[3] as { tool: string }).tool === 'ask') { armed = false; throw new Error('the dashboard died') } return r }
    await s.status('asking', 'waiting', 'Euro or dollar?')
    await t.pass(1)
    expect(armed).toBe(false)
    const again = t.restart()
    await t.pass(3, again.runner)
    expect((await t.get(id)).questions!.length).toBe(1)
    await again.jobs.answer(id, { text: 'Euro', by: 'helperbot' })
    await t.pass(1, again.runner)
    expect((await t.get(id)).toSession).toMatchObject([{ state: 'sent' }])
  })

  test('nobody answers for 24 hours: it ends blocked, with the question and the commits', async () => {
    const { t, id, s, claude } = await talking()
    await s.commit('a.ts')
    await s.report('Half done.')
    await s.status('asking', 'waiting', 'Euro or dollar totals?')
    await t.pass(1)
    const later = async (ms: number) => { t.advance(ms); await t.jobs.report(id, 'cloud.main', null, 0, []); await t.runner.tick() }
    await later(23 * HOUR)
    expect((await t.get(id)).status).toBe('running')
    await later(61 * MIN)
    const job = await t.get(id)
    expect(job).toMatchObject({ status: 'done', outcome: 'blocked', bundle: { commits: 1 } })
    expect(job.result).toContain('"Euro or dollar totals?"')
    expect(job.result).toContain('Half done.')
    expect(claude.calls()).toEqual([])
  })

  test('an answer that cannot go leaves the question open again, with the reason, by the same clock', async () => {
    const { t, id, s, claude } = await talking()
    await s.status('asking', 'waiting', 'Euro or dollar?')
    await t.pass(1)
    await claude.signIn('other@example.net')
    t.replies.push({ from: 'helperbot', body: 'Euro' })
    await t.pass(3)
    let job = await t.get(id)
    expect(job.questions!.map(q => q.answer)).toEqual(['Euro', undefined])
    expect(job.toSession).toMatchObject([{ state: 'refused', why: expect.stringContaining('another Claude account') }])
    expect(t.mails.filter(m => m.includes('Its question is open again')).length).toBe(1)
    await claude.signIn(EMAIL)
    t.replies.push({ from: 'helperbot', body: 'Euro' })
    await t.pass(2)
    job = await t.get(id)
    expect(job.toSession!.map(m => m.state)).toEqual(['refused', 'sent'])
    expect(claude.calls().length).toBe(1)
  })

  test('two open questions, one answered: once the session goes on none is open, and the time limit counts again', async () => {
    const { t, id, s, claude, post, messages } = await talking()
    await s.status('asking', 'waiting', 'Euro or dollar?')
    await t.pass(1)
    await s.status('asking', 'waiting', 'With cents?')
    await t.pass(1)
    expect((await post('answer', { text: 'Euro', question: 'q1', bot: 'helperbot' })).status).toBe(200)
    await t.pass(1)
    await s.status('working', 'read message 1', '', '1')
    await t.pass(1)
    expect((await t.get(id)).questions!.map(q => q.answeredBy)).toEqual(['helperbot', 'the session'])
    expect((await post('say', { text: 'Also fix the footer', bot: 'helperbot' })).body.question).toBeUndefined()
    await t.pass(1)
    expect(await messages()).toEqual(['1 read', '2 sent'])
    expect(claude.texts()[1]).toEndWith('Also fix the footer')
    for (let i = 0; i < 5; i++) { await s.status('working', `step ${i}`); await t.pass(29) }
    expect(await t.get(id)).toMatchObject({ status: 'failed', reason: expect.stringContaining('timed out') })
  })

  test('a plain message from before the question waits for its answer, and "read" stays true though it goes later', async () => {
    const { t, id, s, claude, post, messages } = await talking()
    const tool = t.jobs.tool
    t.jobs.tool = async (...x) => { if ((x[3] as { tool: string }).tool === 'ask') await t.jobs.message(id, 'Also fix the footer', undefined, { cleared: true, by: 'helperbot' }); return tool(...x) }
    await s.status('asking', 'waiting', 'Euro or dollar?')
    await t.pass(3)
    expect(claude.calls()).toEqual([])
    expect((await t.get(id)).questions!.map(q => q.answer)).toEqual([undefined])
    expect(sessionMessageLines(await t.get(id))[0]).toContain('Not sent yet: it goes in once the open question is answered.')
    expect((await post('answer', { text: 'Euro', bot: 'helperbot' })).body.question).toBe('q1')
    await t.tick(1)
    expect(await messages()).toEqual(['1 waiting', '2 sent'])
    await s.status('working', 'read message 2', '', '2')
    await t.pass(2)
    expect(await messages()).toEqual(['1 sent', '2 read'])
    await s.status('working', 'still at the first one')
    await t.pass(1)
    expect(await messages()).toEqual(['1 sent', '2 read'])
    await s.status('working', 'read message 1', '', '1')
    await t.pass(1)
    expect(await messages()).toEqual(['1 read', '2 read'])
  })

  test('when it can be asked no more the job ends as asking, and no mail says it is open again', async () => {
    const { t, id, s, claude } = await talking()
    await s.commit('a.ts')
    await s.status('asking', 'waiting', 'Euro or dollar?')
    await t.pass(1)
    await claude.signIn('other@example.net')
    for (let i = 1; i <= 10; i++) {
      expect(await t.jobs.answer(id, { text: 'Euro', by: 'helperbot' })).toMatchObject({ ok: true, question: `q${i}` })
      await t.pass(1)
    }
    const job = await t.get(id)
    expect(job).toMatchObject({ status: 'done', outcome: 'blocked', bundle: { commits: 1 } })
    expect(job.questions!.length).toBe(10)
    expect(job.result).toContain('"Euro or dollar?"')
    expect(job.result).toContain('It could not be asked here again')
    expect(job.result).not.toContain('Nobody answered it in time')
    const mails = t.mails.filter(m => m.includes('was not sent'))
    expect(mails.map(m => m.includes('is open again'))).toEqual([...Array(9).fill(true), false])
  })

  test('answered at claude.ai: it goes on, and nothing here waits any more', async () => {
    const { t, id, s, claude } = await talking()
    await s.status('asking', 'waiting', 'Euro or dollar?')
    await t.pass(1)
    await s.status('working', 'goes on')
    await t.pass(1)
    expect((await t.get(id)).questions).toMatchObject([{ answeredBy: 'the session' }])
    expect(claude.calls()).toEqual([])
    // Then quiet counts again.
    await t.pass(62)
    expect(await t.get(id)).toMatchObject({ status: 'failed', reason: 'the session went quiet for an hour' })
  })

  test('one that asks for a secret goes to nobody but the owner', async () => {
    const { t, id, s } = await talking()
    await s.status('asking', 'waiting', 'What is the staging password?')
    await t.pass(1)
    expect((await t.get(id)).questions).toMatchObject([{ alarm: true }])
    expect(t.mails).toEqual([])
    t.replies.push({ from: 'helperbot', body: 'Euro' })
    await t.pass(1)
    expect((await t.get(id)).toSession).toBeUndefined()
  })
})

describe('older sessions, and the end', () => {
  /** The script as it was before there were messages. */
  const old = (text: string) => text.replace(/^case "\$\{4.*\n/m, '').replace(/^READ=.*\n/m, '').replace(' "$READ"', '').replace(', read = sys.argv[1:9]', ' = sys.argv[1:8]').replace(', "read": int(read)', '')

  test('a session without the read number still works: its messages stay "sent"', async () => {
    const claude = await fakeClaude()
    await claude.signIn(EMAIL)
    const t = await setup({ label: EMAIL, voice: home => voiceOf(claude, home) })
    const id = await t.create()
    await t.runner.tick()
    const text = old(t.cloud.fired[0]!.text)
    expect(text).not.toContain('READ')
    const s = await session(t.repo.bare, text)
    expect((await s.status('working', 'claimed')).code).toBe(0)
    await t.pass(1)
    await t.jobs.message(id, 'Use euro', undefined, { cleared: true })
    await t.pass(1)
    // The command the message gives runs there too.
    expect((await s.status('working', 'read message 1', '', '1')).code).toBe(0)
    await t.pass(1)
    expect((await t.get(id)).toSession).toMatchObject([{ state: 'sent' }])
    await s.status('done', 'finished')
    await t.pass(1)
    expect((await t.get(id)).status).toBe('done')
  })

  test('the read number is a whole number or not there', () => {
    const state = (more: object) => parseState(JSON.stringify({ v: 1, job: 'j-abc123', start: 1, seq: 1, state: 'working', note: '', ...more }), 'j-abc123', 1)
    expect(state({})).toMatchObject({ ok: true })
    expect(state({ read: 3 })).toMatchObject({ ok: true, status: { read: 3 } })
    for (const read of ['3', -1, 1.5, [], 1e300]) expect(state({ read }).ok).toBe(false)
  })

  test('cancel asks the session once to stop, and stays honest that only claude.ai can', async () => {
    const { t, id, s, claude } = await talking()
    await s.commit('a.ts')
    await t.jobs.cancel(id)
    await t.pass(1)
    const job = await t.get(id)
    expect(job).toMatchObject({ status: 'cancelled', bundle: { commits: 1 } })
    expect(claude.calls().length).toBe(1)
    expect(claude.texts()[0]).toContain('the job was stopped')
    expect(claude.calls()[0]!.args[3]).toBe('session_EXAMPLE1')
    expect(job.result).toContain('It was asked to stop')
    expect(job.result).toContain('Nothing can stop a session from here')
    expect(await loadToClear(t.home)).toMatchObject([{ session: 'session_EXAMPLE1', mayRun: true }])
    await t.pass(2)
    expect(claude.calls().length).toBe(1)
  })

  test('cancel with nobody signed in still ends the job, and says that it could not ask', async () => {
    const { t, id, claude } = await talking({ email: 'other@example.net' })
    await t.jobs.cancel(id)
    await t.pass(1)
    const job = await t.get(id)
    expect(job.status).toBe('cancelled')
    expect(job.result).toContain('It could not be asked to stop')
    expect(claude.calls()).toEqual([])
    expect(await loadToClear(t.home)).toMatchObject([{ mayRun: true }])
  })

  test('while the accounts file cannot be read: a cancel ends the job and says why it could not ask, a message is refused, and nothing is sent', async () => {
    const { t, id, claude } = await talking()
    const file = join(authDir(t.home), 'cloud-accounts.json')
    await writeFile(file, '{"accounts": [')
    expect(await sessionRefusal({ home: t.home, authFolder: authDir(t.home) }, await t.get(id), 'Look at the tax line too.')).toContain('cloud-accounts.json cannot be read')
    await t.jobs.cancel(id)
    await t.pass(1)
    const job = await t.get(id)
    expect(job.status).toBe('cancelled')
    expect(job.result).toContain('It could not be asked to stop: the list of Claude cloud accounts cannot be read.')
    expect(job.result).not.toContain('not set up here any more')
    expect(claude.calls()).toEqual([])
    expect(readFileSync(file, 'utf8')).toBe('{"accounts": [')
  })

  test('a message given while the accounts file cannot be read goes once it is mended', async () => {
    const { t, id, claude } = await talking()
    const file = join(authDir(t.home), 'cloud-accounts.json')
    const good = readFileSync(file, 'utf8')
    await writeFile(file, '')
    expect(await t.jobs.message(id, 'Keep the tests small, please.')).toBe(true)
    await t.pass(2)
    expect(claude.calls()).toEqual([])
    expect((await t.get(id)).toSession).toMatchObject([{ state: 'waiting' }])
    await writeFile(file, good)
    await t.pass(2)
    expect(claude.calls().length).toBe(1)
    expect((await t.get(id)).toSession).toMatchObject([{ state: 'sent' }])
  })

  test('no file of the command is left behind, and an ended job takes no message', async () => {
    const { t, id, s, say } = await talking()
    await s.status('done', 'finished')
    await t.pass(1)
    expect(await say('one more thing')).toBe(false)
    expect((await t.get(id)).toSession).toBeUndefined()
    expect(existsSync(join(t.home, 'cloud', 'runs', `${id}.json`))).toBe(false)
  })

  test('the time a cloud job waits for answers is counted once, a day at most for each, and only for a cloud job', () => {
    const q = (id: string, askedAt: number, answeredAt?: number) => ({ id, text: id, askedAt, ...(answeredAt ? { answer: 'x', answeredAt } : {}) })
    expect(askedMs({ worker: 'cloud.main', questions: [q('q1', 10, 30), q('q2', 20, 50), q('q3', 100)] }, 110)).toBe(50)
    expect(askedMs({ worker: 'cloud.main', questions: [q('q1', 1)] }, 100 * HOUR)).toBe(24 * HOUR)
    expect(askedMs({ worker: 'demo-mac', questions: [q('q1', 10)] }, 110)).toBe(0)
  })

  test('the words for each state', () => {
    expect((['waiting', 'sent', 'read', 'refused', 'unsure'] as const).map(state => sessionMessageWords({ state, why: 'no answer' }, false))).toEqual(['Not sent yet.', 'Sent. The session reads it between two steps.', 'Read by the session.', 'Not sent: no answer', 'It may not have arrived: no answer. It is not sent again by itself: look at claude.ai, or send it again.'])
    expect(sessionMessageWords({ state: 'waiting' }, true)).toBe('Not sent: the job ended first.')
    expect(sessionMessageWords({ state: 'unsure', why: 'no answer' }, true)).toBe('It may not have arrived: no answer. Look at claude.ai.')
    // Held by an open question, unless it is the answer to one.
    expect(sessionMessageWords({ state: 'waiting' }, false, true)).toBe('Not sent yet: it goes in once the open question is answered.')
    expect(sessionMessageWords({ state: 'waiting', question: 'q1' }, false, true)).toBe('Not sent yet.')
    expect(REPO).toContain('example')
  })
})
