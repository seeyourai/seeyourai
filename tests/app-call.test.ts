// Live talk as a phone call in the Android app (src/ui/app-call.ts), with a fake bridge, a fake
// SDK and no clock: every step is settled by flushing promises.

import { describe, expect, test } from 'bun:test'
import { APP_LIVE, appBridge, CALL_MUTE_CAPABILITY, createAppCall, type AppBridge } from '../src/ui/app-call.ts'
import type { LiveOptions } from '../packages/talk-sdk/src/browser/live.ts'

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

function fakes(o: { refuse?: string; call?: number } = {}) {
  const log: string[] = []
  let ended: ((d: unknown) => void) | null = null
  let muteEvent: ((d: unknown) => void) | null = null
  const listens: string[] = []
  const bridge: AppBridge = {
    capabilities: { call: o.call ?? CALL_MUTE_CAPABILITY },
    async call(name, args) {
      log.push(`${name} ${JSON.stringify(args)}`)
      if (name === 'call.start' && o.refuse) throw Object.assign(new Error(o.refuse), { code: 'failed' })
      return {}
    },
    on(event, fn) {
      listens.push(event)
      if (event === 'call.ended') ended = fn
      if (event === 'call.mute') muteEvent = fn
      return () => { if (event === 'call.ended') ended = null; if (event === 'call.mute') muteEvent = null }
    },
  }
  const st = { bot: 'helperbot' as string | null, live: { on: false, phase: 'off', micMuted: false } }
  const subs = new Set<() => void>()
  const poke = () => { for (const f of [...subs]) f() }
  const sdk = {
    getState: () => st,
    subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn) } },
    live: {
      stop: async () => { log.push('live.stop'); st.live = { on: false, phase: 'off', micMuted: false }; poke() },
      mute: async (on?: boolean) => { log.push(`live.mute ${on}`); st.live = { ...st.live, micMuted: on ?? !st.live.micMuted }; poke(); return st.live.micMuted },
    },
  }
  const set = (live: { on: boolean; phase: string; micMuted?: boolean; startedAt?: number | null }, bot?: string) => { st.live = { micMuted: false, ...live }; if (bot) st.bot = bot; poke() }
  const opts: Array<LiveOptions | null> = []
  const surfaces: Array<'app-call' | null> = []
  const host = { setLive: (p: LiveOptions | null) => { opts.push(p) }, setSurface: (x: 'app-call' | null) => { surfaces.push(x) } }
  const notes: Array<string | null> = []
  const make = () => createAppCall({ bridge, sdk, host, notice: t => notes.push(t) })!
  return { log, bridge, sdk, set, host, opts, surfaces, notes, make, listens, appEnds: (reason: string) => ended?.({ reason }), appMutes: (d?: unknown) => muteEvent?.(d) }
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

  test('the SDK is told Live is a call in the app, and told no more once disposed', () => {
    const f = fakes()
    const c = f.make()
    expect(f.surfaces).toEqual(['app-call'])
    c.dispose()
    expect(f.surfaces).toEqual(['app-call', null])
  })

  test('in the app the call limits are set: hidden is fine, no idle-off', () => {
    const f = fakes()
    f.make()
    expect(f.opts).toEqual([APP_LIVE])
    expect(APP_LIVE.keepWhenHidden).toBe(true)
    expect(APP_LIVE.idleOffMs).toBe(Infinity)
    // only those two: every other limit stays the SDK's
    expect(APP_LIVE.mutedMaxMs).toBe(Infinity)
    expect(Object.keys(APP_LIVE).sort()).toEqual(['idleOffMs', 'keepWhenHidden', 'mutedMaxMs'])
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

  test('call.start carries when Live went on (epoch ms), and an app that gets none is sent just the bot', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'opening', startedAt: 1_765_000_000_000 })
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot","startedAt":1765000000000}'])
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

describe('muting the microphone in a call (capability 3)', () => {
  const listening = async (f: ReturnType<typeof fakes>) => {
    f.make()
    f.set({ on: true, phase: 'listening' })
    await settle()
    f.log.length = 0
  }

  test('the app is told when the page mutes and unmutes, once per change', async () => {
    const f = fakes()
    await listening(f)
    f.set({ on: true, phase: 'listening', micMuted: true })
    f.set({ on: true, phase: 'hearing', micMuted: true }) // (the bot is heard to be talking: not a change)
    await settle()
    expect(f.log).toEqual(['call.muted {"muted":true}'])
    f.set({ on: true, phase: 'listening', micMuted: false })
    await settle()
    expect(f.log).toEqual(['call.muted {"muted":true}', 'call.muted {"muted":false}'])
  })

  test('a new call starts unmuted: the app is told nothing until it changes', async () => {
    const f = fakes()
    await listening(f)
    f.set({ on: true, phase: 'listening', micMuted: true })
    await settle()
    f.set({ on: false, phase: 'off' })
    await settle()
    f.log.length = 0
    f.set({ on: true, phase: 'listening' })
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot"}', 'call.answered {}'])
  })

  test('muted while the call is being placed: told once the call is up, after answered', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'opening', micMuted: true })
    await settle()
    f.set({ on: true, phase: 'listening', micMuted: true })
    await settle()
    expect(f.log.filter(l => l.startsWith('call.muted'))).toEqual(['call.muted {"muted":true}'])
    expect(f.log[0]).toBe('call.start {"bot":"helperbot"}')
  })

  test('the app asks: the page mutes Live (omitted = toggle) and answers with where it is now', async () => {
    const f = fakes()
    await listening(f)
    f.appMutes({ muted: true })
    await settle()
    expect(f.log).toEqual(['live.mute true', 'call.muted {"muted":true}'])
    f.log.length = 0
    f.appMutes({})
    await settle()
    expect(f.log).toEqual(['live.mute undefined', 'call.muted {"muted":false}'])
    f.log.length = 0
    f.appMutes({ muted: false }) // already unmuted: the app still hears where it is
    await settle()
    expect(f.log).toEqual(['live.mute false', 'call.muted {"muted":false}'])
  })

  test('nonsense from the app is ignored; so is a mute with no call', async () => {
    const f = fakes()
    f.make()
    f.appMutes({ muted: true }) // no call yet
    await settle()
    expect(f.log).toEqual([])
    f.set({ on: true, phase: 'listening' })
    await settle()
    f.log.length = 0
    for (const bad of [{ muted: 'yes' }, { muted: 1 }]) f.appMutes(bad)
    await settle()
    expect(f.log).toEqual([])
  })

  test('an older app (call 2): no mute message is sent and the mute event is not listened for', async () => {
    const f = fakes({ call: 2 })
    await listening(f)
    expect(f.listens).toEqual(['call.ended'])
    f.set({ on: true, phase: 'listening', micMuted: true })
    await settle()
    expect(f.log).toEqual([])
    expect(f.appMutes({ muted: false })).toBeUndefined()
    expect(f.sdk.getState().live.micMuted).toBe(true)
  })

  test('after dispose the mute button does nothing', async () => {
    const f = fakes()
    const c = f.make()
    f.set({ on: true, phase: 'listening' })
    await settle()
    c.dispose()
    await settle()
    f.log.length = 0
    f.appMutes({ muted: true })
    await settle()
    expect(f.log).toEqual([])
  })
})
