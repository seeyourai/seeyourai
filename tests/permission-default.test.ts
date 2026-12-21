// Existing bots: bypass by default becomes auto mode (agent-settings/permission-default.ts and
// agent-settings/permissions.ts), only the owner's choice keeps bypass, and the dashboard says what
// it runs with now and what changes at its next restart.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botAdminRoutes, type BotAdminOpts } from '../src/commands/bot-admin-routes.ts'
import {
  cliBypassRefusal, permissionSummary, readPermissionState, readPermissionSummary, setPermissions,
  switchAllDefaultBypass, switchDefaultBypass, switchDefaultBypassAt,
} from '../src/agent-settings/permissions.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { autoModeWarning, decideDefault, launchTarget, modelHasAutoMode } from '../src/agent-settings/permission-default.ts'
import { permissionPendingText, permissionTitle, permissionWords } from '../src/agent-settings/permission-label.ts'
import { parseStartedFrom, type StartedFrom } from '../src/session/started-from.ts'
import { readStartedFrom, writeStartedFrom } from '../src/session/started-from-file.ts'
import { permissionItems } from '../src/ui/home-list.ts'
import { runNote } from '../src/ui/run-label.ts'
import { mkdtempSync } from './tmp'

const SKIP = '--dangerously-skip-permissions'
const CHANNELS = '--dangerously-load-development-channels server:mail server:web'
const OLD = `claude ${SKIP} --remote-control ${CHANNELS}`
const NEW = `claude --permission-mode auto --remote-control ${CHANNELS}`

describe('decideDefault', () => {
  test('the old default switches to auto, every other word kept in place', () => {
    expect(decideDefault({ BOT_CMD: OLD })).toEqual({ action: 'switch', botCmd: NEW })
    expect(decideDefault({ BOT_CMD: `cd /srv/helperbot && /opt/bin/claude ${SKIP} --model opus` }))
      .toEqual({ action: 'switch', botCmd: 'cd /srv/helperbot && /opt/bin/claude --permission-mode auto --model opus' })
  })

  test("the owner's bypass (PERMISSIONS=bypass) is kept", () => {
    expect(decideDefault({ BOT_CMD: OLD, PERMISSIONS: 'bypass' })).toEqual({ action: 'keep', why: 'chosen' })
  })

  test('only that record keeps it: the skip flag put back by hand is switched again', () => {
    expect(decideDefault({ BOT_CMD: OLD, PERMISSIONS: 'auto' }).action).toBe('switch')
  })

  test('launches with permission settings of their own are left alone', () => {
    for (const cmd of [
      `claude ${SKIP} --settings /srv/helperbot/locked.json`,
      `claude ${SKIP} --settings='{"permissions":{"defaultMode":"acceptEdits"}}'`,
      `claude ${SKIP} --allowedTools Read`,
      `claude ${SKIP} --disallowed-tools Bash`,
      `claude ${SKIP} --tools Read,Edit`,
      `claude ${SKIP} --permission-prompt-tool mcp__web__ask`,
      'claude --permission-mode bypassPermissions',
    ]) expect([cmd, decideDefault({ BOT_CMD: cmd })]).toEqual([cmd, { action: 'keep', why: 'own-config' }])
  })

  test('locked-down and local-model bots are left alone', () => {
    expect(decideDefault({ BOT_CMD: `claude --restricted ${SKIP}` })).toEqual({ action: 'keep', why: 'locked-down' })
    expect(decideDefault({ BOT_CMD: OLD, PROVISIONED_PROFILE: 'kid' })).toEqual({ action: 'keep', why: 'locked-down' })
    expect(decideDefault({ BOT_CMD: OLD, BOT_PROVIDER: 'ollama' })).toEqual({ action: 'keep', why: 'local-model' })
  })

  test('auto mode or no flag is nothing to do; a command that runs no claude is not touched', () => {
    expect(decideDefault({ BOT_CMD: NEW })).toEqual({ action: 'keep', why: 'not-bypass' })
    expect(decideDefault({ BOT_CMD: 'claude --remote-control' })).toEqual({ action: 'keep', why: 'not-bypass' })
    expect(decideDefault({ BOT_CMD: `./start-agent.sh ${SKIP}` })).toEqual({ action: 'keep', why: 'no-claude' })
  })

  test('a model without auto mode keeps bypass and warns, rather than hang on prompts', () => {
    expect(decideDefault({ BOT_CMD: `${OLD} --model claude-haiku-4-5` })).toEqual({ action: 'warn', on: 'Haiku 4.5' })
    expect(decideDefault({ BOT_CMD: `ANTHROPIC_MODEL=claude-haiku-4-5 ${OLD}` })).toEqual({ action: 'warn', on: 'Haiku 4.5' })
    expect(decideDefault({ BOT_CMD: `${OLD} --model haiku` })).toEqual({ action: 'warn', on: 'haiku' })
    expect(decideDefault({ BOT_CMD: `ANTHROPIC_BASE_URL=http://localhost:4000 ${OLD}` })).toEqual({ action: 'warn', on: 'another API endpoint' })
  })

  test('the settings files count, below --model', () => {
    const files = { botSettings: JSON.stringify({ model: 'claude-haiku-4-5' }) }
    expect(decideDefault({ BOT_CMD: OLD }, files)).toEqual({ action: 'warn', on: 'Haiku 4.5' })
    expect(decideDefault({ BOT_CMD: `${OLD} --model sonnet` }, files).action).toBe('switch')
    expect(decideDefault({ BOT_CMD: OLD }, { userSettings: JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://localhost:4000' } }) }).action).toBe('warn')
    expect(decideDefault({ BOT_CMD: OLD }, { botSettingsLocal: '{ not json' }).action).toBe('switch')
  })
})

describe('modelHasAutoMode', () => {
  test.each([
    [null, true], ['opus', true], ['sonnet[1m]', true], ['fable', true], ['claude-opus-5-5', true],
    ['claude-sonnet-5-5', true], ['claude-haiku-5-5', true], ['claude-fable-5-2', true], ['claude-opus-5-5[1m]', true],
    ['claude-haiku-4-5', false], ['claude-haiku-4-5-20251001', false], ['haiku', false], ['claude-sonnet-4-5', false],
    ['qwen3.5:9b', false],
  ])('%s → %s', (model, ok) => {
    expect(modelHasAutoMode(model as string | null)).toBe(ok)
  })

  test('launchTarget reads Claude Code\'s order', () => {
    expect(launchTarget(`ANTHROPIC_MODEL=claude-haiku-4-5 claude --model opus`)).toEqual({ model: 'opus', endpoint: false })
    expect(launchTarget('claude', { botSettingsLocal: '{"model":"sonnet"}', userSettings: '{"model":"claude-haiku-4-5"}' })).toEqual({ model: 'sonnet', endpoint: false })
  })
})

let home: string
let botsDir: string
let claudeHome: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'perm-default-'))
  botsDir = join(home, 'bots')
  claudeHome = join(home, 'claude-config')
  mkdirSync(botsDir, { recursive: true })
  mkdirSync(claudeHome, { recursive: true })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const envFile = (bot: string) => join(botsDir, `${bot}.env`)
const declare = (bot: string, lines: string) => writeFileSync(envFile(bot), `BOT_DIR=${join(home, bot)}\n${lines}`)
const text = (bot: string) => readFileSync(envFile(bot), 'utf8')
const env = (bot: string) => parseEnvFile(text(bot))
const at = (bot: string) => ({ botsDir, bot, home, claudeHome })

describe('switchDefaultBypass on a declaration', () => {
  test('rewrites BOT_CMD, records PERMISSIONS=auto, keeps every other key; a second run changes nothing', async () => {
    declare('helperbot', `BOT_CMD='${OLD}'\nIDLE_CLEAR_MINUTES=30\n`)
    expect((await switchDefaultBypass(at('helperbot'))).decision.action).toBe('switch')
    expect(env('helperbot')).toMatchObject({ BOT_CMD: NEW, PERMISSIONS: 'auto', IDLE_CLEAR_MINUTES: '30' })
    const once = text('helperbot')
    expect((await switchDefaultBypass(at('helperbot'))).decision).toEqual({ action: 'keep', why: 'not-bypass' })
    expect(text('helperbot')).toBe(once)
  })

  test("an explicit bypass sticks, before and after the switch ran", async () => {
    declare('helperbot', `BOT_CMD='${OLD}'\n`)
    await switchDefaultBypass(at('helperbot'))
    await setPermissions(at('helperbot'), 'bypass')
    expect(env('helperbot')).toMatchObject({ PERMISSIONS: 'bypass' })
    const chosen = text('helperbot')
    expect((await switchDefaultBypass(at('helperbot'))).decision).toEqual({ action: 'keep', why: 'chosen' })
    expect(text('helperbot')).toBe(chosen)
    // Choosing auto again is recorded too, and bypass is then the default's to undo.
    await setPermissions(at('helperbot'), 'auto')
    expect(env('helperbot')).toMatchObject({ BOT_CMD: NEW, PERMISSIONS: 'auto' })
  })

  test('custom settings, locked-down and local-model declarations are not touched, byte for byte', async () => {
    declare('ownbot', `BOT_CMD='claude ${SKIP} --settings ./perms.json'\n`)
    declare('kidbot', `PROVISIONED_PROFILE=kid\nBOT_CMD='claude --restricted --tools Read --settings /srv/kid.json'\n`)
    declare('localbot', `BOT_PROVIDER=ollama\nBOT_CMD='${OLD}'\n`)
    const before = ['ownbot', 'kidbot', 'localbot'].map(text)
    const r = await switchAllDefaultBypass(botsDir, { home, claudeHome })
    expect(r).toEqual({ switched: [], warned: [], failed: [] })
    expect(['ownbot', 'kidbot', 'localbot'].map(text)).toEqual(before)
  })

  test('a model without auto mode is kept as it is, and the owner is told', async () => {
    declare('oldbot', `BOT_CMD='${OLD} --model claude-haiku-4-5'\n`)
    const before = text('oldbot')
    expect(await switchAllDefaultBypass(botsDir, { home, claudeHome })).toEqual({ switched: [], warned: [{ bot: 'oldbot', on: 'Haiku 4.5' }], failed: [] })
    expect(text('oldbot')).toBe(before)
    expect((await readPermissionState(at('oldbot'))).warning).toBe(autoModeWarning('Haiku 4.5'))
    // The model the bot's folder names counts as well.
    declare('folderbot', `BOT_CMD='${OLD}'\n`)
    mkdirSync(join(home, 'folderbot', '.claude'), { recursive: true })
    writeFileSync(join(home, 'folderbot', '.claude', 'settings.json'), '{"model":"claude-haiku-4-5"}')
    expect((await switchDefaultBypass(at('folderbot'))).decision).toEqual({ action: 'warn', on: 'Haiku 4.5' })
    // Confirming bypass ends the warning.
    await setPermissions(at('oldbot'), 'bypass')
    expect((await readPermissionState(at('oldbot'))).warning).toBeUndefined()
  })

  test('every bot of a home at once; the watchdog form takes a declaration path', async () => {
    declare('onebot', `BOT_CMD='${OLD}'\n`)
    declare('twobot', `BOT_CMD='${NEW}'\n`)
    expect((await switchAllDefaultBypass(botsDir, { home, claudeHome })).switched).toEqual(['onebot'])
    declare('threebot', `BOT_CMD='${OLD}'\n`)
    expect((await switchDefaultBypassAt(envFile('threebot')))?.decision.action).toBe('switch')
    expect(env('threebot').BOT_CMD).toBe(NEW)
    expect(await switchDefaultBypassAt(join(botsDir, 'nobot.env'))).toBeNull()
  })
})

describe('who may keep bypass', () => {
  const KINDS: Record<string, RouteCtx> = {
    owner: { access: 'full', via: 'session', signIn: true, proofAt: Date.now() },
    loopback: { access: 'full', via: 'loopback', signIn: true },
    perimeter: { access: 'full', via: 'perimeter', signIn: false },
  }
  const call = async (ctx: RouteCtx, body: unknown) => {
    const HOST = 'demo-host:4300'
    const req = new Request(`http://${HOST}/api/bot/helperbot/config`, {
      method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const o = { seeyouraiHome: home, harnessDir: home, botsDir, port: 4300 } as BotAdminOpts
    return (await botAdminRoutes(req, new URL(req.url), { peerIp: '100.64.0.9', ...ctx }, o))!
  }

  test('PERMISSIONS=bypass is written only from the owner\'s session', async () => {
    for (const [k, ctx] of Object.entries(KINDS)) {
      declare('helperbot', `BOT_CMD='${OLD}'\n`)
      const r = await call(ctx, { key: 'PERMISSIONS', value: 'bypass' })
      expect([k, r.status]).toEqual([k, k === 'owner' ? 200 : 403])
    }
    // Setting it to auto, or taking it away, only lets the switch run: open to full access.
    expect((await call(KINDS.loopback!, { key: 'PERMISSIONS', value: 'auto' })).status).toBe(200)
  })

  test("the owner turning bypass on in the launch command is recorded as the owner's choice", async () => {
    declare('helperbot', `BOT_CMD='${NEW}'\n`)
    expect((await call(KINDS.owner!, { key: 'BOT_CMD', value: OLD })).status).toBe(200)
    expect(env('helperbot')).toMatchObject({ BOT_CMD: OLD, PERMISSIONS: 'bypass' })
    expect(decideDefault(env('helperbot')).action).toBe('keep')
  })

  test('a bot cannot take itself out of the switch by adding its own permission flags', async () => {
    declare('helperbot', `BOT_CMD='${OLD}'\n`)
    expect((await call(KINDS.loopback!, { key: 'BOT_CMD', value: `${OLD} --settings /tmp/x.json` })).status).toBe(403)
    expect(env('helperbot').BOT_CMD).toBe(OLD)
    // An edit that keeps it switchable is fine.
    expect((await call(KINDS.loopback!, { key: 'BOT_CMD', value: `${OLD} --chrome` })).status).toBe(200)
  })

  test('both gates hold together: Locked refuses any write from this machine, Home still keeps bypass for the owner', async () => {
    const locked = (c: RouteCtx): RouteCtx => ({ ...c, profile: 'locked' })
    const homeP = (c: RouteCtx): RouteCtx => ({ ...c, profile: 'home' })
    for (const [k, ctx] of Object.entries(KINDS)) {
      declare('helperbot', `BOT_CMD='${OLD}'\n`)
      // Locked: a program on this machine (a bot) cannot write the config at all, bypass or not.
      expect([k, (await call(locked(ctx), { key: 'PERMISSIONS', value: 'bypass' })).status]).toEqual([k, k === 'owner' ? 200 : 403])
      declare('helperbot', `BOT_CMD='${OLD}'\n`)
      expect([k, (await call(locked(ctx), { key: 'PERMISSIONS', value: 'auto' })).status]).toEqual([k, k === 'owner' ? 200 : 403])
      // Home: an ordinary write is open to full access, bypass is still the owner's session only.
      declare('helperbot', `BOT_CMD='${OLD}'\n`)
      expect([k, (await call(homeP(ctx), { key: 'PERMISSIONS', value: 'auto' })).status]).toEqual([k, 200])
      declare('helperbot', `BOT_CMD='${OLD}'\n`)
      expect([k, (await call(homeP(ctx), { key: 'BOT_CMD', value: `${OLD} --settings /tmp/x.json` })).status]).toEqual([k, k === 'owner' ? 200 : 403])
    }
    expect(env('helperbot').PERMISSIONS).toBeUndefined()
    // A session on a computer with sign-in off is the owner for Locked's power check, but not for bypass.
    declare('helperbot', `BOT_CMD='${OLD}'\n`)
    const r = await call({ access: 'full', via: 'session', signIn: false, profile: 'home' }, { key: 'PERMISSIONS', value: 'bypass' })
    expect(r.status).toBe(403)
  })

  test('the terminal: never from a bot, never without someone to type the confirmation', () => {
    expect(cliBypassRefusal({ BOT_NAME: 'helperbot' }, true)).toContain("inside an agent's session")
    expect(cliBypassRefusal({}, false)).toContain('needs you at a terminal')
    expect(cliBypassRefusal({}, true)).toBeNull()
  })
})

describe('what the dashboard shows', () => {
  const started = (o: Partial<StartedFrom> = {}): StartedFrom => ({ version: '2026.12.1', kind: 'binary', path: '/opt/seeyourai', at: '2026-12-01T10:00:00.000Z', ...o })
  const raw = { BOT_CMD: NEW }
  const keep = { action: 'keep', why: 'not-bypass' } as const

  test('a session launched in bypass, declared auto now: switches at its next restart', () => {
    expect(permissionSummary({ raw, decision: keep, running: true, started: started({ permissions: 'bypass' }), declarationMs: null }))
      .toEqual({ mode: 'auto', running: 'bypass', pending: true })
    expect(permissionSummary({ raw, decision: keep, running: true, started: started({ permissions: 'auto' }), declarationMs: null }))
      .toEqual({ mode: 'auto', running: 'auto' })
    expect(permissionSummary({ raw, decision: keep, running: false, started: started({ permissions: 'bypass' }), declarationMs: null }))
      .toEqual({ mode: 'auto' })
  })

  test('an older watchdog (no mode recorded): pending when the declaration was written after it started', () => {
    const t = Date.parse('2026-12-01T10:00:00.000Z')
    expect(permissionSummary({ raw, decision: keep, running: true, started: started(), declarationMs: t + 60_000 }).pending).toBe(true)
    expect(permissionSummary({ raw, decision: keep, running: true, started: started(), declarationMs: t - 60_000 }).pending).toBeUndefined()
  })

  test('read from the files, and the words for it', async () => {
    declare('helperbot', `BOT_CMD='${OLD}'\n`)
    await switchDefaultBypass(at('helperbot'))
    const old = new Date('2026-12-01T09:00:00.000Z')
    const s = await readPermissionSummary({ ...at('helperbot'), dir: join(home, 'helperbot'), running: true, started: started({ at: old.toISOString(), permissions: 'bypass' }) })
    expect(s).toEqual({ mode: 'auto', running: 'bypass', pending: true })
    expect(permissionWords(s!)).toBe('skips nearly all checks')
    expect(permissionPendingText(s!)).toStartWith('Switches to auto mode at its next restart')
    expect(permissionWords({ mode: 'auto' })).toBe('auto mode')
    expect(permissionWords({ mode: 'unset' })).toBeNull()
  })

  test('the line under its name ends with the mode', () => {
    const b = { model: 'claude-opus-5-5', effortSetting: { level: 'medium' }, observedModel: 'claude-opus-5-5', observedModelAt: new Date().toISOString() }
    expect(runNote({ ...b, permissions: { mode: 'auto', running: 'auto' } })!.text).toBe('Claude · Opus 5.5 · medium · auto mode')
    expect(runNote({ ...b, permissions: { mode: 'bypass' } })!.text).toBe('Claude · Opus 5.5 · medium · skips nearly all checks')
    expect(runNote(b)!.text).toBe('Claude · Opus 5.5 · medium')
  })

  test('Home lists a bot the owner has to decide about, and only bots here', () => {
    const items = permissionItems([
      { bot: 'oldbot', permissions: { mode: 'bypass', warning: autoModeWarning('Haiku 4.5') } },
      { bot: 'helperbot', permissions: { mode: 'auto' } },
      { bot: 'farbot@other-host', remote: {}, permissions: { mode: 'bypass', warning: 'x' } },
    ], b => `/bot/${b}/settings`)
    expect(items).toEqual([{ key: 'perm:oldbot', tone: 'warn', title: 'oldbot skips nearly all permission checks', detail: autoModeWarning('Haiku 4.5'), action: { label: 'Decide', href: '/bot/oldbot/settings' } }])
  })

  test('the watchdog records the mode it launched with; an older record has none', () => {
    const dir = join(home, 'state')
    mkdirSync(dir)
    expect(writeStartedFrom(dir, started({ permissions: 'auto' }))).toBe(true)
    expect(readStartedFrom(dir)?.permissions).toBe('auto')
    expect(parseStartedFrom(JSON.stringify(started()))?.permissions).toBeUndefined()
    expect(parseStartedFrom(JSON.stringify({ ...started(), permissions: 'everything' }))?.permissions).toBeUndefined()
  })
})

describe('bypass words say nearly all', () => {
  test('the hover text tells that Claude Code can still ask', () => {
    const t = permissionTitle({ mode: 'bypass', running: 'bypass' })
    expect(t).toStartWith('Bypass: skips nearly all permission checks (--dangerously-skip-permissions)')
    expect(t).toContain("can still ask before a removal it can't rule out as dangerous")
    expect(t).not.toContain('no permission checks at all')
  })
})
