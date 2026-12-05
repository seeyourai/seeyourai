import { describe, expect, test } from 'bun:test'
import { createModelCache, type ModelCtx } from '../src/lib/claude/model-cache.ts'

const ctx: ModelCtx = { dir: '/b/helperbot', botCmd: 'claude', env: {} }

function rig() {
  const t = { now: 1_000_000, stat: { mtimeMs: 1, size: 10 } as { mtimeMs: number; size: number } | null, model: 'claude-opus-5-5' }
  const calls = { stat: 0, read: 0, effort: 0 }
  const queue: (() => void)[] = []
  const cache = createModelCache({
    now: () => t.now,
    locate: () => '/t/x.jsonl',
    stat: () => { calls.stat++; return t.stat },
    readModel: () => { calls.read++; return { model: t.model, at: '2026-12-05T10:00:00Z' } },
    effort: async (_c, m) => { calls.effort++; return { level: 'high', source: `for ${m}` } },
    defer: f => { queue.push(f) },
  })
  const flush = async () => { while (queue.length) queue.shift()!(); await Promise.resolve(); await Promise.resolve() }
  return { t, calls, cache, queue, flush }
}

describe('model cache', () => {
  test('a request only schedules: nothing is read until the deferred refresh runs', async () => {
    const r = rig()
    r.cache.touch('helperbot', ctx)
    expect(r.calls).toEqual({ stat: 0, read: 0, effort: 0 })
    expect(r.cache.peek('helperbot')?.observed).toBeNull()
    await r.flush()
    expect(r.cache.peek('helperbot')?.observed?.model).toBe('claude-opus-5-5')
    expect(r.cache.peek('helperbot')?.effort).toEqual({ level: 'high', source: 'for claude-opus-5-5' })
  })
  test('at most one refresh a minute per bot, however often it is asked', async () => {
    const r = rig()
    for (let i = 0; i < 5; i++) { r.cache.touch('helperbot', ctx); r.t.now += 10_000 }
    await r.flush()
    expect(r.calls.stat).toBe(1)
    r.t.now += 60_000
    r.cache.touch('helperbot', ctx)
    await r.flush()
    expect(r.calls.stat).toBe(2)
  })
  test('the transcript tail is read again only when its size or mtime changed', async () => {
    const r = rig()
    r.cache.touch('helperbot', ctx); await r.flush()
    expect(r.calls.read).toBe(1)
    r.t.now += 61_000; r.cache.touch('helperbot', ctx); await r.flush()
    expect(r.calls.read).toBe(1) // unchanged: no read
    expect(r.calls.effort).toBe(2) // the settings are still looked at
    r.t.stat = { mtimeMs: 2, size: 10 }; r.t.model = 'claude-sonnet-5-5'
    r.t.now += 61_000; r.cache.touch('helperbot', ctx); await r.flush()
    expect(r.calls.read).toBe(2)
    expect(r.cache.peek('helperbot')?.observed?.model).toBe('claude-sonnet-5-5')
  })
  test('bots are cached apart; a bot with no transcript has none', async () => {
    const r = rig()
    r.t.stat = null
    r.cache.touch('a', ctx); r.cache.touch('b', ctx); await r.flush()
    expect(r.calls.stat).toBe(2)
    expect(r.calls.read).toBe(0)
    expect(r.cache.peek('a')?.observed).toBeNull()
    expect(r.cache.peek('nobody')).toBeUndefined()
  })
})
