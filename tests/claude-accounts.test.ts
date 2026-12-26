// The Claude accounts of a computer (ai-setup/claude-accounts.ts) and the owner's routes for them: the list, whose
// environment an account gives, what is asked of Claude Code for it, and that only the owner's hand changes any of it.
// A stand-in `claude` that says what it was started with; invented names, temp homes, no network, no real sign-in.

import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync } from './tmp.ts'
import { claudeAccountRoutes, ClaudeLogin } from '../src/ai-setup/app.ts'
import { normalizeUsage } from '../src/plan/limits.ts'
import { claudeAccountMeter, meterOf, sessionPlanLeft } from '../src/ai-setup/claude-account-meter.ts'
import { type AccountStatusOpts, changeClaudeAccounts, claudeAccountDetails, claudeAccountViews } from '../src/ai-setup/claude-account-status.ts'
import { addClaudeAccount, applyAccountChange, checkAccountFolder, claudeAccounts, claudeEnvFor, MAX_CLAUDE_ACCOUNTS, removeClaudeAccount } from '../src/ai-setup/claude-accounts.ts'
import { createAiSetupReader } from '../src/ai-setup/read.ts'
import { parseClaudeAccounts } from '../src/ai-setup/validate.ts'
import type { ClaudeAccountsAnswer, ClaudeAccountView } from '../src/ai-setup/view.ts'
import { accountLine, runClaudeAccounts } from '../src/workers/worker-claude-cli.ts'
import { accountState } from '../src/ui/claude-account-words.ts'

const primaryAccount = (home: string) => claudeAccounts(home).find(a => a.primary)!
const setPrimaryAccount = (home: string, id: string) => applyAccountChange(home, { do: 'use', id })

const homes: string[] = []
const temp = () => { const d = realpathSync(mkdtempSync('claude-accounts-')); homes.push(d); return d }
afterAll(() => { for (const d of homes) rmSync(d, { recursive: true, force: true }) })
// Tests that ask the stand-in switch the "never ask this machine's Claude Code" guard off, and it is put back after each.
afterEach(() => { process.env.SEEYOURAI_TEST_SANDBOX = '1' })
const askStandIn = () => { delete process.env.SEEYOURAI_TEST_SANDBOX }

/** A `claude` that is signed in where the folder holds `in`, answers get_usage from `usage.json` there, and notes each start in `<dir>/seen`. */
function standIn(dir: string): string {
  const p = join(dir, 'claude')
  writeFileSync(p, `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path')
const cfg = process.env.CLAUDE_CONFIG_DIR ?? 'default'
fs.appendFileSync(${JSON.stringify(join(dir, 'seen'))}, JSON.stringify({ argv: process.argv.slice(2), cfg, env: process.env, cwd: process.cwd() }) + '\\n')
if (process.argv[2] === 'auth') {
  const signedIn = cfg !== 'default' && fs.existsSync(path.join(cfg, 'in'))
  console.log(JSON.stringify(signedIn ? { loggedIn: true, email: 'person@example.com', subscriptionType: 'max' } : { loggedIn: false }))
  process.exit(0)
}
let rest = ''
process.stdin.on('data', d => {
  rest += d
  const lines = rest.split('\\n'); rest = lines.pop()
  for (const l of lines) {
    const r = JSON.parse(l)
    const usage = path.join(cfg, 'usage.json')
    if (r.request.subtype === 'get_usage' && !fs.existsSync(usage)) continue
    console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: r.request.subtype === 'get_usage' ? JSON.parse(fs.readFileSync(usage, 'utf8')) : {} } }))
  }
})
`, { mode: 0o755 })
  return p
}
const seenBy = (dir: string) => readFileSync(join(dir, 'seen'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as { argv: string[]; cfg: string; env: Record<string, string>; cwd: string })
const USAGE = { subscription_type: 'max', rate_limits_available: true, rate_limits: { five_hour: { utilization: 40, resets_at: '2030-01-01T05:00:00Z' }, seven_day: { utilization: 100, resets_at: '2030-01-05T00:00:00Z' } } }
const statusOpts = (home: string, claude: string | null, env: Record<string, string | undefined> = {}): AccountStatusOpts => ({ home, env: { PATH: '/usr/bin:/bin', HOME: home, ...env }, userHome: home, claude: () => claude, now: Date.now })

describe('the list', () => {
  test('no list: one account, this computer\'s own sign-in, and nothing about it changes', () => {
    const home = temp()
    expect(claudeAccounts(home)).toEqual([{ id: 'first', name: 'main', dir: null, on: true, primary: true }])
    const env = { PATH: '/bin', CLAUDE_CODE_OAUTH_TOKEN: 'fake', CLAUDE_CONFIG_DIR: '/elsewhere' }
    expect(claudeEnvFor(primaryAccount(home), env)).toBe(env)
    expect(readdirSync(home)).toEqual([])
  })

  test('an added account gets a private folder of its own, and is not used until the owner says so', () => {
    const home = temp()
    const a = addClaudeAccount(home, ' second ')
    expect(a).toMatchObject({ name: 'second', primary: false, dir: join(home, 'claude-accounts', a.id) })
    expect(lstatSync(a.dir!).mode & 0o777).toBe(0o700)
    expect(lstatSync(join(home, 'claude-accounts')).mode & 0o777).toBe(0o700)
    expect(lstatSync(join(home, 'claude-accounts.json')).mode & 0o777).toBe(0o600)
    expect(readdirSync(a.dir!)).toEqual([])
    expect(primaryAccount(home).id).toBe('first')
    setPrimaryAccount(home, a.id)
    expect(primaryAccount(home)).toEqual({ ...a, primary: true })
    setPrimaryAccount(home, 'first')
    expect(primaryAccount(home).id).toBe('first')
  })

  test('its environment: its own folder, and never another account\'s token', () => {
    expect<Record<string, string | undefined>>(claudeEnvFor({ dir: '/h/claude-accounts/a-1' }, { PATH: '/bin', CLAUDE_CONFIG_DIR: '/first', CLAUDE_CODE_OAUTH_TOKEN: 'fake' })).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/h/claude-accounts/a-1' })
  })

  test('names are short, plain and different; a few accounts at most', () => {
    const home = temp()
    for (const bad of ['', '  ', '../x', 'a/b', '-x', 'x'.repeat(25), 'person@example.com', 7, null]) expect(() => addClaudeAccount(home, bad)).toThrow('short name')
    expect(() => addClaudeAccount(home, 'MAIN')).toThrow('already an account')
    for (let n = 1; n < MAX_CLAUDE_ACCOUNTS; n++) addClaudeAccount(home, `extra ${n}`)
    expect(() => addClaudeAccount(home, 'one more')).toThrow('at most')
  })

  test('removing takes it off the list and leaves its files; never the first, never the one in use', () => {
    const home = temp()
    const a = addClaudeAccount(home, 'second')
    writeFileSync(join(a.dir!, 'kept'), 'x')
    setPrimaryAccount(home, a.id)
    expect(() => removeClaudeAccount(home, a.id)).toThrow('used first')
    expect(() => removeClaudeAccount(home, 'first')).toThrow('cannot be removed')
    setPrimaryAccount(home, 'first')
    removeClaudeAccount(home, a.id)
    expect(claudeAccounts(home)).toHaveLength(1)
    expect(existsSync(join(a.dir!, 'kept'))).toBe(true)
  })

  test('a damaged list is an error, never quietly the first account', () => {
    const home = temp()
    for (const text of ['{', '[]', '{"v":1}', '{"v":1,"first":"main","primary":"a-00000000","added":[]}', '{"v":1,"first":"main","primary":"first","added":[{"id":"../../x","name":"x"}]}']) {
      writeFileSync(join(home, 'claude-accounts.json'), text)
      expect(() => primaryAccount(home)).toThrow('damaged')
    }
  })

  test('a folder that is gone, or is a link to somewhere else, is not used', () => {
    const home = temp()
    const a = addClaudeAccount(home, 'second')
    rmSync(a.dir!, { recursive: true })
    expect(() => checkAccountFolder(a)).toThrow('missing')
    mkdirSync(join(home, 'elsewhere'))
    symlinkSync(join(home, 'elsewhere'), a.dir!)
    expect(() => setPrimaryAccount(home, a.id)).toThrow('missing')
  })
})

describe('what Claude Code is asked about an added account', () => {
  test('sign-in, plan and meter are asked for its folder alone, with nothing of another sign-in in the environment', async () => {
    const home = temp()
    const claude = standIn(home)
    const a = addClaudeAccount(home, 'second')
    writeFileSync(join(a.dir!, 'in'), '')
    writeFileSync(join(a.dir!, 'usage.json'), JSON.stringify(USAGE))
    askStandIn()
    const d = await claudeAccountDetails(statusOpts(home, claude, { CLAUDE_CONFIG_DIR: '/first', CLAUDE_CODE_OAUTH_TOKEN: 'fake', ANTHROPIC_API_KEY: 'fake' }), a)
    expect(d.signedIn).toMatchObject({ plan: 'Max' })
    expect(d.usage).toMatchObject([{ windowLabel: '5-hour', pct: 40, remainingPct: 60 }, { windowLabel: '7-day', pct: 100, resetsAt: '2030-01-05T00:00:00.000Z' }])
    const seen = seenBy(home)
    expect(seen.map(s => s.cfg)).toEqual([a.dir!, a.dir!])
    for (const s of seen) for (const k of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY']) expect(s.env[k]).toBeUndefined()
    // The meter starts none of the owner's own setup, and sends no prompt.
    const args = seen[1]!.argv
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('')
    expect(args[args.indexOf('--tools') + 1]).toBe('')
    expect(args).toContain('--strict-mcp-config')
    expect(seen[1]!.cwd).not.toBe(process.cwd())
  })

  test('signed out: said so, and the meter is not asked', async () => {
    const home = temp()
    const claude = standIn(home)
    const a = addClaudeAccount(home, 'second')
    askStandIn()
    expect(await claudeAccountDetails(statusOpts(home, claude), a)).toEqual({ signedIn: null, usage: null })
    expect(seenBy(home)).toHaveLength(1)
  })

  test('a meter that does not answer, or answers without numbers, is not known: never zero', async () => {
    const home = temp()
    const claude = standIn(home)
    const a = addClaudeAccount(home, 'second')
    expect(await claudeAccountMeter({ bin: claude, configDir: a.dir!, env: { PATH: '/usr/bin:/bin' }, timeoutMs: 700 })).toEqual({ plan: null, usage: null })
    expect(await claudeAccountMeter({ bin: join(home, 'none'), configDir: a.dir!, env: {} })).toEqual({ plan: null, usage: null })
    expect(meterOf({ subscription_type: 'pro', rate_limits_available: true, rate_limits: { five_hour: { utilization: null, resets_at: null }, seven_day: null } })).toEqual({ plan: 'Pro', usage: null })
    expect(meterOf({ rate_limits_available: false, rate_limits: null })).toEqual({ plan: null, usage: null })
    expect(meterOf('junk')).toEqual({ plan: null, usage: null })
  })

  test('the sign-in of an added account is the one of the setup page, on its folder', async () => {
    const home = temp()
    let env: Record<string, string> = {}
    const l = new ClaudeLogin({
      configDir: '/h/claude-accounts/a-1', which: () => '/bin/claude', path: async () => '/bin', botsEnv: async () => ({ CLAUDE_CONFIG_DIR: '/first' }), env: { CLAUDE_CONFIG_DIR: '/first', CLAUDE_CODE_OAUTH_TOKEN: 'fake' }, home,
      exec: async (_c, e) => { env = e as Record<string, string>; return { code: 0, stdout: '{"loggedIn":false}', stderr: '' } },
      spawn: (_c, o) => { env = o.env; return { write: () => {}, kill: () => {}, exited: new Promise(() => {}) } },
    })
    await l.status()
    expect(env.CLAUDE_CONFIG_DIR).toBe('/h/claude-accounts/a-1')
    env = {}
    await l.start()
    expect(env).toMatchObject({ CLAUDE_CONFIG_DIR: '/h/claude-accounts/a-1' })
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
    l.cancel()
  })

  test('the AI setup is about the account in use: a switch is seen at once', async () => {
    let on = 'first'
    let reads = 0
    const read = createAiSetupReader({ computer: () => 'demo-host', about: () => on, installed: id => (id === 'claude-code' ? { version: '1.0.0' } : null), details: () => { reads++; return { signedIn: { account: null, plan: on }, usage: null } }, models: () => [], problem: () => undefined })
    const plan = async () => ((await read()).tools.find(t => t.id === 'claude-code')!.signedIn as { plan: string }).plan
    expect([await plan(), await plan(), reads]).toEqual(['first', 'first', 1])
    on = 'a-00000001'
    expect([await plan(), reads]).toEqual(['a-00000001', 2])
  })
})

const OWNER = { access: 'full', via: 'session', scope: 'owner', signIn: true } as const
const NOT_OWNER: [string, object][] = [
  ['a program on this computer (an agent, a job)', { access: 'full', via: 'loopback', signIn: true }],
  ['the network with sign-in off', { access: 'full', via: 'perimeter', signIn: false }],
  ['the owner with sign-in off', { access: 'full', via: 'session', scope: 'owner', signIn: false }],
  ['a Full device', { access: 'full', via: 'session', scope: 'full', signIn: true }],
  ['a phone below Full', { access: 'no-terminal', via: 'session', scope: 'no-terminal', signIn: true }],
  ['a member', { access: 'full', via: 'session', scope: 'member', signIn: true }],
  ['another computer', { access: 'host', via: 'host', signIn: true }],
  ['a worker', { access: 'worker', via: 'worker', signIn: true }],
  ['a request no gate looked at', {}],
]

function rig(o: { signedIn?: boolean; login?: (dir: string) => ClaudeLogin } = {}) {
  const users: Record<string, string[]> = {}
  const home = temp()
  const claude = standIn(home)
  const logins: string[] = []
  const routes = claudeAccountRoutes({
    home, users: async () => users, status: statusOpts(home, claude), log: () => {},
    login: dir => { logins.push(dir); return o.login?.(dir) ?? new ClaudeLogin({ configDir: dir, which: () => null, path: async () => '/bin' }) },
  })
  const call = async (method: string, path: string, body?: object, ctx: object = OWNER) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
    const r = (await routes(req, new URL(req.url), ctx as never, {}))!
    return { status: r.status, body: await r.json() as ClaudeAccountsAnswer & { error?: string; login?: { state: string; detail?: string } } }
  }
  const add = (name: string) => { const a = addClaudeAccount(home, name); if (o.signedIn) writeFileSync(join(a.dir!, 'in'), ''); return a }
  return { home, call, add, logins, users }
}

describe('the owner\'s routes', () => {
  test('nobody but the owner\'s signed-in session changes anything', async () => {
    const r = rig()
    const a = r.add('second')
    const before = readFileSync(join(r.home, 'claude-accounts.json'), 'utf8')
    for (const [who, ctx] of NOT_OWNER) {
      for (const [path, body] of [['', { name: 'third' }], [`/${a.id}/use`, {}], ['/change', { do: 'off', id: 'first' }], ['/change', { do: 'next', on: true }], ['/change', { do: 'name', id: a.id, name: 'x' }], ['/change', { do: 'order', ids: [a.id, 'first'] }], [`/${a.id}/remove`, {}], [`/${a.id}/login`, {}], [`/${a.id}/login/code`, { code: 'x' }], [`/${a.id}/login/cancel`, {}]] as const) {
        expect([who, path, (await r.call('POST', `/api/claude-accounts${path}`, body, ctx)).status]).toEqual([who, path, 403])
      }
    }
    expect(readFileSync(join(r.home, 'claude-accounts.json'), 'utf8')).toBe(before)
    expect(r.logins).toEqual([])
  })

  test('the list names no email and no folder, and a sign-in link only the owner sees', async () => {
    const r = rig({ signedIn: true })
    const a = r.add('second')
    await r.call('POST', `/api/claude-accounts/${a.id}/login`, {})
    const mine = await r.call('GET', '/api/claude-accounts')
    expect(mine.body).toMatchObject({ canChange: true, max: MAX_CLAUDE_ACCOUNTS, accounts: [{ id: 'first', name: 'main', first: true, primary: true }, { id: a.id, name: 'second', first: false, primary: false }] })
    expect(mine.body.logins).toHaveProperty(a.id)
    const agent = await r.call('GET', '/api/claude-accounts', undefined, NOT_OWNER[0]![1])
    expect(agent.body.canChange).toBe(false)
    expect(agent.body.logins).toBeUndefined()
    for (const text of [JSON.stringify(mine.body), JSON.stringify(agent.body)]) { expect(text).not.toContain('example.com'); expect(text).not.toContain(r.home) }
    expect((await r.call('GET', '/api/claude-accounts', undefined, { access: 'no-terminal', via: 'session', signIn: true })).status).toBe(403)
  })

  test('add, use, remove', async () => {
    const r = rig({ signedIn: true })
    const added = await r.call('POST', '/api/claude-accounts', { name: 'second' })
    const id = added.body.accounts[1]!.id
    expect((await r.call('POST', '/api/claude-accounts', { name: 'second' })).status).toBe(409)
    // Used first = first in the list.
    expect((await r.call('POST', `/api/claude-accounts/${id}/use`, {})).body.accounts.map(a => [a.id, a.primary])).toEqual([[id, true], ['first', false]])
    expect((await r.call('POST', `/api/claude-accounts/${id}/remove`, {})).status).toBe(409)
    expect((await r.call('POST', '/api/claude-accounts/first/remove', {})).status).toBe(409)
    expect((await r.call('POST', '/api/claude-accounts/first/use', {})).status).toBe(200)
    expect((await r.call('POST', `/api/claude-accounts/${id}/remove`, {})).body.accounts).toHaveLength(1)
    expect((await r.call('POST', `/api/claude-accounts/${id}/use`, {})).status).toBe(404)
  })

  test('an account something still uses is not removed, and the owner is told what uses it', async () => {
    const r = rig()
    const a = r.add('second')
    r.users[a.id] = ['clone i-00000001 of helperbot (sort the notes)', 'job j-example1']
    const refused = await r.call('POST', `/api/claude-accounts/${a.id}/remove`, {})
    expect([refused.status, refused.body.error]).toEqual([409, 'second is still used by clone i-00000001 of helperbot (sort the notes) and job j-example1: end that, or wait until it has ended, then remove the account'])
    expect(claudeAccounts(r.home)).toHaveLength(2)
    expect((await r.call('GET', '/api/claude-accounts')).body.inUse).toEqual(r.users)
    expect((await r.call('GET', '/api/claude-accounts', undefined, NOT_OWNER[0]![1])).body).not.toHaveProperty('inUse')
    delete r.users[a.id]
    expect((await r.call('POST', `/api/claude-accounts/${a.id}/remove`, {})).status).toBe(200)
  })

  test('an account Claude Code says is signed out is not made the one in use', async () => {
    const r = rig()
    const a = r.add('second')
    askStandIn()
    const refused = await r.call('POST', `/api/claude-accounts/${a.id}/use`, {})
    expect([refused.status, refused.body.error]).toEqual([409, 'second is not signed in: sign it in first, then use it'])
    expect(primaryAccount(r.home).id).toBe('first')
    writeFileSync(join(a.dir!, 'in'), '')
    writeFileSync(join(a.dir!, 'usage.json'), JSON.stringify(USAGE))
    expect((await r.call('POST', `/api/claude-accounts/${a.id}/use`, {})).status).toBe(200)
  })

  test('signing in uses that account\'s folder; the first account has the setup page', async () => {
    const r = rig()
    const a = r.add('second')
    const s = await r.call('POST', `/api/claude-accounts/${a.id}/login`, {})
    expect(s.body.login?.state).toBe('failed') // no claude in this rig
    expect(r.logins).toEqual([a.dir!])
    expect((await r.call('POST', '/api/claude-accounts/first/login', {})).body.error).toContain('setup page')
  })
})

test('nothing switches by itself: the only callers are the owner\'s route and the owner\'s command to a worker', () => {
  const src = join(import.meta.dir, '..', 'src')
  const files = (readdirSync(src, { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f))
  // The list itself is written by the owner's hand alone; which account is used now is worked out from it (claude-account-order.test.ts).
  const using = (word: string) => files.filter(f => readFileSync(join(src, f), 'utf8').includes(`${word}(`)).sort()
  expect(using('applyAccountChange')).toEqual(['ai-setup/claude-account-status.ts', 'ai-setup/claude-accounts.ts'])
  expect(using('changeClaudeAccounts').filter(f => !f.startsWith('ui/'))).toEqual(['ai-setup/claude-account-routes.ts', 'ai-setup/claude-account-status.ts', 'workers/worker-manage.ts'])
})

describe('a report from another computer', () => {
  const view: ClaudeAccountView = { id: 'first', name: 'main', first: true, primary: true, signedIn: true, plan: 'Max', usage: null }
  test('only the known fields are kept, and what is not a list of accounts is null', () => {
    expect(parseClaudeAccounts([{ ...view, email: 'person@example.com' }])).toEqual([view])
    for (const bad of [null, {}, [], [1], [{ ...view, id: '../x' }], [{ ...view, primary: false }], [view, view], [view, { ...view, id: 'a-00000001' }], [{ ...view, signedIn: 'yes' }], [{ ...view, usage: [{}] }]]) expect(parseClaudeAccounts(bad)).toBeNull()
  })
  test('this computer\'s own views pass it', async () => {
    const home = temp()
    addClaudeAccount(home, 'second')
    const views = await claudeAccountViews(statusOpts(home, null))()
    expect(parseClaudeAccounts(JSON.parse(JSON.stringify(views)))).toEqual(views)
  })
  test('in words', () => {
    expect(accountState(view)).toEqual({ text: 'signed in', tone: 'ok', detail: 'Max plan · what is left of the plan is not known' })
    expect(accountState({ ...view, signedIn: false, plan: null }).text).toBe('not signed in')
    expect(accountState({ ...view, signedIn: null, plan: null }).text).toBe('sign-in unknown')
    expect(accountState({ ...view, usage: [{ group: '', window: '7-day', windowLabel: '7-day', pct: 100, remainingPct: 0, resetsAt: null }] }).text).toBe('Out of credit')
    expect(accountLine(view)).toBe('  * main: signed in, Max plan (new jobs and clones here use it)')
  })
})

describe('seeyourai worker claude', () => {
  const cli = async (args: string[], r: ReturnType<typeof rig>, answers: string[] = []) => {
    const out: string[] = []
    const code = await runClaudeAccounts(args, {
      write: s => { out.push(s) }, ask: async () => answers.shift() ?? '', pause: async () => {},
      owner: act => act(async (path, data) => { const x = await r.call(data ? 'POST' : 'GET', path, data); return Response.json(x.body, { status: x.status }) }, async () => ({ ok: true })),
    })
    return { code, out: out.join('') }
  }
  test('lists, uses and removes through the same routes; a mistake is said plainly', async () => {
    const r = rig()
    const a = r.add('second')
    expect((await cli([], r)).out).toContain('second: sign-in unknown')
    expect(await cli(['use', 'Second'], r)).toMatchObject({ code: 0 })
    expect(primaryAccount(r.home).id).toBe(a.id)
    expect(await cli(['use', 'third'], r)).toEqual({ code: 1, out: "seeyourai: there is no Claude account called 'third' here\n" })
    await cli(['use', 'main'], r)
    expect((await cli(['remove', 'second'], r)).out).toContain('Its files stay')
    expect((await cli(['switch'], r)).code).toBe(1)
  })
  test('an agent\'s session is refused before anything is asked', async () => {
    const out: string[] = []
    expect(await runClaudeAccounts(['use', 'main'], { write: s => { out.push(s) }, ask: async () => '', owner: async () => ({ ok: false, error: 'only the owner' }) })).toBe(1)
    expect(out.join('')).toContain('only the owner')
  })
})

describe('seeyourai worker claude login, when the browser part takes longer than the owner\'s sign-in counts', () => {
  /** A sign-in that waits for a code; the owner's session is fresh for five minutes of `clock`, as on localhost. */
  function slow() {
    let min = 0
    let proof = 0
    const typed: string[] = []
    const killed: number[] = []
    let started = 0
    const r = rig({ login: configDir => {
      let signedIn = false
      return new ClaudeLogin({
        configDir, which: () => '/bin/claude', path: async () => '/bin', botsEnv: async () => ({}), env: {}, killMs: 1,
        exec: async () => ({ code: 0, stdout: JSON.stringify({ loggedIn: signedIn }), stderr: '' }),
        spawn: (_c, s) => {
          const n = ++started
          let end = (_: number) => {}
          const exited = new Promise<number>(res => { end = res })
          queueMicrotask(() => s.onData('https://claude.ai/oauth/authorize?example=1\n'))
          return { write: text => { typed.push(text.trim()); signedIn = true; end(0) }, kill: () => { killed.push(n); end(1) }, exited }
        },
      })
    } })
    const a = r.add('second')
    const asked: string[] = []
    const run = async (answers: (() => string)[], renews: boolean[] = []) => {
      const out: string[] = []
      const code = await runClaudeAccounts(['login', 'second'], {
        write: s => { out.push(s) }, pause: () => Bun.sleep(1), ask: async q => { asked.push(q); return answers.shift()?.() ?? '' },
        owner: act => { proof = min; return act(async (path, data) => {
          const ctx = { ...OWNER, local: true, proofAt: Date.now() - (min - proof) * 60_000 }
          const x = await r.call(data ? 'POST' : 'GET', path, data, ctx)
          return Response.json(x.body, { status: x.status })
        }, async () => { asked.push('PIN'); if (renews.shift() === false) return { ok: false, error: 'dashboard sign-in was refused' }; proof = min; return { ok: true } }) },
      })
      return { code, out: out.join('') }
    }
    return { r, a, run, asked, typed, killed, wait: (m: number) => { min += m }, state: async () => (await r.call('GET', '/api/claude-accounts')).body.logins?.[a.id]?.state }
  }

  test('the PIN is asked for again before the code is sent, and the code then arrives', async () => {
    const s = slow()
    const got = await s.run([() => { s.wait(7); return 'abc#def' }], [false, true])
    expect(got).toMatchObject({ code: 0 })
    expect(got.out).toContain('Signed in.')
    expect(s.asked).toEqual(['Paste the code it shows you (empty to stop): ', 'PIN', 'PIN'])
    expect(s.typed).toEqual(['abc#def'])
  })

  test('in time, it is not asked again', async () => {
    const s = slow()
    expect(await s.run([() => { s.wait(4); return 'abc#def' }])).toMatchObject({ code: 0 })
    expect(s.asked).not.toContain('PIN')
  })

  test('stopping after that long really ends the sign-in', async () => {
    const s = slow()
    expect(await s.run([() => { s.wait(7); return '' }])).toMatchObject({ code: 1 })
    expect(await s.state()).toBe('cancelled')
    expect(s.killed).toContain(1)
  })

  test('without the PIN no code is sent; one left open does not block the next try', async () => {
    const s = slow()
    const left = await s.run([() => { s.wait(7); return 'abc#def' }], [false, false, false])
    expect(left.code).toBe(1)
    expect(left.out).toContain('you can start a new one at any time')
    expect(s.typed).toEqual([])
    expect(await s.state()).toBe('waiting')
    expect(await s.run([() => 'new#code'])).toMatchObject({ code: 0 })
    expect(s.killed).toContain(1)
    expect(s.typed).toEqual(['new#code'])
  })
})

describe('whose plan is read', () => {
  const T = Date.parse('2030-01-01T00:00:00Z')
  test('a clone on an added account is told that account\'s plan, never the first one\'s; not known is said', async () => {
    const home = temp()
    const claude = standIn(home)
    const a = addClaudeAccount(home, 'second')
    askStandIn()
    const ask = (o: object = {}) => sessionPlanLeft({ home, env: { PATH: '/usr/bin:/bin', CLAUDE_CONFIG_DIR: a.dir! }, claude: () => claude, now: () => T, ...o })
    expect(await ask({ env: {} })).toBeNull()
    expect(await ask({ env: { CLAUDE_CONFIG_DIR: '/elsewhere/a-00000001' } })).toBeNull()
    expect(await ask({ cacheOnly: true })).toMatchObject({ ok: false })
    expect(existsSync(join(home, 'seen'))).toBe(false)
    writeFileSync(join(a.dir!, 'usage.json'), JSON.stringify({ ...USAGE, rate_limits: { five_hour: USAGE.rate_limits.five_hour } }))
    expect(await ask({ now: () => T - 400_000 })).toMatchObject({ ok: false })
    // No answer is kept as well, for five minutes: a clone's every turn asks.
    const once = seenBy(home).length
    writeFileSync(join(a.dir!, 'usage.json'), JSON.stringify(USAGE))
    expect(await ask({ now: () => T - 110_000 })).toMatchObject({ ok: false, error: expect.stringContaining('did not say') })
    expect(seenBy(home)).toHaveLength(once)
    expect(await ask()).toMatchObject({ ok: true, plan: 'Max', fiveHour: { pct: 40 }, sevenDay: { pct: 100 }, stale: false, tightest: { kind: 'weekly_all', pct: 100 } })
    // The hook of the next turn reads what was kept, and starts nothing.
    const starts = seenBy(home).length
    expect(await ask({ cacheOnly: true, ttlMs: 180_000, now: () => T + 60_000 })).toMatchObject({ ok: true, sevenDay: { pct: 100 }, ageSeconds: 60, stale: false })
    expect(await ask({ cacheOnly: true, ttlMs: 1000, now: () => T + 60_000 })).toMatchObject({ ok: true, stale: true })
    expect(seenBy(home)).toHaveLength(starts)
  })

  test('the plan hook and `limits` read it from there', async () => {
    const home = temp()
    const a = addClaudeAccount(home, 'second')
    mkdirSync(join(home, 'cache'))
    const at = Date.now()
    writeFileSync(join(home, 'cache', 'plan-limits.json'), JSON.stringify({ ...normalizeUsage({ five_hour: { utilization: 3 }, seven_day: { utilization: 97 } }, 'Max'), fetchedAt: new Date(at).toISOString() }))
    writeFileSync(join(home, 'cache', `plan-limits-${a.id}.json`), JSON.stringify({ at, meter: meterOf({ ...USAGE, rate_limits: { five_hour: { utilization: 5 }, seven_day: { utilization: 12 } } }) }))
    const told = (env: Record<string, string>) => {
      const { CLAUDE_CONFIG_DIR: _own, ...rest } = process.env
      const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '..', 'src', 'cli.ts'), 'internal', 'limits-context', '--always'], { env: { ...rest, SEEYOURAI_HOME: home, SEEYOURAI_TEST_SANDBOX: '1', ...env } })
      return p.stdout.toString()
    }
    expect(told({ CLAUDE_CONFIG_DIR: a.dir! })).toContain('7d 12%')
    expect(told({})).toContain('7d 97%')
  })
})

test('choosing an unknown account changes nothing', async () => {
  const home = temp()
  expect(await changeClaudeAccounts(statusOpts(home, null), { do: 'use', id: 'a-00000000' })).toMatchObject({ ok: false, why: 'unknown' })
  expect(existsSync(join(home, 'claude-accounts.json'))).toBe(false)
})
