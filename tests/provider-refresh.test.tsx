// The other providers' plan numbers: when a page's question starts a read, and what the page shows.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import type { ProviderPlanLimitsResult } from '../src/plan/provider-limits.ts'
import { PROVIDER_OLD_MS, PROVIDER_RETRY_MS, providerPlansWith, type ProviderSource } from '../src/plan/provider-refresh.ts'
import type { OtherPlan } from '../src/ui/api.ts'
import { MeterRows } from '../src/ui/components/PlanMeterRows.tsx'
import { PlansSection } from '../src/ui/components/PlansSection.tsx'
import { mkdtempSync } from './tmp.ts'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'syai-provider-refresh-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const install = (...bins: string[]) => {
  for (const bin of bins) {
    writeFileSync(join(root, bin), '#!/bin/sh\nexit 1\n')
    chmodSync(join(root, bin), 0o755)
  }
}
const where = () => ({ home: join(root, 'home'), pathEnv: root, userHome: root })

/** A provider whose reads wait until the test ends them. */
function fake(start = Date.parse('2026-12-01T00:00:00Z')) {
  let clock = start, fetchedAt: string | null = null, error = ''
  const pending: Array<(problem?: string) => void> = []
  const answer = (): ProviderPlanLimitsResult => fetchedAt
    ? { ok: true, installed: true, limits: [], fetchedAt, ageSeconds: Math.round((clock - Date.parse(fetchedAt)) / 1000), source: 'cache', stale: Boolean(error), ...(error ? { error } : {}) }
    : { ok: false, installed: true, error: error || 'cache-only read and the cache is empty' }
  const source: ProviderSource = {
    id: 'codex', name: 'Codex', bin: 'codex',
    read: opts => opts.cacheOnly ? Promise.resolve(answer()) : new Promise(done => {
      pending.push(problem => {
        error = problem ?? ''
        if (!problem) fetchedAt = new Date(clock).toISOString()
        done(answer())
      })
    }),
  }
  const plans = providerPlansWith({ now: () => clock, sources: [source] })
  return {
    plans, pending,
    ask: async (mayRead = true) => (await plans.cached(where(), mayRead))[0]!,
    end: async (problem?: string) => { pending.shift()!(problem); await Bun.sleep(0) },
    pass: (ms: number) => { clock += ms },
    reads: () => pending.length,
  }
}

describe('when a read is started', () => {
  beforeEach(() => install('codex'))

  test('answers at once with what it has, and reads once however many ask', async () => {
    const f = fake()
    expect((await f.ask()).meter.ok).toBe(false)
    await f.ask()
    await f.ask()
    expect(f.reads()).toBe(1)
    await f.end()
    expect((await f.ask()).shown).toBe(true)
    expect(f.reads()).toBe(0)
  })

  test('again only when the numbers are 5 minutes old', async () => {
    const f = fake()
    await f.ask()
    await f.end()
    f.pass(PROVIDER_OLD_MS - 1)
    await f.ask()
    expect(f.reads()).toBe(0)
    f.pass(1)
    expect((await f.ask()).meter.ok).toBe(true)
    expect(f.reads()).toBe(1)
  })

  test('after a failed read it waits 15 minutes and keeps the last numbers', async () => {
    const f = fake()
    await f.ask()
    await f.end()
    f.pass(PROVIDER_OLD_MS)
    await f.ask()
    await f.end('timed out')
    f.pass(PROVIDER_RETRY_MS - 1)
    expect((await f.ask()).shown).toBe(true)
    expect(f.reads()).toBe(0)
    f.pass(1)
    await f.ask()
    expect(f.reads()).toBe(1)
  })

  test('a caller that may not use Refresh only reads the cache', async () => {
    const f = fake()
    await f.ask(false)
    expect(f.reads()).toBe(0)
  })

  test('Refresh joins the read already under way', async () => {
    const f = fake()
    await f.ask()
    const refresh = f.plans.fresh(where())
    expect(f.reads()).toBe(1)
    await f.end()
    expect((await refresh).codex.ok).toBe(true)
  })

  test('signed out: no card, even with older numbers', async () => {
    const f = fake()
    await f.ask()
    await f.end()
    f.pass(PROVIDER_OLD_MS)
    await f.ask()
    await f.end('Sign in to Codex with ChatGPT to read plan usage')
    expect((await f.ask()).shown).toBe(false)
  })

  test('not installed: never read, never a card', async () => {
    rmSync(join(root, 'codex'))
    const f = fake()
    expect((await f.ask()).shown).toBe(false)
    expect(f.reads()).toBe(0)
  })
})

describe('the routes', () => {
  const cache = () => {
    mkdirSync(join(root, 'home', 'cache'), { recursive: true })
    writeFileSync(join(root, 'home', 'cache', 'codex-limits.json'), JSON.stringify({ limits: [{ group: 'Codex', window: '7-day', windowLabel: '7-day', pct: 31, remainingPct: 69, resetsAt: null }], fetchedAt: new Date().toISOString(), ageSeconds: 0, source: 'live', stale: false }))
  }
  const get = async (path: string) => {
    const url = new URL(`http://127.0.0.1${path}`)
    const r = await insightRoutes(new Request(url.href), url, {}, { botsDir: join(root, 'bots'), seeyouraiHome: join(root, 'home'), hasSession: async () => false, remote: {} as never, providerLimits: { pathEnv: root, userHome: root } })
    return await r!.json() as { providers?: OtherPlan[] }
  }

  test('the plan meter carries the providers that are installed and have numbers', async () => {
    cache()
    expect((await get('/api/plan-meter')).providers).toEqual([])
    install('codex')
    expect((await get('/api/plan-meter')).providers).toMatchObject([{ id: 'codex', name: 'Codex', meter: { ok: true, limits: [{ pct: 31 }] } }])
  })
})

describe('the page', () => {
  const past = '2000-01-01T00:00:00Z', ahead = '2999-01-01T00:00:00Z'
  const codex: OtherPlan = { id: 'codex', name: 'Codex', meter: { ok: true, installed: true, fetchedAt: past, ageSeconds: 200, stale: false, limits: [{ group: 'Codex', window: '5-hour', windowLabel: '5-hour', pct: 62, remainingPct: 38, resetsAt: ahead }] } }

  test('a provider card says its windows and how old they are, with or without Claude accounts', () => {
    const html = renderToStaticMarkup(<PlansSection accounts={[]} providers={[codex]} />)
    for (const words of ['Codex', '5-hour', '62%', 'Resets ', '3 min ago']) expect(html).toContain(words)
  })

  test('a window that has reset since it was read shows no percent', () => {
    const html = renderToStaticMarkup(<MeterRows rows={[{ key: 'a', label: '5-hour', pct: 62, resetsAt: past }]} />)
    expect(html).toContain('reset, not read since')
    expect(html).not.toContain('62%')
    expect(html).not.toContain('data-slot="bar"')
  })
})
