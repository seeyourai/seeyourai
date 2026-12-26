// What the page sent, as a change to the API keys; null when it is none. What each value may be is checked by the desk, which says why not in words.

import type { ApiKeyChange, KeyDate } from './types.ts'

const text = (v: unknown, max = 600): v is string => typeof v === 'string' && v.length <= max
const names = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 200 && v.every(x => text(x, 100))
const may = (v: unknown, ok: (v: unknown) => boolean): boolean => v === undefined || ok(v)
const flag = (v: unknown): v is boolean => typeof v === 'boolean'
const num = (v: unknown): v is number => typeof v === 'number'
const date = (v: unknown): v is KeyDate => !!v && typeof v === 'object' && text((v as KeyDate).on, 20) && may((v as KeyDate).monthly, x => x === true)

export function parseKeyChange(b: Record<string, unknown>): ApiKeyChange | null {
  const pick = <T,>(...keys: string[]): T => Object.fromEntries(keys.filter(k => b[k] !== undefined).map(k => [k, b[k]])) as T
  const common = may(b.workspaceId, v => text(v)) && may(b.useUp, flag)
  switch (b.do) {
    case 'add': return text(b.name) && text(b.key) && num(b.amountUsd) && names(b.computers) && common && may(b.expires, date) ? pick('do', 'name', 'key', 'workspaceId', 'amountUsd', 'expires', 'useUp', 'computers') : null
    case 'change': return text(b.id) && may(b.name, v => text(v)) && may(b.key, v => text(v)) && may(b.amountUsd, num) && common && may(b.on, flag) && may(b.expires, v => v === null || date(v)) && may(b.computers, names)
      ? pick('do', 'id', 'name', 'key', 'workspaceId', 'amountUsd', 'expires', 'useUp', 'on', 'computers') : null
    case 'order': return names(b.ids) ? pick('do', 'ids') : null
    case 'remove': case 'good': return text(b.id) ? pick('do', 'id') : null
    case 'agents': return text(b.computer) && flag(b.on) ? pick('do', 'computer', 'on') : null
    case 'move-old': return text(b.name) && num(b.amountUsd) ? pick('do', 'name', 'amountUsd') : null
    case 'recount': return { do: 'recount' }
    default: return null
  }
}
