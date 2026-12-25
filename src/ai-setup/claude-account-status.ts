// Is a Claude account signed in, on which plan, and what is left of it: asked of Claude Code for that account's folder alone.

import { planLeft, type PlanLimits } from '../plan/index.ts'
import type { ProviderLimitWindow } from '../plan/view.ts'
import { scrubUsageEnv } from '../harness/index.ts'
import { claudeAccountMeter, keepAccountMeter } from './claude-account-meter.ts'
import { checkAccountFolder, type ClaudeAccount, ClaudeAccountError, claudeAccounts, claudeEnvFor, primaryAccount, setPrimaryAccount } from './claude-accounts.ts'
import { type AuthStatus, ClaudeLogin } from './claude-login.ts'
import type { ClaudeAccountView, ToolSetup } from './types.ts'

type Details = Pick<ToolSetup, 'signedIn' | 'usage'>

/** An added account's answer is kept this long: each reading starts Claude Code. */
export const ACCOUNT_READ_TTL_MS = 5 * 60_000
const VIEW_TTL_MS = 60_000

export interface AccountStatusOpts {
  home: string
  env: Record<string, string | undefined>
  userHome?: string
  /** The `claude` to ask; null = not installed. */
  claude: () => string | null
  now: () => number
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

const loginOf = (o: AccountStatusOpts, a: ClaudeAccount) => new ClaudeLogin({
  which: o.claude,
  path: async () => o.env.PATH ?? '',
  botsEnv: async () => scrubUsageEnv(o.env),
  ...(a.dir ? { configDir: a.dir } : {}),
})

/** Who this account is signed in as, asked of Claude Code now, in `o.env` (the caller's to clean). null: it could not be asked. The email is for a comparison: never pass it on. */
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

/** Ask again next time: the account was just signed in, or taken off the list. */
export function forgetAccountStatus(a: Pick<ClaudeAccount, 'dir'>): void { if (a.dir) kept.delete(a.dir) }

export async function claudeAccountDetails(o: AccountStatusOpts, a: ClaudeAccount): Promise<Details> {
  // A sandboxed test run never asks the real Claude Code of this machine.
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1') return { signedIn: 'unknown', usage: null }
  if (a.dir === null) return readFirst(o, a)
  const hit = kept.get(a.dir)
  if (hit && o.now() - hit.at < ACCOUNT_READ_TTL_MS) return hit.value
  const value = readAdded(o, a)
  kept.set(a.dir, { at: o.now(), value })
  return value
}

/** Percent used of the week of the account new jobs here run on; null = not known. */
export async function chosenWeekUsed(o: AccountStatusOpts): Promise<number | null> {
  const account = primaryAccount(o.home)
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

/** The owner's switch: new jobs and clones use this account from now on. Refused when Claude Code says it is signed out. Never called by anything but the owner's hand. */
export async function chooseClaudeAccount(o: AccountStatusOpts, id: string): Promise<{ ok: true } | { ok: false; why: 'unknown' | 'signed-out'; error: string }> {
  try {
    const a = claudeAccounts(o.home).find(x => x.id === id)
    if (!a) return { ok: false, why: 'unknown', error: 'there is no such Claude account on this computer' }
    const said = process.env.SEEYOURAI_TEST_SANDBOX === '1' ? null : (await loginOf(o, a).status().catch(() => null))?.loggedIn
    if (said === false) return { ok: false, why: 'signed-out', error: `${a.name} is not signed in: sign it in first, then use it` }
    setPrimaryAccount(o.home, id)
    return { ok: true }
  } catch (e) {
    if (e instanceof ClaudeAccountError) return { ok: false, why: 'unknown', error: e.message }
    throw e
  }
}

/** Every account as the dashboard shows it: never an email, a folder or anything of the sign-in itself. */
export function claudeAccountViews(o: AccountStatusOpts, read: typeof claudeAccountDetails = claudeAccountDetails) {
  let first: { at: number; value: Promise<Details> } | undefined
  const details = (a: ClaudeAccount): Promise<Details> => {
    if (a.dir !== null) return read(o, a)
    if (!first || o.now() - first.at >= VIEW_TTL_MS) first = { at: o.now(), value: read(o, a) }
    return first.value
  }
  return async (): Promise<ClaudeAccountView[]> => Promise.all(claudeAccounts(o.home).map(async a => {
    const { signedIn, usage } = await details(a).catch((): Details => ({ signedIn: 'unknown', usage: null }))
    return {
      id: a.id, name: a.name, first: a.dir === null, primary: a.primary,
      signedIn: signedIn === 'unknown' ? null : signedIn !== null,
      plan: signedIn && signedIn !== 'unknown' ? signedIn.plan : null,
      usage,
    }
  }))
}
