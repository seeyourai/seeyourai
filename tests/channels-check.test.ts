// Whether Claude Code's channels work on this computer, found out with no agent, and the one
// delivery default for all agents here (channels/check.ts, channels/check-file.ts).
// Claude Code is never run: the probe is injected.

import { expect, test, setSystemTime } from 'bun:test'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { checkStands, checkText, classifyProbe, computerDefault, effectiveSetting, probeSettings, selfKilling, CHECK_STANDS_MS, type ProbeRun } from '../src/channels/check.ts'
import { chooseDelivery } from '../src/channels/delivery.ts'
import { checkChannels } from '../src/channels/probe.ts'
import { noteFromLaunch, readChannelsCheck, readComputerDelivery, standingOff, writeChannelsCheck, writeComputerDelivery } from '../src/channels/check-file.ts'
import { planLaunchDelivery } from '../src/channels/delivery-record.ts'
import { deliveryOf, computerSide } from '../src/channels/delivery-record.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { classifyRoute } from '../src/access/scope-policy.ts'
import { mkdtemp } from './tmp.ts'

const line = (debug: string) => JSON.stringify({ debug })
const at = '2026-12-10T12:00:00.000Z'
const now = Date.parse(at)
const classify = (run: ProbeRun) => classifyProbe(run, { at, claudeVersion: '2.1.341' })

test('a probe that saw channels registered: allowed', () => {
  expect(classify({ kind: 'lines', lines: [line('Starting connection'), line('Channel notifications registered')] })).toMatchObject({ state: 'allowed', claudeVersion: '2.1.341' })
})

test('Claude Code skipping them is off, with its reason: policy, disabled, provider', () => {
  expect(classify({ kind: 'lines', lines: [line('Channel notifications skipped: not enabled by org policy')] })).toMatchObject({ state: 'off', kind: 'policy' })
  expect(classify({ kind: 'lines', lines: [line('Channel notifications skipped: channels feature is not currently available')] })).toMatchObject({ state: 'off', kind: 'disabled' })
  expect(classify({ kind: 'lines', lines: [line('Channel notifications skipped: not available on third-party providers')] })).toMatchObject({ state: 'off', kind: 'provider' })
})

test('no word, a missing program, a timeout or a crash is unknown, never off', () => {
  for (const run of [
    { kind: 'lines', lines: [] },
    { kind: 'lines', lines: [line('Starting connection')] },
    { kind: 'claude-missing', install: 'get claude' },
    { kind: 'tmux-missing', install: 'get tmux' },
    { kind: 'timeout' },
    { kind: 'crashed', detail: 'boom' },
  ] satisfies ProbeRun[]) expect(classify(run).state).toBe('unknown')
  // The probe's own channel being wrong is the check's fault, not an answer about the computer.
  expect(classify({ kind: 'lines', lines: [line('Channel notifications skipped: not in --channels list')] }).state).toBe('unknown')
})

test('a missing program: the message says the command that installs it', () => {
  expect(classify({ kind: 'tmux-missing', install: 'brew install tmux' }).detail).toContain('brew install tmux')
  expect(classify({ kind: 'claude-missing', install: 'get claude' }).detail).toContain('get claude')
})

test('an agent with no BOT_DELIVERY follows the computer; its own value wins', () => {
  for (const computer of ['auto', 'channels', 'typed'] as const) {
    expect(effectiveSetting({}, computer)).toMatchObject({ setting: computer, own: false })
    expect(effectiveSetting({ BOT_DELIVERY: '' }, computer)).toMatchObject({ setting: computer, own: false })
    for (const own of ['auto', 'channels', 'typed']) expect(effectiveSetting({ BOT_DELIVERY: own }, computer)).toMatchObject({ setting: own, own: true })
  }
  expect(computerDefault({ DELIVERY_DEFAULT: 'typed' })).toBe('typed')
  expect(computerDefault({ DELIVERY_DEFAULT: 'nonsense' })).toBe('auto')
  expect(computerDefault({})).toBe('auto')
})

test('Auto with a standing "off" starts typed, with no check and no fallback', () => {
  const off = { reason: 'not enabled by org policy', at }
  expect(chooseDelivery({ setting: 'auto', computerOff: off })).toMatchObject({ mode: 'typed', check: 'none' })
  expect(chooseDelivery({ setting: 'auto' })).toMatchObject({ mode: 'channels', check: 'fallback' })
  expect(chooseDelivery({ setting: 'channels', computerOff: off })).toMatchObject({ mode: 'channels' })
})

test('a check of off stands for the same Claude Code under a week', () => {
  const off = classify({ kind: 'lines', lines: [line('Channel notifications skipped: not enabled by org policy')] })
  expect(checkStands(off, { claudeVersion: '2.1.341', now: now + 1000 })).toBe(true)
  expect(checkStands(off, { claudeVersion: '2.1.342', now: now + 1000 })).toBe(false)
  expect(checkStands(off, { claudeVersion: '2.1.341', now: now + CHECK_STANDS_MS })).toBe(false)
  expect(checkStands({ ...off, state: 'allowed' }, { now })).toBe(false)
})

test('the words: plain, with when', () => {
  expect(checkText(null, now)).toBe('Not checked yet')
  expect(checkText(classify({ kind: 'lines', lines: [line('Channel notifications registered')] }), now + 5 * 60_000)).toBe('Allowed, checked 5 min ago')
  expect(checkText(classify({ kind: 'lines', lines: [line('Channel notifications skipped: not enabled by org policy')] }), now)).toBe('Turned off by your organization, checked just now')
  expect(checkText(classify({ kind: 'timeout' }), now)).toContain('Could not tell')
})

async function home() {
  const h = await mkdtemp('/tmp/sya-cc-')
  mkdirSync(h, { recursive: true })
  return h
}

test('checking keeps the answer, and a run that learned nothing does not wipe a real one', async () => {
  const h = await home()
  const run = (r: ProbeRun) => ({ seeyouraiHome: h, harnessDir: '/opt/harness', claudeVersion: async () => '2.1.341', now: () => now, run: async () => r })
  expect(readChannelsCheck(h)).toBeNull()
  expect((await checkChannels(run({ kind: 'lines', lines: [line('Channel notifications skipped: not enabled by org policy')] }))).state).toBe('off')
  expect(readChannelsCheck(h)?.state).toBe('off')
  expect((await checkChannels(run({ kind: 'timeout' }))).state).toBe('unknown')
  expect(readChannelsCheck(h)?.state).toBe('off')
  // A thrown runner is a crash, not an answer.
  const thrown = await checkChannels({ ...run({ kind: 'timeout' }), run: async () => { throw new Error('spawn failed') } })
  expect(thrown).toMatchObject({ state: 'unknown' })
  expect((await checkChannels(run({ kind: 'lines', lines: [line('Channel notifications registered')] }))).state).toBe('allowed')
  expect(readChannelsCheck(h)?.state).toBe('allowed')
})

test('an Auto launch that sees a policy skip records it for the computer', async () => {
  const h = await home()
  noteFromLaunch(h, { state: 'off', kind: 'policy', reason: 'not enabled by org policy' }, { claudeVersion: '2.1.341', now })
  expect(readChannelsCheck(h)).toMatchObject({ state: 'off', kind: 'policy' })
  expect(standingOff(h, { claudeVersion: '2.1.341', now })).toMatchObject({ at })
})

test('only the organisation policy is a fact about the whole computer; a provider, era or other skip stays with its agent', async () => {
  const h = await home()
  for (const kind of ['provider', 'era', 'other', 'disabled'] as const) {
    noteFromLaunch(h, { state: 'off', kind, reason: 'x' }, { claudeVersion: '2.1.341', now })
    expect(readChannelsCheck(h)).toBeNull()
  }
})

test('doctor, fleet and the dashboard use the same test as a launch: a stale or other-version check no longer counts', async () => {
  const h = await home()
  writeChannelsCheck(h, { state: 'off', kind: 'policy', reason: 'x', at, claudeVersion: '2.1.341' })
  expect(computerSide(h, { claudeVersion: '2.1.341', now: now + 1000 }).computerOff).toBe(true)
  expect(computerSide(h, { claudeVersion: '2.1.400', now: now + 1000 }).computerOff).toBe(false)
  expect(computerSide(h, { claudeVersion: '2.1.341', now: now + CHECK_STANDS_MS + 1 }).computerOff).toBe(false)
})

test('the probe starts Claude Code with no hooks and every plugin of the user off, and ends itself', () => {
  const s = JSON.parse(probeSettings({ 'a@m': true, 'b@m': true }))
  expect(s).toEqual({ disableAllHooks: true, enabledPlugins: { 'a@m': false, 'b@m': false } })
  const line = selfKilling('claude --x', 90)
  expect(line).toContain('sleep 90')
  expect(line).toContain('pkill -TERM -P $$')
  expect(line.endsWith('claude --x')).toBe(true) // stays in the foreground: it needs the terminal
})

// planLaunchDelivery reads only these from the agent's context.
function agent(h: string, raw: Record<string, string> = {}) {
  const stateDir = join(h, 'state')
  mkdirSync(stateDir, { recursive: true })
  return { raw, provider: undefined, stateDir, seeyouraiHome: h, childEnv: {}, tmuxSession: 'helperbot', harnessDir: '/opt/harness' } as any
}
const plan = async (h: string, raw: Record<string, string>) => (await planLaunchDelivery(agent(h, raw), async () => {}, { claudeVersion: async () => '2.1.341', now: () => now + 1000 })).delivery

test('every agent without its own setting follows the computer, existing ones at their next start', async () => {
  const h = await home()
  expect(await plan(h, {})).toMatchObject({ mode: 'channels', check: 'fallback' })
  await writeComputerDelivery(h, 'typed')
  expect(readComputerDelivery(h)).toBe('typed')
  expect(readFileSync(join(h, 'config'), 'utf8')).toContain('DELIVERY_DEFAULT=typed')
  expect(await plan(h, {})).toMatchObject({ mode: 'typed', check: 'none' })
  expect(await plan(h, { BOT_DELIVERY: 'channels' })).toMatchObject({ mode: 'channels', check: 'report' }) // its own wins
  await writeComputerDelivery(h, 'channels')
  expect(await plan(h, {})).toMatchObject({ mode: 'channels', check: 'report' })
  expect(await plan(h, { BOT_DELIVERY: 'typed' })).toMatchObject({ mode: 'typed' })
  await writeComputerDelivery(h, 'auto')
  expect(existsSync(join(h, 'config')) && readFileSync(join(h, 'config'), 'utf8')).not.toContain('DELIVERY_DEFAULT')
})

test('Auto on a computer whose check says off starts typed from the first launch', async () => {
  const h = await home()
  writeChannelsCheck(h, classify({ kind: 'lines', lines: [line('Channel notifications skipped: not enabled by org policy')] }))
  expect(await plan(h, {})).toMatchObject({ mode: 'typed', check: 'none' })
  // deliveryOf reads the real clock: pin it to the test's day, or the fixed check goes stale after a week.
  setSystemTime(new Date(now + 1000))
  try { expect(deliveryOf(agent(h)).text).toBe('delivery: typed — channels are off on this computer') } finally { setSystemTime() }
  writeChannelsCheck(h, classify({ kind: 'lines', lines: [line('Channel notifications registered')] }))
  expect(await plan(h, {})).toMatchObject({ mode: 'channels', check: 'fallback' })
})

const owner = { access: 'full', via: 'session', scope: 'owner', profile: 'locked' } satisfies RouteCtx

async function routeFixture() {
  const h = await home()
  const route = webRoute({
    seeyouraiHome: h, port: 45123, hasSession: async () => false,
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    botAdmin: { channelsProbe: { claudeVersion: async () => '2.1.341', now: () => now, run: async () => ({ kind: 'lines', lines: [line('Channel notifications skipped: not enabled by org policy')] }) }, timeUp: () => new Promise(() => {}) },
  })
  const call = async (ctx: RouteCtx, body?: object) => {
    const res = await route(new Request('http://demo-host:45123/api/channels-check', { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), ctx)
    return { status: res?.status, body: await res?.json() }
  }
  return { h, call }
}

test('scope: reading is for devices with a terminal-less scope up, changing is Owner', () => {
  expect(classifyRoute('GET', '/api/channels-check')).toBe('no-terminal')
  expect(classifyRoute('POST', '/api/channels-check')).toBe('owner')
})

test('an Owner sets the default for the whole computer and runs the check', async () => {
  const { h, call } = await routeFixture()
  expect(await call(owner)).toMatchObject({ status: 200, body: { delivery: 'auto', check: null, text: 'Not checked yet', isOwner: true } })
  expect((await call(owner, { delivery: 'sometimes' })).status).toBe(400)
  expect((await call(owner, {})).status).toBe(400)
  expect(await call(owner, { delivery: 'typed' })).toMatchObject({ status: 200, body: { delivery: 'typed' } })
  expect(readComputerDelivery(h)).toBe('typed')
  await call(owner, { check: true })
  for (let i = 0; i < 50 && !readChannelsCheck(h); i++) await Bun.sleep(20)
  const done = (await call(owner)) as { body: { check: unknown; text: string } }
  expect(done.body.check).toMatchObject({ state: 'off', kind: 'policy' })
  expect(done.body.text).toMatch(/^Turned off by your organization, checked /)
})

test('chat, login-only, loopback and host callers cannot change it', async () => {
  const { h, call } = await routeFixture()
  for (const ctx of [
    { ...owner, scope: 'full' },
    { ...owner, scope: 'chat' },
    { access: 'login', via: 'login' },
    { access: 'full', via: 'loopback' },
    { access: 'full', via: 'host' },
  ] satisfies RouteCtx[]) {
    expect((await call(ctx, { delivery: 'typed' })).status).toBe(403)
    expect((await call(ctx, { check: true })).status).toBe(403)
  }
  expect(readComputerDelivery(h)).toBe('auto')
  expect(readChannelsCheck(h)).toBeNull()
})

const ui = (f: string) => import(`../src/ui/${f}`)
const { ChannelsCheckCard } = (await ui('components/ChannelsCheck.tsx')) as { ChannelsCheckCard: (p: Record<string, unknown>) => any }
const card = (state: Record<string, unknown>) => renderToStaticMarkup(createElement(ChannelsCheckCard, { state: { check: null, text: 'Not checked yet', delivery: 'auto', running: false, isOwner: true, ...state }, busy: false, onSet: () => {}, onCheck: () => {} }))

test('the row: not checked, allowed, off; the switch and Check again only for the Owner', () => {
  expect(card({})).toContain('Not checked yet')
  expect(card({ check: { state: 'allowed', at }, text: 'Allowed, checked 2 min ago' })).toContain('Allowed, checked 2 min ago')
  const off = card({ check: { state: 'off', kind: 'policy', at }, text: 'Turned off by your organization, checked 2 min ago' })
  expect(off).toContain('Turned off by your organization')
  expect(off).toContain('Agents start typed from the first launch')
  expect(off).toContain('Check again')
  expect(off).toContain('All agents on this computer')
  expect(card({ delivery: 'typed' })).toContain('aria-pressed="true"')
  const guest = card({ isOwner: false })
  expect(guest).not.toContain('Check again')
  expect(guest).not.toContain('Auto</button>')
  expect(card({ running: true })).toContain('Checking…')
})
