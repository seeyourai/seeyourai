// Live talk as a phone call in the Android app (src/ui/app-call.ts), with a fake bridge, a fake
// SDK and no clock: every step is settled by flushing promises.

import { describe, expect, test } from 'bun:test'
import { APP_LIVE, appBridge, CALL_MUTE_CAPABILITY, micNotice, CALL_SPEAKER_CAPABILITY, createAppCall, readCallAudio, SPEAKER_PENDING_MS, type AppBridge, type AppCallTimers } from '../src/ui/app-call.ts'
import type { LiveOptions } from '../packages/talk-sdk/src/browser/live.ts'

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

function fakes(o: { refuse?: string; call?: number; speaker?: (args: unknown) => unknown } = {}) {
  const log: string[] = []
  let ended: ((d: unknown) => void) | null = null
  let muteEvent: ((d: unknown) => void) | null = null
  let audioEvent: ((d: unknown) => void) | null = null
  const listens: string[] = []
  const bridge: AppBridge = {
    capabilities: { call: o.call ?? CALL_MUTE_CAPABILITY },
    async call(name, args) {
      log.push(`${name} ${JSON.stringify(args)}`)
      if (name === 'call.start' && o.refuse) throw Object.assign(new Error(o.refuse), { code: 'failed' })
      if (name === 'call.speaker' && o.speaker) return o.speaker(args)
      return {}
    },
    on(event, fn) {
      listens.push(event)
      if (event === 'call.ended') ended = fn
      if (event === 'call.mute') muteEvent = fn
      if (event === 'call.audio') audioEvent = fn
      return () => { if (event === 'call.ended') ended = null; if (event === 'call.mute') muteEvent = null; if (event === 'call.audio') audioEvent = null }
    },
  }
  const st: { bot: string | null; live: { on: boolean; phase: string; micMuted: boolean; startedAt?: number | null; end?: string | null } } = { bot: 'helperbot', live: { on: false, phase: 'off', micMuted: false } }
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
  const set = (live: { on: boolean; phase: string; micMuted?: boolean; startedAt?: number | null; end?: string | null }, bot?: string) => { st.live = { micMuted: false, ...live }; if (bot) st.bot = bot; poke() }
  const opts: Array<LiveOptions | null> = []
  const surfaces: Array<'app-call' | null> = []
  const host = { setLive: (p: LiveOptions | null) => { opts.push(p) }, setSurface: (x: 'app-call' | null) => { surfaces.push(x) } }
  const notes: Array<string | null> = []
  // A clock that only moves when told (SPEAKER_PENDING_MS).
  const due: Array<{ at: number; fn: () => void; id: number }> = []
  let now = 0, seq = 0
  const timers: AppCallTimers = {
    setTimeout: (fn, ms) => { const id = ++seq; due.push({ at: now + ms, fn, id }); return id },
    clearTimeout: id => { const i = due.findIndex(d => d.id === id); if (i >= 0) due.splice(i, 1) },
  }
  const tick = (ms: number) => { now += ms; for (const d of due.filter(d => d.at <= now)) { due.splice(due.indexOf(d), 1); d.fn() } }
  const make = (mute?: (on?: boolean) => Promise<boolean>) => createAppCall({ bridge, sdk, host, notice: t => notes.push(t), timers, ...(mute ? { mute } : {}) })!
  return {
    log, bridge, sdk, set, host, opts, surfaces, notes, make, listens, tick,
    appEnds: (reason: string) => ended?.({ reason }), appMutes: (d?: unknown) => muteEvent?.(d), appAudio: (d: unknown) => audioEvent?.(d),
  }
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

  test('start without a ring once the microphone is open, answered as Live listens, end when Live ends', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'opening' })
    await settle()
    expect(f.log).toEqual([])
    f.set({ on: true, phase: 'listening' })
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot"}', 'call.answered {}'])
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
    f.set({ on: true, phase: 'listening', startedAt: 1_765_000_000_000 })
    await settle()
    expect(f.log[0]).toBe('call.start {"bot":"helperbot","startedAt":1765000000000}')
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
    f.set({ on: true, phase: 'listening' })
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
    f.set({ on: true, phase: 'listening' })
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
    expect(f.log).toEqual(['call.end {}'])
    f.set({ on: true, phase: 'listening' })
    await settle()
    expect(f.log).toEqual(['call.end {}', 'call.start {"bot":"otherbot"}', 'call.answered {}'])
  })

  // A fresh install: getUserMedia has Android's microphone question up while Live is 'opening'.
  // A call.start then reached an app without the permission, which refused it; the page stopped
  // Live and the grant went to nobody (Call had to be tapped twice).
  test('first run: no call while the microphone question is up; the grant (Live listening) places it', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'opening' })
    await settle()
    f.set({ on: true, phase: 'opening' }) // (other changes while it waits: still no call)
    await settle()
    expect(f.log).toEqual([])
    expect(f.notes).toEqual([])
    f.set({ on: true, phase: 'listening' })
    await settle()
    expect(f.log).toEqual(['call.start {"bot":"helperbot"}', 'call.answered {}'])
    expect(f.notes).toEqual([null])
  })

  test('the microphone refused while opening: no call, and a notice says what is needed', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'opening' })
    await settle()
    f.set({ on: false, phase: 'off', end: 'mic-blocked' })
    await settle()
    expect(f.log).toEqual([])
    expect(f.notes).toEqual([micNotice()])
    expect(micNotice()).toContain('microphone')
    expect(micNotice()).toContain('tap Call again')
  })

  test('no microphone notice for Live stopped while opening, or for an old end seen again', async () => {
    const f = fakes()
    f.make()
    f.set({ on: true, phase: 'opening' })
    f.set({ on: false, phase: 'off', end: 'stopped' })
    await settle()
    f.set({ on: false, phase: 'off', end: 'mic-blocked' }) // (not opening any more: nothing new)
    await settle()
    expect(f.notes).toEqual([])
    expect(f.log).toEqual([])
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

  test('the page\'s own mute (On the go): used instead of live.mute, and the app is told what the mic then reads', async () => {
    const f = fakes()
    const asked: Array<boolean | undefined> = []
    // As the call screen's On the go does it: an Unmute latches the big mic (mic open), a Mute sends (mic muted after).
    f.make(async on => { asked.push(on); f.set({ on: true, phase: 'listening', micMuted: on !== false }); return on !== false })
    f.set({ on: true, phase: 'opening' })
    await settle()
    f.set({ on: true, phase: 'listening', micMuted: true }) // muted for On the go
    await settle()
    f.log.length = 0
    f.appMutes({ muted: false })
    await settle()
    expect(asked).toEqual([false])
    expect(f.log).toEqual(['call.muted {"muted":false}']) // the mic is on: unmuted while latched
    f.log.length = 0
    f.appMutes({})
    await settle()
    expect(asked).toEqual([false, undefined])
    expect(f.log).toEqual(['call.muted {"muted":true}'])
    expect(f.log.some(l => l.startsWith('live.mute'))).toBe(false)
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

describe('the speaker in a call (capability 4)', () => {
  const callOn = async (f: ReturnType<typeof fakes>) => {
    const c = f.make()
    f.set({ on: true, phase: 'listening' })
    await settle()
    f.log.length = 0
    return c
  }

  test('readCallAudio takes only the two booleans', () => {
    expect(readCallAudio({ speaker: true, speakerAvailable: true, route: 'speaker' })).toEqual({ speaker: true, speakerAvailable: true })
    for (const bad of [null, undefined, 3, {}, { speaker: 'yes', speakerAvailable: true }, { speaker: true }]) expect(readCallAudio(bad)).toBeNull()
  })

  test('call.start tells an app at 4 that the page answers call.mute; an app at 3 gets the old args', async () => {
    const f4 = fakes({ call: CALL_SPEAKER_CAPABILITY })
    f4.make()
    f4.set({ on: true, phase: 'listening' })
    await settle()
    expect(f4.log[0]).toBe('call.start {"bot":"helperbot","controls":["mute"]}')
    expect(f4.listens).toContain('call.audio')
    const f3 = fakes({ call: 3 })
    f3.make()
    f3.set({ on: true, phase: 'listening' })
    await settle()
    expect(f3.log[0]).toBe('call.start {"bot":"helperbot"}')
    expect(f3.listens).not.toContain('call.audio')
  })

  test('no button until the app says where the sound is; then it follows the app', async () => {
    const f = fakes({ call: 4 })
    const c = await callOn(f)
    expect(c.speaker()).toBeNull()
    let told = 0
    c.subscribe(() => told++)
    f.appAudio({ speaker: false, speakerAvailable: true, route: 'earpiece' })
    expect(c.speaker()).toEqual({ on: false, available: true, pending: false })
    f.appAudio({ speaker: true, speakerAvailable: true, route: 'speaker' }) // switched in the notification
    expect(c.speaker()).toEqual({ on: true, available: true, pending: false })
    f.appAudio({ speaker: 'x' })
    expect(c.speaker()?.on).toBe(true)
    expect(told).toBe(2)
  })

  test('a report that comes before call.start resolves counts once the call is up', async () => {
    const f = fakes({ call: 4 })
    const c = f.make()
    f.set({ on: true, phase: 'listening' })
    f.appAudio({ speaker: false, speakerAvailable: true })
    expect(c.speaker()).toBeNull() // still being placed
    await settle()
    expect(c.speaker()).toEqual({ on: false, available: true, pending: false })
  })

  test('a tap shows the wish at once, asks the app, and the app\'s report settles it', async () => {
    const f = fakes({ call: 4, speaker: () => ({ speaker: false, speakerAvailable: true }) }) // (the route moves a moment later)
    const c = await callOn(f)
    f.appAudio({ speaker: false, speakerAvailable: true })
    expect(c.setSpeaker(true)).toBe(true)
    expect(c.speaker()).toEqual({ on: true, available: true, pending: true })
    await settle()
    expect(f.log).toEqual(['call.speaker {"on":true}'])
    expect(c.speaker()).toEqual({ on: true, available: true, pending: true }) // the answer said "not yet"
    f.appAudio({ speaker: true, speakerAvailable: true })
    expect(c.speaker()).toEqual({ on: true, available: true, pending: false })
    f.tick(SPEAKER_PENDING_MS) // nothing left to time out
    expect(c.speaker()?.on).toBe(true)
  })

  test('a report after the answer that disagrees with the wish wins at once (switched back in the notification)', async () => {
    const f = fakes({ call: 4, speaker: () => ({ speaker: false, speakerAvailable: true }) }) // "not yet"
    const c = await callOn(f)
    f.appAudio({ speaker: false, speakerAvailable: true, route: 'earpiece' })
    c.setSpeaker(true)
    await settle() // the answer is in
    expect(c.speaker()?.pending).toBe(true)
    // The move landed, and before the page heard it the notification's Speaker turned it off again:
    // the app reports only the latest, which disagrees with the wish. It is the truth, not hidden for 3 s.
    f.appAudio({ speaker: false, speakerAvailable: true, route: 'bluetooth' })
    expect(c.speaker()).toEqual({ on: false, available: true, pending: false })
    // ...and the next report is shown as it comes, with no timer left over.
    f.appAudio({ speaker: true, speakerAvailable: true, route: 'speaker' })
    expect(c.speaker()).toEqual({ on: true, available: true, pending: false })
    f.tick(SPEAKER_PENDING_MS)
    expect(c.speaker()?.on).toBe(true)
  })

  test('a report before the answer does not end the wish (it may be older than the request)', async () => {
    let answer: (v: unknown) => void = () => {}
    const f = fakes({ call: 4, speaker: () => new Promise(r => { answer = r }) })
    const c = await callOn(f)
    f.appAudio({ speaker: false, speakerAvailable: true, route: 'bluetooth' })
    c.setSpeaker(true)
    await settle()
    f.appAudio({ speaker: false, speakerAvailable: true, route: 'earpiece' }) // (sent before the app saw the request)
    expect(c.speaker()).toEqual({ on: true, available: true, pending: true })
    answer({ speaker: false, speakerAvailable: true })
    await settle()
    expect(c.speaker()?.pending).toBe(true)
    f.appAudio({ speaker: true, speakerAvailable: true, route: 'speaker' })
    expect(c.speaker()).toEqual({ on: true, available: true, pending: false })
  })

  test('an answer that already agrees settles it without waiting for the event', async () => {
    const f = fakes({ call: 4, speaker: a => ({ speaker: (a as { on: boolean }).on, speakerAvailable: true }) })
    const c = await callOn(f)
    f.appAudio({ speaker: false, speakerAvailable: true })
    c.setSpeaker(true)
    await settle()
    expect(c.speaker()).toEqual({ on: true, available: true, pending: false })
  })

  test('refused by the app: back to what it reported, at once', async () => {
    const f = fakes({ call: 4, speaker: () => { throw Object.assign(new Error('no speaker now'), { code: 'failed' }) } })
    const c = await callOn(f)
    f.appAudio({ speaker: false, speakerAvailable: true })
    c.setSpeaker(true)
    expect(c.speaker()?.on).toBe(true)
    await settle()
    expect(c.speaker()).toEqual({ on: false, available: true, pending: false })
  })

  test('the app never confirms: after SPEAKER_PENDING_MS its report is the truth again', async () => {
    const f = fakes({ call: 4, speaker: () => ({ speaker: false, speakerAvailable: true }) })
    const c = await callOn(f)
    f.appAudio({ speaker: false, speakerAvailable: true })
    c.setSpeaker(true)
    await settle()
    f.tick(SPEAKER_PENDING_MS - 1)
    expect(c.speaker()?.pending).toBe(true)
    f.tick(1)
    expect(c.speaker()).toEqual({ on: false, available: true, pending: false })
  })

  test('nothing to switch: no report, unavailable, an older app, or no call', async () => {
    const f = fakes({ call: 4 })
    const c = await callOn(f)
    expect(c.setSpeaker(true)).toBe(false) // nothing reported yet
    f.appAudio({ speaker: false, speakerAvailable: false })
    expect(c.setSpeaker(true)).toBe(false)
    expect(f.log).toEqual([])
    const old = fakes({ call: 3 })
    const oc = await callOn(old)
    old.appAudio({ speaker: false, speakerAvailable: true }) // (not listened for)
    expect(oc.speaker()).toBeNull()
    expect(oc.setSpeaker(true)).toBe(false)
    expect(old.log).toEqual([])
  })

  test('the call ends: the speaker is forgotten, and a late report is dropped', async () => {
    const f = fakes({ call: 4 })
    const c = await callOn(f)
    f.appAudio({ speaker: true, speakerAvailable: true })
    f.appEnds('hangup')
    await settle()
    expect(c.speaker()).toBeNull()
    f.appAudio({ speaker: true, speakerAvailable: true })
    expect(c.speaker()).toBeNull()
    // The next call starts with nothing known until the app says so.
    f.set({ on: true, phase: 'listening' })
    await settle()
    expect(c.speaker()).toBeNull()
  })

  test('the page ends Live: forgotten too', async () => {
    const f = fakes({ call: 4 })
    const c = await callOn(f)
    f.appAudio({ speaker: true, speakerAvailable: true })
    f.set({ on: false, phase: 'off' })
    await settle()
    expect(c.speaker()).toBeNull()
  })

  test('the mute button of the notification still works with an app at 4', async () => {
    const f = fakes({ call: 4 })
    await callOn(f)
    f.appMutes({ muted: true })
    await settle()
    expect(f.log).toEqual(['live.mute true', 'call.muted {"muted":true}'])
  })
})
