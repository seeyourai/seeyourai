// The lead bot's full scope (lib/bot/lead-bot.ts) and fleet changes (commands/fleet-change.ts): the grant is the
// owner's alone and never moves to another bot; what scope allows is model, effort and restart for this
// computer's bots, each a pending request until the owner approves; a bot without it changes only itself;
// every applied change is in Activity; the first bot on an install is the lead.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cliOwnerRefusal, leadBot, leadHasFullScope, LEAD_SCOPE_KEY, setLeadBot, setLeadFullScope } from '../src/lib/bot/lead-bot.ts'
import { botLeadRoutes } from '../src/commands/bot-lead.ts'
import { answerRequest, applyChange, askerOf, decideChange, FleetError, fleetChangeEvents, listRequests, type Asker } from '../src/commands/fleet-change.ts'
import { fleetRequestRoutes } from '../src/commands/fleet-routes.ts'
import { gatherActivity } from '../src/commands/activity.ts'
import { withFlagValue } from '../src/lib/bot/bot-cmd.ts'
import { parseEnvFile } from '../src/lib/bot/env-file.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { mkdtempSync } from './tmp'

const CLI = join(import.meta.dir, '..', 'src', 'cli.ts')
const CMD = 'claude --permission-mode auto --model opus --dangerously-load-development-channels server:mail server:web'

let root: string
let bots: string
const config = () => { try { return readFileSync(join(root, 'config'), 'utf8') } catch { return '' } }
const cmdOf = (b: string) => parseEnvFile(readFileSync(join(bots, `${b}.env`), 'utf8')).BOT_CMD
const envText = (b: string) => readFileSync(join(bots, `${b}.env`), 'utf8')
const clock = () => new Date('2026-12-07T15:00:00Z')
let n = 0
const deps = () => ({ seeyouraiHome: root, botsDir: bots, now: clock, newId: () => `fr-test-${++n}` })
const restarted: string[] = []
const restart = async (b: string) => { restarted.push(b); return 'restarts when idle' }
const bot = (b: string): Asker => ({ kind: 'bot', bot: b })
const OWNER: RouteCtx = { access: 'full', via: 'session', signIn: true }
const LOOPBACK: RouteCtx = { access: 'full', via: 'loopback', signIn: true }

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-scope-')))
  bots = join(root, 'bots')
  mkdirSync(bots, { recursive: true })
  for (const id of ['gardenbot', 'helperbot', 'tripbot']) {
    mkdirSync(join(root, 'brains', id), { recursive: true })
    writeFileSync(join(bots, `${id}.env`), `BOT_DIR=${join(root, 'brains', id)}\nTMUX_SESSION=${id}\nBOT_CMD='${CMD}'\n`)
  }
  restarted.length = 0
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the grant', () => {
  test('a separate line that names the lead; none by default', async () => {
    await setLeadBot(root, bots, 'gardenbot')
    expect(leadHasFullScope(root, bots)).toBe(false)
    expect(await setLeadFullScope(root, bots, true)).toBe(true)
    expect(config()).toContain(`${LEAD_SCOPE_KEY}=gardenbot`)
    expect(await setLeadFullScope(root, bots, false)).toBe(false)
    expect(config()).not.toContain(LEAD_SCOPE_KEY)
  })
  test('no lead, no grant', async () => {
    await expect(setLeadFullScope(root, bots, true)).rejects.toMatchObject({ status: 409 })
  })
  test('changing the lead clears it, and choosing the first again does not bring it back', async () => {
    await setLeadBot(root, bots, 'gardenbot')
    await setLeadFullScope(root, bots, true)
    await setLeadBot(root, bots, 'gardenbot') // the same lead again keeps it
    expect(leadHasFullScope(root, bots)).toBe(true)
    await setLeadBot(root, bots, 'tripbot')
    expect(leadHasFullScope(root, bots)).toBe(false)
    expect(config()).not.toContain(LEAD_SCOPE_KEY)
    await setLeadBot(root, bots, 'gardenbot')
    expect(leadHasFullScope(root, bots)).toBe(false)
    await setLeadFullScope(root, bots, true)
    await setLeadBot(root, bots, null)
    expect(config()).not.toContain(LEAD_SCOPE_KEY)
  })
  test('LEAD_BOT edited by hand: the grant does not follow it to another bot', async () => {
    await setLeadBot(root, bots, 'gardenbot')
    await setLeadFullScope(root, bots, true)
    writeFileSync(join(root, 'config'), config().replace('LEAD_BOT=gardenbot', 'LEAD_BOT=tripbot'))
    expect(leadBot(root, bots)).toBe('tripbot')
    expect(leadHasFullScope(root, bots)).toBe(false)
  })

  const send = (body: unknown, ctx: RouteCtx, id = 'gardenbot') => {
    const url = new URL(`http://127.0.0.1/api/bot/${id}/lead`)
    return botLeadRoutes(new Request(url.href, { method: 'POST', body: JSON.stringify(body) }), url, ctx, { botsDir: bots, seeyouraiHome: root })
  }
  test('the dashboard: only a signed-in session gives it; this machine alone (any bot) cannot', async () => {
    await setLeadBot(root, bots, 'gardenbot')
    for (const ctx of [LOOPBACK, { access: 'full', via: 'perimeter' } as RouteCtx, { access: 'full', via: 'session', signIn: false } as RouteCtx, { access: 'login' } as RouteCtx]) {
      expect((await send({ fullScope: true }, ctx))!.status).toBe(403)
    }
    expect(leadHasFullScope(root, bots)).toBe(false)
    const r = (await send({ fullScope: true }, OWNER))!
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, bot: 'gardenbot', lead: 'gardenbot', fullScope: true })
    // Taking it away is any full-access device.
    expect((await send({ fullScope: false }, LOOPBACK))!.status).toBe(200)
    expect(leadHasFullScope(root, bots)).toBe(false)
  })
  test('the dashboard: only on the lead bot', async () => {
    await setLeadBot(root, bots, 'gardenbot')
    expect((await send({ fullScope: true }, OWNER, 'helperbot'))!.status).toBe(409)
    expect(leadHasFullScope(root, bots)).toBe(false)
  })

  test('the terminal: never inside a bot\'s session, never without a terminal', () => {
    expect(cliOwnerRefusal({ BOT_NAME: 'gardenbot' }, true, 'x')).toContain("agent's session")
    expect(cliOwnerRefusal({}, false, 'x')).toContain('terminal')
    expect(cliOwnerRefusal({}, true, 'x')).toBeNull()
  })
  test('seeyourai bot lead --full-scope from an agent, or with no terminal, is refused and writes nothing', async () => {
    await setLeadBot(root, bots, 'gardenbot')
    for (const env of <Record<string, string>[]>[{ BOT_NAME: 'gardenbot', BOT_DIR: join(root, 'brains', 'gardenbot') }, {}]) {
      const r = await cli(['bot', 'lead', 'gardenbot', '--full-scope'], env)
      expect(r.code).not.toBe(0)
      expect(r.out.toLowerCase()).toContain('only you can give the lead agent full scope')
    }
    expect(leadHasFullScope(root, bots)).toBe(false)
    await setLeadFullScope(root, bots, true)
    expect((await cli(['bot', 'lead'])).out).toContain('full scope')
    const off = await cli(['bot', 'lead', 'gardenbot', '--no-full-scope'], { BOT_NAME: 'gardenbot' })
    expect(off.code).toBe(0)
    expect(leadHasFullScope(root, bots)).toBe(false)
  }, 30_000)
})

const cli = async (args: string[], env: Record<string, string> = {}) => {
  const base = { ...process.env, HOME: root, SEEYOURAI_HOME: root, SEEYOURAI_TEST_SANDBOX: '1' } as Record<string, string | undefined>
  delete base.BOT_NAME
  delete base.BOT_DIR
  const proc = Bun.spawn(['bun', CLI, ...args], { env: { ...base, ...env }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { code, out: stdout + stderr }
}

describe('who may change what', () => {
  test('who is asking: a bot session, the owner at a terminal, or unknown', () => {
    expect(askerOf({ BOT_NAME: 'tripbot' }, true)).toEqual(bot('tripbot'))
    expect(askerOf({}, true)).toEqual({ kind: 'owner' })
    expect(askerOf({}, false)).toEqual({ kind: 'unknown' })
  })
  test('a bot without scope changes itself, at once, as before', async () => {
    const d = await decideChange({ asker: bot('helperbot'), action: 'set-model', value: 'sonnet', bots: ['helperbot'] }, deps())
    expect(d.kind).toBe('apply')
    const done = await applyChange(d.request, (d as { by: 'self' }).by, { ...deps(), restart })
    expect(done.decidedBy).toBe('self')
    expect(cmdOf('helperbot')).toBe(CMD.replace('--model opus', '--model sonnet'))
    expect(listRequests(root, 'pending')).toEqual([])
  })
  test('a bot does not restart its own session from the command', async () => {
    await expect(decideChange({ asker: bot('helperbot'), action: 'restart', bots: ['helperbot'] }, deps())).rejects.toMatchObject({ status: 400 })
  })
  test('refused without scope: another bot, the lead without the grant', async () => {
    const other = { action: 'set-model' as const, value: 'sonnet', bots: ['tripbot'] }
    await expect(decideChange({ asker: bot('helperbot'), ...other }, deps())).rejects.toMatchObject({ status: 403 })
    await setLeadBot(root, bots, 'gardenbot')
    await expect(decideChange({ asker: bot('helperbot'), ...other }, deps())).rejects.toMatchObject({ status: 403 })
    const e = await decideChange({ asker: bot('gardenbot'), ...other }, deps()).catch(x => x)
    expect(e).toBeInstanceOf(FleetError)
    expect(e.message).toContain('full scope')
    expect(cmdOf('tripbot')).toBe(CMD)
    expect(listRequests(root)).toEqual([])
  })
  test('with scope a fleet change is a pending request, nothing changed; --all = every bot', async () => {
    await setLeadBot(root, bots, 'gardenbot')
    await setLeadFullScope(root, bots, true)
    const d = await decideChange({ asker: bot('gardenbot'), action: 'set-effort', value: 'HIGH' }, deps())
    expect(d.kind).toBe('ask')
    expect(d.request).toMatchObject({ askedBy: 'gardenbot', action: 'set-effort', value: 'high', bots: ['gardenbot', 'helperbot', 'tripbot'], status: 'pending' })
    for (const b of ['gardenbot', 'helperbot', 'tripbot']) expect(cmdOf(b)).toBe(CMD)
    expect(listRequests(root, 'pending').map(r => r.id)).toEqual([d.request.id])
  })
  test('the owner at a terminal applies at once', async () => {
    const d = await decideChange({ asker: { kind: 'owner' }, action: 'set-model', value: 'opus[1m]', bots: ['tripbot'] }, deps())
    expect(d).toMatchObject({ kind: 'apply', by: 'owner' })
  })
  test('no bot name and no terminal: a pending request too', async () => {
    expect((await decideChange({ asker: { kind: 'unknown' }, action: 'restart', bots: ['tripbot'] }, deps())).kind).toBe('ask')
  })
  test('only model, effort and restart, only this computer, only real names', async () => {
    const a = bot('helperbot')
    const bad = [
      { asker: a, action: 'set-permissions' as never, value: 'bypass', bots: ['helperbot'] },
      { asker: a, action: 'set-model' as const, value: 'sonnet --dangerously-skip-permissions', bots: ['helperbot'] },
      { asker: a, action: 'set-model' as const, value: "sonnet'; rm -rf ~", bots: ['helperbot'] },
      { asker: a, action: 'set-model' as const, value: '', bots: ['helperbot'] },
      { asker: a, action: 'set-effort' as const, value: 'huge', bots: ['helperbot'] },
      { asker: a, action: 'set-model' as const, value: 'sonnet', bots: ['helperbot@demo-host'] },
      { asker: a, action: 'set-model' as const, value: 'sonnet', bots: ['../helperbot'] },
    ]
    for (const input of bad) await expect(decideChange(input, deps())).rejects.toMatchObject({ status: 400 })
    await expect(decideChange({ asker: a, action: 'set-model', value: 'sonnet', bots: ['nobot'] }, deps())).rejects.toMatchObject({ status: 404 })
    expect(cmdOf('helperbot')).toBe(CMD)
  })
})

describe('approving', () => {
  const pending = async (over: { action?: 'set-model' | 'set-effort' | 'restart'; value?: string; restart?: boolean } = {}) => {
    await setLeadBot(root, bots, 'gardenbot')
    await setLeadFullScope(root, bots, true)
    const d = await decideChange({ asker: bot('gardenbot'), action: over.action ?? 'set-model', value: over.value ?? 'sonnet', bots: ['helperbot', 'tripbot'], restart: over.restart }, deps())
    return d.request
  }
  const answer = (id: string, approve: boolean, ctx: RouteCtx) => {
    const url = new URL(`http://127.0.0.1/api/fleet/requests/${id}`)
    return fleetRequestRoutes(new Request(url.href, { method: 'POST', body: JSON.stringify({ approve }) }), url, ctx, { botsDir: bots, seeyouraiHome: root, restart, now: clock })
  }

  test('only a signed-in session answers; a bot on this machine cannot approve its own request', async () => {
    const r = await pending()
    for (const ctx of [LOOPBACK, { access: 'full', via: 'perimeter' } as RouteCtx, { access: 'host' } as RouteCtx]) expect((await answer(r.id, true, ctx))!.status).toBe(403)
    expect(cmdOf('tripbot')).toBe(CMD)
  })
  test('the list says why this device may not answer', async () => {
    await pending()
    const url = new URL('http://127.0.0.1/api/fleet/requests')
    const get = async (ctx: RouteCtx) => (await (await fleetRequestRoutes(new Request(url.href), url, ctx, { botsDir: bots, seeyouraiHome: root, restart }))!.json()) as { requests: unknown[]; refusal: string | null }
    expect((await get(OWNER))).toMatchObject({ refusal: null })
    expect((await get(OWNER)).requests).toHaveLength(1)
    expect((await get({ access: 'full', via: 'perimeter' })).refusal).toBe('sign-in-off')
  })
  test('approval applies it (the launch command only, everything else kept) and logs Activity', async () => {
    const r = await pending()
    const res = (await answer(r.id, true, OWNER))!
    expect(res.status).toBe(200)
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe('applied')
    for (const b of ['helperbot', 'tripbot']) {
      expect(cmdOf(b)).toBe(CMD.replace('--model opus', '--model sonnet'))
      expect(envText(b)).toContain(`TMUX_SESSION=${b}`)
      expect(envText(b)).not.toMatch(/PERMISSIONS=|skip-permissions/)
    }
    expect(cmdOf('gardenbot')).toBe(CMD)
    expect(restarted).toEqual([])
    // Answered once only.
    expect((await answer(r.id, true, OWNER))!.status).toBe(409)
    const events = (await gatherActivity({ seeyouraiHome: root, botsDir: bots, hasSession: async () => false, now: clock() })).events.filter(e => e.text.startsWith('Fleet change'))
    expect(events.map(e => e.bot).sort()).toEqual(['helperbot', 'tripbot'])
    expect(events[0]!.text).toContain('model opus → sonnet')
    expect(events[0]!.text).toContain('asked by gardenbot, approved by you')
    expect((await gatherActivity({ seeyouraiHome: root, botsDir: bots, hasSession: async () => false, bot: 'tripbot', now: clock() })).events.some(e => e.text.includes('also helperbot'))).toBe(true)
  })
  test('with --restart, approving restarts each bot (when idle)', async () => {
    const r = await pending({ action: 'set-effort', value: 'low', restart: true })
    const done = await answerRequest(r.id, true, { ...deps(), restart })
    expect(restarted).toEqual(['helperbot', 'tripbot'])
    expect(done.results?.[0]?.did).toBe('effort default → low; restarts when idle')
    expect(cmdOf('tripbot')).toContain('--effort low')
  })
  test('declining changes nothing and is logged on the bot that asked', async () => {
    const r = await pending({ action: 'restart', value: undefined })
    expect((await answer(r.id, false, OWNER))!.status).toBe(200)
    expect(restarted).toEqual([])
    expect(fleetChangeEvents(root).map(e => [e.bot, e.text])).toEqual([['gardenbot', 'Declined: gardenbot asked to restart for helperbot, tripbot']])
  })
  test('a bot not on Claude Code models is left as it is', async () => {
    writeFileSync(join(bots, 'tripbot.env'), `${envText('tripbot')}BOT_PROVIDER_URL=http://127.0.0.1:11434\n`)
    const r = await pending()
    const done = await answerRequest(r.id, true, { ...deps(), restart })
    expect(done.results?.find(x => x.bot === 'tripbot')).toMatchObject({ skipped: true })
    expect(cmdOf('tripbot')).toBe(CMD)
  })
})

describe('the CLI', () => {
  test('a bot without scope is refused for other bots, --yes or not; with scope it asks, and nothing changes', async () => {
    const refused = await cli(['fleet', 'set-model', 'sonnet', '--bots', 'tripbot', '--yes'], { BOT_NAME: 'helperbot' })
    expect(refused.code).not.toBe(0)
    expect(refused.out).toContain('may change only itself')
    await setLeadBot(root, bots, 'gardenbot')
    await setLeadFullScope(root, bots, true)
    const asked = await cli(['fleet', 'set-model', 'sonnet', '--yes'], { BOT_NAME: 'gardenbot' })
    expect(asked.code).toBe(0)
    expect(asked.out).toContain('Nothing changes until they approve it')
    expect(asked.out).toMatch(/seeyourai fleet approve fr-/)
    for (const b of ['gardenbot', 'helperbot', 'tripbot']) expect(cmdOf(b)).toBe(CMD)
    expect(readdirSync(join(root, 'fleet-requests'))).toHaveLength(1)
    // A bot cannot approve it from its session.
    const id = listRequests(root, 'pending')[0]!.id
    const approve = await cli(['fleet', 'approve', id, '--yes'], { BOT_NAME: 'gardenbot' })
    expect(approve.code).not.toBe(0)
    expect(listRequests(root, 'pending')).toHaveLength(1)
    expect((await cli(['fleet', 'requests'])).out).toContain(id)
  }, 30_000)
  test('a bot changes itself at once', async () => {
    const r = await cli(['fleet', 'set-effort', 'medium', '--bots', 'helperbot'], { BOT_NAME: 'helperbot' })
    expect(r.code).toBe(0)
    expect(cmdOf('helperbot')).toContain('--effort medium')
  }, 30_000)
})

describe('the launch command edit', () => {
  test('replaces the value where it is, or adds it after the program; quotes a glob', () => {
    expect(withFlagValue('claude --model opus --remote-control', '--model', 'sonnet')).toBe('claude --model sonnet --remote-control')
    expect(withFlagValue("claude --model 'opus[1m]' x", '--model', 'haiku')).toBe('claude --model haiku x')
    expect(withFlagValue('claude --effort=high', '--effort', 'low')).toBe('claude --effort=low')
    expect(withFlagValue('claude --remote-control', '--model', 'opus[1m]')).toBe("claude --model 'opus[1m]' --remote-control")
    expect(withFlagValue('MAX_THINKING_TOKENS=0 claude x', '--effort', 'low')).toBe('MAX_THINKING_TOKENS=0 claude --effort low x')
    expect(withFlagValue('', '--model', 'sonnet')).toBe('claude --model sonnet')
  })
})

describe('the first bot', () => {
  test('a new install\'s first bot becomes the lead, without full scope; the second does not', async () => {
    const { createBot } = await import('../src/commands/bot-new.ts')
    const home = join(root, 'home')
    const bh = join(home, '.seeyourai')
    const harness = join(root, 'harness')
    for (const d of [join(bh, 'bots'), join(harness, 'src', 'commands'), join(harness, 'channels', 'web'), join(harness, 'channels', 'mail')]) mkdirSync(d, { recursive: true })
    writeFileSync(join(harness, 'src', 'commands', 'inject.ts'), '')
    for (const c of ['web', 'mail']) writeFileSync(join(harness, 'channels', c, 'server.ts'), '')
    const d = {
      seeyouraiHome: bh, harnessDir: harness, home, shortcut: null, hasSession: async () => false, which: () => null,
      clone: async () => { throw new Error('no cloning here') }, ready: { which: () => '/usr/bin/claude', path: async () => null },
    }
    await createBot({ name: 'gardenbot', purpose: 'Looks after the garden.', where: 'new', consent: true }, d)
    expect(leadBot(bh, join(bh, 'bots'))).toBe('gardenbot')
    expect(leadHasFullScope(bh, join(bh, 'bots'))).toBe(false)
    await createBot({ name: 'helperbot', purpose: 'Helps.', where: 'new', consent: true }, d)
    expect(leadBot(bh, join(bh, 'bots'))).toBe('gardenbot')
    expect(existsSync(join(bh, 'config'))).toBe(true)
  }, 30_000)
})
