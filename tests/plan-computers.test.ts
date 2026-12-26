// The Usage page's plan cards name the computers whose NEW work uses each plan (plan/plan-computers.ts).

import { expect, test } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { claudeAccountsNamed, claudeAccountViews, forgetAccountStatus, refreshNamedAccounts, withAccountNames } from '../src/ai-setup/claude-account-status.ts'
import { addClaudeAccount, applyAccountChange } from '../src/ai-setup/claude-accounts.ts'
import { accountName, claudeAccountNow, keepAccountName, keepAccountReading, readSince } from '../src/ai-setup/claude-account-standing.ts'
import { maskAccount } from '../src/ai-setup/accounts.ts'
import { parseClaudeAccounts } from '../src/ai-setup/validate.ts'
import { authDir } from '../src/access/index.ts'
import { formatHistory } from '../src/plan/meter.ts'
import { gatherPlanMeter } from '../src/plan/meter-run.ts'
import { type ComputerAccounts, type PlanAccount, planComputers } from '../src/plan/plan-computers.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.parse('2026-03-10T10:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()
const ONE = maskAccount('one@example.com'), TWO = maskAccount('two@example.com')
const first = new Map(['demo-host', 'demo-mac', 'demo-linux'].map(c => [c, { account: ONE, at: iso(NOW) }]))
const acc = (name: string | null, o: Partial<PlanAccount> = {}): PlanAccount => ({ first: false, signedIn: true, account: name, usage: null, ...o })
const one = acc(ONE, { first: true }), two = acc(TWO)
const all = (accounts: PlanAccount[], next = false): ComputerAccounts[] => [...first.keys()].map(computer => ({ computer, next, accounts }))
const plans = (reported: ComputerAccounts[], fixed?: { computer: string; account: string | null }[]) =>
  Object.fromEntries(planComputers({ first, reported, fixed, now: NOW }))
const everyone = ['demo-host', 'demo-mac', 'demo-linux']

test('two plans over three computers with the second account first: its plan has the work', () => {
  expect(plans(all([two, one]))).toEqual({
    [TWO]: { computers: everyone, also: [], unsure: [] },
    [ONE]: { computers: [], also: everyone, unsure: [] },
  })
})

test('the order changed back moves the computers back', () => {
  expect(plans(all([one, two]))).toEqual({
    [ONE]: { computers: everyone, also: [], unsure: [] },
    [TWO]: { computers: [], also: everyone, unsure: [] },
  })
})

test('"use the next one when one is out" passes a used-up account over', () => {
  const out = acc(TWO, { readAt: iso(NOW), usage: [{ group: '', window: '7-day', windowLabel: '7-day', pct: 100, remainingPct: 0, resetsAt: iso(NOW + 86_400_000) }] })
  expect(plans(all([out, one], true))[ONE]!.computers).toEqual(everyone)
  expect(plans(all([out, one]))[TWO]!.computers).toEqual(everyone)
})

test('an account switched off takes no new work; one signed out is not listed at all', () => {
  expect(plans(all([{ ...two, on: false }, one]))[TWO]).toEqual({ computers: [], also: everyone, unsure: [] })
  expect(plans(all([one, { ...two, signedIn: false }]))[TWO]).toBeUndefined()
})

test('a computer on an older release is listed by its first sign-in, and as not known when it uses another account', () => {
  const old = (used: 'first' | 'added'): ComputerAccounts => ({ computer: 'demo-linux', next: false, accounts: [
    { first: false, primary: used === 'added', signedIn: true, usage: null }, { first: true, primary: used === 'first', signedIn: true, usage: null }] })
  expect(plans([old('first')])[ONE]).toEqual({ computers: ['demo-linux', 'demo-host', 'demo-mac'], also: [], unsure: [] })
  expect(plans([old('added')])[ONE]).toEqual({ computers: ['demo-host', 'demo-mac'], also: [], unsure: ['demo-linux'] })
})

test('a computer not heard of for over a week is on no card', () => {
  const p = planComputers({ first: new Map([['demo-old', { account: TWO, at: iso(NOW - 8 * 86_400_000) }]]), reported: [], now: NOW })
  expect([...p]).toEqual([])
})

test('a first account that is signed out, or has no name, is not taken for who it was days ago', () => {
  const was = new Map([['demo-host', { account: ONE, at: iso(NOW - 3 * 86_400_000) }]])
  for (const a of [{ ...one, signedIn: false }, { ...one, account: null }]) {
    expect([...planComputers({ first: was, reported: [{ computer: 'demo-host', next: false, accounts: [a] }], now: NOW })]).toEqual([])
  }
})

test('a cloud computer is on the plan of its email, and on none when that is not known', () => {
  const p = plans([], [{ computer: 'cloud.main', account: TWO }, { computer: 'cloud.other', account: null }])
  expect(p[TWO]!.computers).toEqual(['cloud.main'])
  expect(JSON.stringify(p)).not.toContain('cloud.other')
})

test('an account that cannot be matched is said to be not known, never guessed', () => {
  expect(plans([{ computer: 'demo-mac', next: false, accounts: [acc(null), one] }])[ONE]).toEqual({ computers: ['demo-host', 'demo-linux'], also: [], unsure: ['demo-mac'] })
})

test('a worker reports the masked name only, and nothing else is taken for one', () => {
  const view = { id: 'first', name: 'main', first: true, primary: true, signedIn: true, plan: null, usage: null }
  expect(parseClaudeAccounts([{ ...view, account: ONE }])![0]!.account).toBe(ONE)
  expect(parseClaudeAccounts([{ ...view, account: 'one@example.com' }])![0]!.account).toBeNull()
  expect(parseClaudeAccounts([view])![0]!.account).toBeUndefined()
})

test('what a worker reports of its accounts carries the masked name, what the page shows does not', async () => {
  const home = mkdtempSync('planviews-')
  keepAccountName(home, 'first', { signedIn: true, email: 'one@example.com' }, NOW)
  const views = await claudeAccountViews({ home, env: {}, claude: () => null, now: () => NOW }, async () => ({ signedIn: 'unknown', usage: null }))()
  expect(JSON.stringify(views)).not.toContain('@')
  const sent = withAccountNames(home, views, NOW)
  expect(sent[0]!.account).toBe(ONE)
  expect(JSON.stringify(sent)).not.toContain('one@example.com')
})

const sample = (computer: string, account: string, at: number) => JSON.stringify({ at: iso(at), account, computer, fiveHourPct: 1, sevenDayPct: 10, sevenDayResetsAt: iso(NOW + 86_400_000) })
function homeWith(lines: string[]): string {
  const home = mkdtempSync('plancards-')
  mkdirSync(join(home, 'usage'), { recursive: true })
  writeFileSync(join(home, 'usage', 'plan-meter.jsonl'), lines.join('\n') + '\n')
  return home
}
const here = (accounts: PlanAccount[]) => async () => ({ next: false, accounts })
const gather = (home: string, accounts: PlanAccount[]) => gatherPlanMeter({ home, computer: 'demo-host', now: NOW, jobs: async () => [], here: here(accounts) })

test('a plan new work uses is reported with no first sign-in anywhere, and said in the text', async () => {
  const r = await gather(homeWith([sample('demo-host', ONE, NOW)]), [two, one])
  expect(r.unmetered).toEqual([{ account: TWO, computers: ['demo-host'], also: [], unsure: [] }])
  expect(r.accounts[0]).toMatchObject({ computers: [], also: ['demo-host'] })
  expect(formatHistory(r.accounts, r.unmetered)).toContain(`${TWO}  (new work: demo-host)`)
})

test('the workers and cloud accounts of this computer are read from what it keeps', async () => {
  const home = homeWith([sample('demo-host', ONE, NOW), sample('demo-mac', ONE, NOW), sample('demo-linux', TWO, NOW)])
  const auth = authDir(home)
  mkdirSync(auth, { recursive: true })
  writeFileSync(join(auth, 'cloud-accounts.json'), JSON.stringify({ accounts: [{ name: 'main', label: 'two@example.com', routines: [{ repo: 'https://github.com/demo/demo', address: 'x', token: 'y' }] }] }))
  const r = await gather(home, [one])
  expect(r.accounts.find(a => a.account === TWO)!.computers.sort()).toEqual(['cloud.main', 'demo-linux'])
  expect(JSON.stringify(r)).not.toContain('two@example.com')
})

test('this computer asks an added account who it is, and keeps only the masked name', async () => {
  const home = mkdtempSync('planname-')
  const added = addClaudeAccount(home, 'second')
  applyAccountChange(home, { do: 'use', id: added.id })
  const bin = join(home, 'claude')
  writeFileSync(bin, '#!/bin/sh\necho \'{"loggedIn":true,"email":"two@example.com"}\'\n')
  chmodSync(bin, 0o755)
  const o = { home, env: {}, claude: () => bin, now: () => NOW }
  expect(claudeAccountsNamed(home, NOW).accounts[0]!.account).toBeNull()
  await refreshNamedAccounts(o)
  const { accounts } = claudeAccountsNamed(home, NOW)
  expect(accounts[0]!.account).toBe(TWO)
  expect(JSON.stringify(accounts)).not.toContain('two@example.com')
  keepAccountName(home, added.id, { signedIn: false, email: null }, NOW)
  expect(claudeAccountsNamed(home, NOW).accounts[0]!.account).toBeNull()
})

test('a name goes when nobody confirms it, and when the sign-in has no email', () => {
  const home = mkdtempSync('planold-')
  const nameAt = (at: number) => accountName(home, 'first', at).account
  keepAccountName(home, 'first', { signedIn: true, email: 'one@example.com' }, NOW)
  keepAccountName(home, 'first', { signedIn: null, email: null }, NOW + 3_600_000)
  expect(nameAt(NOW + 3_600_000)).toBe(ONE)
  expect(nameAt(NOW + 3 * 3_600_000)).toBeUndefined()
  keepAccountName(home, 'first', { signedIn: true, email: 'one@example.com' }, NOW)
  keepAccountName(home, 'first', { signedIn: true, email: null }, NOW)
  expect(nameAt(NOW)).toBeUndefined()
})

test('the page says what a job that starts would use, and that it is not sure when an account was not read lately', () => {
  const home = mkdtempSync('planchoice-')
  const second = addClaudeAccount(home, 'second'), third = addClaudeAccount(home, 'third')
  applyAccountChange(home, { do: 'use', id: third.id })
  applyAccountChange(home, { do: 'use', id: second.id })
  applyAccountChange(home, { do: 'next', on: true })
  const room = [{ group: '', window: '7-day', windowLabel: '7-day', pct: 5, remainingPct: 95, resetsAt: iso(NOW + 86_400_000) }]
  keepAccountReading(home, second.id, { signedIn: false, usage: null }, NOW)
  for (const id of [third.id, 'first']) keepAccountReading(home, id, { signedIn: true, usage: room }, NOW)
  keepAccountName(home, third.id, { signedIn: true, email: 'two@example.com' }, NOW)
  const cards = (now: number) => {
    const r = claudeAccountsNamed(home, now)
    return planComputers({ first: new Map(), now, reported: [{ computer: 'demo-host', next: r.next, ...(r.unsure ? { unsure: r.unsure } : {}), accounts: r.accounts.map(a => ({ ...a, first: a.dir === null })) }] }).get(TWO)
  }
  expect(claudeAccountNow(home, NOW).account!.id).toBe(third.id)
  expect(cards(NOW)).toEqual({ computers: ['demo-host'], also: [], unsure: [] })
  expect(cards(NOW + 20 * 60_000)).toEqual({ computers: [], also: [], unsure: ['demo-host'] })
})

test('looking at the page is no reading of an account: a job that starts next still reads the meter itself', async () => {
  const { o, added, home } = slowClaude('0')
  await refreshNamedAccounts(o)
  expect(claudeAccountsNamed(home, NOW).accounts.find(a => a.id === added.id)!.account).toBe(TWO)
  expect(readSince(home, added.id, NOW - 60_000, NOW)).toBe(false)
})

test('those who look at once share one question, no answer is not asked again at once, and one from before a new sign-in is not kept', async () => {
  const { o, added, home, asked } = slowClaude('0.3')
  await Promise.all([1, 2, 3, 4].map(() => refreshNamedAccounts(o)))
  await refreshNamedAccounts(o)
  expect(asked()).toBe(1)
  forgetAccountStatus(home, added)
  const asking = refreshNamedAccounts(o)
  await Bun.sleep(50)
  forgetAccountStatus(home, added)
  await asking
  expect(asked()).toBe(2)
  expect(claudeAccountsNamed(home, NOW).accounts.find(a => a.id === added.id)!.account).toBeNull()
})

test('a report of a worker that is gone for over a week names nobody', () => {
  const gone = { computer: 'demo-old', next: false, accounts: [two] }
  const of = (at: number) => [...planComputers({ first: new Map(), reported: [{ ...gone, at }], now: NOW }).keys()]
  expect(of(NOW - 86_400_000)).toEqual([TWO])
  expect(of(NOW - 8 * 86_400_000)).toEqual([])
})

test('with "use the next one" on, a worker not heard of for 15 minutes is not said to use a plan', () => {
  const full = acc(ONE, { first: true, readAt: iso(NOW), usage: [{ group: '', window: '7-day', windowLabel: '7-day', pct: 100, remainingPct: 0, resetsAt: iso(NOW + 86_400_000) }] })
  const cards = (minutes: number, accounts = [full, two], next = true) => Object.fromEntries(planComputers({ first: new Map(), now: NOW + minutes * 60_000, reported: [{ computer: 'demo-mac', next, accounts, at: NOW }] }))
  expect(cards(14)[TWO]!.computers).toEqual(['demo-mac'])
  for (const name of [ONE, TWO]) expect(cards(16)[name]).toEqual({ computers: [], also: [], unsure: ['demo-mac'] })
  // With one account, or without the switch, there is nothing it could change to.
  expect(cards(16, [full])[ONE]!.computers).toEqual(['demo-mac'])
  expect(cards(16, [full, two], false)[ONE]!.computers).toEqual(['demo-mac'])
})

/** A home with an added account, and a claude that answers after `wait` seconds and counts how often it was asked. */
function slowClaude(wait: string) {
  const home = mkdtempSync('planonce-')
  const added = addClaudeAccount(home, 'second')
  const bin = join(home, 'claude'), log = join(home, 'asked')
  writeFileSync(bin, `#!/bin/sh\necho x >> '${log}'\n/bin/sleep ${wait}\necho '{"loggedIn":true,"email":"two@example.com"}'\n`)
  chmodSync(bin, 0o755)
  return { home, added, o: { home, env: {}, claude: () => bin, now: () => NOW }, asked: () => readFileSync(log, 'utf8').trim().split('\n').length }
}
