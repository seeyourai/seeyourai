// The front doors of src/agent-settings (index.ts, launch.ts, defaults.ts, view.ts), on a made-up home in a temp folder.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BillingError, PermissionsError, readBilling, readPermissionState, setBilling, setPermissions } from '../src/agent-settings/index.ts'
import { billingLaunchCmd, billsKey, contextWindowLaunchCmd, modelOf, permissionModeOf, withFlagValue } from '../src/agent-settings/launch.ts'
import { installDefaultsLaunchCmd, parseDefaultsPatch, readDefaults, writeDefaults } from '../src/agent-settings/defaults.ts'
import { permissionPendingText, permissionWords } from '../src/agent-settings/view.ts'
import { mkdtempSync } from './tmp.ts'

function home(agents: Record<string, string>) {
  const h = mkdtempSync('/tmp/agent-settings-door-')
  mkdirSync(join(h, 'bots'))
  mkdirSync(join(h, 'claude-home'))
  for (const [name, env] of Object.entries(agents)) writeFileSync(join(h, 'bots', `${name}.env`), env)
  return { h, botsDir: join(h, 'bots'), claudeHome: join(h, 'claude-home'), decl: (n: string) => readFileSync(join(h, 'bots', `${n}.env`), 'utf8') }
}

describe('index.ts', () => {
  test('permissions: read, switched in the launch command and kept as the choice; a second switch changes nothing', async () => {
    const { botsDir, claudeHome, decl } = home({ helperbot: 'BOT_CMD=claude --dangerously-skip-permissions\n' })
    const p = { botsDir, bot: 'helperbot', claudeHome }
    expect(await readPermissionState(p)).toMatchObject({ bot: 'helperbot', mode: 'bypass', fixed: null })
    expect(await setPermissions(p, 'auto')).toEqual({ changed: true, mode: 'auto' })
    expect(decl('helperbot')).toContain('PERMISSIONS=auto')
    expect((await readPermissionState(p)).mode).toBe('auto')
    expect(await setPermissions(p, 'auto')).toEqual({ changed: false, mode: 'auto' })
    await expect(setPermissions({ ...p, bot: 'nobody' }, 'auto')).rejects.toBeInstanceOf(PermissionsError)
  })

  test('permissions are fixed for an agent on a local model', async () => {
    const { botsDir, claudeHome } = home({ local: 'BOT_CMD=claude\nBOT_PROVIDER=ollama\n' })
    const s = await readPermissionState({ botsDir, bot: 'local', claudeHome })
    expect(s.fixed).toBeTruthy()
    await expect(setPermissions({ botsDir, bot: 'local', claudeHome }, 'bypass')).rejects.toMatchObject({ status: 409 })
  })

  test('billing: a key is checked before anything is written, saved, then billed; the key is never shown', async () => {
    const { h, botsDir, decl } = home({ helperbot: 'BOT_CMD=claude\n' })
    const p = { seeyouraiHome: h, botsDir, bot: 'helperbot' }
    expect(await readBilling(p)).toMatchObject({ to: 'plan', hasKey: false, applies: true })
    await expect(setBilling(p, { to: 'api-key' })).rejects.toThrow('Save an API key first')
    await expect(setBilling(p, { key: 'not a key' })).rejects.toBeInstanceOf(BillingError)
    expect(decl('helperbot')).toBe('BOT_CMD=claude\n')
    expect(await setBilling(p, { key: 'sk-demo-0123456789', to: 'api-key' })).toEqual({ changed: true })
    const now = await readBilling(p)
    expect(now).toMatchObject({ to: 'api-key', hasKey: true })
    expect(JSON.stringify(now)).not.toContain('sk-demo')
  })
})

describe('launch.ts', () => {
  test('what a command says, and what a setting adds to it', () => {
    expect(modelOf('claude --model opus --effort high')).toBe('opus')
    expect(modelOf('claude')).toBe(null)
    expect(withFlagValue('claude --model opus', '--model', 'sonnet')).toBe('claude --model sonnet')
    expect([permissionModeOf('claude --permission-mode auto').mode, permissionModeOf('claude --dangerously-skip-permissions').mode, permissionModeOf('claude').mode])
      .toEqual(['auto', 'bypass', 'unset'])
    const raw = { BOT_BILL_TO: 'api-key', BOT_ANTHROPIC_API_KEY: 'sk-demo-0123456789' }
    expect(billsKey(raw)).toBe(true)
    expect(billingLaunchCmd('claude', raw, '/h', 'helperbot')).toBe("claude --settings '/h/billing/helperbot/settings.json'")
    expect(billingLaunchCmd('claude', {}, '/h', 'helperbot')).toBe('claude')
    expect(contextWindowLaunchCmd('claude', {})).toBe('claude')
  })
})

describe('defaults.ts', () => {
  test('read, written and read again; a patch from the page is checked first', async () => {
    const { h } = home({})
    expect(readDefaults(h)).toMatchObject({ model: null, effort: null, permissionMode: null })
    expect(parseDefaultsPatch({ colour: 'red' })).toHaveProperty('error')
    expect(parseDefaultsPatch({})).toEqual({ error: 'nothing to change' })
    const r = parseDefaultsPatch({ model: 'sonnet', permissionMode: 'auto' })
    if (!('patch' in r)) throw new Error(r.error)
    await writeDefaults(h, r.patch)
    const d = readDefaults(h)
    expect(d).toMatchObject({ model: 'sonnet', permissionMode: 'auto' })
    // An agent that sets nothing gets them; one that sets its own model keeps it.
    expect(installDefaultsLaunchCmd('claude', {}, d)).toBe('claude --permission-mode auto --model sonnet')
    expect(installDefaultsLaunchCmd('claude --model opus', {}, d)).toBe('claude --permission-mode auto --model opus')
  })
})

describe('view.ts', () => {
  test('the words for its permissions now and at its next restart', () => {
    expect(permissionWords({ mode: 'auto' } as never)).toBe('auto mode')
    expect(permissionWords(undefined)).toBe(null)
    expect(permissionPendingText({ mode: 'auto', pending: true } as never)).toContain('Switches to auto mode at its next restart')
    expect(permissionPendingText({ mode: 'auto' } as never)).toBe(null)
  })
})
