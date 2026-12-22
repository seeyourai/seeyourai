// A Claude account's state in a few words, for the Claude accounts card. Pure.

import { type ClaudeAccountView, outOfCreditReason } from '../ai-setup/view.ts'

export function accountState(a: Pick<ClaudeAccountView, 'signedIn' | 'plan' | 'usage'>, now = Date.now()): { text: string; tone: 'ok' | 'warn' | 'outline'; detail: string } {
  const spent = a.signedIn === false ? null : outOfCreditReason(a.usage, now, new Date(now).toISOString())
  const detail = [a.plan ? `${a.plan} plan` : null, a.signedIn === true && !a.usage ? 'what is left of the plan is not known' : null].filter(Boolean).join(' · ')
  if (spent) return { text: spent[0]!.toUpperCase() + spent.slice(1), tone: 'outline', detail }
  return a.signedIn === null ? { text: 'sign-in unknown', tone: 'outline', detail } : a.signedIn ? { text: 'signed in', tone: 'ok', detail } : { text: 'not signed in', tone: 'warn', detail }
}
