// A bot's permission setting: auto mode by default, bypass only as the owner's choice.
// The BOT_CMD edit (agent-settings/permission-mode.ts), the switch the CLI and Settings share
// (agent-settings/permissions.ts), and who may turn bypass on (commands/bot-admin-routes.ts).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botAdminRoutes, type BotAdminOpts } from '../src/commands/bot-admin-routes.ts'
import { LOCAL_MODEL, LOCKED_DOWN, readPermissionState, setPermissions } from '../src/agent-settings/permissions.ts'
import { renderBotEnvScaffold } from '../src/agents/declaration.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { permissionModeOf, setPermissionMode, turnsBypassOn } from '../src/agent-settings/permission-mode.ts'
import { buildBotCmd, parseBotCmd } from '../src/ui/botcmd.ts'
import { mkdtempSync } from './tmp'

const SKIP = '--dangerously-skip-permissions'
const CHANNELS = '--dangerously-load-development-channels server:mail server:web'

describe('a new bot', () => {
  test('starts in auto mode, never bypass', () => {
    const cmd = parseEnvFile(renderBotEnvScaffold('helperbot', { dir: '/srv/helperbot' })).BOT_CMD!
    expect(cmd).toStartWith('claude --permission-mode auto ')
    expect(cmd).not.toContain(SKIP)
    expect(permissionModeOf(cmd).mode).toBe('auto')
  })
})

describe('permissionModeOf', () => {
  test.each([
    ['claude --permission-mode auto', 'auto'],
    ['claude --permission-mode=auto', 'auto'],
    [`claude ${SKIP}`, 'bypass'],
    ['claude --permission-mode bypassPermissions', 'bypass'],
    ['claude', 'unset'],
    ['claude --permission-mode plan', 'other'],
  ])('%s → %s', (cmd, mode) => {
    expect(permissionModeOf(cmd).mode).toBe(mode as never)
  })
  test('reports the other mode it found', () => {
    expect(permissionModeOf('claude --permission-mode acceptEdits')).toEqual({ mode: 'other', value: 'acceptEdits' })
  })
})

describe('setPermissionMode', () => {
  const AUTO = `claude --permission-mode auto --model sonnet ${CHANNELS} --remote-control`
  const BYPASS = `claude ${SKIP} --model sonnet ${CHANNELS} --remote-control`

  test('auto → bypass and back, every other word kept in place', () => {
    expect(setPermissionMode(AUTO, 'bypass')).toBe(BYPASS)
    expect(setPermissionMode(BYPASS, 'auto')).toBe(AUTO)
  })

  test('is idempotent: the same string when it already says so', () => {
    expect(setPermissionMode(AUTO, 'auto')).toBe(AUTO)
    expect(setPermissionMode(BYPASS, 'bypass')).toBe(BYPASS)
    const odd = `claude  ${SKIP}   --remote-control`
    expect(setPermissionMode(odd, 'bypass')).toBe(odd)
  })

  test('an older bot with the flag at the end switches where it stands', () => {
    expect(setPermissionMode(`claude ${CHANNELS} ${SKIP}`, 'auto')).toBe(`claude ${CHANNELS} --permission-mode auto`)
  })

  test('the = spelling, bypassPermissions and the allow-bypass flag all go', () => {
    expect(setPermissionMode('claude --permission-mode=bypassPermissions --remote-control', 'auto')).toBe('claude --permission-mode auto --remote-control')
    expect(setPermissionMode(`claude --allow-dangerously-skip-permissions --permission-mode plan --chrome`, 'auto')).toBe('claude --permission-mode auto --chrome')
    expect(setPermissionMode(`claude ${SKIP} --allow-dangerously-skip-permissions`, 'bypass')).toBe(`claude ${SKIP}`)
  })

  test('no flag yet: right after claude, even behind a cd', () => {
    expect(setPermissionMode('claude --chrome', 'auto')).toBe('claude --permission-mode auto --chrome')
    expect(setPermissionMode('cd /srv/helperbot && /opt/bin/claude --chrome', 'bypass')).toBe(`cd /srv/helperbot && /opt/bin/claude ${SKIP} --chrome`)
  })

  test('turnsBypassOn only for the step into bypass', () => {
    expect(turnsBypassOn('claude --permission-mode auto', `claude ${SKIP}`)).toBe(true)
    expect(turnsBypassOn('claude', 'claude --permission-mode bypassPermissions')).toBe(true)
    expect(turnsBypassOn(`claude ${SKIP}`, `claude ${SKIP} --chrome`)).toBe(false)
    expect(turnsBypassOn(`claude ${SKIP}`, 'claude --permission-mode auto')).toBe(false)
  })
})

describe('the Settings launch-command editor', () => {
  test('keeps the permission words through a parse → build', () => {
    for (const cmd of [`claude ${SKIP} --model sonnet --remote-control`, 'claude --permission-mode auto --remote-control']) {
      const p = parseBotCmd(cmd)
      expect(p.rest).toEqual([])
      const rebuilt = buildBotCmd(p.base, p.model, p.flags, p.channels, p.rest, p.effort, p.permission)
      expect(permissionModeOf(rebuilt).mode).toBe(permissionModeOf(cmd).mode)
      expect(buildBotCmd(p.base, p.model, p.flags, p.channels, p.rest, p.effort, parseBotCmd(rebuilt).permission)).toBe(rebuilt)
    }
  })
})

let home: string
let botsDir: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-permmode-'))
  botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const declare = (bot: string, lines: string) => writeFileSync(join(botsDir, `${bot}.env`), lines)
const botCmd = (bot: string) => parseEnvFile(readFileSync(join(botsDir, `${bot}.env`), 'utf8')).BOT_CMD

describe('setPermissions', () => {
  test('switches both ways, reports no change the second time, keeps other keys', async () => {
    declare('helperbot', `BOT_DIR=/srv/helperbot\nBOT_CMD='claude --permission-mode auto --remote-control'\nIDLE_CLEAR_MINUTES=30\n`)
    const p = { botsDir, bot: 'helperbot' }
    expect(await setPermissions(p, 'bypass')).toEqual({ changed: true, mode: 'bypass' })
    expect(botCmd('helperbot')).toBe(`claude ${SKIP} --remote-control`)
    expect(await setPermissions(p, 'bypass')).toEqual({ changed: false, mode: 'bypass' })
    expect(await setPermissions(p, 'auto')).toEqual({ changed: true, mode: 'auto' })
    expect(botCmd('helperbot')).toBe('claude --permission-mode auto --remote-control')
    expect(readFileSync(join(botsDir, 'helperbot.env'), 'utf8')).toContain('IDLE_CLEAR_MINUTES=30')
  })

  test('leaves a locked-down bot and a local-model bot alone', async () => {
    declare('kidbot', `BOT_CMD='claude --restricted --permission-mode dontAsk'\n`)
    declare('localbot', `BOT_PROVIDER=ollama\nBOT_CMD='claude'\n`)
    expect((await readPermissionState({ botsDir, bot: 'kidbot' })).fixed).toBe(LOCKED_DOWN)
    expect((await readPermissionState({ botsDir, bot: 'localbot' })).fixed).toBe(LOCAL_MODEL)
    for (const bot of ['kidbot', 'localbot']) {
      const before = botCmd(bot)
      await expect(setPermissions({ botsDir, bot }, 'bypass')).rejects.toThrow()
      expect(botCmd(bot)).toBe(before)
    }
  })

  test('an unknown bot is a 404', async () => {
    await expect(setPermissions({ botsDir, bot: 'nobot' }, 'auto')).rejects.toMatchObject({ status: 404 })
  })
})

/** Every way the daemon's gate can admit a request. Only `owner` may turn bypass on. */
const KINDS: Record<string, RouteCtx> = {
  owner: { access: 'full', via: 'session', signIn: true },
  perimeter: { access: 'full', via: 'perimeter', signIn: false },
  'session, sign-in off': { access: 'full', via: 'session', signIn: false },
  loopback: { access: 'full', via: 'loopback', signIn: true },
  host: { access: 'host', via: 'host', signIn: true, host: { name: 'other-host', aliases: [] } },
  login: { access: 'login', via: 'login', signIn: true },
}

describe('the routes', () => {
  const HOST = 'demo-host:4300'
  const call = async (method: string, path: string, ctx: RouteCtx, body?: unknown) => {
    const req = new Request(`http://${HOST}${path}`, {
      method, headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const o = { seeyouraiHome: home, harnessDir: home, botsDir, port: 4300 } as BotAdminOpts
    return (await botAdminRoutes(req, new URL(req.url), { peerIp: '100.64.0.9', proofAt: Date.now(), ...ctx }, o)) ?? new Response('not mine', { status: 599 })
  }
  const MODE = '/api/bot/helperbot/permission-mode'
  beforeEach(() => declare('helperbot', `BOT_CMD='claude --permission-mode auto'\n`))

  test('bypass is turned on only from the owner\'s signed-in session', async () => {
    for (const [k, ctx] of Object.entries(KINDS)) {
      declare('helperbot', `BOT_CMD='claude --permission-mode auto'\n`)
      const r = await call('POST', MODE, ctx, { mode: 'bypass' })
      expect([k, r.status]).toEqual([k, k === 'owner' ? 200 : 403])
      expect([k, permissionModeOf(botCmd('helperbot')!).mode]).toEqual([k, k === 'owner' ? 'bypass' : 'auto'])
    }
  })

  test('bypass on re-asks when the sign-in is over 5 minutes old', async () => {
    const r = await call('POST', MODE, { ...KINDS.owner!, proofAt: Date.now() - 6 * 60_000 }, { mode: 'bypass' })
    expect([r.status, ((await r.json()) as { reason: string }).reason]).toEqual([403, 'confirm-it-is-you'])
    expect(permissionModeOf(botCmd('helperbot')!).mode).toBe('auto')
  })

  test('bypass on inside the window at the computer (proof over 5 minutes old) still asks again', async () => {
    const inWindow = { ...KINDS.owner!, local: true, atComputer: true, localWindow: true, proofAt: Date.now() - 6 * 60_000 } as RouteCtx
    const r = await call('POST', MODE, inWindow, { mode: 'bypass' })
    expect([r.status, ((await r.json()) as { reason: string }).reason]).toEqual([403, 'confirm-it-is-you'])
    expect(permissionModeOf(botCmd('helperbot')!).mode).toBe('auto')
  })

  test('bypass through the agent config (BOT_CMD with the skip flag, or the permissions key) asks again inside the window past 5 minutes', async () => {
    const inWindow = { ...KINDS.owner!, local: true, atComputer: true, localWindow: true, proofAt: Date.now() - 6 * 60_000 } as RouteCtx
    const CONFIG = '/api/bot/helperbot/config'
    for (const body of [{ key: 'BOT_CMD', value: `claude ${SKIP}` }, { key: 'PERMISSIONS', value: 'bypass' }]) {
      declare('helperbot', `BOT_CMD='claude --permission-mode auto'\n`)
      const r = await call('POST', CONFIG, inWindow, body)
      expect([body.key, r.status, ((await r.json()) as { reason?: string }).reason]).toEqual([body.key, 403, 'confirm-it-is-you'])
      expect(permissionModeOf(botCmd('helperbot')!).mode).toBe('auto')
    }
    declare('helperbot', `BOT_CMD='claude --permission-mode auto'\n`)
    const ok = await call('POST', CONFIG, { ...inWindow, proofAt: Date.now() - 60_000 }, { key: 'BOT_CMD', value: `claude ${SKIP}` })
    expect(ok.status).toBe(200)
  })

  test('the safer direction is open to any full-access caller; others are refused', async () => {
    for (const [k, ctx] of Object.entries(KINDS)) {
      declare('helperbot', `BOT_CMD='claude ${SKIP}'\n`)
      const r = await call('POST', MODE, ctx, { mode: 'auto' })
      const full = ctx.access === 'full'
      expect([k, r.status]).toEqual([k, full ? 200 : 403])
      expect([k, permissionModeOf(botCmd('helperbot')!).mode]).toEqual([k, full ? 'auto' : 'bypass'])
    }
  })

  test('GET says whether bypass may be turned on here, and why not', async () => {
    const owner = await (await call('GET', MODE, KINDS.owner!)).json()
    expect(owner).toMatchObject({ bot: 'helperbot', mode: 'auto', fixed: null, bypassHere: true, bypassRefusal: null })
    expect(await (await call('GET', MODE, KINDS.loopback!)).json()).toMatchObject({ bypassHere: false, bypassRefusal: 'no-session' })
    expect(await (await call('GET', MODE, KINDS.perimeter!)).json()).toMatchObject({ bypassHere: false, bypassRefusal: 'sign-in-off' })
    expect((await call('GET', MODE, KINDS.host!)).status).toBe(403)
  })

  test('a bad mode is a 400; a locked-down bot is a 409', async () => {
    expect((await call('POST', MODE, KINDS.owner!, { mode: 'plan' })).status).toBe(400)
    declare('kidbot', `BOT_CMD='claude --restricted'\n`)
    expect((await call('POST', '/api/bot/kidbot/permission-mode', KINDS.owner!, { mode: 'auto' })).status).toBe(409)
  })

  test('the raw config editor cannot turn bypass on from anywhere else either', async () => {
    const CONFIG = '/api/bot/helperbot/config'
    const r = await call('POST', CONFIG, KINDS.loopback!, { key: 'BOT_CMD', value: `claude ${SKIP}` })
    expect(r.status).toBe(403)
    expect(botCmd('helperbot')).toBe('claude --permission-mode auto')
    const p = await call('POST', CONFIG, KINDS.loopback!, { key: 'BOT_PROVIDER_ALLOW_BYPASS', value: '1' })
    expect(p.status).toBe(403)
    // Other edits still go through, and the owner may make this one.
    expect((await call('POST', CONFIG, KINDS.loopback!, { key: 'BOT_CMD', value: 'claude --permission-mode auto --chrome' })).status).toBe(200)
    expect((await call('POST', CONFIG, KINDS.owner!, { key: 'BOT_CMD', value: `claude ${SKIP}` })).status).toBe(200)
    expect(botCmd('helperbot')).toBe(`claude ${SKIP}`)
  })
})
