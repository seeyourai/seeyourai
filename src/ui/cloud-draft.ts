// What was typed into "Add Claude cloud" (components/CloudAccounts.tsx), kept for this tab: the steps lead to claude.ai and back, and a
// phone may load the page again on the way. The token is not part of it, nor is anything that could be one: it is shown once, and can be
// pasted into the wrong box.

import { sureSecretKinds } from '../lib/core/mask-secrets.ts'

export interface CloudDraft { name: string; label: string; repo: string; address: string; model: string }

const key = (account?: string) => `sya-add-cloud:${account ?? ''}`
const KEYS = ['name', 'label', 'repo', 'address', 'model'] as const

/** `token`: what the token field holds now. */
const mayKeep = (v: string, token: string): boolean => !/sk-ant-/i.test(v) && !sureSecretKinds(v).length && !(token.trim() && v.includes(token.trim()))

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
