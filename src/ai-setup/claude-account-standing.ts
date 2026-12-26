// What this computer last heard of each of its Claude accounts, kept in <home>/cache so that every process here (the dashboard,
// the worker, a tick) makes the same choice: is it signed in, what is left of its plan and when that was read, and whether Claude
// itself refused a job on it. Never an email or anything of a sign-in: an agent can read these files.
//
// Who an added or first account is, only as the masked name the plan meter's samples carry (accounts.ts maskAccount), is kept
// apart, beside those samples in <home>/usage, so that an account can be matched to its plan.

import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { maskAccount } from './accounts.ts'
import type { ProviderLimitWindow } from '../plan/view.ts'
import { type AccountChoice, type AccountRefusal, type AccountStanding, chooseAccount } from './account-choice.ts'
import { checkAccountFolder, type ClaudeAccount, claudeAccounts, usesNextAccount } from './claude-accounts.ts'
import { CREDIT_READING_MAX_AGE_MS } from './credit.ts'
import { parseRefusal, parseUsage } from './validate.ts'

export type StandingAccount = ClaudeAccount & AccountStanding

interface Kept { signedIn: boolean | null; signedAt: number; usage: ProviderLimitWindow[] | null; usageAt: number }
const NONE: Kept = { signedIn: null, signedAt: 0, usage: null, usageAt: 0 }

const readingFile = (home: string, id: string): string => join(home, 'cache', `claude-account-${id}.json`)
const refusalFile = (home: string, id: string): string => join(home, 'cache', `claude-account-${id}.refused.json`)

function readJson(file: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
  } catch { return null }
}

function write(home: string, file: string, what: object): void {
  try {
    mkdirSync(join(home, 'cache'), { recursive: true })
    writeFileAtomicSync(file, JSON.stringify(what), { mode: 0o600 })
  } catch { /* not kept: not known, and asked again next time */ }
}

/** A clock set back leaves times from "later" in these files, and an agent can write them: such a time counts for nothing, or it would for years. */
const EARLY_MS = 60_000
/** No window of a plan is longer than a week. */
const REFUSAL_MAX_MS = 7 * 24 * 3600_000

function keptOf(home: string, id: string, now: number): Kept {
  const k = readJson(readingFile(home, id))
  if (!k) return NONE
  const at = (v: unknown): number => typeof v === 'number' && Number.isFinite(v) && v <= now + EARLY_MS ? v : 0
  const usageAt = at(k.usageAt)
  return { signedIn: typeof k.signedIn === 'boolean' ? k.signedIn : null, signedAt: at(k.signedAt), usage: usageAt ? parseUsage(k.usage) ?? null : null, usageAt }
}

function refusalOf(home: string, id: string, now: number): AccountRefusal | null {
  const r = parseRefusal(readJson(refusalFile(home, id)))
  if (!r || r.at > now + EARLY_MS) return null
  return r.until === undefined ? r : { ...r, until: Math.min(r.until, r.at + REFUSAL_MAX_MS) }
}

const nameFile = (home: string, id: string): string => join(home, 'usage', `claude-account-${id}.name.json`)

/** A name nobody confirmed for this long is not known any more: somebody else may have signed in there. */
const NAME_MAX_MS = 2 * 3600_000

/** Who an account is signed in as, masked, and when that was last asked (0 = never). `account` absent = not known. */
export function accountName(home: string, id: string, now: number): { account?: string; at: number; known: number } {
  const k = readJson(nameFile(home, id))
  const time = (v: unknown): number => typeof v === 'number' && v <= now + EARLY_MS ? v : 0
  const known = time(k?.known)
  // Only a masked name is taken: whatever else is in the file is not passed on.
  const account = typeof k?.account === 'string' && k.account.includes('•••') && k.account.length <= 128 && now - known <= NAME_MAX_MS ? k.account : undefined
  return { ...(account ? { account } : {}), at: time(k?.at), known }
}

/** Keep who was just said to be signed in (an email, masked here). Signed out, or signed in with no email, takes the name away; no answer leaves it with the time it was last confirmed. */
export function keepAccountName(home: string, id: string, r: { signedIn: boolean | null; email: string | null | undefined }, at: number): void {
  const was = accountName(home, id, at)
  const name = r.signedIn === null ? { account: was.account, known: was.known } : r.signedIn && r.email ? { account: maskAccount(r.email), known: at } : {}
  try {
    mkdirSync(join(home, 'usage'), { recursive: true })
    writeFileAtomicSync(nameFile(home, id), JSON.stringify({ ...name, at }), { mode: 0o600 })
  } catch { /* not kept: not known, and asked again next time */ }
}

/** Keep a reading just made. What it could not tell stays as it was read before, with the time of that. */
export function keepAccountReading(home: string, id: string, r: { signedIn: boolean | null; usage: ProviderLimitWindow[] | null }, at: number): void {
  if (r.signedIn === null && !r.usage) return
  const was = keptOf(home, id, at)
  write(home, readingFile(home, id), {
    ...was, ...(r.signedIn === null ? {} : { signedIn: r.signedIn, signedAt: at }),
    ...(r.usage ? { usage: r.usage, usageAt: at } : r.signedIn === false ? { usage: null, usageAt: 0 } : {}),
  } satisfies Kept)
}

/** Claude refused a job on this account (workers/plan-limit.ts). */
export const noteAccountRefused = (home: string, id: string, r: AccountRefusal): void => write(home, refusalFile(home, id), r)

/** The owner says it is good again. */
export const forgetRefusal = (home: string, id: string): void => rmSync(refusalFile(home, id), { force: true })

/** It was just signed in, perhaps as somebody else: nothing known of it counts any more. */
export function forgetStanding(home: string, id: string): void {
  forgetRefusal(home, id)
  rmSync(readingFile(home, id), { force: true })
  rmSync(nameFile(home, id), { force: true })
}

/** Was this account read since `at`? */
export const readSince = (home: string, id: string, at: number, now: number): boolean => { const k = keptOf(home, id, now); return Math.max(k.signedAt, k.usageAt) >= at }

/** Every account in the owner's order, with what is known of it now. Throws ClaudeAccountError when the list cannot be read. */
export function accountStandings(home: string, now: number): StandingAccount[] {
  return claudeAccounts(home).map(a => {
    const k = keptOf(home, a.id, now)
    const refused = refusalOf(home, a.id, now)
    let there = true
    try { checkAccountFolder(a) } catch { there = false }
    return {
      ...a, signedIn: !there ? false : now - k.signedAt <= CREDIT_READING_MAX_AGE_MS ? k.signedIn : null,
      usage: k.usage, readAt: k.usage ? new Date(k.usageAt).toISOString() : null, ...(refused ? { refused } : {}),
    }
  })
}

/** The account new work on this computer uses now, from what is already known: asks nothing and starts nothing. claudeAccountForWork (claude-account-status.ts) asks first. */
export const claudeAccountNow = (home: string, now: number): AccountChoice<StandingAccount> => chooseAccount(accountStandings(home, now), { next: usesNextAccount(home), now })
