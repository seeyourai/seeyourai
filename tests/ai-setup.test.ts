import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localAiSetupReader } from '../src/commands/ai-setup.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { hostRoute, HOST_CALL } from '../src/lib/access/host-credential.ts'
import { holdSeconds } from '../src/lib/core/hold-timeout.ts'
import { createAiSetupReader } from '../src/lib/ai-setup/read.ts'
import type { AiSetup } from '../src/lib/ai-setup/types.ts'
import { maskAccount } from '../src/lib/ai-setup/accounts.ts'
import { parseWorkerInfo } from '../src/lib/jobs/worker-commands.ts'
import { aiSetupRows, aiSetupView } from '../src/ui/ai-setup-rows.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.parse('2026-12-02T14:53:00Z')
const problem = "Channels are turned off by this computer's organization."
const usage = [{ group: '', window: '5-hour', windowLabel: '5-hour', pct: 34, remainingPct: 66, resetsAt: null }]

function fixture() {
  let reads = 0
  let now = NOW
  const read = createAiSetupReader({
    computer: () => 'demo-host',
    now: () => now,
    installed: id => {
      reads++
      return id === 'claude-code' || id === 'codex' ? { version: '2.1.10' } : null
    },
    details: id => id === 'claude-code'
      ? { signedIn: { account: 'someone@example.com', plan: 'Max' }, usage }
      : { signedIn: 'unknown', usage: null },
    models: id => id === 'claude-code' ? [{ id: 'sonnet', label: 'Sonnet' }] : [],
    problem: id => id === 'claude-code' ? problem : undefined,
  })
  return { read, reads: () => reads, advance: (ms: number) => { now += ms } }
}

const legacy = { claude: true, antigravity: false, grok: false, codex: false, ollama: true }
const report = {
  version: '2026.12.1', os: { platform: 'Linux', release: '1', arch: 'x64' },
  cpuCores: 4, memory: { totalBytes: 1024, freeBytes: 512 }, disk: null,
  harnesses: legacy, agents: [], uptimeSec: 60, collectedAt: NOW,
}

describe('computer AI setup', () => {
  test('reads installed tools and caches a single inventory for sixty seconds', async () => {
    const f = fixture()
    const [first, concurrent] = await Promise.all([f.read(), f.read()])
    expect(concurrent).toBe(first)
    expect(first.computer).toBe('demo-host')
    expect(first.readAt).toBe(new Date(NOW).toISOString())
    expect(first.tools).toHaveLength(5)
    expect(first.tools).toContainEqual({
      id: 'claude-code', installed: { version: '2.1.10' }, signedIn: { account: 'someone@example.com', plan: 'Max' },
      usage, models: [{ id: 'sonnet', label: 'Sonnet' }], problem,
    })
    expect(first.tools).toContainEqual({ id: 'codex', installed: { version: '2.1.10' }, signedIn: 'unknown', usage: null, models: [] })
    expect(first.tools).toContainEqual({ id: 'grok', installed: null, signedIn: 'unknown', usage: null, models: [] })
    f.advance(59_999)
    expect(await f.read()).toBe(first)
    expect(f.reads()).toBe(5)
    f.advance(1)
    // Stale-while-revalidate: the old snapshot is served at once and the refresh happens behind it.
    expect(await f.read()).toBe(first)
    await Bun.sleep(5)
    expect(f.reads()).toBe(10)
    expect(await f.read()).not.toBe(first)
  })

  test('a failed detail reader leaves installation and other readers available', async () => {
    const read = createAiSetupReader({
      computer: () => 'demo-host',
      installed: id => id === 'claude-code' ? { version: null } : null,
      details: () => { throw new Error('unavailable') },
      models: () => [{ id: 'opus', label: 'Opus' }],
      problem: () => problem,
    })
    expect((await read()).tools[0]).toMatchObject({ installed: { version: null }, signedIn: 'unknown', usage: null, problem, models: [{ id: 'opus' }] })
  })

  test('the test sandbox skips live inventory probes when there is no fixture', async () => {
    let lookups = 0
    const read = localAiSetupReader({
      home: mkdtempSync(join(tmpdir(), 'ai-setup-sandbox-')),
      binary: () => { lookups++; return null },
    })
    expect((await read()).tools.every(tool => tool.installed === null)).toBe(true)
    expect(lookups).toBe(0)
  })

  test('serves the local setup at the machine read scope and forwards only to discovered peers', async () => {
    const setup = await fixture().read()
    const forwarded: { url: string; headers: Headers }[] = []
    const route = webRoute({
      port: 4300, hasSession: async () => false, seeyouraiHome: mkdtempSync(join(tmpdir(), 'ai-setup-route-')),
      readAiSetup: async () => setup,
      findComputers: async () => [{
        name: 'demo-linux', hostname: 'demo-linux', ip: '192.0.2.2', port: 4300, os: 'linux', online: true, reachable: true, bots: [],
      }],
      remoteFetch: async (url, request) => {
        forwarded.push({ url, headers: new Headers(request?.headers) })
        return Response.json({ ...setup, computer: 'demo-linux' })
      },
    })
    const request = (query = '', method = 'GET') => new Request(`http://localhost/api/ai-setup${query}`, { method })
    const local = await route(request(), { access: 'full', scope: 'chat' })
    expect(local?.status).toBe(200)
    expect(local?.headers.get('cache-control')).toBe('no-store')
    // Below an Owner session the account is masked, never shown in full.
    const noAccount = (v: AiSetup): AiSetup => ({
      ...v, tools: v.tools.map(t => (t.signedIn && t.signedIn !== 'unknown' && t.signedIn.account
        ? { ...t, signedIn: { ...t.signedIn, account: maskAccount(t.signedIn.account) } } : t)),
    })
    expect(await local?.json()).toEqual(noAccount(setup))
    const owner = await route(request(), { access: 'full', scope: 'owner', via: 'session' })
    expect(await owner?.json()).toEqual(setup)
    expect(await (await route(request(), { access: 'full', scope: 'full', via: 'session' }))?.json()).toEqual(noAccount(setup))
    expect(await (await route(request(), { access: 'full', scope: 'no-terminal', via: 'session' }))?.json()).toEqual(noAccount(setup))
    expect(await (await route(request(), { access: 'host' }))?.json()).toEqual(noAccount(setup))
    expect((await route(request('', 'POST'), { access: 'full', scope: 'chat' }))?.status).toBe(403)
    expect((await route(request('', 'POST'), { access: 'full', scope: 'owner' }))?.status).toBe(405)
    const remote = await route(request('?computer=demo-linux'), { access: 'full', scope: 'chat' })
    expect(await remote?.json()).toEqual(noAccount({ ...setup, computer: 'demo-linux' }))
    const ownerRemote = await route(request('?computer=demo-linux'), { access: 'full', scope: 'owner', via: 'session' })
    expect(await ownerRemote?.json()).toEqual({ ...setup, computer: 'demo-linux' })
    expect(forwarded[0]?.url).toBe('http://192.0.2.2:4300/api/ai-setup')
    expect(forwarded[0]?.headers.get('x-seeyourai-call')).toBe(HOST_CALL['x-seeyourai-call'])
    expect((await route(request('?computer=demo-other')))?.status).toBe(404)
    expect((await route(request('?computer=demo-linux'), { access: 'host' }))?.status).toBe(403)
    expect(forwarded).toHaveLength(2)
    expect(holdSeconds('GET', new URL(request().url))).toBeGreaterThan(30)
    expect(hostRoute('GET', new URL(request().url))).toBe('describe')
    expect(hostRoute('GET', new URL(request('?computer=demo-linux').url))).toBeNull()
  })

  test('worker reports retain valid inventory and accept old reports', async () => {
    const aiSetup = await fixture().read()
    expect(parseWorkerInfo(report)).toEqual(report)
    expect(parseWorkerInfo({ ...report, aiSetup: { ...aiSetup, extra: 'discard' } })).toEqual({ ...report, aiSetup })
    const invalid = (tools: unknown) => parseWorkerInfo({ ...report, aiSetup: { ...aiSetup, tools } })
    expect(invalid([aiSetup.tools[0], ...aiSetup.tools.slice(0, -1)])).toBeNull()
    expect(invalid([{ ...aiSetup.tools[0], usage: [{ ...usage[0], pct: 101 }] }, ...aiSetup.tools.slice(1)])).toBeNull()
    expect(parseWorkerInfo({ ...report, aiSetup: null })).toBeNull()
  })

  test('shows only installed tools, folds the rest into one line, and notes missing details once', () => {
    const view = aiSetupView(aiSetupRows(null, legacy))
    expect(view.installed.map(r => r.id)).toEqual(['claude-code', 'ollama'])
    expect(view.notInstalled).toBe('Not installed: Codex, Antigravity, Grok Build')
    expect(view.installed.every(r => r.detail === '')).toBe(true)
    expect(view.note).toBe('Update this computer for versions and sign-in details.')
    const all = aiSetupView(aiSetupRows(null, { claude: true, antigravity: true, grok: true, codex: true, ollama: true }))
    expect(all.notInstalled).toBeNull()
  })

  test('formats the rows for all sign-in states and legacy workers', async () => {
    const setup = await fixture().read()
    const rows = aiSetupRows(setup)
    expect(rows[0]).toMatchObject({
      label: 'Claude Code', status: 'signed in', tone: 'ok', detail: 'Max plan · v2.1.10', account: 'Signed in as someone@example.com',
      problem, modelCount: '1 model', usage: [{ label: '5 hours', percent: '34%', pct: 34 }],
    })
    expect(rows.find(r => r.id === 'codex')).toMatchObject({ status: 'sign-in unknown', modelCount: '0 models' })
    expect(rows.find(r => r.id === 'ollama')).toMatchObject({ status: 'not installed', modelCount: null })
    const signedOut: AiSetup = { ...setup, tools: setup.tools.map(t => t.id === 'codex' ? { ...t, signedIn: null } : t) }
    expect(aiSetupRows(signedOut).find(r => r.id === 'codex')).toMatchObject({ status: 'not signed in', tone: 'warn' })
    expect(aiSetupRows(null, legacy)[0]).toMatchObject({ status: 'installed', detail: '', installed: true, legacy: true })
    expect(aiSetupRows(null, legacy).find(r => r.id === 'codex')).toMatchObject({ status: 'not installed', detail: '' })
  })

  test('a tool with nothing left shows the reason; an unknown or stale reading stays normal', async () => {
    const setup = await fixture().read()
    const at = Date.parse(setup.readAt)
    const spent = (resetsAt: string | null) => ({ group: '', window: 'Monthly', windowLabel: 'Monthly', pct: 100, remainingPct: 0, resetsAt })
    const withCodex = (usage: ReturnType<typeof spent>[] | null): AiSetup => ({ ...setup, tools: setup.tools.map(t => t.id === 'codex' ? { ...t, usage } : t) })
    const codex = (s: AiSetup, now = at) => aiSetupRows(s, undefined, now).find(r => r.id === 'codex')!
    expect(codex(withCodex([spent(null)]))).toMatchObject({ outOfCredit: 'Out of credit' })
    expect(codex(withCodex([spent(new Date(at + 86_400_000).toISOString())])).outOfCredit).toMatch(/^Limit reached, back /)
    expect(codex(withCodex([spent(null)])).usage).toHaveLength(1)
    expect(codex(withCodex(null)).outOfCredit).toBeNull()
    expect(codex(withCodex([spent(null)]), at + 3_600_000).outOfCredit).toBeNull()
    expect(codex(setup).outOfCredit).toBeNull()
  })

  test('the AI setup list renders a spent tool muted with its reason and its meter, and others normal', async () => {
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const mod = (await import(`../src/ui/${'components/AiSetupSection.tsx'}`)) as {
      AiSetupSection: (p: { setup: AiSetup }) => import('react').ReactElement
    }
    const setup = await fixture().read()
    const spentGrok: AiSetup = {
      ...setup, readAt: new Date().toISOString(),
      tools: setup.tools.map(t => t.id === 'grok'
        ? { ...t, installed: { version: '1.0.0' }, usage: [{ group: '', window: 'Weekly', windowLabel: 'Weekly', pct: 100, remainingPct: 0, resetsAt: null }] } : t),
    }
    const html = renderToStaticMarkup(createElement(mod.AiSetupSection, { setup: spentGrok }))
    const grok = html.slice(html.indexOf('data-testid="ai-tool-grok"') - 200)
    expect(grok).toContain('data-out-of-credit="true"')
    expect(grok).toContain('opacity-60')
    expect(grok).toContain('>Out of credit<')
    expect(grok).toContain('Grok Build Weekly used')
    const claude = html.slice(html.indexOf('data-testid="ai-tool-claude-code"') - 200, html.indexOf('data-testid="ai-tool-codex"') - 200)
    expect(claude).not.toContain('data-out-of-credit')
    expect(claude).not.toContain('opacity-60')
  })
})
