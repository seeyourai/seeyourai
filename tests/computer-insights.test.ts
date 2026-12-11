// Computer insights: the size walker, the per-agent sizes, the cache, the route and its scope gate. Temp folders only.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computerInsightsRoutes } from '../src/commands/computer-insights-routes.ts'
import { scopeAllows } from '../src/lib/access/scope-policy.ts'
import { createInsightsCache, measureUsage, unsafeToWalk, type UsageResult } from '../src/lib/insights/computer-insights.ts'
import { walkSize } from '../src/lib/insights/walk-size.ts'
import type { ComputerInsights } from '../src/lib/insights/types.ts'
import { agentRows, lowDiskLine } from '../src/ui/insights-rows.ts'
import { mkdtemp } from './tmp'

let root = ''
beforeEach(async () => { root = realpathSync(await mkdtemp(join(tmpdir(), 'insights-'))) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })
const put = (p: string, n: number) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, 'x'.repeat(n)) }

describe('walkSize', () => {
  test('adds files, and does not follow a link out of its root', async () => {
    const inside = join(root, 'inside')
    const outside = join(root, 'outside')
    put(join(inside, 'a.txt'), 100)
    put(join(inside, 'deep/b.txt'), 50)
    put(join(outside, 'big.bin'), 10_000)
    symlinkSync(outside, join(inside, 'link-dir'))
    symlinkSync(join(outside, 'big.bin'), join(inside, 'link-file'))
    const r = await walkSize(inside)
    expect(r.bytes).toBe(150)
    expect(r.files).toBe(2)
    expect(r.partial).toBe(false)
  })
  test('a root that is a link counts nothing; skip and caps hold', async () => {
    put(join(root, 'real/a'), 10)
    symlinkSync(join(root, 'real'), join(root, 'via'))
    expect((await walkSize(join(root, 'via'))).bytes).toBe(0)
    put(join(root, 'real/skipme/z'), 999)
    expect((await walkSize(join(root, 'real'), { skip: new Set([join(root, 'real/skipme')]) })).bytes).toBe(10)
    for (let n = 0; n < 5; n++) put(join(root, `many/f${n}`), 1)
    expect((await walkSize(join(root, 'many'), { maxEntries: 2 })).partial).toBe(true)
  })
  test('the home folder and macOS-guarded folders are never walked', () => {
    expect(unsafeToWalk('/Users/x', '/Users/x')).toBe(true)
    expect(unsafeToWalk('/Users', '/Users/x')).toBe(true)
    expect(unsafeToWalk('/Users/x/Documents/proj', '/Users/x')).toBe(true)
    expect(unsafeToWalk('/Users/x/Library', '/Users/x')).toBe(true)
    expect(unsafeToWalk('/Users/x/agents/helperbot', '/Users/x')).toBe(false)
  })
})

describe('measureUsage', () => {
  test('splits an agent into messages, media, logs, transcripts and brain', async () => {
    const home = join(root, 'sya')
    const brain = join(root, 'brain/helperbot')
    const projects = join(root, 'projects')
    put(join(home, 'channels/helperbot/web/thread.jsonl'), 10)
    put(join(home, 'channels/helperbot/web/attachments/p.png'), 200)
    put(join(home, 'data/helperbot/shot.png'), 30)
    put(join(brain, '.watchdog/harness.log'), 40)
    put(join(brain, 'memory/a.md'), 5)
    put(join(projects, brain.replace(/[^a-zA-Z0-9]/g, '-'), 's.jsonl'), 1000)
    put(join(home, 'bin/seeyourai'), 7)
    const r = await measureUsage({ home, agents: [{ name: 'helperbot', dir: brain }, { name: 'quietbot', dir: join(root, 'brain/quietbot') }], claudeProjects: projects, userHome: join(root, 'nobody') })
    const c = r.agents[0]!.categories
    expect(r.agents[0]!.name).toBe('helperbot')
    expect([c.messages.bytes, c.media.bytes, c.logs.bytes, c.transcripts.bytes, c.brain.bytes]).toEqual([10, 230, 40, 1000, 5])
    expect(r.sharedBytes).toBe(7)
    expect(r.totalBytes).toBe(1292)
  })
  test('an agent whose folder is the home folder has no brain walked', async () => {
    const r = await measureUsage({ home: join(root, 'sya'), agents: [{ name: 'homebot', dir: root }], claudeProjects: join(root, 'p'), userHome: root })
    expect(r.agents[0]!.categories.brain).toMatchObject({ bytes: 0, partial: true })
  })
})

const result = (n: number): UsageResult => ({ totalBytes: n, sharedBytes: 0, partial: false, agents: [] })
describe('the cache', () => {
  test('answers at once, measures in the background, keeps it 10 minutes, refreshes on request', async () => {
    let t = 1_000, calls = 0
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const cache = createInsightsCache({
      now: () => t, name: 'demo-host', disk: async () => null,
      specs: async () => ({ model: null, chip: 'x', cores: 1, memoryBytes: 1, os: 'o', osVersion: '1', arch: 'a', uptimeSec: 1 }),
      measure: async () => { calls++; await gate; return result(calls) },
    })
    const first = await cache.get()
    expect(first.usage).toMatchObject({ measuredAt: 0, computing: true })
    release(); await Bun.sleep(5)
    expect((await cache.get()).usage).toMatchObject({ measuredAt: 1_000, computing: false, totalBytes: 1 })
    t += 9 * 60_000; await cache.get(); await Bun.sleep(5)
    expect(calls).toBe(1)
    cache.refresh(); await Bun.sleep(5)
    expect(calls).toBe(2)
    t += 10 * 60_000; await cache.get(); await Bun.sleep(5)
    expect(calls).toBe(3)
  })
})

describe('the route and its scope', () => {
  const cache = createInsightsCache({ now: () => 5, name: 'demo-host', disk: async () => null, specs: async () => ({ model: null, chip: 'x', cores: 1, memoryBytes: 1, os: 'o', osVersion: '1', arch: 'a', uptimeSec: 1 }), measure: async () => result(3) })
  const computers = { get: async () => ({ peers: [] }), hiddenAs: () => false } as any
  const call = (method: string, path: string, ctx: any = {}) => computerInsightsRoutes(new Request('http://x' + path, { method }), new URL('http://x' + path), ctx, { cache, computers })
  test('serves the insights, refuses other methods, and an unknown computer', async () => {
    expect((await call('GET', '/api/computer/insights'))!.status).toBe(200)
    expect((await call('POST', '/api/computer/insights'))!.status).toBe(405)
    expect((await call('POST', '/api/computer/insights/refresh'))!.status).toBe(202)
    expect((await call('GET', '/api/computer/insights?computer=nope'))!.status).toBe(404)
    expect((await call('GET', '/api/computer/insights?computer=nope', { access: 'host' }))!.status).toBe(403)
    expect(await call('GET', '/api/other')).toBeNull()
  })
  test('a chat-only device may not see it; no-terminal and above may', () => {
    expect(scopeAllows('chat', 'GET', '/api/computer/insights')).toBe(false)
    expect(scopeAllows('chat', 'POST', '/api/computer/insights/refresh')).toBe(false)
    for (const s of ['no-terminal', 'full', 'owner'] as const) {
      expect(scopeAllows(s, 'GET', '/api/computer/insights')).toBe(true)
      expect(scopeAllows(s, 'POST', '/api/computer/insights/refresh')).toBe(true)
    }
  })
})

describe('what the card says', () => {
  const cat = (bytes: number) => ({ bytes, files: 1, newestMs: bytes ? 1 : 0, partial: false })
  const base = (free: number): ComputerInsights => ({
    computer: 'demo-host', readAt: 1,
    specs: { model: null, chip: 'x', cores: 1, memoryBytes: 1, os: 'o', osVersion: '1', arch: 'a', uptimeSec: 1 },
    disk: { path: '/', totalBytes: 500 * 1024 ** 3, freeBytes: free },
    usage: { measuredAt: 1, computing: false, totalBytes: 3 * 1024 ** 3, sharedBytes: 0, partial: false, agents: [
      { name: 'helperbot', bytes: 3 * 1024 ** 3, newestMs: 1, partial: false, categories: { messages: cat(2 * 1024 ** 3), media: cat(1), logs: cat(0), transcripts: cat(5), brain: cat(9) } },
    ] },
  })
  test('low disk is named only under 10% or 10 GB, with the biggest item', () => {
    expect(lowDiskLine(base(200 * 1024 ** 3))).toBeNull()
    expect(lowDiskLine(base(8 * 1024 ** 3))).toBe('Low disk: 8.0 GB free, See Your AI uses 3.0 GB (biggest: helperbot messages)')
    expect(lowDiskLine({ ...base(300 * 1024 ** 3), disk: { path: '/', totalBytes: 2000 * 1024 ** 3, freeBytes: 150 * 1024 ** 3 } })).toContain('Low disk')
  })
  test('categories are biggest first, with Brain on its own line', () => {
    expect(agentRows(base(1))[0]!.parts.map(p => p.label)).toEqual(['Messages', 'Brain', 'Transcripts', 'Media'])
  })
})
