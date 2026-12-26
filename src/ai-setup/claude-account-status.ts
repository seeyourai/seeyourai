// Is a Claude account signed in, on which plan, and what is left of it: asked of Claude Code for that account's folder alone.

import { planLeft, type PlanLimits } from '../plan/index.ts'
import type { ProviderLimitWindow } from '../plan/view.ts'
import { scrubUsageEnv } from '../harness/index.ts'
import { claudeAccountMeter, keepAccountMeter } from './claude-account-meter.ts'
import type { AccountChoice } from './account-choice.ts'
import { accountName, accountStandings, claudeAccountNow, forgetRefusal, forgetStanding, keepAccountName, keepAccountReading, readSince, type StandingAccount } from './claude-account-standing.ts'
import { CREDIT_READING_MAX_AGE_MS } from './credit.ts'
import { applyAccountChange, checkAccountFolder, type ClaudeAccount, ClaudeAccountError, ClaudeAccountListChanged, ClaudeAccountNameRefused, claudeAccounts, claudeEnvFor, usesNextAccount } from './claude-accounts.ts'
import { type AuthStatus, ClaudeLogin, type LoginDeps } from './claude-login.ts'
import type { ClaudeAccountChange, ClaudeAccountView, ToolSetup } from './types.ts'

type Details = Pick<ToolSetup, 'signedIn' | 'usage'>

/** An added account's answer is kept this long: each reading starts Claude Code. */
export const ACCOUNT_READ_TTL_MS = 5 * 60_000
const VIEW_TTL_MS = 60_000
/** Work that starts waits at most this long for a meter that does not answer; the account then counts as not known. */
const START_WAIT_MS = 15_000

export interface AccountStatusOpts {
  home: string
  env: Record<string, string | undefined>
  userHome?: string
  /** The `claude` to ask; null = not installed. */
  claude: () => string | null
  now: () => number
  /** START_WAIT_MS, in a test. */
  waitMs?: number
}

function resetTimestamp(value: string | null): string | null {
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

function claudeWindows(limits: PlanLimits): ProviderLimitWindow[] {
  const window = (label: string, group: string, used: { pct: number; resetsAt: string | null }) => {
    const pct = Math.max(0, Math.min(100, used.pct))
    return { group, window: label, windowLabel: label, pct, remainingPct: 100 - pct, resetsAt: resetTimestamp(used.resetsAt) }
  }
  if (limits.limits.length) return limits.limits.map(l =>
    window(l.group === 'session' ? '5-hour' : l.group === 'weekly' ? '7-day' : l.group, l.model ?? '', l))
  return [window('5-hour', '', limits.fiveHour), window('7-day', '', limits.sevenDay)]
}

/** The sign-in of one account here, asked about or done. */
export const loginOf = (o: AccountStatusOpts, a: Pick<ClaudeAccount, 'dir'>, more: LoginDeps = {}): ClaudeLogin => new ClaudeLogin({
  which: o.claude,
  path: async () => o.env.PATH ?? '',
  botsEnv: async () => scrubUsageEnv(o.env),
  ...(a.dir ? { configDir: a.dir } : {}), ...more,
})

/** Who this account is signed in as, asked of Claude Code now, in `o.env` (the caller's to clean). null: it could not be asked. The email is for a comparison, or for the owner's own signed-in session to choose from: never pass it to anyone else. */
export async function claudeSignIn(o: AccountStatusOpts, a: ClaudeAccount): Promise<AuthStatus | null> {
  try { checkAccountFolder(a) } catch { return null }
  return loginOf(o, a).status(true).catch(() => null)
}

/** This computer's own sign-in, with its own meter (plan/limits.ts). */
async function readFirst(o: AccountStatusOpts, a: ClaudeAccount): Promise<Details> {
  const [status, limits] = await Promise.all([
    loginOf(o, a).status(true).catch(() => null),
    planLeft.claude({ home: o.home, credentials: () => planLeft.credentials({ home: o.userHome, env: o.env }) }),
  ])
  const current = limits.ok && !limits.stale
  const signedIn = status?.loggedIn === false || (!limits.ok && limits.signedOut && status?.loggedIn !== true) ? null
    : status?.loggedIn === true || current ? { account: status?.account ?? null, plan: current ? limits.plan : null, org: status?.org ?? null }
    : 'unknown'
  return { signedIn, usage: current && signedIn !== null ? claudeWindows(limits) : null }
}

async function readAdded(o: AccountStatusOpts, a: ClaudeAccount): Promise<Details> {
  const bin = o.claude()
  if (!bin) return { signedIn: 'unknown', usage: null }
  const status = await loginOf(o, a).status(true).catch(() => null)
  if (status?.loggedIn === false) return { signedIn: null, usage: null }
  const meter = await claudeAccountMeter({ bin, configDir: a.dir!, env: claudeEnvFor(a, o.env) })
  keepAccountMeter(o.home, a.id, meter, o.now())
  if (status?.loggedIn !== true && !meter.usage) return { signedIn: 'unknown', usage: null }
  return { signedIn: { account: status?.account ?? null, plan: status?.plan ?? meter.plan, org: status?.org ?? null }, usage: meter.usage }
}

// By folder, which no two accounts or homes share.
const kept = new Map<string, { at: number; value: Promise<Details> }>()

// How often each account was signed in again here: an answer asked for before the last time is of the old sign-in, and is not kept.
const signedInAgain = new Map<string, number>()
const keyOf = (home: string, a: Pick<ClaudeAccount, 'id' | 'dir'>): string => a.dir ?? `${home} ${a.id}`

/** Ask again next time: the account was just signed in, or taken off the list. */
export function forgetAccountStatus(home: string, a: Pick<ClaudeAccount, 'id' | 'dir'>): void {
  if (a.dir) kept.delete(a.dir)
  refreshed.delete(home)
  signedInAgain.set(keyOf(home, a), (signedInAgain.get(keyOf(home, a)) ?? 0) + 1)
  forgetStanding(home, a.id)
}

/** What was just read, kept for every process here: never who it is signed in as. */
async function keeping(o: AccountStatusOpts, a: ClaudeAccount, read: Promise<Details>): Promise<Details> {
  const asked = signedInAgain.get(keyOf(o.home, a))
  const d = await read
  if (signedInAgain.get(keyOf(o.home, a)) !== asked) return d
  keepAccountReading(o.home, a.id, { signedIn: d.signedIn === 'unknown' ? null : d.signedIn !== null, usage: d.usage }, o.now())
  if (d.signedIn !== 'unknown') keepAccountName(o.home, a.id, { signedIn: d.signedIn !== null, email: d.signedIn?.account }, o.now())
  return d
}

export async function claudeAccountDetails(o: AccountStatusOpts, a: ClaudeAccount): Promise<Details> {
  // A sandboxed test run never asks the real Claude Code of this machine.
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1') return { signedIn: 'unknown', usage: null }
  if (a.dir === null) return keeping(o, a, readFirst(o, a))
  const hit = kept.get(a.dir)
  if (hit && o.now() - hit.at < ACCOUNT_READ_TTL_MS) return hit.value
  const value = keeping(o, a, readAdded(o, a))
  kept.set(a.dir, { at: o.now(), value })
  return value
}

/**
 * The account a job or a clone that starts now on this computer uses, or the reason there is none (account-choice.ts). Ask it once,
 * when the work starts: what runs stays where it started. Only when the owner let it go on to the next one is anything asked of
 * Claude Code first, for an account that was not read lately. Throws ClaudeAccountError when the list cannot be read.
 */
export async function claudeAccountForWork(o: AccountStatusOpts): Promise<AccountChoice<StandingAccount>> {
  const on = claudeAccounts(o.home).filter(a => a.on)
  if (usesNextAccount(o.home) && on.length > 1) {
    const old = on.filter(a => !readSince(o.home, a.id, o.now() - ACCOUNT_READ_TTL_MS, o.now()))
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.all(old.map(a => claudeAccountDetails(o, a).catch(() => null))),
      new Promise(r => { timer = setTimeout(r, o.waitMs ?? START_WAIT_MS) }),
    ])
    clearTimeout(timer)
  }
  return claudeAccountNow(o.home, o.now())
}

export interface NamedAccounts {
  next: boolean
  /** The masked name; null = not known. */
  accounts: (StandingAccount & { account: string | null })[]
  /** "Use the next one" is on and an account was not read lately: which one new work uses is not sure. */
  unsure?: true
}

/** Every account with its masked name, for saying which plan new work here uses. Only what is already known: it asks nothing, so it neither waits nor changes what a job does. Throws ClaudeAccountError when the list cannot be read. */
export function claudeAccountsNamed(home: string, now: number): NamedAccounts {
  const next = usesNextAccount(home)
  const accounts = accountStandings(home, now).map(a => ({ ...a, account: accountName(home, a.id, now).account ?? null }))
  const on = accounts.filter(a => a.on)
  const unsure = next && on.length > 1 && on.some(a => !readSince(home, a.id, now - CREDIT_READING_MAX_AGE_MS, now))
  return { next, accounts, ...(unsure ? { unsure } : {}) }
}

const refreshed = new Map<string, { at: number; going: Promise<void> }>()

/**
 * Bring what claudeAccountsNamed says up to date, for the next one who looks: with "use the next one" on, everything a job that starts
 * would read; then who each added account is, when that was not asked lately. One at a time for a home, and not again for
 * ACCOUNT_READ_TTL_MS, also when Claude Code did not answer. A name is not a reading: a job that starts still reads the meter itself. Never throws.
 */
export function refreshNamedAccounts(o: AccountStatusOpts): Promise<void> {
  const last = refreshed.get(o.home)
  if (last && o.now() - last.at < ACCOUNT_READ_TTL_MS) return last.going
  const going = (async () => {
    await claudeAccountForWork(o)
    if (!o.claude()) return
    const old = claudeAccounts(o.home).filter(a => a.dir !== null && o.now() - accountName(o.home, a.id, o.now()).at > CREDIT_READING_MAX_AGE_MS)
    await Promise.all(old.map(async a => {
      const asked = signedInAgain.get(keyOf(o.home, a))
      const said = await claudeSignIn(o, a)
      if (signedInAgain.get(keyOf(o.home, a)) === asked) keepAccountName(o.home, a.id, { signedIn: said?.loggedIn ?? null, email: said?.account }, o.now())
    }))
  })().catch(() => {})
  refreshed.set(o.home, { at: o.now(), going })
  return going
}

/** Percent used of the week of the account new jobs here run on; null = not known. */
export async function chosenWeekUsed(o: AccountStatusOpts): Promise<number | null> {
  const { account } = await claudeAccountForWork(o)
  if (!account) return null
  if (account.dir === null) {
    const r = await planLeft.claude({ ttlMs: 300_000, home: o.home })
    return r.ok ? r.sevenDay.pct : null
  }
  const { usage } = await claudeAccountDetails(o, account)
  return usage?.find(w => w.windowLabel === '7-day' && !w.group)?.pct ?? null
}

/** Does this account pay with a plan, as Claude Code says? null = it does not say. Quick: the meter is not read. */
export async function claudeAccountOnPlan(o: AccountStatusOpts, a: ClaudeAccount): Promise<true | null> {
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1') return null
  return (await loginOf(o, a).status().catch(() => null))?.plan ? true : null
}

export type AccountChangeResult = { ok: true } | { ok: false; why: 'unknown' | 'signed-out' | 'changed' | 'name'; error: string }

/**
 * The owner changes the list: the order, on or off, a name, or whether the next one is used when one is out. Refused when that
 * would make new work use an account Claude Code says is signed out. Never called by anything but the owner's hand.
 */
export async function changeClaudeAccounts(o: AccountStatusOpts, c: ClaudeAccountChange): Promise<AccountChangeResult> {
  try {
    const all = claudeAccounts(o.home)
    if ('id' in c && !all.some(a => a.id === c.id)) return { ok: false, why: 'unknown', error: 'there is no such Claude account on this computer' }
    // With "next" off, new work uses the first one that is on: which would that be after the change?
    const next = c.do === 'next' ? c.on : usesNextAccount(o.home)
    const order = c.do === 'order' ? c.ids.map(id => all.find(a => a.id === id)) : all
    const to = c.do === 'use' ? all.find(a => a.id === c.id)
      : next || c.do === 'name' ? undefined
      : order.find(a => a && (c.do === 'on' && a.id === c.id || a.on && !(c.do === 'off' && a.id === c.id)))
    // One that is used already stays as it is, except when "next" goes off: until then a signed-out first one was passed over.
    if (to && (c.do === 'use' || c.do === 'next' || !to.primary)) {
      const said = process.env.SEEYOURAI_TEST_SANDBOX === '1' ? null : (await loginOf(o, to).status().catch(() => null))?.loggedIn
      if (said === false) return { ok: false, why: 'signed-out', error: c.do === 'off' || c.do === 'next' ? `${to.name} would be used then, and it is not signed in: sign it in, or switch it off first` : `${to.name} is not signed in: sign it in first, then use it` }
    }
    applyAccountChange(o.home, c)
    if (c.do === 'use' || c.do === 'on') forgetRefusal(o.home, c.id)
    return { ok: true }
  } catch (e) {
    if (e instanceof ClaudeAccountError) return { ok: false, why: e instanceof ClaudeAccountListChanged ? 'changed' : e instanceof ClaudeAccountNameRefused ? 'name' : 'unknown', error: e.message }
    throw e
  }
}

/** Who each account is signed in as, by id, when Claude Code says. For the owner's own signed-in session on this computer's dashboard, and nothing else: never in a log, a report or a record. */
export async function claudeAccountEmails(o: AccountStatusOpts, details: (a: ClaudeAccount) => Promise<Details> = a => claudeAccountDetails(o, a)): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  await Promise.all(claudeAccounts(o.home).map(async a => {
    const { signedIn } = await details(a).catch((): Details => ({ signedIn: 'unknown', usage: null }))
    if (signedIn && signedIn !== 'unknown' && signedIn.account) out[a.id] = signedIn.account
  }))
  return out
}

/** A worker's report of its accounts: each with its masked name, so the main computer can match it to its plan. Never an email. */
export function withAccountNames(home: string, views: readonly ClaudeAccountView[], now: number): ClaudeAccountView[] {
  return views.map(v => ({ ...v, account: v.signedIn === false ? null : accountName(home, v.id, now).account ?? null }))
}

/** Every account as the dashboard shows it: never an email, a folder or anything of the sign-in itself. `emails` is apart, for the owner's page alone. */
export function claudeAccountViews(o: AccountStatusOpts, read: typeof claudeAccountDetails = claudeAccountDetails) {
  let first: { at: number; value: Promise<Details> } | undefined
  const details = (a: ClaudeAccount): Promise<Details> => {
    if (a.dir !== null) return read(o, a)
    if (!first || o.now() - first.at >= VIEW_TTL_MS) first = { at: o.now(), value: read(o, a) }
    return first.value
  }
  const views = async (): Promise<ClaudeAccountView[]> => {
    const said = new Map(await Promise.all(claudeAccounts(o.home).map(async a => [a.id, await details(a).catch((): Details => ({ signedIn: 'unknown', usage: null }))] as const)))
    // What was just read is kept by now: the choice is made from that, as it is for work that starts.
    const now = o.now()
    const used = claudeAccountNow(o.home, now).account?.id
    return accountStandings(o.home, now).map(a => {
      const { signedIn, usage } = said.get(a.id) ?? { signedIn: 'unknown', usage: null }
      return {
        id: a.id, name: a.name, first: a.dir === null, primary: a.id === used, on: a.on,
        signedIn: signedIn === 'unknown' ? null : signedIn !== null,
        plan: signedIn && signedIn !== 'unknown' ? signedIn.plan : null,
        // One that did not answer now still shows its last reading, with its time.
        usage: usage ?? (signedIn === null ? null : a.usage as ClaudeAccountView['usage']), readAt: usage && !a.readAt ? new Date(now).toISOString() : signedIn === null ? null : a.readAt ?? null,
        ...(a.refused ? { refused: a.refused } : {}),
      }
    })
  }
  return Object.assign(views, { emails: () => claudeAccountEmails(o, details) })
}
