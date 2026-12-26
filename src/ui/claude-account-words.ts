// The Claude accounts card in words. Pure.

import { accountPassed, ALL_ACCOUNTS_OFF, chooseAccount, type ClaudeAccountChange, type ClaudeAccountView, outOfCreditReason } from '../ai-setup/view.ts'
import { relative } from './format.ts'

const upper = (s: string): string => s[0]!.toUpperCase() + s.slice(1)

export function accountState(a: Pick<ClaudeAccountView, 'signedIn' | 'plan' | 'usage' | 'readAt' | 'refused'>, now = Date.now()): { text: string; tone: 'ok' | 'warn' | 'outline'; detail: string } {
  const spent = a.signedIn === false ? null : outOfCreditReason(a.usage, now, a.readAt ?? now) ?? accountPassed({ ...a, id: '', name: '' }, now)
  const detail = [a.plan ? `${a.plan} plan` : null, a.usage && a.readAt ? `read ${relative(a.readAt, now)}` : null, a.signedIn === true && !a.usage ? 'what is left of the plan is not known' : null].filter(Boolean).join(' · ')
  if (spent) return { text: upper(spent), tone: 'outline', detail }
  return a.signedIn === null ? { text: 'sign-in unknown', tone: 'outline', detail } : a.signedIn ? { text: 'signed in', tone: 'ok', detail } : { text: 'not signed in', tone: 'warn', detail }
}

/** What the whole computer cannot do now, or null: every account is off, or every one that is on is out. */
export function accountsStop(accounts: readonly ClaudeAccountView[], next: boolean, now = Date.now()): string | null {
  const c = chooseAccount(accounts, { next, now })
  return !c.account ? `${upper(ALL_ACCOUNTS_OFF.replace(' there', ''))}: this computer takes no Claude jobs and starts no new clones.` : c.out ? `${upper(c.out)}.` : null
}

/** The whole list with this one a place up or down; null when it is at that end. */
export function moved(accounts: readonly { id: string }[], id: string, by: -1 | 1): ClaudeAccountChange | null {
  const ids = accounts.map(a => a.id)
  const at = ids.indexOf(id), to = at + by
  if (at < 0 || to < 0 || to >= ids.length) return null
  ids.splice(to, 0, ...ids.splice(at, 1))
  return { do: 'order', ids }
}
