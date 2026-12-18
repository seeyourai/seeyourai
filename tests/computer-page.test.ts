// One computer's page: its address, the name resolver, and the "on <computer>" labels that link to it.

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { JobFull } from '../src/lib/jobs/run-record.ts'
import { runWhat, runWhatParts } from '../src/ui/run-rows.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
type Peer = Record<string, unknown> & { name: string }
type WorkerInstance = Record<string, unknown> & { name: string }
type InstanceBrief = Record<string, unknown> & { id: string }
const { clonesOn, cloneComputer, computerHref, resolveComputer } = (await ui('computer-page.ts')) as {
  clonesOn(r: { names: string[] }, c: InstanceBrief[]): InstanceBrief[]; cloneComputer(c: InstanceBrief): string; computerHref(n: string): string
  resolveComputer(n: string, p: Peer[], w: WorkerInstance[]): { peer?: Peer; worker?: WorkerInstance; self: boolean; names: string[] } | null
}
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): Record<string, unknown> }
const { JobDetailView } = (await ui('components/JobDetail.tsx')) as { JobDetailView: (p: Record<string, unknown>) => ReactElement }
const { CloneLinks } = (await ui('components/BotInstances.tsx')) as { CloneLinks: (p: Record<string, unknown>) => ReactElement }
const { Dialog } = (await ui('components/ui/dialog.tsx')) as { Dialog: (p: Record<string, unknown>) => ReactElement }

const peer = (name: string, o: Partial<Peer> = {}): Peer => ({ name, ip: '100.64.0.1', os: 'linux', online: true, reachable: true, self: false, version: '1.0.0', hostname: name, port: 3000, bots: [], ...o })
const worker = (name: string, o: Partial<WorkerInstance> = {}): WorkerInstance => ({ name, createdAt: 0, job: null, connected: true, lastSeen: null, info: null, ...o })
const clone = (id: string, o: Partial<InstanceBrief> = {}): InstanceBrief => ({ id, agent: 'helperbot', task: 'tidy', state: 'running', created: 0, address: 'a', thread: 't', ...o })

describe('the computer route', () => {
  test('/machines/<name> is one computer, under the Computers page; /machines is still the list', () => {
    expect(parseRoute('/machines/demo-worker')).toEqual({ kind: 'computer', tab: 'machines', computer: 'demo-worker' })
    expect(parseRoute('/machines/this-computer/')).toEqual({ kind: 'computer', tab: 'machines', computer: 'this-computer' })
    expect(parseRoute(computerHref('demo host')).computer).toBe('demo host')
    expect(parseRoute('/machines')).toEqual({ kind: 'tab', tab: 'machines' })
  })
  test('the address encodes the name', () => {
    expect(computerHref('demo-worker')).toBe('/machines/demo-worker')
    expect(computerHref('demo host')).toBe('/machines/demo%20host')
  })
})

describe('which computer a name is', () => {
  const peers = [peer('demo-host', { self: true, nodeId: 'n1' }), peer('demo-mac', { nodeId: 'n2' })]
  const workers = [worker('mac-worker', { nodeId: 'n2' }), worker('loose-worker')]
  test('this-computer is the self peer, and its jobs and clones carry that name', () => {
    const r = resolveComputer('this-computer', peers, workers)!
    expect(r.self).toBe(true)
    expect(r.peer?.name).toBe('demo-host')
    expect(r.names).toContain('this-computer')
    expect(r.names).toContain('demo-host')
  })
  test('a worker name finds its computer, and the computer name finds its worker', () => {
    for (const asked of ['mac-worker', 'DEMO-MAC']) {
      const r = resolveComputer(asked, peers, workers)!
      expect(r.peer?.name).toBe('demo-mac')
      expect(r.worker?.name).toBe('mac-worker')
      expect(r.self).toBe(false)
      expect(r.names).toEqual(expect.arrayContaining(['demo-mac', 'mac-worker']))
    }
  })
  test('a worker that is no listed computer stands alone; an unknown name is null', () => {
    const r = resolveComputer('loose-worker', peers, workers)!
    expect(r.peer).toBeUndefined()
    expect(r.worker?.name).toBe('loose-worker')
    expect(resolveComputer('nowhere', peers, workers)).toBeNull()
  })
  test('clones: one with no worker is on this computer; the rest are on theirs', () => {
    const all = [clone('i-1'), clone('i-2', { on: 'mac-worker' }), clone('i-3', { on: 'mac-worker', state: 'ended' })]
    expect(cloneComputer(all[0]!)).toBe('this-computer')
    expect(clonesOn(resolveComputer('this-computer', peers, workers)!, all).map(c => c.id)).toEqual(['i-1'])
    expect(clonesOn(resolveComputer('demo-mac', peers, workers)!, all).map(c => c.id)).toEqual(['i-2'])
  })
})

describe('"on <computer>" is a link', () => {
  const job: JobFull = { id: 'j-aa11bb', worker: 'demo-worker', status: 'running', createdAt: 1, startedAt: 2, agent: 'helperbot', runner: 'claude-code', billing: 'plan' }
  test('a run row keeps the computer apart so it can be linked, and drops it where the page names it', () => {
    expect(runWhatParts(job, 'card+agent').computer).toEqual({ name: 'demo-worker', label: 'demo-worker' })
    expect(runWhatParts({ ...job, worker: 'this-computer' }, 'agent').computer).toEqual({ name: 'this-computer', label: 'this computer' })
    expect(runWhatParts(job, 'computer').computer).toBeUndefined()
    expect(runWhatParts(job, 'card').text).toEqual(runWhat(job, 'computer'))
  })
  test('the job view links its computer; a local job links this computer', () => {
    const draw = (j: JobFull) => renderToStaticMarkup(h(JobDetailView, { job: j, events: [], actions: { answer: async () => {}, say: async () => {}, cancel: async () => {}, copy: async () => {} }, now: 10 }))
    expect(draw(job)).toContain('on <a class="linkish" href="/machines/demo-worker">demo-worker</a>')
    expect(draw({ ...job, worker: 'this-computer' })).toContain('href="/machines/this-computer">this computer</a>')
  })
  test('the agent page says where each running clone is, and links it', () => {
    const html = renderToStaticMarkup(h(Dialog, { open: false }, h(CloneLinks, { bot: 'helperbot', running: [clone('i-1'), clone('i-2', { on: 'demo-worker' })], archivedCount: 0 })))
    expect(html).toContain('href="/machines/this-computer"')
    expect(html).toContain('href="/machines/demo-worker"')
    expect(html).toContain('on demo-worker')
  })
})

const { dashboardOffer } = (await ui('computer-page.ts')) as { dashboardOffer(r: Record<string, unknown>, p: Peer[]): Record<string, unknown> }
const { DashboardLine } = (await ui('views/ComputerPage.tsx')) as { DashboardLine: (p: Record<string, unknown>) => ReactElement }

describe('a computer\'s dashboard', () => {
  const peers = [peer('demo-host', { self: true }), peer('demo-mac', { url: 'https://demo-mac.example.ts.net:4303' }), peer('demo-bare')]
  test('a peer links to its dashboard, by the https address it reports, else ip and port', () => {
    expect(dashboardOffer({ peer: peers[1], self: false }, peers)).toEqual({ kind: 'link', href: 'https://demo-mac.example.ts.net:4303/' })
    expect(dashboardOffer({ peer: peers[2], self: false }, peers)).toEqual({ kind: 'link', href: 'http://100.64.0.1:3000/' })
  })
  test('a pure worker has none; this computer and an unknown one say nothing', () => {
    expect(dashboardOffer({ worker: worker('demo-linux'), self: false }, peers)).toEqual({ kind: 'none' })
    expect(dashboardOffer({ peer: peers[0], self: true }, peers)).toEqual({ kind: 'self' })
    expect(dashboardOffer({ self: false }, peers)).toEqual({ kind: 'unknown' })
  })
  test('the link opens in a new tab', () => {
    const html = renderToStaticMarkup(h(DashboardLine, { offer: { kind: 'link', href: 'https://demo-mac.example.ts.net:4303/' } }))
    expect(html).toContain('Open its dashboard')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('href="https://demo-mac.example.ts.net:4303/"')
  })
  test('a pure worker says it has no dashboard and links nowhere else', () => {
    const html = renderToStaticMarkup(h(DashboardLine, { offer: { kind: 'none' } }))
    expect(html).toContain('This computer runs jobs only; it has no dashboard of its own.')
    expect(html).not.toContain('href="/terminal"')
    expect(html).not.toContain('Open its dashboard')
  })
})

describe("a computer's one status line", () => {
  const NOW = Date.parse('2026-12-15T12:00:00Z')
  const seen = new Date(NOW - (3 * 60 + 5) * 60_000).toISOString()
  type St = { text: string; tone: string; detail: string | null }
  const status = async (p: Record<string, unknown>, w?: { connected: boolean }) =>
    ((await ui('computer-page.ts')) as { computerStatus(p: Record<string, unknown>, w?: { connected: boolean }, now?: number): St }).computerStatus(p, w, NOW)

  test('dashboard up: online, with its worker when it has one', async () => {
    expect(await status({ reachable: true, version: '1.4.0+abc', rttMs: 12 }, { connected: true })).toEqual({ text: 'Online · worker connected', tone: 'quiet', detail: 'v1.4.0 · 12 ms' })
    expect(await status({ reachable: true })).toEqual({ text: 'Online', tone: 'quiet', detail: null })
    expect(await status({ reachable: true }, { connected: false })).toMatchObject({ text: 'Online · worker not connected', tone: 'quiet' })
  })
  test('dashboard down, worker connected: reachable for jobs, so never Offline and never red', async () => {
    const s = await status({ reachable: false, lastSeen: seen, version: '2026.12.1' }, { connected: true })
    expect(s.text).toBe('Worker connected · dashboard last seen 3h 5m ago')
    expect(s.tone).toBe('quiet')
    expect(s.detail).toBe('v2026.12.1')
    expect(s.text).not.toContain('Offline')
    expect((await status({ reachable: false }, { connected: true })).text).toBe('Worker connected · dashboard not answering')
  })
  test('a different version from this computer is said in the line; a match or an unknown version adds nothing', async () => {
    const withOwn = async (p: Record<string, unknown>, own: string | null, w?: Record<string, unknown>) =>
      ((await ui('computer-page.ts')) as { computerStatus(p: unknown, w: unknown, now: number, own: string | null): St }).computerStatus(p, w, NOW, own)
    const differs = await withOwn({ reachable: true, version: '2026.12.40+abc', rttMs: 12 }, '2026.12.41')
    expect(differs).toEqual({ text: 'Online · runs v2026.12.40, this computer v2026.12.41', tone: 'quiet', detail: '12 ms' })
    // A worker with no dashboard still says it, from the version the worker reported.
    expect((await withOwn({ reachable: false }, '2026.12.41', { connected: true, info: { version: '2026.12.40' } })).text).toContain('runs v2026.12.40, this computer v2026.12.41')
    // Same version (build suffix ignored): the line is as before.
    expect(await withOwn({ reachable: true, version: '2026.12.41+x', rttMs: 12 }, '2026.12.41+y')).toEqual({ text: 'Online', tone: 'quiet', detail: 'v2026.12.41 · 12 ms' })
    // Unknown on either side: nothing extra.
    expect(await withOwn({ reachable: true, version: '2026.12.40' }, null)).toEqual({ text: 'Online', tone: 'quiet', detail: 'v2026.12.40' })
    expect(await withOwn({ reachable: true, version: null }, '2026.12.41')).toEqual({ text: 'Online', tone: 'quiet', detail: null })
  })
  test('red only when nothing reaches it', async () => {
    expect(await status({ reachable: false, lastSeen: seen }, { connected: false })).toMatchObject({ text: 'Offline · last seen 3h 5m ago · worker not connected', tone: 'alarm' })
    expect(await status({ reachable: false, lastSeen: seen })).toMatchObject({ text: 'Offline · last seen 3h 5m ago', tone: 'alarm' })
    expect(await status({ reachable: false, rttMs: 12 }, { connected: false })).toMatchObject({ text: 'Offline · worker not connected', tone: 'alarm', detail: null })
  })
})

describe('a running job in words', () => {
  test('names the job and how long it has run, never a bare state', async () => {
    const { runningJobWords } = (await ui('computer-page.ts')) as { runningJobWords(j: Record<string, unknown>, now?: number): string }
    const now = 10_000_000
    expect(runningJobWords({ id: 'j-abc123def', card: { id: 'GB-12' }, agent: 'gardenbot', createdAt: 0, startedAt: now - 4 * 60_000 }, now)).toBe('GB-12 for gardenbot · for 4m')
    expect(runningJobWords({ id: 'j-abc123def', agent: 'helperbot', createdAt: 0, claimedAt: now - 30_000 }, now)).toBe('a job for helperbot · for 30s')
    expect(runningJobWords({ id: 'j-abc123def', createdAt: 0, startedAt: now - 120_000 }, now)).toBe('a job (abc123) · for 2m')
    expect(runningJobWords({ id: 'j-abc123def', createdAt: 0 }, now)).toBe('a job (abc123)')
  })
})
