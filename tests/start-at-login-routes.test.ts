import { expect, test } from 'bun:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { classifyRoute, FRESH_PROOF_MS } from '../src/lib/access/scope-policy.ts'
import { daemonUnitPath } from '../src/lib/system/daemon-unit.ts'
import { serviceTarget } from '../src/commands/bot-service.ts'
import { mkdtemp } from './tmp.ts'

const owner = { access: 'full', via: 'session', scope: 'owner', profile: 'locked' } satisfies RouteCtx
const agentState = '/api/bot/helperbot/state'
const agentService = '/api/bot/helperbot/service'
const dashboardService = '/api/daemon-service'

async function fixture(platform: 'darwin' | 'linux', { installed = true } = {}) {
  const home = await mkdtemp('/tmp/sya-login-')
  const seeyouraiHome = join(home, '.seeyourai')
  const dashboardFile = daemonUnitPath(platform, {}, home)!
  const launcher = join(seeyouraiHome, 'bin', 'seeyourai')
  const serviceDir = join(home, 'agent-services')
  const agentFile = serviceTarget('helperbot', { platform, serviceDir })!.file
  await mkdir(join(seeyouraiHome, 'bots'), { recursive: true })
  await writeFile(join(seeyouraiHome, 'bots', 'helperbot.env'), `BOT_DIR=${join(home, 'helperbot')}\nBOT_CMD=true\n`)
  if (installed) {
    await mkdir(join(seeyouraiHome, 'bin'), { recursive: true })
    await writeFile(launcher, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  }
  const commands: string[] = []
  let loaded = false
  let enabled = false
  const exec = async (argv: string[]) => {
    const cmd = argv.join(' ')
    commands.push(cmd)
    if (cmd.startsWith('launchctl bootout ') || cmd === 'systemctl --user stop seeyourai-helperbot') loaded = false
    if (cmd === 'systemctl --user enable seeyourai-daemon') enabled = true
    if (cmd === 'systemctl --user is-enabled seeyourai-daemon') return { code: enabled ? 0 : 1, stdout: enabled ? 'enabled\n' : 'disabled\n', stderr: '' }
    if (cmd.startsWith('launchctl print ') || cmd === 'systemctl --user is-active seeyourai-helperbot') return { code: loaded ? 0 : 3, stdout: '', stderr: '' }
    if (cmd.startsWith('systemctl --user show ')) return { code: 0, stdout: 'ActiveState=active\nKillMode=process\n', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  const route = webRoute({
    seeyouraiHome, port: 45123, hasSession: async () => false,
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    botAdmin: {
      lifecycle: { platform, home, serviceDir, exec, uid: 501 },
      daemonService: { platform, home, exec, env: {
        SEEYOURAI_APP_PORT: '45124', SEEYOURAI_TLS_PORT: '45125', SEEYOURAI_WORKER_PORT: '45126',
        SEEYOURAI_ALLOW_ANY_PEER: '1', SEEYOURAI_TRUSTED_CIDRS: '192.0.2.0/24',
        SEEYOURAI_TRUST_LOOPBACK: '1', SEEYOURAI_LOGIN_ONLY_CIDRS: '198.51.100.0/24',
      } },
      timeUp: () => new Promise(() => {}),
    },
  })
  const call = async (path: string, ctx: RouteCtx = owner, body?: object) => {
    const res = await route(new Request(`http://demo-host:45123${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }), ctx)
    return { status: res?.status, body: await res?.json() }
  }
  return { call, commands, dashboardFile, agentFile, launcher, seeyouraiHome, loadAgent: () => { loaded = true } }
}

for (const platform of ['darwin', 'linux'] as const) {
  test(`${platform}: an Owner installs and removes the agent's login service`, async () => {
    const { call, commands, agentFile, loadAgent } = await fixture(platform)
    expect((await call(agentState)).body).toMatchObject({ canSetService: true })
    expect((await call(agentState)).body).not.toHaveProperty('service')
    expect((await call(agentService, owner, { enabled: 'true' })).status).toBe(400)
    expect(await call(agentService, owner, { enabled: true })).toMatchObject({ status: 200, body: { enabled: true } })
    expect(await Bun.file(agentFile).exists()).toBe(true)
    expect((await call(agentState)).body).toMatchObject({ service: { loaded: false } })
    expect(await call(agentService, owner, { enabled: true })).toMatchObject({ status: 200, body: { enabled: true, did: [] } })
    loadAgent()
    expect(await call(agentService, owner, { enabled: false })).toMatchObject({ status: 200, body: { enabled: false } })
    expect(commands).toContain(platform === 'darwin' ? 'launchctl bootout gui/501/ai.seeyour.bot.helperbot' : 'systemctl --user stop seeyourai-helperbot')
    expect(await Bun.file(agentFile).exists()).toBe(false)
    expect((await call(agentState)).body).not.toHaveProperty('service')
  })

  test(`${platform}: the web install saves the dashboard home and ports without network trust settings`, async () => {
    const { call, commands, dashboardFile, launcher, seeyouraiHome } = await fixture(platform)
    expect(await call(dashboardService)).toEqual({ status: 200, body: { installed: false, isOwner: true } })
    expect(await call(dashboardService, owner, {})).toEqual({ status: 200, body: { installed: true, isOwner: true } })
    expect(await call(dashboardService)).toEqual({ status: 200, body: { installed: true, isOwner: true } })
    const text = await readFile(dashboardFile, 'utf8')
    expect(text).toContain('internal daemon')
    expect(text).toContain(launcher)
    expect(text).toContain(seeyouraiHome)
    expect(new Set(text.match(/\bSEEYOURAI_[A-Z_]+\b/g))).toEqual(new Set([
      'SEEYOURAI_HOME', 'SEEYOURAI_PORT', 'SEEYOURAI_APP_PORT', 'SEEYOURAI_TLS_PORT', 'SEEYOURAI_WORKER_PORT',
    ]))
    for (const port of [45123, 45124, 45125, 45126]) expect(text).toContain(String(port))
    expect(commands.filter(cmd => cmd.includes(' enable '))).toHaveLength(1)
    expect(commands.some(cmd => /\b(bootstrap|kickstart|start)\b/.test(cmd))).toBe(false)
  })
}

test('a dashboard running from a checkout needs an installed launcher to install its service', async () => {
  const { call, commands, dashboardFile } = await fixture('darwin', { installed: false })
  expect(await call(dashboardService, owner, {})).toEqual({
    status: 500, body: { error: 'Run the installed seeyourai to install the dashboard service.' },
  })
  expect(commands).toEqual([])
  expect(await Bun.file(dashboardFile).exists()).toBe(false)
})

test('changing either login service is classified as an Owner action', () => {
  expect(classifyRoute('POST', agentService)).toBe('owner')
  expect(classifyRoute('POST', dashboardService)).toBe('owner')
  expect(classifyRoute('GET', dashboardService)).toBe('no-terminal')
})

test('service changes need an Owner session with fresh proof on localhost', async () => {
  const { call, commands, agentFile, dashboardFile } = await fixture('darwin')
  const cases: [RouteCtx, string][] = [
    [{ ...owner, scope: 'full' }, 'owner-only'],
    [{ ...owner, scope: 'no-terminal' }, 'owner-only'],
    [{ access: 'full', via: 'loopback' }, 'owner-only'],
    [{ access: 'full', via: 'host' }, 'owner-only'],
    [{ ...owner, local: true, proofAt: Date.now() - FRESH_PROOF_MS - 1000 }, 'confirm-it-is-you'],
  ]
  for (const [ctx, reason] of cases) {
    expect(await call(agentService, ctx, { enabled: true })).toMatchObject({ status: 403, body: { reason } })
    expect(await call(dashboardService, ctx, {})).toMatchObject({ status: 403, body: { reason } })
  }
  expect(commands).toEqual([])
  expect(await Bun.file(agentFile).exists()).toBe(false)
  expect(await Bun.file(dashboardFile).exists()).toBe(false)
})

test('chat and login-only devices cannot install services', async () => {
  const { call, commands, agentFile, dashboardFile } = await fixture('darwin')
  for (const ctx of [
    { ...owner, scope: 'chat' },
    { access: 'login', via: 'login' },
  ] satisfies RouteCtx[]) {
    expect((await call(agentService, ctx, { enabled: true })).status).toBe(403)
    expect((await call(dashboardService, ctx, {})).status).toBe(403)
    expect((await call(dashboardService, ctx)).status).toBe(403)
  }
  expect(commands).toEqual([])
  expect(await Bun.file(agentFile).exists()).toBe(false)
  expect(await Bun.file(dashboardFile).exists()).toBe(false)
})
