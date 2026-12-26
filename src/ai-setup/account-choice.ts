// Which Claude account does new work on a computer use now? The one place that answers it, for a job or a clone that starts and
// for whoever asks whether that computer has room on its plan: the first account in the owner's order that is on, signed in and
// not out. Pure: it is given what is known of each account and the time, on the computer itself (claude-account-standing.ts) or
// on the main computer from a worker's report. No imports of Node: the dashboard uses it too.
//
// Not known is never "out" and never "signed out": such an account counts, in its place. Out is what outOfCreditWindows says of
// its last reading, or that Claude itself refused a job there, until the reset it named. Only with "Use the next one when one is
// out" on is anything passed over: without it the answer is the first account that is on, whatever its meter says.

import type { ProviderLimitWindow } from '../plan/view.ts'
import { backWords, outOfCreditWindows } from './credit.ts'

/** Claude refused a job on this account: its plan was at a limit (back at `until`, when it said so), or its sign-in did not count any more. */
export interface AccountRefusal { at: number; until?: number; signIn?: true }

/** What the choice reads of an account. */
export interface AccountStanding {
  id: string
  name: string
  /** false = the owner switched it off. */
  on?: boolean
  /** null = not known. */
  signedIn: boolean | null
  usage: readonly ProviderLimitWindow[] | null
  /** When `usage` was read. */
  readAt?: string | null
  refused?: AccountRefusal
}

export interface AccountChoice<T extends AccountStanding = AccountStanding> {
  /** null: every account is off, so no Claude job and no new clone starts here. */
  account: T | null
  /** The owner's switch, "Use the next one when one is out". */
  next: boolean
  /** Every account that is on is out: why, naming the one that is back first (which is then `account`). */
  out?: string
  /** The accounts before `account` that were passed over, each with why. */
  passed: { name: string; why: string }[]
}

export const ALL_ACCOUNTS_OFF = 'every Claude account there is switched off'

/** A reading counts against a refusal only when made this long after it: one from around then may still show room. */
const READ_AFTER_MS = 15 * 60_000
/** A refusal that named no reset, with no reading since, is over after the shortest window of a plan. */
const NO_RESET_MS = 5 * 3600_000

function readSince(a: AccountStanding, at: number): boolean { return Date.parse(a.readAt ?? '') >= at + READ_AFTER_MS && !!a.usage?.length }

function refusedNow(a: AccountStanding, now: number): AccountRefusal | null {
  const r = a.refused
  if (!r) return null
  if (r.signIn) return a.signedIn === true && readSince(a, r.at) ? null : r
  if (r.until !== undefined) return now < r.until ? r : null
  // Which window refused is not known: all of them must have room again.
  if (readSince(a, r.at) && a.usage!.every(w => w.remainingPct > 0 || Date.parse(w.resetsAt ?? '') <= now)) return null
  return now < r.at + NO_RESET_MS ? r : null
}

const signedOut = (a: AccountStanding, now: number): boolean => a.signedIn === false || !!refusedNow(a, now)?.signIn

/** Is this account out, and until when (null = nobody said)? Null when it is not, or not known to be. */
export function accountOut(a: AccountStanding, now: number): { until: number | null } | null {
  const stops = outOfCreditWindows(a.usage, now, a.readAt).map(w => Date.parse(w.resetsAt ?? ''))
  const refused = refusedNow(a, now)
  if (refused && !refused.signIn) stops.push(refused.until ?? NaN)
  if (!stops.length) return null
  return { until: stops.every(Number.isFinite) ? Math.max(...stops) : null }
}

const outWords = (out: { until: number | null }): string => out.until === null ? 'out of credit' : `limit reached, back ${backWords(out.until)}`

/** Why new work passes this account over; null = it can take it. */
export function accountPassed(a: AccountStanding, now: number): string | null {
  if (a.on === false) return 'switched off'
  if (signedOut(a, now)) return a.signedIn === false ? 'not signed in' : 'its sign-in was refused'
  const out = accountOut(a, now)
  return out && outWords(out)
}

/** `list` in the owner's order. */
export function chooseAccount<T extends AccountStanding>(list: readonly T[], o: { next: boolean; now: number }): AccountChoice<T> {
  const on = list.filter(a => a.on !== false)
  const { next, now } = o
  if (!on.length) return { account: null, next, passed: [] }
  if (!next) return { account: on[0]!, next, passed: [] }
  const passed: AccountChoice['passed'] = []
  for (const a of on) {
    const why = accountPassed(a, now)
    if (!why) return { account: a, next, passed }
    passed.push({ name: a.name, why })
  }
  // None is free. The one that is back first, so that what starts all the same (or waits) is on the best there is.
  const [first] = on.filter(a => !signedOut(a, now)).map(a => ({ a, until: accountOut(a, now)!.until }))
    .sort((x, y) => (x.until ?? Infinity) === (y.until ?? Infinity) ? 0 : (x.until ?? Infinity) - (y.until ?? Infinity))
  if (!first) return { account: on[0]!, next, passed: [] }
  const out = on.length === 1 ? outWords(first)
    : `every Claude account that is on is out${first.until === null ? '' : `; ${first.a.name} is back first, ${backWords(first.until)}`}`
  return { account: first.a, next, out, passed: [] }
}
