// An agent's Rules page: the grouping into May do / Asks first / Never from the existing settings (permission mode,
// Telegram access list, the instructions file), the source on each item, and that an edit goes through the routes the
// settings pages already call. All invented (helperbot).

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type ReactElement } from 'react'
import { applyEdit, classifyRule, groupRules, instructionRules, type RuleApi, type RuleInputs } from '../src/ui/rules.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { RulesBody } = (await ui('components/BotRules.tsx')) as { RulesBody: (p: { bot: string; inputs: RuleInputs; onEdit?: () => void; busy?: string | null }) => ReactElement }

const INSTRUCTIONS = `# helperbot
Some prose that is not a rule. It never matters here.

## Rules
- Never share the garden plans outside the household
- Ask first before spending any money
- You may water the plants every morning
- Be kind
\`\`\`
- Never run this, it is in a code block
\`\`\`
- Do not edit **files** in [other folders](x.md)
`

const base: RuleInputs = {
  permission: { mode: 'auto', fixed: null, bypassHere: true },
  telegram: { enabled: true, access: { dmPolicy: 'allowlist', allowFrom: ['1001', '1002'], pending: 0 } },
  instructions: INSTRUCTIONS,
}

describe('classifying a rule from the instructions', () => {
  test('never, asks first and may, and a line that says nothing', () => {
    expect(classifyRule('Never share the plans')).toBe('never')
    expect(classifyRule("Don't edit other folders")).toBe('never')
    expect(classifyRule('Ask first before spending money')).toBe('asks')
    expect(classifyRule('Confirm with the owner before deleting')).toBe('asks')
    expect(classifyRule('You may water the plants')).toBe('may')
    expect(classifyRule('Be kind')).toBeNull()
  })
  test('only bullets, not code blocks or prose, in file order, with markdown stripped', () => {
    const rules = instructionRules(INSTRUCTIONS)
    expect(rules.map(r => [r.group, r.text])).toEqual([
      ['never', 'Never share the garden plans outside the household'],
      ['asks', 'Ask first before spending any money'],
      ['may', 'You may water the plants every morning'],
      ['never', 'Do not edit files in other folders'],
    ])
    expect(rules.every(r => r.source === 'instructions' && !r.edit)).toBe(true)
    expect(instructionRules(null)).toEqual([])
  })
})

describe('grouping', () => {
  test('auto mode with an access list: each item is in its group and names its source', () => {
    const g = groupRules(base)
    expect(g.may.map(r => r.source)).toEqual(['permission', 'access', 'access', 'instructions'])
    expect(g.asks.map(r => r.source)).toEqual(['permission', 'instructions'])
    expect(g.never.map(r => r.source)).toEqual(['access', 'instructions', 'instructions'])
    expect(g.may.find(r => r.text.includes('1001'))?.edit).toEqual({ call: 'telegramAccess', change: { disallow: '1001' } })
  })
  test('bypass is a may-do the owner can switch back to auto; a fixed setting is not editable', () => {
    expect(groupRules({ ...base, permission: { mode: 'bypass', fixed: null, bypassHere: true } }).may[0]!.edit).toEqual({ call: 'permissionMode', mode: 'auto' })
    const fixed = groupRules({ ...base, permission: { mode: 'auto', fixed: 'Set by its launch command.', bypassHere: true } })
    expect(fixed.asks[0]!.edit).toBeUndefined()
    expect(fixed.asks[0]!.fixed).toBe('Set by its launch command.')
  })
  test('skipping all checks is offered only where bypass may be chosen, and asks to confirm', () => {
    const risky = (bypassHere: boolean) => groupRules({ ...base, permission: { mode: 'auto', fixed: null, bypassHere } }).asks[0]!
    expect(risky(true).edit).toEqual({ call: 'permissionMode', mode: 'bypass' })
    expect(risky(true).confirm).toBeTruthy()
    expect(risky(false).edit).toBeUndefined()
  })
  test('pairing asks first; disabled is a never; Telegram off lists nothing from access', () => {
    const t = (dmPolicy: 'pairing' | 'disabled', enabled = true): RuleInputs => ({ ...base, instructions: null, permission: null, telegram: { enabled, access: { dmPolicy, allowFrom: [], pending: 2 } } })
    expect(groupRules(t('pairing')).asks[0]!.text).toContain('(2 waiting)')
    expect(groupRules(t('disabled')).never[0]!.edit).toEqual({ call: 'telegramAccess', change: { policy: 'pairing' } })
    expect(groupRules(t('pairing', false))).toEqual({ may: [], asks: [], never: [] })
  })
  test('a part that could not be read leaves the rest', () => {
    const g = groupRules({ permission: null, telegram: null, instructions: INSTRUCTIONS })
    expect(g.may.length + g.asks.length + g.never.length).toBe(4)
  })
})

describe('edits call the existing routes', () => {
  test('a permission change is setPermissionMode; an access change is telegramAccess', async () => {
    const calls: unknown[][] = []
    const api: RuleApi = {
      setPermissionMode: async (...a) => { calls.push(['setPermissionMode', ...a]) },
      telegramAccess: async (...a) => { calls.push(['telegramAccess', ...a]) },
    }
    const g = groupRules(base)
    await applyEdit(api, 'helperbot', g.asks[0]!.edit!)
    await applyEdit(api, 'helperbot', g.may.find(r => r.text.includes('1002'))!.edit!)
    await applyEdit(api, 'helperbot', g.never.find(r => r.source === 'access')!.edit!)
    expect(calls).toEqual([
      ['setPermissionMode', 'helperbot', 'bypass'],
      ['telegramAccess', 'helperbot', { disallow: '1002' }],
      ['telegramAccess', 'helperbot', { policy: 'pairing' }],
    ])
  })
  test('the real api object has both routes', async () => {
    const { api } = (await ui('api.ts')) as { api: Record<string, unknown> }
    expect(typeof api.setPermissionMode).toBe('function')
    expect(typeof api.telegramAccess).toBe('function')
  })
})

describe('the page', () => {
  const html = renderToStaticMarkup(createElement(RulesBody, { bot: 'helperbot', inputs: base, onEdit: () => {} }))
  test('three groups, in order, each item with its source', () => {
    const at = (s: string) => html.indexOf(s)
    expect(at('May do')).toBeGreaterThan(-1)
    expect(at('May do')).toBeLessThan(at('Asks first'))
    expect(at('Asks first')).toBeLessThan(at('>Never<'))
    expect(html).toContain('Permission setting')
    expect(html).toContain('Access list')
    expect(html).toContain('Instructions')
  })
  test('instructions items are read-only and link to the editor; the others have a button', () => {
    expect(html).toContain('href="/bot/helperbot/about"')
    expect(html.match(/Edit in instructions/g)!.length).toBe(4)
    expect(html.match(/data-testid="rule-edit"/g)!.length).toBe(4)
    const readOnly = renderToStaticMarkup(createElement(RulesBody, { bot: 'helperbot', inputs: base }))
    expect(readOnly).not.toContain('rule-edit')
  })
})

test('removing someone from the Telegram list asks first', () => {
  const g = groupRules({ permission: null, telegram: { enabled: true, access: { dmPolicy: 'allowlist', allowFrom: ['1001'], pending: 0 } }, instructions: null })
  const remove = g.may.find(r => r.id === 'access:allow:1001')!
  expect(remove.confirm).toContain('user 1001')
})
