// Which computers does each plan's card name? Pure: it is given what the meter's samples say of each computer's first sign-in,
// and what is known of the accounts there. Which account new work uses is the one rule (ai-setup/account-choice.ts). A plan is
// matched only by the masked account name the samples carry, never by a meter's numbers or reset time: two plans can share those.

import { chooseAccount, CREDIT_READING_MAX_AGE_MS } from '../ai-setup/view.ts'
import type { ProviderLimitWindow } from './view.ts'

/** One Claude account of a computer, as that computer tells it. */
export interface PlanAccount {
  first: boolean
  /** The one new work used there when it told. */
  primary?: boolean
  on?: boolean
  signedIn: boolean | null
  /** The masked name; null = not known, absent = an older release, which does not tell. */
  account?: string | null
  usage: readonly ProviderLimitWindow[] | null
  readAt?: string | null
  refused?: { at: number; until?: number; signIn?: true }
}

export interface ComputerAccounts {
  computer: string
  next: boolean
  accounts: readonly PlanAccount[]
  /** When a worker said this; absent = now. */
  at?: number
  /** Which account new work uses there is not sure now. */
  unsure?: true
}

/** Each list in computer names. */
export interface PlanComputers {
  /** New jobs and clones there use this plan now. */
  computers: string[]
  /** Signed in to it there, and new work uses another account (or none). */
  also: string[]
  /** Signed in to it there; which plan new work uses there cannot be told. */
  unsure: string[]
}

/** A first sign-in's newest sample within this is surer than the name a report kept (the meter writes at least hourly). */
const FRESH_MS = 2 * 3_600_000
/** An older one, or an older report, says nothing of who is signed in now: that computer may be gone. The meter's own history is as long. */
const SAMPLE_MAX_MS = 7 * 24 * 3_600_000

export function planComputers(o: {
  /** Each computer's newest sample: its first sign-in. */
  first: ReadonlyMap<string, { account: string; at: string }>
  reported: readonly ComputerAccounts[]
  /** Computers with one plan and no choice (Claude cloud accounts): the plan's masked name, null = not known. */
  fixed?: readonly { computer: string; account: string | null }[]
  now: number
}): Map<string, PlanComputers> {
  const plans = new Map<string, PlanComputers>()
  const put = (account: string, as: keyof PlanComputers, computer: string): void => {
    let p = plans.get(account)
    if (!p) plans.set(account, p = { computers: [], also: [], unsure: [] })
    p[as].push(computer)
  }
  const told = new Set<string>()
  const sampleOf = (computer: string) => { const s = o.first.get(computer); return s && o.now - Date.parse(s.at) <= SAMPLE_MAX_MS ? s : undefined }
  for (const { computer, next, accounts, at, unsure: said } of o.reported) {
    if (at !== undefined && o.now - at > SAMPLE_MAX_MS) continue
    // Which one is out is known for as long as a reading counts: after that a worker that is away may use another one.
    const unsure = said || (next && at !== undefined && o.now - at > CREDIT_READING_MAX_AGE_MS && accounts.filter(a => a.on !== false).length > 1)
    told.add(computer)
    const sample = sampleOf(computer)
    const choose = () => chooseAccount(accounts.map((a, i) => ({ ...a, id: String(i), name: String(i), of: a })), { next, now: o.now }).account?.of
    // An older release tells no names: only its first sign-in is known, from the meter.
    if (accounts.every(a => a.account === undefined)) {
      const used = accounts.find(a => a.primary) ?? choose()
      if (sample) put(sample.account, !used ? 'also' : used.first && !unsure ? 'computers' : 'unsure', computer)
      continue
    }
    const fresh = sample && o.now - Date.parse(sample.at) <= FRESH_MS
    const nameOf = (a: PlanAccount): string | null => a.signedIn === false ? null : (a.first && fresh ? sample.account : a.account) ?? null
    const chosen = choose()
    const used = chosen && !unsure ? nameOf(chosen) : null
    if (used) put(used, 'computers', computer)
    const signed = new Set(accounts.flatMap(a => nameOf(a) ?? []))
    for (const name of signed) if (name !== used) put(name, chosen && !used ? 'unsure' : 'also', computer)
  }
  for (const f of o.fixed ?? []) {
    told.add(f.computer)
    if (f.account) put(f.account, 'computers', f.computer)
  }
  for (const computer of o.first.keys()) {
    const s = told.has(computer) ? undefined : sampleOf(computer)
    if (s) put(s.account, 'computers', computer)
  }
  return plans
}
