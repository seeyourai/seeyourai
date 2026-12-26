import { maskAccount } from './accounts.ts'
import type { AccountRefusal } from './account-choice.ts'
import { AI_TOOLS, type AiSetup, type ClaudeAccountChange, type ClaudeAccountView } from './types.ts'

/**
 * The same setup as anyone below an Owner session sees it, and as it leaves this computer for a
 * peer or a worker's primary: each account masked (sa•••my@example.com · 3f2a), the organisation left out,
 * the plan kept. Only an Owner session on this computer sees an account in full.
 */
export function withoutAccounts(setup: AiSetup): AiSetup {
  return {
    ...setup,
    tools: setup.tools.map(t => {
      if (!t.signedIn || t.signedIn === 'unknown') return t
      const { account, plan } = t.signedIn
      return { ...t, signedIn: { account: account && maskAccount(account), plan, ...(t.signedIn.org !== undefined ? { org: null } : {}) } }
    }),
  }
}


type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const text = (v: unknown, min = 0, max = 256): v is string => typeof v === 'string' && v.length >= min && v.length <= max
const textOrNull = (v: unknown): v is string | null => v === null || text(v)
const timestamp = (v: unknown): v is string => text(v) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(v) && !Number.isNaN(Date.parse(v))
const pct = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100
const list = (v: unknown, max: number): unknown[] | null => (Array.isArray(v) && v.length <= max ? v : null)

function parseWindow(v: unknown): AiSetup['tools'][number]['usage'] extends (infer W)[] | null ? W | null : never {
  const w = obj(v)
  if (!w || !text(w.group) || !text(w.window) || !text(w.windowLabel) || !pct(w.pct) || !pct(w.remainingPct)) return null
  if (w.resetsAt !== null && !timestamp(w.resetsAt)) return null
  return { group: w.group, window: w.window, windowLabel: w.windowLabel, pct: w.pct, remainingPct: w.remainingPct, resetsAt: w.resetsAt } as never
}

function parseModel(v: unknown) {
  const m = obj(v)
  if (!m || !text(m.id, 1) || !text(m.label)) return null
  if (m.efforts === undefined) return { id: m.id, label: m.label }
  const efforts = list(m.efforts, 32)
  if (!efforts || !efforts.every(e => text(e))) return null
  return { id: m.id, label: m.label, efforts: efforts as string[] }
}

function parseTool(v: unknown) {
  const t = obj(v)
  if (!t || !(AI_TOOLS as readonly unknown[]).includes(t.id)) return null
  let installed: { version: string | null } | null = null
  if (t.installed !== null) {
    const i = obj(t.installed)
    if (!i || !textOrNull(i.version)) return null
    installed = { version: i.version }
  }
  let signedIn: unknown = null
  if (t.signedIn === 'unknown') signedIn = 'unknown'
  else if (t.signedIn !== null) {
    const s = obj(t.signedIn)
    if (!s || !textOrNull(s.account) || !textOrNull(s.plan)) return null
    if (s.org !== undefined && !textOrNull(s.org)) return null
    signedIn = { account: s.account, plan: s.plan, ...(s.org !== undefined ? { org: s.org } : {}) }
  }
  let usage: unknown[] | null = null
  if (t.usage !== null) {
    const raw = list(t.usage, 128)
    if (!raw) return null
    usage = raw.map(parseWindow)
    if (usage.some(w => w === null)) return null
  }
  const rawModels = list(t.models, 4096)
  if (!rawModels) return null
  const models = rawModels.map(parseModel)
  if (models.some(m => m === null)) return null
  const out: Obj = { id: t.id, installed, signedIn, usage, models }
  if (t.problem !== undefined) {
    if (!text(t.problem, 0, 512)) return null
    out.problem = t.problem
  }
  return out
}

/** Validate and copy only the fields this dashboard knows how to display. */
export function parseAiSetup(value: unknown): AiSetup | null {
  const s = obj(value)
  if (!s || !text(s.computer, 1) || !timestamp(s.readAt)) return null
  if (!Array.isArray(s.tools) || s.tools.length !== AI_TOOLS.length) return null
  const tools = s.tools.map(parseTool)
  if (tools.some(t => t === null) || new Set(tools.map(t => t!.id)).size !== AI_TOOLS.length) return null
  return { computer: s.computer, readAt: s.readAt, tools } as unknown as AiSetup
}

/** The windows of a meter; null = none known, undefined = not windows at all. */
export function parseUsage(value: unknown): ClaudeAccountView['usage'] | undefined {
  if (value === null) return null
  const windows = list(value, 32)?.map(parseWindow)
  return !windows || windows.some(w => w === null) ? undefined : windows as ClaudeAccountView['usage']
}

const time = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
export function parseRefusal(value: unknown): AccountRefusal | null {
  const r = obj(value)
  if (!r || !time(r.at) || (r.until !== undefined && !time(r.until))) return null
  return { at: r.at, ...(r.until !== undefined ? { until: r.until } : {}), ...(r.signIn === true ? { signIn: true as const } : {}) }
}

/** Another computer's report of its Claude accounts, or null when it is not one. Only the known fields are kept. */
export function parseClaudeAccounts(value: unknown): ClaudeAccountView[] | null {
  const raw = list(value, 16)
  if (!raw?.length) return null
  const out: ClaudeAccountView[] = []
  for (const v of raw) {
    const a = obj(v)
    if (!a || !text(a.id, 1, 32) || !/^[a-z0-9-]+$/.test(a.id) || !text(a.name, 1, 24) || typeof a.first !== 'boolean' || typeof a.primary !== 'boolean') return null
    if ((a.signedIn !== null && typeof a.signedIn !== 'boolean') || !textOrNull(a.plan) || (a.on !== undefined && typeof a.on !== 'boolean')) return null
    const usage = parseUsage(a.usage)
    const refused = a.refused === undefined ? undefined : parseRefusal(a.refused)
    if (usage === undefined || refused === null || (a.readAt !== undefined && a.readAt !== null && !timestamp(a.readAt))) return null
    out.push({
      id: a.id, name: a.name, first: a.first, primary: a.primary, ...(a.on !== undefined ? { on: a.on } : {}), signedIn: a.signedIn, plan: a.plan, usage,
      // Absent = an older release. Only a masked name is kept: anything else is as if not known.
      ...(a.account !== undefined ? { account: typeof a.account === 'string' && a.account.includes('•••') && a.account.length <= 128 ? a.account : null } : {}),
      ...(a.readAt !== undefined ? { readAt: a.readAt } : {}), ...(refused ? { refused } : {}),
    })
  }
  // One is used, or every one is off.
  return new Set(out.map(a => a.id)).size === out.length && out.filter(a => a.primary).length === (out.every(a => a.on === false) ? 0 : 1) ? out : null
}

const ACCOUNT_ID_RE = /^(?:first|a-[0-9a-f]{8})$/
const accountId = (v: unknown): v is string => typeof v === 'string' && ACCOUNT_ID_RE.test(v)

/** What the owner asks to change about a computer's Claude accounts, or null when it is not that. Always the same fields in the same order: a worker's command is compared and signed by them. */
export function parseAccountChange(value: unknown): ClaudeAccountChange | null {
  const c = obj(value)
  if (!c) return null
  switch (c.do) {
    case 'use': case 'on': case 'off': return accountId(c.id) ? { do: c.do, id: c.id } : null
    case 'order': { const ids = list(c.ids, 16); return ids?.length && ids.every(accountId) ? { do: 'order', ids } : null }
    case 'name': return accountId(c.id) && text(c.name, 0, 64) ? { do: 'name', id: c.id, name: c.name.trim() } : null
    case 'next': return typeof c.on === 'boolean' ? { do: 'next', on: c.on } : null
    default: return null
  }
}
