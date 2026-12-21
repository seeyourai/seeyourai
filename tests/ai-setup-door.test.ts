// The AI setup piece through its doors (src/ai-setup): another computer's answer is checked, and an agent's sign-in trouble is told once.

import { describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { authOutageTold, maskAccount, parseAiSetup, readAuth, withoutAccounts } from '../src/ai-setup/index.ts'
import { SAYS_NOT_SIGNED_IN, SIGN_IN_COMMAND, SIGN_IN_LINE, signInFix } from '../src/ai-setup/view.ts'
import { mkdtempSync } from './tmp'

test('what is not an answer from a computer is null, whatever it is', () => {
  for (const junk of [null, undefined, 1, 'x', [], {}, { tools: 'all' }, { tools: [{ id: 'no-such-tool' }] }]) expect(parseAiSetup(junk)).toBeNull()
})

test('an account shown is never the whole address', () => {
  const shown = maskAccount('someone.long@example.com')
  expect(shown).not.toContain('someone.long')
})

test('withoutAccounts masks every account, leaves the organisation out, and keeps the plan', () => {
  const tool = { id: 'codex' as const, installed: { version: '1.0.0' }, usage: null, models: [], signedIn: { account: 'someone.long@example.com', plan: 'Pro', org: 'Example Org' } }
  const [seen] = withoutAccounts({ computer: 'demo-host', readAt: '2030-01-01T00:00:00Z', tools: [tool] }).tools
  expect(JSON.stringify(seen)).not.toContain('someone.long')
  expect(seen!.signedIn).toMatchObject({ plan: 'Pro', org: null })
})

describe('authOutageTold(ctx)', () => {
  const agent = (outage: object | null, raw: Record<string, string> = {}) => {
    const stateDir = mkdtempSync('ai-setup-door-')
    if (outage) writeFileSync(join(stateDir, 'auth-health.json'), JSON.stringify({ v: 1, outage, pendingRecovery: null }))
    return { stateDir, raw }
  }
  const outage = { key: 'k', kind: 'authentication_failed', start: '2030-01-01T00:00:00Z', text: 'x', alerted: true }

  test('no record, or a broken one: no', () => {
    expect(authOutageTold(agent(null))).toBe(false)
    const a = agent(null)
    writeFileSync(join(a.stateDir, 'auth-health.json'), '{"outa')
    expect(authOutageTold(a)).toBe(false)
  })
  test('failing now: yes; already failing at the first look: no, that one is never told', () => {
    expect(authOutageTold(agent(outage))).toBe(true)
    expect(authOutageTold(agent({ ...outage, seeded: true }))).toBe(false)
  })
})

test('an agent with an API key in its settings pays with it, and the key itself is not in the answer', async () => {
  const dir = mkdtempSync('ai-setup-auth-')
  const auth = await readAuth({ botDir: dir, botCmd: 'claude', env: { ANTHROPIC_API_KEY: 'sk-ant-not-a-real-key' }, claudeHome: dir, home: dir })
  expect(JSON.stringify(auth)).not.toContain('sk-ant-not-a-real-key')
})

test('every surface gives the same instruction to sign in', () => {
  expect(SIGN_IN_LINE).toContain(SIGN_IN_COMMAND)
  expect(signInFix('Then restart it.')).toMatchObject({ command: SIGN_IN_COMMAND, text: expect.stringContaining('Then restart it.') })
  expect(SAYS_NOT_SIGNED_IN.test('Not logged in · Please run /login')).toBe(true)
})
