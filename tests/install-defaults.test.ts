// Settings kept once per install that every agent follows unless it sets its own
// (agent-settings/install-defaults.ts, agent-settings/install-defaults-routes.ts): the order (own, then the
// install default, then Claude's own), who may change them, and that a launch picks them up.

import { expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inheritanceOf, inheritsPermissionMode, installDefaultsLaunchCmd, startsInheritingBypass, NO_DEFAULTS, parseDefaultsPatch, readInstallDefaults, withoutOwn, type InstallDefaults } from '../src/agent-settings/install-defaults.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { readDefaults, writeDefaults } from '../src/agent-settings/install-defaults.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { classifyRoute } from '../src/access/scope-policy.ts'
import { mkdtemp } from './tmp.ts'
const noAsk = (c: string): string => c.replace(' --disallowedTools AskUserQuestion', '') // the launch's own deny (agent-settings/no-terminal-question.ts), tested in no-terminal-question.test.ts
/** The launch command without the per-agent auto-memory settings flag seeyourai adds (memory-inbox.ts). */
const noInbox = (cmd: string): string => cmd.replace(/ --settings '[^']*claude-settings\.json'/, '')

const D: InstallDefaults = { model: 'opus[1m]', effort: 'medium', permissionMode: 'auto', remoteControl: true, startAtLogin: true, stopAccountSync: null, dreaming: null, creditAi: null }
const home = () => mkdtemp(join(process.env.TMPDIR ?? '/tmp', 'sya-defaults-'))

test('the install config is read; a value it does not understand is not set', () => {
  expect(readInstallDefaults({ DEFAULT_MODEL: 'opus[1m]', DEFAULT_EFFORT: 'HIGH', DEFAULT_PERMISSION_MODE: 'bypass', DEFAULT_REMOTE_CONTROL: 'on', DEFAULT_START_AT_LOGIN: 'off' }))
    .toEqual({ model: 'opus[1m]', effort: 'high', permissionMode: 'bypass', remoteControl: true, startAtLogin: false, stopAccountSync: null, dreaming: null, creditAi: null })
  expect(readInstallDefaults({ DEFAULT_MODEL: 'a b; rm', DEFAULT_EFFORT: 'turbo', DEFAULT_PERMISSION_MODE: 'yolo', DEFAULT_REMOTE_CONTROL: 'maybe' })).toEqual(NO_DEFAULTS)
})

test('inheritance: an agent\'s own value wins, else the install default, else Claude\'s own', () => {
  const base = 'claude --channels plugin:telegram@x'
  // nothing of its own: the install default is added
  expect(installDefaultsLaunchCmd(base, {}, D)).toBe('claude --remote-control --permission-mode auto --effort medium --model opus[1m] --channels plugin:telegram@x'.replace('--model opus[1m]', "--model 'opus[1m]'"))
  // its own model, effort, permission mode and Remote Control are kept as they are
  const own = "claude --model sonnet --effort high --dangerously-skip-permissions --remote-control"
  expect(installDefaultsLaunchCmd(own, {}, D)).toBe(own)
  // not set anywhere: untouched (Claude's own)
  expect(installDefaultsLaunchCmd(base, {}, NO_DEFAULTS)).toBe(base)
  // an agent that keeps Remote Control off stays off while the computer's is on
  expect(installDefaultsLaunchCmd(base, { BOT_REMOTE_CONTROL: 'off' }, D)).not.toContain('--remote-control')
  // a locked-down agent and one with launch settings of its own keep their permissions
  expect(installDefaultsLaunchCmd(base, { PROVISIONED: '1' }, { ...NO_DEFAULTS, permissionMode: 'bypass' })).toBe(base)
  expect(installDefaultsLaunchCmd('claude --settings /x.json', {}, { ...NO_DEFAULTS, permissionMode: 'bypass' })).toBe('claude --settings /x.json')
})

test('the view of one agent: own, computer, and what wins', () => {
  const f = Object.fromEntries(inheritanceOf({ BOT_CMD: 'claude --model sonnet' }, D, 'typed').map(r => [r.field, r]))
  expect(f.model).toMatchObject({ own: 'sonnet', computer: 'opus[1m]', effective: 'sonnet' })
  expect(f.effort).toMatchObject({ own: null, computer: 'medium', effective: 'medium' })
  expect(f.permissionMode).toMatchObject({ own: null, computer: 'auto', effective: 'auto' })
  expect(f.remoteControl).toMatchObject({ own: null, computer: 'on', effective: 'on' })
  expect(f.delivery).toMatchObject({ own: null, computer: 'typed', effective: 'typed' })
  const none = Object.fromEntries(inheritanceOf({ BOT_CMD: 'claude' }, NO_DEFAULTS, 'auto').map(r => [r.field, r.effective]))
  expect(none).toMatchObject({ model: "Claude's own default", remoteControl: 'off', delivery: 'Auto' })
})

test('going back to the default drops only that agent\'s own value', () => {
  const cmd = "claude --model 'opus[1m]' --effort high --permission-mode auto --remote-control --channels plugin:x"
  expect(withoutOwn(cmd, 'model')).toBe('claude --effort high --permission-mode auto --remote-control --channels plugin:x')
  expect(withoutOwn(cmd, 'effort')).toBe("claude --model 'opus[1m]' --permission-mode auto --remote-control --channels plugin:x")
  expect(withoutOwn(cmd, 'permissionMode')).toBe("claude --model 'opus[1m]' --effort high --remote-control --channels plugin:x")
  expect(withoutOwn(cmd, 'remoteControl')).toBe("claude --model 'opus[1m]' --effort high --permission-mode auto --channels plugin:x")
  expect(withoutOwn('claude --dangerously-skip-permissions --model=opus', 'permissionMode')).toBe('claude --model=opus')
})

test('a request to change the defaults is checked', () => {
  expect(parseDefaultsPatch({ effort: 'high', remoteControl: null })).toEqual({ patch: { effort: 'high', remoteControl: null } })
  for (const bad of [null, [], {}, { effort: 'turbo' }, { model: 'a;b' }, { permissionMode: 'yolo' }, { remoteControl: 'on' }, { colour: 'red' }]) expect('error' in parseDefaultsPatch(bad)).toBe(true)
})

test('a launch picks up the install default, and an agent\'s own value is not rewritten', async () => {
  const h = await home()
  mkdirSync(join(h, 'bots'), { recursive: true })
  const env = (name: string, cmd: string) => { const p = join(h, 'bots', `${name}.env`); writeFileSync(p, `BOT_DIR=${join(h, 'agents', name)}\nGIT_SYNC=off\nBOT_CMD='${cmd}'\n`); return p }
  const ctxOf = (name: string, p: string) => resolveBotContext({ selfHarnessDir: '/opt/harness', botEnvPath: p, botNameOverride: name, env: { PATH: process.env.PATH!, HOME: h, SEEYOURAI_HOME: h } })
  const plain = env('helperbot', 'claude'), mine = env('demo-agent', 'claude --model sonnet --effort high')
  expect(noInbox(noAsk((await ctxOf('helperbot', plain)).botCmd))).toBe('claude')
  await writeDefaults(h, { model: 'opus', effort: 'medium', permissionMode: 'auto' })
  expect(readFileSync(join(h, 'config'), 'utf8')).toContain('DEFAULT_MODEL=opus')
  expect(noInbox(noAsk((await ctxOf('helperbot', plain)).botCmd))).toBe('claude --permission-mode auto --effort medium --model opus')
  expect(noInbox(noAsk((await ctxOf('demo-agent', mine)).botCmd))).toBe('claude --permission-mode auto --model sonnet --effort high')
  // its .env still says what it said: nothing was migrated
  expect(readFileSync(plain, 'utf8')).toContain("BOT_CMD='claude'")
  expect(readFileSync(mine, 'utf8')).toContain("BOT_CMD='claude --model sonnet --effort high'")
  await writeDefaults(h, { model: null, effort: null, permissionMode: null })
  expect(noInbox(noAsk((await ctxOf('helperbot', plain)).botCmd))).toBe('claude')
  expect(readDefaults(h)).toEqual(NO_DEFAULTS)
})

// ---- the route -------------------------------------------------------------------------

const ctxOwner = { access: 'full', via: 'session', scope: 'owner', profile: 'locked', signIn: true, proofAt: Date.now() } satisfies RouteCtx
const ctxFull = { access: 'full', via: 'session', scope: 'full', profile: 'locked', signIn: true, proofAt: Date.now() } satisfies RouteCtx
const ctxChat = { access: 'full', via: 'session', scope: 'chat', profile: 'locked', signIn: true } satisfies RouteCtx

async function fixture() {
  const h = await home()
  mkdirSync(join(h, 'bots'), { recursive: true })
  writeFileSync(join(h, 'bots', 'helperbot.env'), `BOT_DIR=${join(h, 'agents', 'helperbot')}\nBOT_CMD='claude --model sonnet --permission-mode auto'\nBOT_DELIVERY=typed\n`)
  const route = webRoute({ seeyouraiHome: h, port: 45123, hasSession: async () => false, deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) }, botAdmin: { timeUp: () => new Promise(() => {}) } })
  const call = async (ctx: RouteCtx, method: string, path: string, body?: object) => {
    const res = await route(new Request(`http://demo-host:45123${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }), ctx)
    return { status: res?.status, body: (await res?.json()) as any }
  }
  return { h, call }
}

test('scope: read with No Terminal up, change with Full', () => {
  expect(classifyRoute('GET', '/api/install-defaults')).toBe('no-terminal')
  expect(classifyRoute('PUT', '/api/install-defaults')).toBe('full')
  expect(classifyRoute('GET', '/api/bot/helperbot/inheritance')).toBe('full')
  expect(classifyRoute('POST', '/api/bot/helperbot/use-default')).toBe('no-terminal')
})

test('PUT: a Chat device is refused; Full changes it; bypass for everyone is the Owner\'s', async () => {
  const { h, call } = await fixture()
  expect((await call(ctxChat, 'PUT', '/api/install-defaults', { effort: 'high' })).status).toBe(403)
  expect(existsSync(join(h, 'config'))).toBe(false)
  expect(await call(ctxFull, 'PUT', '/api/install-defaults', { effort: 'high', model: 'opus' })).toMatchObject({ status: 200, body: { defaults: { effort: 'high', model: 'opus' }, isOwner: false } })
  expect((await call(ctxFull, 'PUT', '/api/install-defaults', { permissionMode: 'auto' })).status).toBe(200)
  expect((await call(ctxFull, 'PUT', '/api/install-defaults', { permissionMode: 'bypass' })).status).toBe(403)
  expect(readDefaults(h).permissionMode).toBe('auto')
  expect((await call(ctxFull, 'PUT', '/api/install-defaults', { effort: 'turbo' })).status).toBe(400)
  expect(await call(ctxOwner, 'PUT', '/api/install-defaults', { permissionMode: 'bypass' })).toMatchObject({ status: 200, body: { defaults: { permissionMode: 'bypass' } } })
  // going back to auto does not need the Owner
  expect((await call(ctxFull, 'PUT', '/api/install-defaults', { permissionMode: null })).status).toBe(200)
  expect(readDefaults(h).permissionMode).toBeNull()
})

test('an agent\'s view, and its way back to the computer\'s default', async () => {
  const { h, call } = await fixture()
  await writeDefaults(h, { model: 'opus', effort: 'medium' })
  expect((await call(ctxChat, 'GET', '/api/bot/helperbot/inheritance')).status).toBe(403)
  const v = await call(ctxFull, 'GET', '/api/bot/helperbot/inheritance')
  expect(v).toMatchObject({ status: 200 })
  expect(v.body.fields.find((f: any) => f.field === 'model')).toMatchObject({ own: 'sonnet', computer: 'opus', effective: 'sonnet' })
  expect((await call(ctxChat, 'POST', '/api/bot/helperbot/use-default', { field: 'model' })).status).toBe(403)
  const r = await call(ctxFull, 'POST', '/api/bot/helperbot/use-default', { field: 'model' })
  expect(r).toMatchObject({ status: 200, body: { ok: true, restart: true } })
  expect(r.body.fields.find((f: any) => f.field === 'model')).toMatchObject({ own: null, effective: 'opus' })
  expect(readFileSync(join(h, 'bots', 'helperbot.env'), 'utf8')).toContain("BOT_CMD='claude --permission-mode auto'")
  await call(ctxFull, 'POST', '/api/bot/helperbot/use-default', { field: 'delivery' })
  expect(readFileSync(join(h, 'bots', 'helperbot.env'), 'utf8')).not.toContain('BOT_DELIVERY')
  expect((await call(ctxFull, 'POST', '/api/bot/helperbot/use-default', { field: 'colour' })).status).toBe(400)
  expect((await call(ctxFull, 'GET', '/api/bot/nobody/inheritance')).status).toBe(404)
  // following a bypass default turns checks off for this agent: the Owner's
  await writeDefaults(h, { permissionMode: 'bypass' })
  expect((await call(ctxFull, 'POST', '/api/bot/helperbot/use-default', { field: 'permissionMode' })).status).toBe(403)
  expect((await call(ctxOwner, 'POST', '/api/bot/helperbot/use-default', { field: 'permissionMode' })).status).toBe(200)
})

test('a locked-down agent follows none of the computer defaults; an agent with its own --settings keeps its model and effort', () => {
  const all: InstallDefaults = { ...NO_DEFAULTS, model: 'opus', effort: 'high', permissionMode: 'bypass', remoteControl: true }
  expect(installDefaultsLaunchCmd('claude --restricted', {}, all)).toBe('claude --restricted')
  expect(installDefaultsLaunchCmd('claude', { PROVISIONED: '1' }, all)).toBe('claude')
  const own = installDefaultsLaunchCmd('claude --settings ./own.json', {}, all)
  expect(own).not.toContain('--model')
  expect(own).not.toContain('--effort')
})

test('with a bypass default, dropping the permission flag is the Owner\'s (set and unset)', async () => {
  const { h, call } = await fixture()
  await writeDefaults(h, { permissionMode: 'bypass' })
  const env = () => readFileSync(join(h, 'bots', 'helperbot.env'), 'utf8')
  const key = (value: string) => ({ key: 'BOT_CMD', value })
  // drop the flag: refused for Full, and nothing written
  expect((await call(ctxFull, 'POST', '/api/bot/helperbot/config', key('claude --model sonnet'))).status).toBe(403)
  expect((await call(ctxFull, 'POST', '/api/bot/helperbot/config', { key: 'BOT_CMD', unset: true })).status).toBe(403)
  expect(env()).toContain('--permission-mode auto')
  // another change that keeps the flag is Full's
  expect((await call(ctxFull, 'POST', '/api/bot/helperbot/config', key('claude --model opus --permission-mode auto'))).status).toBe(200)
  // the Owner may, with a fresh sign-in
  expect((await call(ctxOwner, 'POST', '/api/bot/helperbot/config', key('claude --model sonnet'))).status).toBe(200)
  // already following the default: a further change keeps it, nothing new to ask
  expect((await call(ctxFull, 'POST', '/api/bot/helperbot/config', key('claude --model haiku'))).status).toBe(200)
  // other routes that rewrite what the agent runs
  expect((await call(ctxFull, 'POST', '/api/bot/helperbot/harness', { harness: 'claude-code' })).status).toBe(403)
  // not bypass: no change
  await writeDefaults(h, { permissionMode: 'auto' })
  expect(await call(ctxFull, 'POST', '/api/bot/helperbot/config', key('claude --model sonnet'))).toMatchObject({ status: 200 })
})

test('which agents follow a bypass default', () => {
  const d: InstallDefaults = { ...NO_DEFAULTS, permissionMode: 'bypass' }
  expect(inheritsPermissionMode({ BOT_CMD: 'claude --model sonnet' })).toBe(true)
  expect(inheritsPermissionMode({ BOT_CMD: 'claude --permission-mode auto' })).toBe(false)
  expect(inheritsPermissionMode({ BOT_CMD: 'claude --settings x.json' })).toBe(false)
  expect(inheritsPermissionMode({ BOT_CMD: 'claude --restricted' })).toBe(false)
  expect(inheritsPermissionMode({ BOT_CMD: 'claude', BOT_PROVIDER: 'ollama' })).toBe(false)
  expect(startsInheritingBypass({ BOT_CMD: 'claude --permission-mode auto' }, { BOT_CMD: 'claude' }, d)).toBe(true)
  expect(startsInheritingBypass({ BOT_CMD: 'claude' }, { BOT_CMD: 'claude --model x' }, d)).toBe(false)
  expect(startsInheritingBypass({ BOT_CMD: 'claude --permission-mode auto' }, { BOT_CMD: 'claude' }, NO_DEFAULTS)).toBe(false)
})

test('the guard reads the harness as the launch does', async () => {
  const d: InstallDefaults = { ...NO_DEFAULTS, permissionMode: 'bypass' }
  for (const h of ['claude', 'claude-code', 'Claude-Code', 'nonsense']) expect(inheritsPermissionMode({ BOT_CMD: 'claude', BOT_HARNESS: h })).toBe(true)
  expect(inheritsPermissionMode({ BOT_CMD: 'claude', BOT_HARNESS: 'codex' })).toBe(false)
  expect(startsInheritingBypass({ BOT_CMD: 'claude --permission-mode auto', BOT_HARNESS: 'claude-code' }, { BOT_CMD: 'claude', BOT_HARNESS: 'claude-code' }, d)).toBe(true)
  // the two-step route: harness first, then the command with no flag
  const { h, call } = await fixture()
  await writeDefaults(h, { permissionMode: 'bypass' })
  expect((await call(ctxFull, 'POST', '/api/bot/helperbot/config', { key: 'BOT_HARNESS', value: 'claude-code' })).status).toBe(200)
  expect((await call(ctxFull, 'POST', '/api/bot/helperbot/config', { key: 'BOT_CMD', value: 'claude --model sonnet' })).status).toBe(403)
})

test('GET install defaults hides the permission mode below Full', async () => {
  const { h, call } = await fixture()
  await writeDefaults(h, { permissionMode: 'bypass', model: 'opus' })
  expect((await call(ctxFull, 'GET', '/api/install-defaults')).body.defaults.permissionMode).toBe('bypass')
  const low = await call({ ...ctxFull, scope: 'no-terminal' } as RouteCtx, 'GET', '/api/install-defaults')
  expect(low.body.defaults).toMatchObject({ permissionMode: null, model: 'opus' })
})

test('PUT bypass for everyone, inside the window at the computer with a sign-in over 5 minutes old: asks again', async () => {
  const { h, call } = await fixture()
  const inWindow = { ...ctxOwner, local: true, atComputer: true, localWindow: true, proofAt: Date.now() - 6 * 60_000 } as RouteCtx
  const r = await call(inWindow, 'PUT', '/api/install-defaults', { permissionMode: 'bypass' })
  expect([r.status, r.body.reason]).toEqual([403, 'confirm-it-is-you'])
  expect(readDefaults(h).permissionMode).toBeNull()
  // Other changes stay inside the window.
  expect((await call(inWindow, 'PUT', '/api/install-defaults', { effort: 'high' })).status).toBe(200)
})

test('GET and PUT say when Claude Code\'s own settings already turn the credit off (no path, no contents)', async () => {
  const { call } = await fixture()
  const cc = join(await home(), 'claude-own')
  mkdirSync(cc, { recursive: true })
  const saved = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = cc
  try {
    expect((await call(ctxFull, 'GET', '/api/install-defaults')).body.creditFromClaude).toBeNull()
    writeFileSync(join(cc, 'settings.json'), '{"attribution":{"commit":"","pr":""}}')
    const got = await call(ctxFull, 'GET', '/api/install-defaults')
    expect(got.body.creditFromClaude).toBe('off')
    expect(JSON.stringify(got.body)).not.toContain(cc)
    expect((await call(ctxOwner, 'PUT', '/api/install-defaults', { creditAi: null })).body.creditFromClaude).toBe('off')
    writeFileSync(join(cc, 'settings.json'), '{"attribution":{"pr":""}}')
    expect((await call(ctxFull, 'GET', '/api/install-defaults')).body.creditFromClaude).toBe('partly')
    writeFileSync(join(cc, 'settings.json'), '{ broken')
    expect((await call(ctxFull, 'GET', '/api/install-defaults')).body.creditFromClaude).toBeNull()
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = saved
  }
})
