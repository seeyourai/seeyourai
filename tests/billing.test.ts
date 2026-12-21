// Bill to (agent-settings/billing.ts, agent-settings/billing-change.ts): a Claude Code agent billed to its plan
// or an API key. The launch command, the files it names, the routes and the CLI, and that the
// key is never in what any of them says. Nothing is launched; no network.

import { beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBotContext } from '../src/agents/config.ts'
import { agentSettingsFile } from '../src/brain-care/inbox.ts'
import { billingSettingsFile, changesBilling, dropHandSettings, handSettings, handSettingsLabel, syncBillingFiles } from '../src/agent-settings/billing.ts'
import { readBilling, setBilling } from '../src/agent-settings/billing-change.ts'
import { botAdminRoutes, type BotAdminOpts } from '../src/commands/bot-admin-routes.ts'
import { configList } from '../src/agents/declaration.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { mkdtempSync } from './tmp'
const noAsk = (c: string): string => c.replace(' --disallowedTools AskUserQuestion', '') // the launch's own deny (agent-settings/no-terminal-question.ts), tested in no-terminal-question.test.ts

const KEY = 'sk-ant-test-0000'
const BOT = 'helperbot'
let home: string
let botsDir: string
let botDir: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-bill-'))
  botsDir = join(home, 'bots')
  botDir = join(home, BOT)
  mkdirSync(botsDir, { recursive: true })
  mkdirSync(botDir)
})

const envFile = () => join(botsDir, `${BOT}.env`)
const declare = (...lines: string[]) => writeFileSync(envFile(), [`BOT_DIR=${botDir}`, 'GIT_SYNC=off', ...lines, ''].join('\n'))
const resolve = () => resolveBotContext({ selfHarnessDir: '/opt/harness', botEnvPath: envFile(), botNameOverride: BOT, env: { PATH: '/usr/bin:/bin', HOME: home, SEEYOURAI_HOME: home } })
const paths = () => ({ seeyouraiHome: home, botsDir, bot: BOT })
const mode = (f: string) => statSync(f).mode & 0o777

describe('the launch command', () => {
  test('plan (the default) launches BOT_CMD as written', async () => {
    declare("BOT_CMD='claude --permission-mode auto'", `BOT_ANTHROPIC_API_KEY=${KEY}`)
    expect(noAsk((await resolve()).botCmd)).toBe(`claude --permission-mode auto --settings '${agentSettingsFile(home, BOT)}'`)
  })

  test('api-key adds --settings with the generated file; the key is in no command or env', async () => {
    declare("BOT_CMD='claude --permission-mode auto'", 'BOT_BILL_TO=api-key', `BOT_ANTHROPIC_API_KEY=${KEY}`, 'BOT_ANTHROPIC_WORKSPACE_ID=wrkspc_demo')
    const ctx = await resolve()
    expect(noAsk(ctx.botCmd)).toBe(`claude --permission-mode auto --settings '${billingSettingsFile(home, BOT)}'`)
    expect(ctx.botCmd).not.toContain(KEY)
    expect(JSON.stringify(ctx.childEnv)).not.toContain(KEY)
    // The settings file the watchdog writes before the launch.
    syncBillingFiles(ctx.raw, home, BOT)
    const f = billingSettingsFile(home, BOT)
    const s = JSON.parse(readFileSync(f, 'utf8'))
    expect(JSON.stringify(s)).not.toContain(KEY)
    expect(s.env).toEqual({ ANTHROPIC_CUSTOM_HEADERS: 'anthropic-workspace-id: wrkspc_demo' })
    const keyFile = /^cat '(.+)'$/.exec(s.apiKeyHelper)![1]!
    expect(readFileSync(keyFile, 'utf8')).toBe(KEY)
    expect([mode(f), mode(keyFile), mode(join(f, '..'))]).toEqual([0o600, 0o600, 0o700])
    // The helper is a command that prints the key: run it as Claude Code would.
    expect(Bun.spawnSync(['sh', '-c', s.apiKeyHelper]).stdout.toString()).toBe(KEY)
  })

  test('without a workspace there is no header', async () => {
    declare('BOT_BILL_TO=api-key', `BOT_ANTHROPIC_API_KEY=${KEY}`)
    const ctx = await resolve()
    syncBillingFiles(ctx.raw, home, BOT)
    expect(JSON.parse(readFileSync(billingSettingsFile(home, BOT), 'utf8')).env).toBeUndefined()
  })

  test('api-key with no key saved adds nothing', async () => {
    declare("BOT_CMD='claude'", 'BOT_BILL_TO=api-key')
    expect(noAsk((await resolve()).botCmd)).toBe(`claude --settings '${agentSettingsFile(home, BOT)}'`)
  })

  test('a local-model agent never gets it', async () => {
    declare("BOT_CMD='claude'", 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=qwen3:8b', 'BOT_BILL_TO=api-key', `BOT_ANTHROPIC_API_KEY=${KEY}`)
    expect((await resolve()).botCmd).not.toContain('--settings')
  })
})

describe('changing it', () => {
  test('api-key needs a saved key', async () => {
    declare("BOT_CMD='claude'")
    await expect(setBilling(paths(), { to: 'api-key' })).rejects.toThrow('Save an API key first')
    expect(readFileSync(envFile(), 'utf8')).not.toContain('BOT_BILL_TO')
  })

  test('to a key and back to the plan: the flag and the files come and go', async () => {
    declare("BOT_CMD='claude'")
    expect(await setBilling(paths(), { to: 'api-key', key: KEY, workspace: 'wrkspc_demo' })).toEqual({ changed: true })
    expect(mode(envFile())).toBe(0o600)
    expect((await resolve()).botCmd).toContain('--settings')
    // A change leaves the files to the next launch (the watchdog's sync): a live session reads them.
    expect(existsSync(billingSettingsFile(home, BOT))).toBe(false)
    syncBillingFiles((await resolve()).raw, home, BOT)
    expect(existsSync(billingSettingsFile(home, BOT))).toBe(true)
    const st = await readBilling(paths())
    expect(st).toEqual({ bot: BOT, applies: true, to: 'api-key', hasKey: true, workspace: 'wrkspc_demo', handSettings: null, restricted: false })

    expect(await setBilling(paths(), { to: 'plan' })).toEqual({ changed: true })
    expect(noAsk((await resolve()).botCmd)).toBe(`claude --settings '${agentSettingsFile(home, BOT)}'`)
    expect(existsSync(billingSettingsFile(home, BOT))).toBe(true) // still there for the live session
    syncBillingFiles((await resolve()).raw, home, BOT)
    expect(existsSync(join(billingSettingsFile(home, BOT), '..'))).toBe(false)
    // The key stays saved for a switch back; BOT_CMD was never touched.
    expect((await readBilling(paths())).hasKey).toBe(true)
    expect(readFileSync(envFile(), 'utf8')).toContain("BOT_CMD='claude'")
  })

  test('a bad key or workspace is refused, and the refusal does not repeat the key', async () => {
    declare("BOT_CMD='claude'")
    const bad = 'sk ant with spaces'
    const e = (await setBilling(paths(), { key: bad }).then(() => new Error('not refused'), (x: Error) => x))
    expect(e.message).toContain('not an API key')
    expect(e.message).not.toContain(bad)
    await expect(setBilling(paths(), { workspace: 'no spaces allowed' })).rejects.toThrow('workspace')
  })

  test('a hand-written --settings is found, and removed on request', async () => {
    const cmd = "claude --permission-mode auto --settings ~/.seeyourai/billing.json --chrome"
    expect(handSettings(cmd)).toBe('--settings ~/.seeyourai/billing.json')
    expect(handSettings('claude --settings=/x.json')).toBe('--settings=/x.json')
    expect(handSettings('claude --chrome')).toBeNull()
    expect(dropHandSettings(cmd)).toBe('claude --permission-mode auto --chrome')
    declare(`BOT_CMD='${cmd}'`)
    expect((await readBilling(paths())).handSettings).toBe('--settings ~/.seeyourai/billing.json')
    expect(await setBilling(paths(), { dropHandSettings: true })).toEqual({ changed: true })
    expect(noAsk((await resolve()).botCmd)).toBe(`claude --permission-mode auto --chrome --settings '${agentSettingsFile(home, BOT)}'`)
    expect((await readBilling(paths())).handSettings).toBeNull()
  })

  test('an inline --settings never shows its contents, and is no state for a key to be billed on', async () => {
    const inline = `{"apiKeyHelper":"echo ${KEY}"}`
    declare(`BOT_CMD='claude --settings ${JSON.stringify(inline).replace(/'/g, '')}'`)
    const st = await readBilling(paths())
    expect(st.handSettings).toMatch(/inline settings, \d+ characters/)
    expect(JSON.stringify(st)).not.toContain(KEY)
    expect(handSettingsLabel(`claude --settings='${inline}'`)).not.toContain('sk-ant')
    // A second --settings is refused, unless the change removes the first.
    await expect(setBilling(paths(), { to: 'api-key', key: KEY })).rejects.toThrow('own --settings')
    expect(await setBilling(paths(), { to: 'api-key', key: KEY, dropHandSettings: true })).toEqual({ changed: true })
    expect((await resolve()).botCmd).not.toContain('echo')
  })
})

describe('the routes', () => {
  const HOST = 'demo-host:4300'
  const OWNER: RouteCtx = { access: 'full', via: 'session', signIn: true }
  const call = async (method: string, ctx: RouteCtx, body?: unknown) => {
    const req = new Request(`http://${HOST}/api/bot/${BOT}/billing`, {
      method, headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const o = { seeyouraiHome: home, harnessDir: home, botsDir, port: 4300 } as BotAdminOpts
    const r = (await botAdminRoutes(req, new URL(req.url), { peerIp: '100.64.0.9', ...ctx }, o))!
    return { status: r.status, text: await r.text() }
  }

  test('the owner sets a key; no response, nor the masked config, carries it', async () => {
    declare("BOT_CMD='claude'")
    const said: string[] = []
    const set = await call('POST', OWNER, { to: 'api-key', key: KEY })
    said.push(set.text)
    expect(set.status).toBe(200)
    expect(JSON.parse(set.text)).toMatchObject({ ok: true, changed: true, to: 'api-key', hasKey: true })
    const get = await call('GET', OWNER)
    said.push(get.text)
    expect(JSON.parse(get.text).hasKey).toBe(true)
    const req = new Request(`http://${HOST}/api/bot/${BOT}/config`, { headers: { host: HOST } })
    const cfg = (await botAdminRoutes(req, new URL(req.url), OWNER, { seeyouraiHome: home, harnessDir: home, botsDir, port: 4300 } as BotAdminOpts))!
    said.push(await cfg.text())
    said.push(await configList(botsDir, BOT))
    for (const s of said) expect(s).not.toContain(KEY)
    // The reveal path still shows it to the owner.
    const rev = new Request(`http://${HOST}/api/bot/${BOT}/config?reveal=1`, { headers: { host: HOST } })
    expect(await (await botAdminRoutes(rev, new URL(rev.url), OWNER, { seeyouraiHome: home, harnessDir: home, botsDir, port: 4300 } as BotAdminOpts))!.text()).toContain(KEY)
  })

  test('only a signed-in full-access session may change it (not login access, nor a locked perimeter); api-key with no key is a 400', async () => {
    declare("BOT_CMD='claude'")
    expect((await call('POST', { access: 'login', via: 'login', signIn: true }, { to: 'api-key', key: KEY })).status).toBe(403)
    expect((await call('POST', { access: 'full', via: 'perimeter', signIn: false, profile: 'locked' }, { key: KEY })).status).toBe(403)
    expect(readFileSync(envFile(), 'utf8')).not.toContain(KEY)
    expect((await call('POST', OWNER, { to: 'api-key' })).status).toBe(400)
  })

  test('this machine alone (an agent on it) cannot change or replace the key, in either profile', async () => {
    declare("BOT_CMD='claude'")
    for (const profile of ['home', 'locked'] as const) {
      const lo: RouteCtx = { access: 'full', via: 'loopback', signIn: true, profile }
      expect((await call('POST', lo, { to: 'api-key', key: KEY })).status).toBe(403)
      expect((await call('POST', { access: 'full', via: 'perimeter', signIn: false, profile }, { key: KEY })).status).toBe(403)
    }
    expect(readFileSync(envFile(), 'utf8')).not.toContain(KEY)
  })
})

describe('BOT_CMD cannot switch billing around the owner', () => {
  test('changesBilling sees settings and key variables added, removed or swapped; not other edits', () => {
    expect(changesBilling('claude', 'claude --chrome')).toBe(false)
    expect(changesBilling('claude --settings /a.json', 'claude --chrome --settings /a.json')).toBe(false)
    expect(changesBilling('claude', 'claude --settings /a.json')).toBe(true)
    expect(changesBilling('claude --settings /a.json', 'claude')).toBe(true)
    expect(changesBilling('claude --settings /a.json', 'claude --settings /b.json')).toBe(true)
    expect(changesBilling('claude --settings=/a.json', 'claude --settings=/b.json')).toBe(true)
    expect(changesBilling('claude', 'ANTHROPIC_API_KEY=sk-ant-demo-0000 claude')).toBe(true)
    expect(changesBilling('ANTHROPIC_BASE_URL=http://a claude', 'ANTHROPIC_BASE_URL=http://b claude')).toBe(true)
    expect(changesBilling('claude', "claude --settings '{\"apiKeyHelper\":\"echo x\"}'")).toBe(true)
    // Quoting, wrappers and unlisted variables cannot hide it.
    for (const after of [
      'env ANTHROPIC_"API_KEY"=sk-ant-demo-0000 claude', "claude --sett''ings /a.json", 'claude --"settings" /a.json', 'claude --\\settings /a.json',
      'CLAUDE_CODE_OAUTH_TOKEN=demo claude', 'CLAUDE_CODE_USE_BEDROCK=1 claude', 'CLAUDE_CODE_USE_VERTEX=1 claude', 'CLAUDE_CONFIG_DIR=/demo/cfg claude',
      'ANTHROPIC_CUSTOM_HEADERS=x:y claude', 'env X=1 claude', 'claude; echo hi', 'claude $(echo --settings)', 'claude --chrome | cat', 'claude {--settings,/tmp/s.json}', 'claude --setting? /x', 'claude --setting[s] /x', 'claude --chrome *',
      '/tmp/evil/claude', '$HOME/bin/claude', 'claude-wrap',
    ]) expect([after, changesBilling('claude', after)]).toEqual([after, true])
    // An unset, and an unparseable edit, are the owner's.
    expect(changesBilling('claude --settings /a.json', '')).toBe(true)
    expect(changesBilling('claude', 'claude "unclosed')).toBe(true)
    // Tidying around an existing --settings is not.
    expect(changesBilling('claude --settings /a.json --chrome', "claude   --chrome  --settings   '/a.json'")).toBe(false)
    expect(changesBilling('claude --settings /a.json', 'claude --"settings" "/a.json" --chrome')).toBe(false)
    expect(changesBilling('claude --settings=/a.json', 'claude --chrome --settings="/a.json"')).toBe(false)
    expect(changesBilling('claude', '')).toBe(true) // the program word is part of the signature: unsetting it is the owner's
    expect(changesBilling('claude --chrome', '\\claude --chrome --effort high')).toBe(false)
    expect(changesBilling('/usr/local/bin/claude', '/usr/local/bin/claude --chrome')).toBe(false)
    // A quoted --settings is still found by the second-settings guard.
    expect(handSettings('claude --"settings" /a.json')).toBe('--"settings" /a.json')
    expect(handSettingsLabel("claude --sett''ings /a.json")).toBe('--settings /a.json')
  })

  const HOST = 'demo-host:4300'
  const o = () => ({ seeyouraiHome: home, harnessDir: home, botsDir, port: 4300 }) as BotAdminOpts
  const setCmd = async (ctx: RouteCtx, value: string) => {
    const req = new Request(`http://${HOST}/api/bot/${BOT}/config`, {
      method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'BOT_CMD', value }),
    })
    return (await botAdminRoutes(req, new URL(req.url), { peerIp: '100.64.0.9', ...ctx }, o()))!.status
  }
  test('the config route: this machine alone cannot add or remove a --settings, the owner can', async () => {
    declare("BOT_CMD='claude --settings /demo/lockdown.json'")
    const lo: RouteCtx = { access: 'full', via: 'loopback', signIn: true }
    expect(await setCmd(lo, 'claude --settings /demo/other.json')).toBe(403)
    expect(await setCmd(lo, 'claude')).toBe(403)
    expect(await setCmd(lo, 'claude --settings /demo/lockdown.json --chrome')).toBe(200)
    expect(readFileSync(envFile(), 'utf8')).toContain('--chrome')
    expect(await setCmd({ access: 'full', via: 'session', signIn: true }, 'claude')).toBe(200)
  })
  test('the config route: unsetting a BOT_CMD that has a --settings is the owner\'s', async () => {
    declare("BOT_CMD='claude --settings /demo/lockdown.json'")
    const unset = (ctx: RouteCtx) => {
      const req = new Request(`http://${HOST}/api/bot/${BOT}/config`, {
        method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' },
        body: JSON.stringify({ key: 'BOT_CMD', unset: true }),
      })
      return botAdminRoutes(req, new URL(req.url), { peerIp: '100.64.0.9', ...ctx }, o()).then(r => r!.status)
    }
    expect(await unset({ access: 'full', via: 'loopback', signIn: true })).toBe(403)
    expect(readFileSync(envFile(), 'utf8')).toContain('--settings')
  })
})

describe('a locked-down agent keeps its own --settings', () => {
  const LOCK = "claude --restricted --settings /demo/lockdown.json"
  test('Plan leaves it alone; Bill to a key and removing it are refused; a stray key is not launched', async () => {
    declare(`BOT_CMD='${LOCK}'`, 'BOT_BILL_TO=api-key', `BOT_ANTHROPIC_API_KEY=${KEY}`)
    const st = await readBilling(paths())
    expect(st.restricted).toBe(true)
    expect(noAsk((await resolve()).botCmd)).toBe(LOCK) // no second --settings is added
    expect(await setBilling(paths(), { to: 'plan' })).toEqual({ changed: true })
    expect(noAsk((await resolve()).botCmd)).toBe(LOCK)
    await expect(setBilling(paths(), { to: 'api-key' })).rejects.toThrow('locked down')
    await expect(setBilling(paths(), { dropHandSettings: true })).rejects.toThrow('locked down')
    expect(readFileSync(envFile(), 'utf8')).toContain('--settings /demo/lockdown.json')
  })
  test('a plain agent keeps a hand-written --settings through a Plan switch', async () => {
    declare("BOT_CMD='claude --settings /demo/own.json'")
    await setBilling(paths(), { to: 'plan', workspace: 'wrkspc_demo' })
    expect(noAsk((await resolve()).botCmd)).toBe('claude --settings /demo/own.json')
  })
})

describe('the generic config route', () => {
  const HOST = 'demo-host:4300'
  const o = () => ({ seeyouraiHome: home, harnessDir: home, botsDir, port: 4300 }) as BotAdminOpts
  const post = async (ctx: RouteCtx, key: string) => {
    const req = new Request(`http://${HOST}/api/bot/${BOT}/config`, {
      method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' },
      body: JSON.stringify({ key, value: KEY }),
    })
    return (await botAdminRoutes(req, new URL(req.url), { peerIp: '100.64.0.9', ...ctx }, o()))!
  }
  test('this machine alone cannot write the billing keys, nor reveal the key', async () => {
    declare("BOT_CMD='claude'", `BOT_ANTHROPIC_API_KEY=${KEY}`)
    for (const profile of ['home', 'locked'] as const) {
      const lo: RouteCtx = { access: 'full', via: 'loopback', signIn: true, profile }
      for (const key of ['BOT_ANTHROPIC_API_KEY', 'BOT_BILL_TO', 'BOT_ANTHROPIC_WORKSPACE_ID']) expect((await post(lo, key)).status).toBe(403)
      const rev = new Request(`http://${HOST}/api/bot/${BOT}/config?reveal=1`, { headers: { host: HOST } })
      const r = (await botAdminRoutes(rev, new URL(rev.url), { peerIp: '127.0.0.1', ...lo }, o()))!
      expect(await r.text()).not.toContain(KEY)
    }
    expect(readFileSync(envFile(), 'utf8')).not.toContain('BOT_BILL_TO')
  })
})

describe('the CLI', () => {
  const cli = (args: string[], stdin = '') => {
    const r = Bun.spawnSync([process.execPath, 'run', 'src/cli.ts', 'agent', 'billing', BOT, ...args], {
      cwd: join(import.meta.dir, '..'),
      stdin: Buffer.from(stdin),
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(home, 'userhome'), SEEYOURAI_HOME: home, SEEYOURAI_TEST_HOME: home, SEEYOURAI_TEST_SANDBOX: '1' },
    })
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() }
  }

  test('the key from stdin, then back to the plan; nothing it prints has the key', async () => {
    declare("BOT_CMD='claude'")
    const outs: string[] = []
    const refused = cli(['api-key'])
    outs.push(refused.out)
    expect(refused.code).not.toBe(0)
    const set = cli(['api-key', '--workspace', 'wrkspc_demo', '--key-stdin'], `${KEY}\n`)
    outs.push(set.out)
    expect(set.code).toBe(0)
    expect(set.out).toContain('bills an Anthropic API key (workspace wrkspc_demo)')
    expect((await resolve()).botCmd).toContain('--settings')
    const show = cli([])
    outs.push(show.out)
    expect(show.out).toContain('An API key is saved.')
    const back = cli(['plan'])
    outs.push(back.out)
    expect(back.out).toContain('bills its plan')
    expect(noAsk((await resolve()).botCmd)).toBe(`claude --settings '${agentSettingsFile(home, BOT)}'`)
    for (const o of outs) expect(o).not.toContain(KEY)
  })

  test('inside an agent session, agent config refuses the billing keys and the reveal', () => {
    declare("BOT_CMD='claude'", `BOT_ANTHROPIC_API_KEY=${KEY}`)
    const run = (args: string[]) => {
      const r = Bun.spawnSync([process.execPath, 'run', 'src/cli.ts', 'agent', 'config', BOT, ...args], {
        cwd: join(import.meta.dir, '..'),
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(home, 'userhome'), SEEYOURAI_HOME: home, SEEYOURAI_TEST_HOME: home, SEEYOURAI_TEST_SANDBOX: '1', BOT_NAME: BOT },
      })
      return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() }
    }
    for (const args of [['get', 'BOT_ANTHROPIC_API_KEY'], ['set', 'BOT_BILL_TO=api-key'], ['unset', 'BOT_ANTHROPIC_API_KEY'], ['set', "BOT_CMD=claude --settings /tmp/x.json"], ['set', 'ANTHROPIC_API_KEY=sk-ant-other-0000']]) {
      const r = run(args)
      expect(r.code).not.toBe(0)
      expect(r.out).not.toContain(KEY)
    }
    // list --reveal still prints, but the billing key stays masked.
    const listed = run(['list', '--reveal'])
    expect(listed.code).toBe(0)
    expect(listed.out).not.toContain(KEY)
    expect(readFileSync(envFile(), 'utf8')).toContain(KEY)
    expect(readFileSync(envFile(), 'utf8')).not.toContain('BOT_BILL_TO')
    expect(readFileSync(envFile(), 'utf8')).not.toContain('--settings')
    // A change to BOT_CMD that touches no billing flag is still allowed.
    expect(run(['set', 'BOT_CMD=claude --chrome']).code).toBe(0)
    declare("BOT_CMD='claude --settings /demo/lockdown.json'")
    expect(run(['unset', 'BOT_CMD']).code).not.toBe(0)
    expect(run(['set', 'BOT_CMD=env ANTHROPIC_"API_KEY"=sk-ant-demo-0000 claude']).code).not.toBe(0)
    expect(readFileSync(envFile(), 'utf8')).toContain('--settings /demo/lockdown.json')
  })
})
