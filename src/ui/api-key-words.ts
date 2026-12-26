// The owner's API keys in words, for the Usage page and a computer's page. Pure. All sums are estimates and say so.

import { type ApiKeyChange, type ApiKeysAnswer, type ApiKeyView, DAY_MS, dayOf, dayStart, monthOf } from '../api-keys/view.ts'
import { keyPassed } from '../ai-setup/view.ts'

export const usd = (n: number): string => `$${Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(2)}`

/** "1 Jul"; with the year when it is another one. Days are UTC, as the count is. */
export function dayWords(ms: number, now = Date.now()): string {
  const d = new Date(ms)
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC', ...(d.getUTCFullYear() === new Date(now).getUTCFullYear() ? {} : { year: 'numeric' }) })
}

export const computerWords = (c: { name: string; here?: true }): string => (c.here ? 'this computer' : c.name)

const listed = (cs: readonly { name: string; here?: true }[]): string => new Intl.ListFormat('en', { type: 'conjunction' }).format(cs.map(computerWords))

/** Can a job have it now, and if not, what would change that. `a`: the page's answer, which knows the computers. */
export function keyState(k: ApiKeyView, a: Pick<ApiKeysAnswer, 'computers' | 'problem'>, now = Date.now()): { text: string; tone: 'ok' | 'warn' | 'outline'; detail?: string } {
  if (!k.on) return { text: 'off', tone: 'outline' }
  if (k.refused === 'wrong') return { text: 'refused as a wrong key', tone: 'warn', detail: 'Anthropic does not know this key. Paste another one with Change, or say that it is good.' }
  if (k.refused === 'failing') return { text: 'failed 3 jobs in a row', tone: 'warn', detail: 'Each ended on an error from Anthropic. Look at the key in the Claude Console, then say here that it is good.' }
  if (k.ended) return { text: 'its date is past', tone: 'outline', detail: 'Change the date when it has credit again.' }
  if (!(k.amountUsd > 0)) return { text: 'left alone', tone: 'outline', detail: 'Set an amount to have it used.' }
  if (k.refused === 'credit') return { text: 'credit is gone', tone: 'warn', detail: k.once ? 'Used again when you say that it has credit.' : `Used again from ${dayWords(k.renewsAt, now)}, or when you say that it has credit.` }
  if (!(k.usedUsd < k.amountUsd)) return { text: 'amount used', tone: 'outline', detail: k.once ? 'All you set for it is used. Change the amount to use more.' : `Used again from ${dayWords(k.renewsAt, now)}.` }
  if (!k.computers.length) return { text: 'no computer', tone: 'warn', detail: 'Choose with Change which computers may use it.' }
  if (a.problem) return { text: 'not used now', tone: 'warn', detail: 'No key is used until the problem above is solved.' }
  const there = a.computers.filter(c => k.computers.includes(c.name))
  const fit = there.filter(c => !c.old)
  if (!fit.length) return { text: 'needs an update', tone: 'warn', detail: `The version on ${listed(there)} is too old to be sent a key. Update it, or choose another computer with Change.` }
  if (k.restsUntil !== undefined && k.restsUntil > now) return { text: 'rests for a moment', tone: 'outline', detail: `Anthropic had too much to do. Used again in about ${Math.max(1, Math.round((k.restsUntil - now) / 60_000))} minutes.` }
  if (!fit.some(c => c.agents)) return { text: 'only for jobs you start', tone: 'warn', detail: `Jobs that agents start cannot use it: “Jobs may use API keys” is off on ${listed(fit)}. The switch is on that computer’s page.` }
  return keyPassed(k) ? { text: 'not used now', tone: 'outline', detail: `It cannot be used: ${keyPassed(k)!.why}.` } : { text: 'ready', tone: 'ok' }
}

/** "About $4.20 of $20 used this month"; in all, for a key with one end date. */
export function usedWords(k: ApiKeyView): string {
  const jobs = k.running ? `, with ${usd(k.runningUsd)} set aside for ${k.running === 1 ? 'the job' : `${k.running} jobs`} running now` : ''
  return `About ${usd(k.usedUsd)}${k.amountUsd > 0 ? ` of ${usd(k.amountUsd)}` : ''} used${k.once ? '' : ' this month'}${jobs}`
}

/** When it is used, and when its month ends. */
export function planWords(k: ApiKeyView, now = Date.now()): string {
  const ownEnd = monthOf(now, k.expires).end
  const ends = k.expires && !k.expires.monthly ? `Its credit runs out after ${dayWords(dayStart(k.expires.on)!, now)}, and the amount is for all the days until then`
    : k.expires ? `Its credit runs out after ${dayWords(ownEnd - DAY_MS, now)}, and every month${k.renewsAt > ownEnd ? `. What was used before you changed the date counts until ${dayWords(k.renewsAt - DAY_MS, now)}` : ''}` : `Counts from $0 again on ${dayWords(k.renewsAt, now)}`
  return `${k.useUp ? 'A share of it goes before the Claude accounts each day; when they are out, the rest too' : 'Used when the Claude accounts are out'}. ${ends}.`
}

/** The names of the keys that jobs on that computer can be paid with. */
export const keysOn = (a: ApiKeysAnswer, computer: string): string[] => a.keys.filter(k => k.computers.includes(computer)).map(k => k.name)

/** What the owner typed as an amount: dollars, 0 for nothing at all, null when it is no amount. */
export function amountOf(text: string): number | null {
  const t = text.trim().replace(/^\$/, '').replace(',', '.')
  return t === '' ? 0 : /^\d+(\.\d+)?$/.test(t) ? Number(t) : null
}

export interface KeyForm { name: string; key: string; workspaceId: string; amount: string; date: string; monthly: boolean; useUp: boolean; computers: string[] }
export const formOf = (k: ApiKeyView | null): KeyForm => ({
  name: k?.name ?? '', key: '', workspaceId: k?.workspaceId ?? '', amount: k ? String(k.amountUsd) : '', date: k?.expires?.on ?? '', monthly: k?.expires?.monthly === true, useUp: k?.useUp ?? false, computers: k?.computers ?? [],
})

/** What the form asks for, or what is still missing from it. */
export function formChange(f: KeyForm, k: ApiKeyView | null): { change: ApiKeyChange } | { missing: string } {
  const amountUsd = amountOf(f.amount)
  if (!f.name.trim()) return { missing: 'Give the key a name.' }
  if (!k && !f.key.trim()) return { missing: 'Paste the key.' }
  if (amountUsd === null) return { missing: 'The amount is a number of dollars, for example 20.' }
  const expires = f.date ? { on: f.date, ...(f.monthly ? { monthly: true as const } : {}) } : null
  const same = { name: f.name.trim(), workspaceId: f.workspaceId.trim(), amountUsd, useUp: f.useUp, computers: f.computers }
  return { change: k ? { do: 'change', id: k.id, ...same, expires, ...(f.key.trim() ? { key: f.key.trim() } : {}) } : { do: 'add', key: f.key.trim(), ...same, ...(expires ? { expires } : {}) } }
}

export const today = (now = Date.now()): string => dayOf(now)
