// The order of a computer's Claude accounts: on or off, and the next one used when one is out (ai-setup/account-choice.ts). Which
// account a job and a clone get as plans run out and come back, on a clock set here; the file as an older release wrote it and
// reads it; what the main computer makes of a worker's report; who sees an email. A stand-in `claude`, invented names, temp homes.

import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync } from './tmp.ts'
import { type AccountStanding, chooseAccount } from '../src/ai-setup/account-choice.ts'
import { claudeAccountRoutes } from '../src/ai-setup/app.ts'
import { ClaudeLogin } from '../src/ai-setup/claude-login.ts'
import { accountStandings, claudeAccountNow, forgetStanding, keepAccountReading, noteAccountRefused, readSince } from '../src/ai-setup/claude-account-standing.ts'
import { type AccountStatusOpts, changeClaudeAccounts, claudeAccountForWork, claudeAccountViews } from '../src/ai-setup/claude-account-status.ts'
import { addClaudeAccount, applyAccountChange, claudeAccounts, usesNextAccount } from '../src/ai-setup/claude-accounts.ts'
import { localAiSetupReader } from '../src/ai-setup/local.ts'
import { parseAccountChange, parseClaudeAccounts } from '../src/ai-setup/validate.ts'
import type { ClaudeAccountsAnswer, ClaudeAccountView } from '../src/ai-setup/view.ts'
import { accountForClone } from '../src/instances/clone-account.ts'
import type { ProviderLimitWindow } from '../src/plan/view.ts'
import { accountsStop, accountState, moved } from '../src/ui/claude-account-words.ts'
import { accountSignals, creditOf, workerAccountNow } from '../src/workers/placement-signals.ts'
import { pickPlacement, type PlacementCandidate } from '../src/workers/placement.ts'
import { runClaudeAccounts } from '../src/workers/worker-claude-cli.ts'
import { commandProof, describeCommand, parseCommandSpec, parseWorkerInfo } from '../src/workers/worker-commands.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, RunDeps, WorkerJobPayload } from '../src/workers/worker-types.ts'

const homes: string[] = []
const temp = () => { const d = realpathSync(mkdtempSync('claude-order-')); homes.push(d); return d }
afterAll(() => { for (const d of homes) rmSync(d, { recursive: true, force: true }) })
afterEach(() => { process.env.SEEYOURAI_TEST_SANDBOX = '1' })

const T = Date.parse('2030-01-01T12:00:00Z')
const MIN = 60_000, HOUR = 60 * MIN
const iso = (t: number) => new Date(t).toISOString()
const window = (windowLabel: string, pct: number, resets: number | null, group = ''): ProviderLimitWindow => ({ group, window: windowLabel, windowLabel, pct, remainingPct: 100 - pct, resetsAt: resets === null ? null : iso(resets) })
const used = (pct: number, resets = T + 3 * HOUR) => [window('5-hour', pct, resets), window('7-day', 20, T + 90 * HOUR)]

const main: AccountStanding = { id: 'first', name: 'main', on: true, signedIn: true, usage: used(10), readAt: iso(T) }
const second: AccountStanding = { ...main, id: 'a-00000002', name: 'second' }
const third: AccountStanding = { ...main, id: 'a-00000003', name: 'third' }
const out = (a: AccountStanding, resets: number) => ({ ...a, usage: used(100, resets) })
const pick = (list: AccountStanding[], now = T, next = true) => { const c = chooseAccount(list, { next, now }); return c.account && `${c.account.name}${c.out ? ` (${c.out})` : ''}` }

describe('which account new work uses now', () => {
  test('the first is out: the second; the first is back: the first again', () => {
    const list = [out(main, T + HOUR), second]
    expect(pick(list)).toBe('second')
    expect(chooseAccount(list, { next: true, now: T }).passed).toEqual([{ name: 'main', why: expect.stringContaining('limit reached, back Jan 1 ') as never }])
    expect(pick(list.map(a => ({ ...a, readAt: iso(T + HOUR) })), T + HOUR + 1)).toBe('main')
  })
  test('without the switch it is the first that is on, whatever its meter says', () => {
    expect(pick([out(main, T + HOUR), second], T, false)).toBe('main')
    expect(pick([{ ...main, on: false }, { ...second, signedIn: false }], T, false)).toBe('second')
  })
  test('all out: the one that is back first, and it is named', () => {
    expect(pick([out(main, T + 5 * HOUR), out(second, T + 2 * HOUR), out(third, T + 9 * HOUR)])).toMatch(/^second \(every Claude account that is on is out; second is back first, Jan 1 \d\d:00\)$/)
    // One that names no time comes last; when none does, no name is made up.
    const never = (a: AccountStanding) => ({ ...a, usage: [window('7-day', 100, null)] })
    expect(pick([never(main), out(second, T + 9 * HOUR)])).toStartWith('second (')
    expect(pick([never(main), never(second)])).toBe('main (every Claude account that is on is out)')
    expect(pick([out(main, T + 5 * HOUR), { ...second, on: false }])).toStartWith('main (limit reached, back ')
  })
  test('not known is never out: no reading, an old one, an unknown sign-in', () => {
    expect(pick([{ ...main, usage: null, readAt: null }, second])).toBe('main')
    expect(pick([{ ...out(main, T + 90 * HOUR), readAt: iso(T - 16 * MIN) }, second])).toBe('main')
    expect(pick([{ ...main, signedIn: null, usage: null }, second])).toBe('main')
    // A model's own window does not stop the account: what placement counts today.
    expect(pick([{ ...main, usage: [...used(10), window('7-day', 100, T + HOUR, 'Opus')] }, second])).toBe('main')
  })
  test('signed out and switched off ones are passed over', () => {
    expect(pick([{ ...main, signedIn: false }, second])).toBe('second')
    expect(pick([{ ...main, on: false }, out(second, T + HOUR), third])).toBe('third')
    // Off and with room is not used even when every other one is out.
    expect(pick([{ ...main, on: false }, out(second, T + HOUR)])).toStartWith('second (')
    expect(pick([{ ...main, on: false }, { ...second, on: false }])).toBeNull()
    expect(pick([{ ...main, on: false }], T, false)).toBeNull()
  })
  test('refused by Claude itself: until its reset, though the meter shows room', () => {
    const refused = { ...main, refused: { at: T, until: T + 4 * HOUR } }
    expect(pick([refused, second], T + HOUR)).toBe('second')
    expect(pick([{ ...refused, readAt: iso(T + 4 * HOUR) }, second], T + 4 * HOUR)).toBe('main')
  })
  test('refused with no time: until a reading made well after shows room everywhere, or five hours', () => {
    const refused = (at: number, usage = used(10, T + 90 * HOUR)) => ({ ...main, usage, readAt: iso(at), refused: { at: T } })
    expect(pick([refused(T + 5 * MIN), second], T + 6 * MIN)).toBe('second')
    expect(pick([refused(T + 20 * MIN, [...used(10), window('7-day', 100, T + 90 * HOUR, 'Opus')]), second], T + 21 * MIN)).toBe('second')
    expect(pick([refused(T + 20 * MIN), second], T + 21 * MIN)).toBe('main')
    expect(pick([{ ...main, usage: null, refused: { at: T } }, second], T + 5 * HOUR - 1)).toBe('second')
    expect(pick([{ ...main, usage: null, refused: { at: T } }, second], T + 5 * HOUR)).toBe('main')
  })
  test('a sign-in that was refused: passed over until a meter answers again; said to be signed in is not enough', () => {
    const refused = { ...main, refused: { at: T, signIn: true as const } }
    expect(pick([{ ...refused, usage: null, readAt: null }, second], T + 48 * HOUR)).toBe('second')
    expect(pick([{ ...refused, readAt: iso(T + 20 * MIN) }, second], T + 21 * MIN)).toBe('main')
  })
})

/** A home with a second and a third account, and the switch as asked. */
function home3(next = true) {
  const home = temp()
  const b = addClaudeAccount(home, 'second'), c = addClaudeAccount(home, 'third')
  if (next) applyAccountChange(home, { do: 'next', on: true })
  const room = (id: string, pct: number, at = T) => keepAccountReading(home, id, { signedIn: true, usage: used(pct) }, at)
  return { home, b, c, room }
}
const raw = (home: string) => JSON.parse(readFileSync(join(home, 'claude-accounts.json'), 'utf8'))
const listFile = (home: string, v: object | string) => writeFileSync(join(home, 'claude-accounts.json'), typeof v === 'string' ? v : JSON.stringify(v))
const names = (home: string) => claudeAccounts(home).map(a => `${a.name}${a.on ? '' : ' off'}${a.primary ? ' *' : ''}`)

/** What a release from before there was an order makes of the file. */
function olderRelease(home: string): string {
  const { v, first, primary, added } = raw(home) as { v: number; first: string; primary: string; added: { id: string; name: string }[] }
  if (v !== 1 || typeof first !== 'string' || (primary !== 'first' && !added.some(a => a.id === primary))) throw new Error('damaged')
  return primary === 'first' ? first : added.find(a => a.id === primary)!.name
}

describe('the list on disk', () => {
  test('one from an older release keeps its meaning: the one used first is first, all on, nothing switches', () => {
    const home = temp()
    const added = [{ id: 'a-00000002', name: 'second' }, { id: 'a-00000003', name: 'third' }]
    listFile(home, { v: 1, first: 'main', primary: 'a-00000003', added })
    const before = readFileSync(join(home, 'claude-accounts.json'), 'utf8')
    expect(names(home)).toEqual(['third *', 'main', 'second'])
    expect(usesNextAccount(home)).toBe(false)
    expect(readFileSync(join(home, 'claude-accounts.json'), 'utf8')).toBe(before)
  })
  test('an older release reads the new one: the first that is on, never one that is off; with all off it starts nothing', () => {
    const { home, b, c } = home3()
    expect(olderRelease(home)).toBe('main')
    applyAccountChange(home, { do: 'off', id: 'first' })
    expect(olderRelease(home)).toBe('second')
    applyAccountChange(home, { do: 'order', ids: [c.id, 'first', b.id] })
    expect(olderRelease(home)).toBe('third')
    applyAccountChange(home, { do: 'off', id: b.id })
    applyAccountChange(home, { do: 'off', id: c.id })
    expect(() => olderRelease(home)).toThrow('damaged')
    expect(names(home)).toEqual(['third off', 'main off', 'second off'])
    applyAccountChange(home, { do: 'on', id: b.id })
    expect(olderRelease(home)).toBe('second')
  })
  test('a damaged one is an error, never quietly some account; an entry of a later release is passed over', () => {
    const { home, b, c } = home3()
    const good = raw(home)
    for (const bad of ['{', { ...good, order: ['first'] }, { ...good, order: ['first', 'first', b.id, c.id] }, { ...good, order: 'first' }, { ...good, off: [1] }, { ...good, next: 'yes' }, { ...good, primary: b.id }, { ...good, primary: 'none' }]) {
      listFile(home, bad)
      expect(() => claudeAccountNow(home, T)).toThrow('damaged')
    }
    listFile(home, { ...good, order: ['k-00000001', ...good.order] })
    expect(names(home)).toEqual(['main *', 'second', 'third'])
  })
  test('no name is needed, and any can be changed; ids stay', () => {
    const home = temp()
    expect([addClaudeAccount(home).name, addClaudeAccount(home).name]).toEqual(['account-2', 'account-3'])
    const ids = claudeAccounts(home).map(a => a.id)
    applyAccountChange(home, { do: 'name', id: 'first', name: ' own ' })
    applyAccountChange(home, { do: 'name', id: ids[1]!, name: 'Account-2' })
    expect(names(home)).toEqual(['own *', 'Account-2', 'account-3'])
    expect(claudeAccounts(home).map(a => a.id)).toEqual(ids)
    expect(() => applyAccountChange(home, { do: 'name', id: ids[1]!, name: 'OWN' })).toThrow('already an account')
    expect(() => applyAccountChange(home, { do: 'name', id: ids[1]!, name: 'person@example.com' })).toThrow('short name')
    expect(addClaudeAccount(home).name).toBe('account-4')
  })
  test('use puts it first and on; an order that is not of these accounts changes nothing', () => {
    const { home, b, c } = home3()
    applyAccountChange(home, { do: 'off', id: c.id })
    applyAccountChange(home, { do: 'use', id: c.id })
    expect(names(home)).toEqual(['third *', 'main', 'second'])
    for (const ids of [['first', b.id], ['first', b.id, b.id], ['first', b.id, 'a-ffffffff']]) expect(() => applyAccountChange(home, { do: 'order', ids })).toThrow('has changed')
    expect(names(home)).toEqual(['third *', 'main', 'second'])
  })
})

/** A `claude` signed in as <folder>/email, whose meter is <folder>/usage.json; with `hang` it never answers. */
function standIn(dir: string): string {
  const p = join(dir, 'claude')
  writeFileSync(p, `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path')
const cfg = process.env.CLAUDE_CONFIG_DIR ?? ${JSON.stringify(dir)}
fs.appendFileSync(${JSON.stringify(join(dir, 'seen'))}, cfg + '\\n')
const read = f => { try { return fs.readFileSync(path.join(cfg, f), 'utf8') } catch { return null } }
if (read('hang') !== null) setInterval(() => {}, 1000)
else if (process.argv[2] === 'auth') console.log(JSON.stringify(read('email') ? { loggedIn: true, email: read('email'), subscriptionType: 'max' } : { loggedIn: false }))
else process.stdin.on('data', d => { for (const l of String(d).trim().split('\\n')) { const r = JSON.parse(l); console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: JSON.parse(read('usage.json') ?? '{}') } })) } })
`, { mode: 0o755 })
  return p
}
const meter = (five: number, resets = T + 3 * HOUR) => JSON.stringify({ subscription_type: 'max', rate_limits_available: true, rate_limits: { five_hour: { utilization: five, resets_at: iso(resets) }, seven_day: { utilization: 20, resets_at: iso(T + 90 * HOUR) } } })

/** Accounts that can be asked: the first is off, so nothing asks for this machine's own sign-in. */
function asked() {
  const h = home3()
  const clock = { t: T }
  const claude = standIn(h.home)
  applyAccountChange(h.home, { do: 'off', id: 'first' })
  for (const [a, five] of [[h.b, 100], [h.c, 5]] as const) { writeFileSync(join(a.dir!, 'email'), `${a.name}@example.com`); writeFileSync(join(a.dir!, 'usage.json'), meter(five)) }
  const o: AccountStatusOpts = { home: h.home, userHome: h.home, env: { PATH: '/usr/bin:/bin', HOME: h.home }, claude: () => claude, now: () => clock.t }
  return { ...h, clock, o, claude, starts: () => { try { return readFileSync(join(h.home, 'seen'), 'utf8').trim().split('\n').length } catch { return 0 } } }
}

describe('what is asked before work starts', () => {
  test('each account that is on, once, and again after five minutes; what is kept names nobody', async () => {
    const h = asked()
    delete process.env.SEEYOURAI_TEST_SANDBOX
    expect((await claudeAccountForWork(h.o)).account?.name).toBe('third')
    const n = h.starts()
    expect((await claudeAccountForWork(h.o)).account?.name).toBe('third')
    expect(h.starts()).toBe(n)
    for (const f of readdirSync(join(h.home, 'cache'))) expect(readFileSync(join(h.home, 'cache', f), 'utf8')).not.toContain('example.com')
    // The second has room again: new work goes back to it.
    writeFileSync(join(h.b.dir!, 'usage.json'), meter(1))
    h.clock.t += 6 * MIN
    expect((await claudeAccountForWork(h.o)).account?.name).toBe('second')
  })
  test('one that never answers holds nothing up and counts, in its place', async () => {
    const h = asked()
    writeFileSync(join(h.b.dir!, 'hang'), '')
    delete process.env.SEEYOURAI_TEST_SANDBOX
    const at = performance.now()
    expect((await claudeAccountForWork({ ...h.o, waitMs: 400 })).account?.name).toBe('second')
    expect(performance.now() - at).toBeLessThan(5000)
  })
  test('without the switch nothing is asked', async () => {
    const h = asked()
    applyAccountChange(h.home, { do: 'next', on: false })
    delete process.env.SEEYOURAI_TEST_SANDBOX
    expect((await claudeAccountForWork(h.o)).account?.name).toBe('second')
    expect(h.starts()).toBe(0)
  })
  test('a reading that fails leaves the last one, with its time; a new sign-in forgets all of it', () => {
    const { home, b, room } = home3()
    const of = () => accountStandings(home, T + 4 * MIN).find(a => a.id === b.id)!
    room(b.id, 100)
    keepAccountReading(home, b.id, { signedIn: null, usage: null }, T + 4 * MIN)
    expect(of()).toMatchObject({ signedIn: true, readAt: iso(T), usage: [{ pct: 100 }, { pct: 20 }] })
    noteAccountRefused(home, b.id, { at: T })
    forgetStanding(home, b.id)
    expect(of()).toMatchObject({ signedIn: null, usage: null })
    expect(of()).not.toHaveProperty('refused')
  })
  test('a time from later than now counts for nothing, and no refusal lasts longer than a week', () => {
    const { home, b, room } = home3()
    const now = () => claudeAccountNow(home, T).account?.name
    const year = 365 * 24 * HOUR
    noteAccountRefused(home, 'first', { at: T + year })
    expect(now()).toBe('main')
    room('first', 100, T + year)
    expect(accountStandings(home, T)[0]).toMatchObject({ signedIn: null, usage: null, readAt: null })
    expect(readSince(home, 'first', T - MIN, T)).toBe(false)
    expect(now()).toBe('main')
    noteAccountRefused(home, 'first', { at: T, until: T + year })
    expect(now()).toBe('second')
    expect(claudeAccountNow(home, T + 7 * 24 * HOUR + 1).account?.name).toBe('main')
    // A reading made after the clock was put right replaces it.
    room(b.id, 100, T + year); room(b.id, 3, T)
    expect(accountStandings(home, T).find(a => a.id === b.id)).toMatchObject({ signedIn: true, readAt: iso(T), usage: [{ pct: 3 }, { pct: 20 }] })
  })
  test('the AI setup of this computer is of the account used now, and says "not signed in" when every one is off', async () => {
    const h = asked()
    delete process.env.SEEYOURAI_TEST_SANDBOX
    const read = () => localAiSetupReader({ home: h.home, env: h.o.env, userHome: h.home, now: h.o.now, binary: id => (id === 'claude-code' ? h.claude : null) })().then(s => s.tools.find(t => t.id === 'claude-code')!.signedIn)
    expect(await read()).toMatchObject({ account: 'third@example.com' })
    for (const a of [h.b, h.c]) applyAccountChange(h.home, { do: 'off', id: a.id })
    expect(await read()).toBeNull()
  })
})

// --- jobs and clones

/** Runs a job whose `claude` ends as `ends` says. */
async function job(home: string, id: string, ends: 'done' | 'limit' | 'one-model' | 'sign-in' = 'done', now = T) {
  const bin = join(home, `claude-${id}`)
  const last = ends === 'done' ? { type: 'result', subtype: 'success', is_error: false, result: 'Done.' } : { type: 'result', subtype: 'success', is_error: true, result: 'stopped' }
  const turn = ends === 'done' ? [] : ends !== 'sign-in'
    ? [{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: (now + 4 * HOUR) / 1000, rateLimitType: ends === 'limit' ? 'seven_day' : 'seven_day_opus' } }, { type: 'assistant', error: 'rate_limit', message: { content: [] } }]
    : [{ type: 'assistant', error: 'authentication_failed', message: { content: [] } }]
  const lines = [{ type: 'system', subtype: 'init', mcp_servers: [], plugins: [], tools: ['Bash'], skills: [], slash_commands: [], agents: [], sandbox_enabled: true, permissionMode: 'dontAsk', apiKeySource: 'none', claude_code_version: '2.1.340' }, ...turn, last]
  writeFileSync(bin, `#!${process.execPath}\nfor (const l of ${JSON.stringify(lines)}) console.log(JSON.stringify(l))\nprocess.exit(${ends === 'done' ? 0 : 1})\n`, { mode: 0o755 })
  const ended: Parameters<JobLink['finish']>[0][] = [], steps: string[] = []
  const link: JobLink = { report: async b => { for (const e of b.events) if (e.type === 'progress') steps.push(e.text); return { cancel: false } }, finish: async b => { ended.push(b) } }
  const deps: RunDeps = { home, userHome: home, now: () => now, env: { PATH: '/usr/bin:/bin', HOME: home, USER: 'demo' }, botDirs: [], bins: { claude: bin }, tailnet: {} as never, toolServer: null, setupBeat: () => () => {}, jobSandbox: async () => ({ ok: true }), authKind: async () => 'plan' }
  await runJob({ id, prompt: 'x', timeoutSec: 30, jobKey: 'fake' } as WorkerJobPayload, link, deps, () => {})
  return { end: ended[0]!, step: steps.find(s => s.startsWith('Claude account')) }
}

describe('a job on this computer', () => {
  test('goes on to the next account when the first is out, and says why; two that start together get the same one', async () => {
    const { home, b, room } = home3()
    room('first', 100); room(b.id, 5)
    const [x, y] = await Promise.all([job(home, 'j-order0001'), job(home, 'j-order0002')])
    for (const r of [x, y]) expect(r.end).toMatchObject({ status: 'done', claudeAccount: 'second', claudeAccountId: b.id })
    expect(x.step).toMatch(/^Claude account: second \(main: limit reached, back Jan 1 \d\d:00\)$/)
    // Without the switch, as before: the first one.
    applyAccountChange(home, { do: 'next', on: false })
    expect((await job(home, 'j-order0003')).end).toMatchObject({ claudeAccount: 'main' })
  })
  test('one stopped by its plan: the next job takes the next account, until the reset', async () => {
    const { home, c } = home3()
    expect((await job(home, 'j-order0011', 'limit')).end).toMatchObject({ status: 'failed', claudeAccount: 'main', claudeAccountId: 'first', planLimit: { resetsAt: T + 4 * HOUR } })
    expect((await job(home, 'j-order0012', 'sign-in', T + MIN)).end).toMatchObject({ claudeAccount: 'second', signInRefused: true })
    expect((await job(home, 'j-order0013', 'done', T + HOUR)).end).toMatchObject({ claudeAccountId: c.id })
    expect((await job(home, 'j-order0014', 'done', T + 4 * HOUR + 1)).end).toMatchObject({ claudeAccount: 'main' })
  })
  test('the week of one model used up does not take the account out: the others may have room', async () => {
    const { home } = home3()
    expect((await job(home, 'j-order0015', 'one-model')).end).toMatchObject({ status: 'failed', claudeAccount: 'main', planLimit: { resetsAt: T + 4 * HOUR } })
    expect((await job(home, 'j-order0016', 'done', T + MIN)).end).toMatchObject({ claudeAccount: 'main' })
  })
  test('the last one switched off: no job starts, and it says so', async () => {
    const { home, b, c } = home3()
    for (const id of ['first', b.id, c.id]) applyAccountChange(home, { do: 'off', id })
    const { end } = await job(home, 'j-order0021')
    expect(end).toMatchObject({ status: 'failed', result: 'every Claude account on this computer is switched off. The job did not start.' })
  })
})

describe('a clone on this computer', () => {
  const FORK = '0f0e0d0c-0000-4000-8000-000000000001'
  const start = (home: string, o: object = {}) => accountForClone({ home, env: { HOME: home, PATH: '/usr/bin:/bin' }, declared: {}, agentDir: home, now: () => T, claude: () => null, ...o })
  test('a new one takes the account used now; started again after the order changed, it stays with its conversation, also when that account is off or out', async () => {
    const { home, b, room } = home3()
    room('first', 100); room(b.id, 5)
    expect((await start(home))?.account.name).toBe('second')
    applyAccountChange(home, { do: 'use', id: 'first' })
    applyAccountChange(home, { do: 'off', id: b.id })
    room(b.id, 100)
    expect((await start(home, { forkSession: FORK, accountId: b.id }))?.account.name).toBe('second')
    expect((await start(home))?.account.name).toBe('third')
  })
  test('every account off: no new one, but one with its own token does start', async () => {
    const home = temp()
    applyAccountChange(home, { do: 'off', id: 'first' })
    await expect(start(home)).rejects.toThrow('no new clone starts on this computer: every Claude account is switched off')
    expect(await start(home, { declared: { CLAUDE_CODE_OAUTH_TOKEN: 'fake-own' } })).toBeNull()
    expect((await start(home, { forkSession: FORK }))?.account.name).toBe('main')
  })
})

// --- the main computer and its workers

const view = (a: AccountStanding, primary = false): ClaudeAccountView => ({ id: a.id, name: a.name, first: a.id === 'first', primary, on: a.on, signedIn: a.signedIn, plan: 'Max', usage: a.usage as ProviderLimitWindow[], readAt: a.readAt, ...(a.refused ? { refused: a.refused } : {}) })
const setupOf = (usage: ProviderLimitWindow[] | null) => ({ computer: 'demo-linux', readAt: iso(T), tools: ['claude-code', 'codex', 'antigravity', 'ollama', 'grok'].map(id => ({ id, installed: id === 'claude-code' ? { version: '1.0.0' } : null, signedIn: 'unknown', usage: id === 'claude-code' ? usage : null, models: [] })) }) as never
const INFO = { version: '2026.12.1', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4, memory: { totalBytes: 8e9, freeBytes: 4e9 }, disk: null, harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 60, collectedAt: T }

describe('what the main computer makes of a worker\'s report', () => {
  const candidate = (accounts: ClaudeAccountView[], next: boolean | undefined, usage: ProviderLimitWindow[] | null): PlacementCandidate => {
    const { credit, ...claude } = accountSignals(workerAccountNow({ claudeAccounts: accounts, ...(next === undefined ? {} : { claudeNext: next }) }, T), creditOf(setupOf(usage), T))
    return { computer: 'demo-linux', available: true, harnesses: ['claude'], busy: 0, outOfCredit: credit, ...claude }
  }
  const go = (c: PlacementCandidate, req: object = { harness: 'claude' }) => { const p = pickPlacement(req, [c]); return p.ok ? 'goes there' : p.error }
  test('out only when every account that is on is, and the words name the one back first', () => {
    expect(go(candidate([view(out(main, T + HOUR)), view(second, true)], true, used(5)))).toBe('goes there')
    const all = candidate([view(out(main, T + 5 * HOUR)), view(out(second, T + HOUR), true)], true, used(100))
    for (const req of [{ harness: 'claude' }, { tier: 'workhorse' }]) expect(go(all, req)).toContain('every Claude account that is on is out; second is back first')
    // Refused by Claude, with room on the meter: still out.
    expect(go(candidate([view({ ...main, refused: { at: T, until: T + HOUR } }, true)], true, used(5)))).toContain('limit reached, back')
  })
  test('every account off: no Claude job, in plain words; a job on the API key does not need one', () => {
    const c = candidate([view({ ...main, on: false })], false, null)
    for (const req of [{ harness: 'claude' }, { tier: 'workhorse' }, { model: 'opus' }]) expect(go(c, req)).toContain('every Claude account is switched off')
    const other: PlacementCandidate = { computer: 'demo-mac', available: true, harnesses: ['claude'], busy: 3 }
    expect(pickPlacement({ harness: 'claude' }, [c, other])).toMatchObject({ ok: true, computer: 'demo-mac' })
  })
  test('without the switch, and from an older worker, the meter of its AI setup counts as before', () => {
    const { on: _on, readAt: _r, ...older } = view(out(main, T + HOUR), true)
    expect(workerAccountNow({ claudeAccounts: [older] }, T)).toBeNull()
    for (const next of [false, undefined]) {
      expect(go(candidate([next === undefined ? older : view(out(main, T + HOUR), true), view(second)], next, used(100)))).toContain('no credit left')
    }
  })
  test('the report: the order, what is off and the switch arrive; an email does not', () => {
    const sent = [view({ ...main, refused: { at: T, until: T + HOUR } }), view(second, true)]
    const got = parseWorkerInfo({ ...INFO, claudeNext: true, claudeAccounts: sent.map(a => ({ ...a, email: 'person@example.com' })) })!
    expect(got.claudeAccounts).toEqual(sent)
    expect(got.claudeNext).toBe(true)
    // Every account off: none is used, which an older main computer takes for no list at all.
    expect(parseClaudeAccounts([view({ ...main, on: false })])).toHaveLength(1)
    expect(parseClaudeAccounts([view(main)])).toBeNull()
    expect(parseClaudeAccounts([{ ...view(main, true), refused: { at: 'x' } }])).toBeNull()
  })
  test('a change sent to a worker is checked and signed whole', () => {
    const change = { do: 'order', ids: ['first', 'a-00000002'] } as const
    expect(parseCommandSpec({ kind: 'claude-accounts', change: { ...change, more: 1 } })).toEqual({ kind: 'claude-accounts', change: { do: 'order', ids: [...change.ids] } })
    for (const bad of [undefined, {}, { do: 'use' }, { do: 'use', id: '../x' }, { do: 'order', ids: [] }, { do: 'order', ids: ['x'] }, { do: 'next', on: 'yes' }, { do: 'name', id: 'first' }, { do: 'remove', id: 'first' }]) {
      expect(parseAccountChange(bad)).toBeNull()
      expect(parseCommandSpec({ kind: 'claude-accounts', change: bad })).toBeNull()
    }
    const proof = (c: object) => commandProof('e', 'n', { id: 'c-0000000000', kind: 'claude-accounts', change: c as never }, 'd')
    expect(proof({ do: 'on', id: 'first' })).not.toBe(proof({ do: 'off', id: 'first' }))
    expect(describeCommand({ kind: 'claude-accounts', change: { do: 'name', id: 'first', name: 'own' } })).toBe('claude-accounts name first')
  })
})

// --- who sees and changes what

const OWNER = { access: 'full', via: 'session', scope: 'owner', signIn: true }
describe('the owner\'s page', () => {
  test('the email of each account is for the owner\'s own signed-in session, and in nothing else', async () => {
    const h = asked()
    delete process.env.SEEYOURAI_TEST_SANDBOX
    const logged: string[] = []
    const routes = claudeAccountRoutes({ home: h.home, users: async () => ({}), status: h.o, log: l => { logged.push(l) } })
    const call = async (ctx: object, path = '', data?: object) => {
      const req = new Request(`http://127.0.0.1:4300/api/claude-accounts${path}`, { method: data ? 'POST' : 'GET', ...(data ? { body: JSON.stringify(data) } : {}) })
      const r = (await routes(req, new URL(req.url), ctx as never, {}))!
      return { status: r.status, body: await r.json() as ClaudeAccountsAnswer, cache: r.headers.get('cache-control') }
    }
    const mine = await call(OWNER)
    expect(mine.body.emails).toEqual({ [h.b.id]: 'second@example.com', [h.c.id]: 'third@example.com' })
    expect(mine.cache).toContain('no-store')
    expect(JSON.stringify(mine.body.accounts)).not.toContain('@')
    for (const ctx of [{ access: 'full', via: 'loopback', signIn: true }, { access: 'full', via: 'perimeter', signIn: false }, { ...OWNER, signIn: false }, { ...OWNER, scope: 'full' }, { ...OWNER, scope: 'member' }, { access: 'host', via: 'host', signIn: true }, { access: 'worker', via: 'worker', signIn: true }, {}]) {
      const r = await call(ctx)
      expect(JSON.stringify(r.body)).not.toContain('@')
      const before = raw(h.home)
      expect((await call(ctx, '/change', { do: 'on', id: 'first' })).status).toBe(403)
      expect(raw(h.home)).toEqual(before)
    }
    const views = claudeAccountViews(h.o)
    expect(JSON.stringify(await views())).not.toContain('@')
    expect((await call(OWNER, '/change', { do: 'name', id: h.b.id, name: 'private words' })).status).toBe(200)
    expect((await call(OWNER, '/change', { do: 'order', ids: ['first'] })).status).toBe(409)
    expect((await call(OWNER, '/change', { do: 'nothing' })).status).toBe(400)
    expect(logged.join('\n')).toBe(`daemon: CLAUDE ACCOUNTS changed by the owner: ${h.b.id} renamed`)
  })
  test('switching off the one in use is refused while the one that follows is signed out, unless the next one may be used', async () => {
    const h = asked()
    rmSync(join(h.c.dir!, 'email'))
    applyAccountChange(h.home, { do: 'next', on: false })
    applyAccountChange(h.home, { do: 'order', ids: [h.b.id, h.c.id, 'first'] })
    applyAccountChange(h.home, { do: 'off', id: 'first' })
    delete process.env.SEEYOURAI_TEST_SANDBOX
    expect(await changeClaudeAccounts(h.o, { do: 'off', id: h.b.id })).toEqual({ ok: false, why: 'signed-out', error: 'third would be used then, and it is not signed in: sign it in, or switch it off first' })
    // One that is not in use can always go, and so can the last one.
    expect(await changeClaudeAccounts(h.o, { do: 'off', id: h.c.id })).toEqual({ ok: true })
    expect(await changeClaudeAccounts(h.o, { do: 'off', id: h.b.id })).toEqual({ ok: true })
    expect(claudeAccounts(h.home).some(a => a.on)).toBe(false)
  })
  test('with "next" off, neither switching an earlier one on nor switching "next" off moves new work to a signed-out account', async () => {
    const h = asked()
    rmSync(join(h.c.dir!, 'email'))
    applyAccountChange(h.home, { do: 'order', ids: [h.c.id, h.b.id, 'first'] })
    applyAccountChange(h.home, { do: 'next', on: true })
    delete process.env.SEEYOURAI_TEST_SANDBOX
    expect(await changeClaudeAccounts(h.o, { do: 'next', on: false })).toEqual({ ok: false, why: 'signed-out', error: 'third would be used then, and it is not signed in: sign it in, or switch it off first' })
    expect(await changeClaudeAccounts(h.o, { do: 'off', id: h.c.id })).toEqual({ ok: true })
    expect(await changeClaudeAccounts(h.o, { do: 'next', on: false })).toEqual({ ok: true })
    expect(await changeClaudeAccounts(h.o, { do: 'on', id: h.c.id })).toMatchObject({ ok: false, why: 'signed-out' })
    // Later in the order it is not used, so it may be on; a name never matters.
    await changeClaudeAccounts(h.o, { do: 'order', ids: [h.b.id, h.c.id, 'first'] })
    expect(await changeClaudeAccounts(h.o, { do: 'on', id: h.c.id })).toEqual({ ok: true })
    expect(await changeClaudeAccounts(h.o, { do: 'name', id: h.c.id, name: 'later' })).toEqual({ ok: true })
  })
  test('an account Claude Code says is signed out is not put first, unless the next one may be used', async () => {
    const h = asked()
    rmSync(join(h.c.dir!, 'email'))
    applyAccountChange(h.home, { do: 'next', on: false })
    delete process.env.SEEYOURAI_TEST_SANDBOX
    const order = { do: 'order', ids: [h.c.id, h.b.id, 'first'] } as const
    expect(await changeClaudeAccounts(h.o, { ...order, ids: [...order.ids] })).toMatchObject({ ok: false, why: 'signed-out' })
    await changeClaudeAccounts(h.o, { do: 'next', on: true })
    expect(await changeClaudeAccounts(h.o, { ...order, ids: [...order.ids] })).toEqual({ ok: true })
    expect((await claudeAccountForWork(h.o)).account?.name).toBe('second')
  })
  test('at the terminal: on, off, next, and an account with no name', async () => {
    const home = temp()
    const routes = claudeAccountRoutes({ home, users: async () => ({}), status: { home, env: {}, claude: () => null, now: () => T }, log: () => {},
      login: configDir => new ClaudeLogin({ configDir, which: () => null, path: async () => '/nowhere' }) })
    const run = async (...args: string[]) => {
      let text = ''
      const code = await runClaudeAccounts(args, { write: s => { text += s }, ask: async () => '', pause: async () => {}, owner: act => act(async (path, data) => {
        const req = new Request(`http://127.0.0.1:4300${path}`, { method: data ? 'POST' : 'GET', ...(data ? { body: JSON.stringify(data) } : {}) })
        return (await routes(req, new URL(req.url), OWNER as never, {}))!
      }, async () => ({ ok: true })) })
      return { code, text }
    }
    await run('add')
    expect(claudeAccounts(home)[1]!.name).toBe('account-2')
    expect((await run('next', 'on')).text).toContain('Use the next one when one is out: on')
    expect((await run('off', 'main')).text).toContain('main: off, ')
    expect((await run('off', 'account-2')).text).toContain('Every account is off: no Claude jobs')
    expect((await run('use', 'account-2')).text).toMatch(/in order:\n {2}\* account-2: .*\n {4}main: off/)
    expect((await run('next', 'maybe')).code).toBe(1)
  })
})

describe('the card', () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  test('in words', () => {
    expect(accountState(view({ ...main, readAt: iso(T - 4 * MIN) }), T)).toEqual({ text: 'signed in', tone: 'ok', detail: 'Max plan · read 4m ago' })
    expect(accountState(view({ ...main, refused: { at: T, signIn: true } }), T + MIN).text).toBe('Its sign-in was refused')
    expect(accountsStop([view(main, true)], true, T)).toBeNull()
    expect(accountsStop([view({ ...main, on: false })], true, T)).toBe('Every Claude account is switched off: this computer takes no Claude jobs and starts no new clones.')
    expect(accountsStop([view(out(main, T + HOUR)), view(out(second, T + 2 * HOUR))], true, T)).toContain('main is back first')
    expect(moved([main, second, third], third.id, -1)).toEqual({ do: 'order', ids: ['first', third.id, second.id] })
    expect([moved([main, second], 'first', -1), moved([main, second], second.id, 1)]).toEqual([null, null])
  })
  test('the owner gets switches, buttons with names and emails; anyone else only looks', async () => {
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { Accounts } = await ui('components/ClaudeAccounts.tsx') as { Accounts: (p: object) => never }
    const html = (p: object) => renderToStaticMarkup(createElement(Accounts as never, { accounts: [view(main, true), view(second)], next: false, ...p }))
    const mine = html({ change: async () => {}, emails: { first: 'person@example.com' } })
    for (const has of ['1. main', '2. second', 'used now', 'person@example.com', 'aria-label="Use second"', 'aria-label="Move second up"', 'aria-label="Rename main"', 'aria-label="Use the next one when one is out"', 'always-on agents stay on main']) expect(mine).toContain(has)
    const other = html({})
    for (const not of ['Move second', 'Rename', '@']) expect(other).not.toContain(not)
    expect(other.match(/role="switch"[^>]*disabled/g)?.length).toBe(3)
    // An older worker has no order to show.
    expect(html({ next: undefined, accounts: [view(main, true), view(second)].map(({ on: _o, ...a }) => a) })).not.toContain('role="switch"')
  })
})
