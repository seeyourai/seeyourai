// What was typed into "Add Claude cloud" (components/CloudAccounts.tsx), kept for this tab: the steps lead to claude.ai and back, and a
// phone may load the page again on the way. The token is not part of it, nor is anything that could be one: it is shown once, and can be
// pasted into the wrong box.

import { sureSecretKinds } from '../lib/core/mask-secrets.ts'

export interface CloudDraft { name: string; label: string; repo: string; address: string; model: string }

const key = (account?: string) => `sya-add-cloud:${account ?? ''}`
const KEYS = ['name', 'label', 'repo', 'address', 'model'] as const

/** `token`: what the token field holds now. */
const mayKeep = (v: string, token: string): boolean => !/sk-ant-/i.test(v) && !sureSecretKinds(v).length && !(token.trim() && v.includes(token.trim()))

const FIRE_URL = /https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/[A-Za-z0-9_-]{1,100}\/fire/
const TOKEN = /sk-ant-[a-z0-9]+-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_.…-])/

/** What the curl example of an API trigger holds, pasted whole: the address, and the token when it is a real one and not a stand-in. null: no address in it. */
export function fromPasted(text: string): { address: string; token?: string } | null {
  const address = FIRE_URL.exec(text)?.[0]
  if (!address) return null
  const token = TOKEN.exec(text)?.[0]
  // A field drops line breaks, so a token at a line's end can run into the "curl" or "https" of the next: then it is not sure, and is asked for.
  return { address, ...(token && !/x{6,}|your[_-]|[_-]here|(curl|https)$/i.test(token) ? { token } : {}) }
}

/**
 * What the address field holds after `text` was typed or pasted into it, over `before`. A new address replaces the one there. Text that
 * is no address is not kept, since a token can be in it: the field stays as it was (`took` 'none').
 */
export function intoAddress(before: string, text: string): { address: string; token?: string; took?: 'address' | 'both' | 'none' } {
  const none = { address: before, took: 'none' as const }
  const added = FIRE_URL.test(before) && text.includes(before) ? text.replace(before, '') : text
  const found = fromPasted(added) ?? fromPasted(text)
  if (found) {
    // A token can have been pasted into the middle of the address.
    if (!mayKeep(found.address, '')) return none
    // One word that is an address: what stands behind it is dropped, and nothing more is said when there was nothing.
    if (!/\s/.test(added.trim()) && !found.token) return { address: found.address, ...(added.trim() === found.address || text.trim() === found.address ? {} : { took: 'address' as const }) }
    return { ...found, took: found.token ? 'both' : 'address' }
  }
  // No id is this long (workers/cloud/accounts.ts has the same limit): something else is in it.
  const lone = !/\s|[A-Za-z0-9_-]{101}/.test(text.trim()) && mayKeep(text, '')
  const isUrl = /^https:\/\//i.test(text.trim()) || 'https://'.startsWith(text.trim().toLowerCase())
  // Typing, and taking away from either end.
  return lone && (isUrl || before.startsWith(text) || before.endsWith(text)) ? { address: text } : none
}

/** A short name for an account, from the email of its plan: not one that is taken. '' when nothing can be made of it. */
export function nameFromEmail(email: string, taken: readonly string[]): string {
  const base = (email.split('@')[0] ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 27).replace(/-+$/, '')
  if (!base || !email.includes('@')) return ''
  let name = base
  for (let n = 2; taken.includes(name); n++) name = `${base}-${n}`
  return name
}

export const cloudDraft = {
  get(account?: string): Partial<CloudDraft> {
    try {
      const v = JSON.parse(sessionStorage.getItem(key(account)) ?? '{}') as Record<string, unknown>
      return Object.fromEntries(KEYS.flatMap(k => (typeof v[k] === 'string' && mayKeep(v[k], '') ? [[k, v[k]]] : [])))
    } catch { return {} }
  },
  set(account: string | undefined, d: CloudDraft, token: string): void {
    try { sessionStorage.setItem(key(account), JSON.stringify(Object.fromEntries(KEYS.filter(k => mayKeep(d[k], token)).map(k => [k, d[k]])))) } catch { /* private mode: nothing is kept */ }
  },
  clear(account?: string): void { try { sessionStorage.removeItem(key(account)) } catch { /* nothing was kept */ } },
}
