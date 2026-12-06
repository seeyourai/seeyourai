// Live talk as a phone call in the Android app (src/ui/app-call.ts), with a fake bridge, a fake
// SDK and no clock: every step is settled by flushing promises.

import { describe, expect, test } from 'bun:test'
import { APP_LIVE, appBridge, createAppCall, type AppBridge } from '../src/ui/app-call.ts'
import type { LiveOptions } from '../packages/talk-sdk/src/browser/live.ts'

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

function fakes(o: { refuse?: string } = {}) {
  const log: string[] = []
  let ended: ((d: unknown) => void) | null = null
  const bridge: AppBridge = {
    capabilities: { call: 2 },
    async call(name, args) {
      log.push(`${name} ${JSON.stringify(args)}`)
      if (name === 'call.start' && o.refuse) throw Object.assign(new Error(o.refuse), { code: 'failed' })
      return {}
    },
    on(event, fn) { if (event === 'call.ended') ended = fn; return () => { ended = null } },
  }
  const st = { bot: 'helperbot' as string | null, live: { on: false, phase: 'off' } }
  const subs = new Set<() => void>()
  const poke = () => { for (const f of [...subs]) f() }
  const sdk = {
    getState: () => st,
    subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn) } },
    live: { stop: async () => { log.push('live.stop'); st.live = { on: false, phase: 'off' }; poke() } },
  }
  const set = (live: { on: boolean; phase: string }, bot?: string) => { st.live = live; if (bot) st.bot = bot; poke() }
  const opts: Array<LiveOptions | null> = []
  const host = { setLive: (p: LiveOptions | null) => { opts.push(p) } }
  const notes: Array<string | null> = []
  const make = () => createAppCall({ bridge, sdk, host, notice: t => notes.push(t) })!
  return { log, bridge, sdk, set, host, opts, notes, make, appEnds: (reason: string) => ended?.({ reason }) }
}

describe('appBridge', () => {
  const ok = { capabilities: { call: 2 }, call: async () => ({}), on: () => () => {} }
  test('needs the bridge, call >= 2, and its two functions', () => {
    expect(appBridge({})).toBeNull()
    expect(appBridge({ seeyourai: null })).toBeNull()
    expect(appBridge({ seeyourai: { ...ok, capabilities: { call: 1 } } })).toBeNull()
    expect(appBridge({ seeyourai: { ...ok, capabilities: {} } })).toBeNull()
    expect(appBridge({ seeyourai: { ...ok, call: undefined } })).toBeNull()
    expect(appBridge({ seeyourai: ok })).toBe(ok as unknown as AppBridge)
    expect(appBridge({ seeyourai: { ...ok, capabilities: { call: 3 } } })).not.toBeNull()
  })
})

describe('createAppCall', () => {
  test('no bridge: nothing, and the Live options are not touched', () => {
    const f = fakes()
    expect(createAppCall({ bridge: null, sdk: f.sdk, host: f.host, notice: () => {} })).toBeNull()
    expect(f.opts).toEqual([])
    expect(f.log).toEqual([])
  })

  test('in the app the call limits are set: hidden is fine, no idle-off', () => {
    const f = fakes()
    f.make()
    expect(f.opts).toEqual([APP_LIVE])
    expect(APP_LIVE.keepWhenHidden).toBe(true)
    expect(APP_LIVE.idleOffMs).toBe(Infinity)
    // only those two: every other limit stays the SDK's
    expect(Object.keys(APP_LIVE).sort()).toEqual(['idleOffMs', 'keepWhenHidden'])
  })

  test('start without a ring, answered once Live listens, end when Live ends', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'opening' })
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot"}'])
    f.set({ on: true, phase: 'listening' })
    await settle()
    f.set({ on: true, phase: 'hearing' })
    f.set({ on: true, phase: 'listening' })
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot"}', 'call.answered {}'])
    f.set({ on: false, phase: 'off' })
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot"}', 'call.answered {}', 'call.end {}'])
  })

  test('already listening when the call is placed: answered right after start', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'listening' })
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot"}', 'call.answered {}'])
  })

  test('the app ends the call: Live ends, and the page does not hang up a second time', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'listening' })
    await settle()
    f.appEnds('hangup')
    await settle()
    expect(f.log.filter(l => l === 'live.stop')).toHaveLength(1)
    expect(f.log.some(l => l.startsWith('call.end'))).toBe(false)
  })

  test('the app refuses (another call): a notice, Live stopped, no call', async () => {
    const f = fakes({ refuse: 'another call is on' })
    f.make()
    f.set({ on: true, phase: 'opening' })
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot"}', 'live.stop'])
    expect(f.notes).toHaveLength(1)
    expect(f.notes[0]).toContain('another call is on')
    await settle()
    expect(f.log.some(l => l.startsWith('call.end') || l.startsWith('call.answered'))).toBe(false)
  })

  test('Live stopped before the call went out: no call at all', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'opening' })
    f.set({ on: false, phase: 'off' })
    await settle()
    expect(f.log).toEqual([])
  })

  test('Live stopped while the app is placing the call: the call is ended afterwards, in order', async () => {
    const f = fakes()
    let release: () => void = () => {}
    const slow = new Promise<void>(r => { release = r })
    const orig = f.bridge.call
    f.bridge.call = async (n, a) => { const r = await orig(n, a); if (n === 'call.start') await slow; return r }
    f.make()
    f.set({ on: true, phase: 'opening' })
    await settle()
    f.set({ on: false, phase: 'off' })
    release()
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot"}', 'call.end {}'])
  })

  test('another bot while Live is on: the old call ends, then the new one starts', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'listening' })
    await settle()
    f.log.length = 0
    f.set({ on: true, phase: 'listening' }, 'otherbot')
    await settle()
    expect(f.log).toEqual(['call.end {}', 'call.start {"bot":"otherbot"}', 'call.answered {}'])
  })

  test('the SDK stopping Live for a bot change ends the call; no call for the new bot until Live starts', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'listening' })
    await settle()
    f.log.length = 0
    f.set({ on: false, phase: 'off' }, 'otherbot')
    await settle()
    expect(f.log).toEqual(['call.end {}'])
    f.set({ on: true, phase: 'opening' })
    await settle()
    expect(f.log).toEqual(['call.end {}', 'call.start {"bot":"otherbot"}'])
  })

  test('dispose: hangs up a call that is on, puts the options back, stops listening', async () => {
    const f = fakes()
    const c = f.make()
    f.set({ on: true, phase: 'listening' })
    await settle()
    expect(c.active()).toBe(true)
    c.dispose()
    await settle()
    expect(f.log.at(-1)).toBe('call.end {}')
    expect(f.opts).toEqual([APP_LIVE, null])
    f.log.length = 0
    f.set({ on: false, phase: 'off' })
    await settle()
    expect(f.log).toEqual([])
  })
})
