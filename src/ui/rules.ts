// An agent's Rules page, in one list: what it may do, what it asks first, what it never does. Built from what the
// existing settings already hold (its permission mode, its Telegram access list, the plain-language rules in its
// instructions file), each item saying where it comes from. Nothing is stored here: an edit is a call to the route
// the settings page already uses (applyEdit). Pure and import-free, so the tests compile it.

export type RuleGroup = 'may' | 'asks' | 'never'
export type RuleSource = 'permission' | 'access' | 'instructions'

export const GROUPS: readonly { id: RuleGroup; title: string; note: string }[] = [
  { id: 'may', title: 'May do', note: 'Goes ahead without asking' },
  { id: 'asks', title: 'Asks first', note: 'Stops and asks you' },
  { id: 'never', title: 'Never', note: 'Does not do this' },
]

export const SOURCE_LABEL: Record<RuleSource, string> = {
  permission: 'Permission setting',
  access: 'Access list',
  instructions: 'Instructions',
}

/** A change to make through a route the settings pages already call. */
export type RuleEdit =
  | { call: 'permissionMode'; mode: 'auto' | 'bypass' }
  | { call: 'telegramAccess'; change: { policy: 'pairing' | 'allowlist' | 'disabled' } | { disallow: string } }

export interface Rule {
  id: string
  group: RuleGroup
  source: RuleSource
  text: string
  /** The words on the button that makes the change. Absent with `edit`: read-only here. */
  editLabel?: string
  edit?: RuleEdit
  /** Why it is not edited here. */
  fixed?: string
  /** Asks for a confirm first (a change that lowers a guard). */
  confirm?: string
}

/** What the page reads: each part is null when its route could not be read. */
export interface RuleInputs {
  permission: { mode: 'auto' | 'bypass' | 'other' | 'unset'; value?: string; fixed: string | null; bypassHere: boolean } | null
  telegram: { enabled: boolean; access: { dmPolicy: 'pairing' | 'allowlist' | 'disabled'; allowFrom: string[]; pending: number } } | null
  /** The instructions file text, or null when it has none. */
  instructions: string | null
}

const NEVER = /\b(never|do not|don't|must not|mustn't|cannot|can't|not allowed)\b/i
const ASKS = /\b(ask(?:\s+\w+){0,2}\s+(?:first|before)|ask\s+(?:the owner|me|them|him|her)|confirm\s+(?:first|before|with)|check\s+with|get\s+(?:approval|permission|a yes|an ok)|needs?\s+(?:approval|permission|a yes))\b/i
const MAY = /\b(may|is free to|are free to|free to|allowed to|can)\b/i

/** Which group a plain-language rule belongs to; null = it says nothing about what is allowed. */
export function classifyRule(line: string): RuleGroup | null {
  if (NEVER.test(line)) return 'never'
  if (ASKS.test(line)) return 'asks'
  if (MAY.test(line)) return 'may'
  return null
}

const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim()

/** The bullet lines of an instructions file that state a rule, in file order (code blocks skipped, at most `max`). */
export function instructionRules(text: string | null, max = 40): Rule[] {
  if (!text) return []
  const out: Rule[] = []
  const seen = new Set<string>()
  let fence = false
  for (const raw of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; continue }
    if (fence) continue
    const m = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(raw)
    if (!m) continue
    const line = plain(m[1]!)
    if (line.length < 8) continue
    const group = classifyRule(line)
    if (!group || seen.has(line)) continue
    seen.add(line)
    out.push({ id: `instructions:${out.length}`, group, source: 'instructions', text: line.length > 240 ? `${line.slice(0, 237)}...` : line })
    if (out.length >= max) break
  }
  return out
}

function permissionRules(p: NonNullable<RuleInputs['permission']>): Rule[] {
  const fixed = p.fixed ?? undefined
  if (p.mode === 'bypass') {
    return [{
      id: 'permission:bypass', group: 'may', source: 'permission',
      text: 'Run any command and change any file your account can, with no permission check',
      ...(fixed ? { fixed } : { editLabel: 'Switch to auto', edit: { call: 'permissionMode', mode: 'auto' } as RuleEdit }),
    }]
  }
  const rules: Rule[] = []
  if (p.mode === 'auto') {
    rules.push({ id: 'permission:routine', group: 'may', source: 'permission', text: 'Routine work: reading, editing its own files, running ordinary commands', ...(fixed ? { fixed } : {}) })
    rules.push({
      id: 'permission:risky', group: 'asks', source: 'permission',
      text: 'Anything that looks risky: a check stops it, and it asks you in chat or on Telegram',
      ...(fixed ? { fixed } : p.bypassHere ? {
        editLabel: 'Skip all checks', edit: { call: 'permissionMode', mode: 'bypass' } as RuleEdit,
        confirm: 'Skip all permission checks? After its next restart it can run any command and change any file your account can, with no check.',
      } : {}),
    })
    return rules
  }
  rules.push({
    id: 'permission:default', group: 'asks', source: 'permission',
    text: p.mode === 'other' ? `Uses its own permission setting (--permission-mode ${p.value ?? 'custom'})` : "No permission flag: Claude Code's own default decides what it asks about",
    ...(fixed ? { fixed } : { editLabel: 'Use auto', edit: { call: 'permissionMode', mode: 'auto' } as RuleEdit }),
  })
  return rules
}

function accessRules(t: NonNullable<RuleInputs['telegram']>): Rule[] {
  if (!t.enabled) return []
  const { dmPolicy, allowFrom, pending } = t.access
  const rules: Rule[] = []
  if (dmPolicy === 'disabled') {
    rules.push({ id: 'access:disabled', group: 'never', source: 'access', text: 'Take direct messages on Telegram', editLabel: 'Allow pairing', edit: { call: 'telegramAccess', change: { policy: 'pairing' } } })
    return rules
  }
  for (const id of allowFrom) {
    rules.push({
      id: `access:allow:${id}`, group: 'may', source: 'access', text: `Be messaged on Telegram by user ${id}`,
      editLabel: 'Remove', edit: { call: 'telegramAccess', change: { disallow: id } },
      confirm: `Take user ${id} off the Telegram list? They can no longer message this agent until they pair again${dmPolicy === 'allowlist' ? ' (and pairing is off now)' : ''}.`,
    })
  }
  if (dmPolicy === 'pairing') {
    rules.push({
      id: 'access:pairing', group: 'asks', source: 'access',
      text: `Reply to a new Telegram sender: they must pair first${pending ? ` (${pending} waiting)` : ''}`,
      editLabel: 'Only the list', edit: { call: 'telegramAccess', change: { policy: 'allowlist' } },
    })
  } else {
    rules.push({
      id: 'access:allowlist', group: 'never', source: 'access', text: 'Reply to anyone on Telegram who is not on the list',
      editLabel: 'Allow pairing', edit: { call: 'telegramAccess', change: { policy: 'pairing' } },
    })
  }
  return rules
}

/** Every rule, grouped. Order inside a group: permission setting, access list, then instructions. */
export function groupRules(input: RuleInputs): Record<RuleGroup, Rule[]> {
  const all = [
    ...(input.permission ? permissionRules(input.permission) : []),
    ...(input.telegram ? accessRules(input.telegram) : []),
    ...instructionRules(input.instructions),
  ]
  return { may: all.filter(r => r.group === 'may'), asks: all.filter(r => r.group === 'asks'), never: all.filter(r => r.group === 'never') }
}

/** The routes an edit goes through: the same ones the settings pages call (api.ts). */
export interface RuleApi {
  setPermissionMode(bot: string, mode: 'auto' | 'bypass'): Promise<unknown>
  telegramAccess(bot: string, change: { policy: 'pairing' | 'allowlist' | 'disabled' } | { disallow: string }): Promise<unknown>
}

export function applyEdit(api: RuleApi, bot: string, edit: RuleEdit): Promise<unknown> {
  return edit.call === 'permissionMode' ? api.setPermissionMode(bot, edit.mode) : api.telegramAccess(bot, edit.change)
}
