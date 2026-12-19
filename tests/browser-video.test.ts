// The live browser's video: the H.264 parser, the socket framing, the choice between video and JPEG,
// and every way the encoder (an ffmpeg child) is made to stop. Fakes and an injected clock only:
// no ffmpeg, no Chrome, no real waiting.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgentBrowserManager } from '../src/lib/browser/agent-browser.ts'
import type { ScreencastOpts, ScreencastSession } from '../src/lib/browser/cdp-screencast.ts'
import { createBrowserHub, VIDEO_IDLE_MS, type BrowserViewer } from '../src/commands/browser-ws.ts'
import { codecFromSps, createAuSplitter, KIND_H264_DELTA, KIND_H264_KEY, KIND_JPEG, KIND_PNG, withKind } from '../src/lib/browser/h264.ts'
import { createVideoEncoder, ffmpegArgs, findFfmpeg, liveEncoderCount, MAX_INFLIGHT, settingsFor, START_COPIES, STUCK_MS, type EncoderProc } from '../src/lib/browser/video-encoder.ts'
import { createVideoPlayer, type DecoderLike, type PictureLike } from '../src/ui/canvas/browser-video.ts'

// ---- a tiny H.264 stream -------------------------------------------------------------------------
const SC4 = [0, 0, 0, 1]
const SC3 = [0, 0, 1]
const sps = (profile = 0x64, level = 0x33) => [...SC4, 0x67, profile, 0x00, level, 0xaa, 0xbb]
const pps = () => [...SC4, 0x68, 0xce, 0x3c]
const idr = (fill = 0x11) => [...SC3, 0x65, fill, fill, fill]
const delta = (fill = 0x22) => [...SC3, 0x41, fill, fill]
const bytes = (...parts: number[][]) => Uint8Array.from(parts.flat())

/** A JPEG header that jpegSize can read. */
function jpeg(w: number, h: number): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])
}

describe('encoder settings follow the picture size', () => {
  test('a 1x picture keeps veryfast crf 16; a 2x picture of a big pane goes to ultrafast crf 22', () => {
    expect(settingsFor({ width: 1400, height: 900 }, {})).toEqual({ crf: 16, preset: 'veryfast' })
    expect(settingsFor({ width: 2800, height: 1800 }, {})).toEqual({ crf: 22, preset: 'ultrafast' })
  })
  test('a value the caller fixed wins', () => {
    expect(settingsFor({ width: 2800, height: 1800 }, { crf: 18, preset: 'superfast' })).toEqual({ crf: 18, preset: 'superfast' })
  })
})

describe('the H.264 splitter', () => {
  test('one picture per access unit: SPS and PPS travel with the IDR slice, a key is marked', () => {
    const s = createAuSplitter()
    // A slice is only known to be whole when the next start code shows up.
    expect(s.push(bytes(sps(), pps(), idr()))).toEqual([])
    const out = s.push(bytes(delta()))
    expect(out).toHaveLength(1)
    expect(out[0]!.key).toBe(true)
    expect(Array.from(out[0]!.data)).toEqual([...sps(), ...pps(), ...idr()])
    expect(out[0]!.codec).toBe('avc1.640033')
    const next = s.push(bytes(delta(0x33)))
    expect(next).toHaveLength(1)
    expect(next[0]!.key).toBe(false)
    expect(Array.from(next[0]!.data)).toEqual(delta())
  })

  test('handles three and four byte start codes, and a stream cut anywhere', () => {
    const whole = bytes(sps(), pps(), idr(), delta(1), delta(2), delta(3), idr(9), delta(4))
    for (let cut = 1; cut < whole.length; cut++) {
      const s = createAuSplitter()
      const got = [...s.push(whole.subarray(0, cut)), ...s.push(whole.subarray(cut))]
      expect(got.map(a => a.key)).toEqual([true, false, false, false, true])
      expect(Array.from(got[1]!.data)).toEqual(delta(1))
    }
  })

  test('bytes before the first start code are dropped; one byte at a time works', () => {
    const s = createAuSplitter()
    const got = []
    for (const b of bytes([9, 9], sps(), pps(), idr(), delta(1), delta(2))) got.push(...s.push(Uint8Array.of(b)))
    expect(got).toHaveLength(2)
    expect(got[0]!.key).toBe(true)
  })

  test('reset forgets a half-read picture', () => {
    const s = createAuSplitter()
    s.push(bytes(sps(), pps(), idr()))
    s.reset()
    expect(s.push(bytes(delta(1), delta(2)))).toHaveLength(1)
  })

  test('the codec string comes from the SPS: profile, constraints, level', () => {
    expect(codecFromSps(Uint8Array.of(0x67, 0x64, 0x00, 0x33, 1))).toBe('avc1.640033')
    expect(codecFromSps(Uint8Array.of(0x67, 0x42, 0xc0, 0x1f))).toBe('avc1.42c01f')
    expect(codecFromSps(Uint8Array.of(0x68, 1, 2, 3))).toBeNull()
  })
})

describe('socket framing', () => {
  test('one kind byte in front: 1 JPEG, 2 PNG, 3 delta, 4 key', () => {
    expect([KIND_JPEG, KIND_PNG, KIND_H264_DELTA, KIND_H264_KEY]).toEqual([1, 2, 3, 4])
    const m = withKind(KIND_H264_KEY, Uint8Array.of(7, 8))
    expect(Array.from(m)).toEqual([4, 7, 8])
  })
})

describe('finding ffmpeg', () => {
  test('PATH first, then the usual folders, else none', () => {
    expect(findFfmpeg(() => '/x/ffmpeg', () => false)).toBe('/x/ffmpeg')
    expect(findFfmpeg(() => null, p => p === '/usr/local/bin/ffmpeg')).toBe('/usr/local/bin/ffmpeg')
    expect(findFfmpeg(() => null, p => p === '/opt/homebrew/bin/ffmpeg' || p === '/usr/bin/ffmpeg')).toBe('/opt/homebrew/bin/ffmpeg')
    expect(findFfmpeg(() => null, () => false)).toBeNull()
  })
  test('the encoder asks for one slice, no B frames, repeated headers, one thread, nothing buffered', () => {
    const a = ffmpegArgs('/x/ffmpeg', { crf: 16, profile: 'high', size: { width: 1000, height: 700 } }).join(' ')
    expect(a).toContain('-preset veryfast -tune zerolatency -profile:v high -crf 16 -threads 1 -bf 0 -g 120')
    expect(a).toContain('repeat-headers=1:slices=1:sliced-threads=0:rc-lookahead=0')
    expect(a).toContain('-fps_mode passthrough')
    expect(a).toContain('scale=1000:700')
    expect(a).toContain('-threads 1 -framerate 60 -f image2pipe')
  })
})

// ---- a fake ffmpeg ---------------------------------------------------------------------------
function fakeFfmpeg(auto = false) {
  const procs: Array<EncoderProc & { written: Uint8Array[]; killed: string[]; ended: boolean; out: (b: Uint8Array) => void; finish: () => void }> = []
  const spawn = (_cmd: string[]) => {
    const queue: Uint8Array[] = []
    let wake: (() => void) | null = null
    let done = false
    const p = {
      pid: 4000 + procs.length,
      written: [] as Uint8Array[],
      killed: [] as string[],
      ended: false,
      stdin: { write: (c: Uint8Array) => { p.written.push(c); if (auto) p.out(bytes(p.written.length === 1 ? [...sps(), ...pps(), ...idr()] : delta(p.written.length))) }, end: () => { p.ended = true } },
      stdout: {
        async *[Symbol.asyncIterator]() {
          for (;;) {
            while (queue.length) yield queue.shift()!
            if (done) return
            await new Promise<void>(r => { wake = r })
          }
        },
      },
      kill: (sig?: string) => { p.killed.push(String(sig)); done = true; wake?.() },
      out: (b: Uint8Array) => { queue.push(b); wake?.() },
      finish: () => { done = true; wake?.() },
    }
    procs.push(p as never)
    return p as never as EncoderProc
  }
  return { spawn, procs }
}

/** A clock and timers we move by hand. */
function clock() {
  let t = 1_000_000
  const timers: Array<{ at: number; fn: () => void }> = []
  return {
    now: () => t,
    schedule: (fn: () => void, ms: number) => { const x = { at: t + ms, fn }; timers.push(x); return x },
    cancelSchedule: (x: unknown) => { const i = timers.indexOf(x as never); if (i >= 0) timers.splice(i, 1) },
    advance(ms: number) {
      t += ms
      for (const x of timers.filter(y => y.at <= t).sort((a, b) => a.at - b.at)) {
        const i = timers.indexOf(x)
        if (i >= 0) { timers.splice(i, 1); x.fn() }
      }
    },
    pending: () => timers.length,
  }
}

const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }

describe('the encoder', () => {
  test('writes frames to one ffmpeg and hands back whole pictures', async () => {
    const f = fakeFfmpeg()
    const c = clock()
    const units: Array<{ key: boolean }> = []
    const e = createVideoEncoder({ ffmpeg: '/x/ffmpeg', spawn: f.spawn, ...c, onUnit: u => units.push(u) })
    e.push(jpeg(800, 600))
    expect(f.procs).toHaveLength(1)
    expect(f.procs[0]!.written).toHaveLength(START_COPIES)
    f.procs[0]!.out(bytes(sps(), pps(), idr()))
    f.procs[0]!.out(bytes(delta()))
    await tick()
    expect(units.map(u => u.key)).toEqual([true])
    e.stop()
  })

  test('the last frame is echoed twice, 40 ms apart, then left alone; a newer frame restarts the echo', () => {
    const f = fakeFfmpeg()
    const c = clock()
    const e = createVideoEncoder({ ffmpeg: '/x/ffmpeg', spawn: f.spawn, ...c, onUnit: () => {} })
    const j = jpeg(800, 600)
    e.push(j)
    const n = START_COPIES
    c.advance(39)
    expect(f.procs[0]!.written).toHaveLength(n)
    c.advance(1)
    expect(f.procs[0]!.written).toHaveLength(n + 1)
    expect(f.procs[0]!.written[n]).toBe(j)
    c.advance(40)
    expect(f.procs[0]!.written).toHaveLength(n + 2)
    c.advance(1000)
    expect(f.procs[0]!.written).toHaveLength(n + 2) // not a loop
    e.stop()
  })

  test('drops frames when ffmpeg is behind, so latency stays bounded', () => {
    const f = fakeFfmpeg()
    const c = clock()
    const e = createVideoEncoder({ ffmpeg: '/x/ffmpeg', spawn: f.spawn, ...c, onUnit: () => {} })
    for (let i = 0; i < 20; i++) e.push(jpeg(800, 600))
    expect(f.procs[0]!.written).toHaveLength(MAX_INFLIGHT)
    expect(e.dropped).toBe(19 - (MAX_INFLIGHT - START_COPIES))
    e.stop()
  })

  test('a stuck ffmpeg is replaced; the viewer is told the stream restarted', () => {
    const f = fakeFfmpeg()
    const c = clock()
    let restarts = 0
    const e = createVideoEncoder({ ffmpeg: '/x/ffmpeg', spawn: f.spawn, ...c, onUnit: () => {}, onRestart: () => { restarts++ } })
    for (let i = 0; i < MAX_INFLIGHT + 1; i++) e.push(jpeg(800, 600))
    c.advance(STUCK_MS + 1)
    e.push(jpeg(800, 600))
    expect(f.procs[0]!.killed).toEqual(['SIGKILL'])
    expect(restarts).toBe(1)
    e.push(jpeg(800, 600))
    expect(f.procs).toHaveLength(2)
    e.stop()
    expect(f.procs[1]!.killed).toEqual(['SIGKILL'])
  })

  test('a picture of a different shape starts a new stream (the old child is killed); the same shape at another scale does not', () => {
    const f = fakeFfmpeg()
    const c = clock()
    let restarts = 0
    const e = createVideoEncoder({ ffmpeg: '/x/ffmpeg', spawn: f.spawn, ...c, onUnit: () => {}, onRestart: () => { restarts++ } })
    e.push(jpeg(800, 600))
    e.push(jpeg(1600, 1200)) // Chrome sometimes sends one at device pixels: scaled by ffmpeg, no restart
    expect(f.procs).toHaveLength(1)
    e.push(jpeg(1000, 700))
    expect(f.procs).toHaveLength(2)
    expect(f.procs[0]!.killed).toEqual(['SIGKILL'])
    expect(restarts).toBe(1)
    e.stop()
  })

  test('with the page size as a hint, the stream is that size (made even), whatever size a picture is', () => {
    const f = fakeFfmpeg()
    const c = clock()
    const cmds: string[][] = []
    let restarts = 0
    const e = createVideoEncoder({ ffmpeg: '/x/ffmpeg', spawn: cmd => { cmds.push(cmd); return f.spawn(cmd) }, ...c, onUnit: () => {}, onRestart: () => { restarts++ } })
    e.push(jpeg(2000, 1400), { width: 1001, height: 700 })
    expect(cmds[0]!.join(' ')).toContain('scale=1000:700')
    e.push(jpeg(1000, 700), { width: 1001, height: 700 })
    e.push(jpeg(933, 700), { width: 1001, height: 700 })
    expect(f.procs).toHaveLength(1)
    e.push(jpeg(390, 844), { width: 390, height: 844 })
    expect(f.procs).toHaveLength(2)
    expect(cmds[1]!.join(' ')).toContain('scale=390:844')
    expect(restarts).toBe(1)
    e.stop()
  })

  test('stop kills the child, cancels the echo, closes its input, and is safe twice', () => {
    const f = fakeFfmpeg()
    const c = clock()
    const before = liveEncoderCount()
    const e = createVideoEncoder({ ffmpeg: '/x/ffmpeg', spawn: f.spawn, ...c, onUnit: () => {} })
    e.push(jpeg(800, 600))
    expect(liveEncoderCount()).toBe(before + 1)
    e.stop()
    e.stop()
    expect(f.procs[0]!.killed).toEqual(['SIGKILL'])
    expect(f.procs[0]!.ended).toBe(true)
    expect(c.pending()).toBe(0)
    expect(liveEncoderCount()).toBe(before)
    e.push(jpeg(800, 600))
    expect(f.procs).toHaveLength(1) // a stopped encoder never starts again
  })

  test('an ffmpeg that ends on its own is started again by the next frame', async () => {
    const f = fakeFfmpeg()
    const c = clock()
    const e = createVideoEncoder({ ffmpeg: '/x/ffmpeg', spawn: f.spawn, ...c, onUnit: () => {}, log: () => {} })
    e.push(jpeg(800, 600))
    f.procs[0]!.finish()
    await tick()
    e.push(jpeg(800, 600))
    expect(f.procs).toHaveLength(2)
    e.stop()
  })
})

// ---- the hub ---------------------------------------------------------------------------------------
const temps: string[] = []
afterEach(() => { while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true }) })

async function rig(o: { ffmpeg?: string | null; auto?: boolean } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'seeyourai-video-test-'))
  temps.push(home)
  mkdirSync(join(home, 'bots', 'helperbot'), { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot', 'CLAUDE.md'), '# helperbot\n')
  const browser = { killed: 0 }
  const wired: { stop?: (bot: string) => void } = {}
  const manager = createAgentBrowserManager({
    seeyouraiHome: home,
    onStop: bot => wired.stop?.(bot),
    spawn: async ({ bot }) => {
      const exit = Promise.withResolvers<number>()
      return { wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`, exited: exit.promise, kill: () => { browser.killed++; exit.resolve(0) } }
    },
    log: () => {},
  })
  await manager.ensure('helperbot')
  const f = fakeFfmpeg(o.auto)
  const c = clock()
  const logs: string[] = []
  const casts: Array<{ opts: ScreencastOpts; closed: boolean }> = []
  const hub = createBrowserHub({
    manager,
    startScreencast: async opts => {
      const rec = { opts, closed: false }
      casts.push(rec)
      return { meta: () => ({ url: 'https://example.com/', title: 'Example' }), resize: async () => {}, close: () => { rec.closed = true; opts.onClose?.() } } as unknown as ScreencastSession
    },
    ffmpeg: o.ffmpeg === undefined ? '/x/ffmpeg' : o.ffmpeg,
    spawnEncoder: f.spawn,
    log: l => logs.push(l),
    ...c,
  })
  wired.stop = bot => hub.onBrowserStop(bot)
  const viewer = () => {
    const json: Array<Record<string, unknown>> = []
    const bin: Uint8Array[] = []
    const v: BrowserViewer = {
      data: { kind: 'browser', bot: 'helperbot', who: 'Alex', ip: '127.0.0.1', admitted: async () => true },
      send: s => json.push(JSON.parse(s)),
      sendBinary: b => bin.push(b),
    }
    return { v, json, bin, kinds: () => bin.map(b => b[0]!) }
  }
  const caps = (video: boolean) => JSON.stringify({ t: 'caps', video })
  const frame = (w = 800, h = 600) => casts.at(-1)!.opts.onFrame(jpeg(w, h), { lossless: false })
  return { hub, manager, f, c, logs, casts, viewer, caps, frame, browser }
}

/** A viewer that plays video and is watching: ffmpeg is running. */
async function watching(r: Awaited<ReturnType<typeof rig>>) {
  const a = r.viewer()
  await r.hub.open(a.v)
  await r.hub.message(a.v, r.caps(true))
  return a
}

needs('listen').describe('the live view: video or JPEG', () => {
  test('a viewer that cannot play video gets JPEG only, and no ffmpeg runs', async () => {
    const r = await rig()
    const a = r.viewer()
    await r.hub.open(a.v)
    await r.hub.message(a.v, r.caps(false))
    r.frame()
    expect(a.kinds()).toEqual([KIND_JPEG])
    expect(r.f.procs).toHaveLength(0)
  })

  test('no ffmpeg on the host: JPEG as today, the viewer is told, one log line', async () => {
    const r = await rig({ ffmpeg: null })
    const a = r.viewer()
    const b = r.viewer()
    await r.hub.open(a.v)
    await r.hub.open(b.v)
    await r.hub.message(a.v, r.caps(true))
    await r.hub.message(b.v, r.caps(true))
    r.frame()
    expect(a.json.at(-1)).toEqual({ t: 'video', enabled: false })
    expect(a.kinds()).toEqual([KIND_JPEG])
    expect(r.f.procs).toHaveLength(0)
  })

  test('a viewer that plays video gets JPEG until its first key, then H.264 only; stills stay PNG', async () => {
    const r = await rig()
    const a = await watching(r)
    expect(a.json).toContainEqual({ t: 'video', enabled: true })
    expect(r.f.procs).toHaveLength(0) // nothing to encode yet
    r.frame()
    expect(r.f.procs).toHaveLength(1)
    expect(a.kinds()).toEqual([KIND_JPEG])
    r.f.procs[0]!.out(bytes(sps(), pps(), idr(), delta(1), delta(2)))
    await tick()
    expect(a.json.at(-1)).toEqual({ t: 'video', enabled: true, codec: 'avc1.640033' })
    expect(a.kinds()).toEqual([KIND_JPEG, KIND_H264_KEY, KIND_H264_DELTA])
    r.frame()
    expect(a.kinds().at(-1)).toBe(KIND_H264_DELTA) // the JPEG is not sent to it any more
    r.casts[0]!.opts.onFrame(Uint8Array.of(0x89, 0x50), { lossless: true })
    expect(a.kinds().at(-1)).toBe(KIND_PNG)
    expect(Array.from(a.bin.at(-1)!)).toEqual([2, 0x89, 0x50])
  })

  test('a viewer that joins is caught up with the last key and what followed it', async () => {
    const r = await rig()
    const a = await watching(r)
    r.frame()
    r.f.procs[0]!.out(bytes(sps(), pps(), idr(), delta(1), delta(2), idr(5), delta(3), delta(4)))
    await tick()
    const b = r.viewer()
    await r.hub.open(b.v)
    await r.hub.message(b.v, r.caps(true))
    // The second key and the delta after it are complete; the last delta is still being read.
    expect(b.kinds().filter(k => k !== KIND_JPEG)).toEqual([KIND_H264_KEY, KIND_H264_DELTA])
    expect(r.f.procs).toHaveLength(1) // the same ffmpeg
    expect(a.kinds().length).toBeGreaterThan(0)
  })
})

needs('listen').describe('the encoder runs only while it is wanted', () => {
  test('last viewer leaves: ffmpeg is killed, the screencast closes', async () => {
    const r = await rig()
    const a = await watching(r)
    r.frame()
    const p = r.f.procs[0]!
    r.hub.close(a.v)
    expect(p.killed).toEqual(['SIGKILL'])
    expect(p.ended).toBe(true)
    expect(r.casts[0]!.closed).toBe(true)
  })

  test('one of two viewers leaves: it keeps running; the last video viewer leaving stops it even if a JPEG viewer stays', async () => {
    const r = await rig()
    const a = await watching(r)
    const b = r.viewer()
    await r.hub.open(b.v)
    await r.hub.message(b.v, r.caps(false))
    r.frame()
    const p = r.f.procs[0]!
    r.hub.close(b.v)
    expect(p.killed).toEqual([])
    const c2 = r.viewer()
    await r.hub.open(c2.v)
    r.hub.close(a.v)
    expect(p.killed).toEqual(['SIGKILL'])
    expect(r.casts[0]!.closed).toBe(false) // a JPEG viewer is still watching
  })

  test('the viewer says it no longer plays video: ffmpeg stops', async () => {
    const r = await rig()
    const a = await watching(r)
    r.frame()
    await r.hub.message(a.v, r.caps(false))
    expect(r.f.procs[0]!.killed).toEqual(['SIGKILL'])
  })

  test('the agent browser closes: ffmpeg is killed even with the viewer still connected', async () => {
    const r = await rig()
    await watching(r)
    r.frame()
    r.hub.onBrowserStop('helperbot')
    expect(r.f.procs[0]!.killed).toEqual(['SIGKILL'])
  })

  test('the agent stops through the manager (the real wiring): same', async () => {
    const r = await rig()
    await watching(r)
    r.frame()
    await r.manager.stop('helperbot')
    expect(r.f.procs[0]!.killed).toEqual(['SIGKILL'])
  })

  test('the screencast dies (the browser crashed): ffmpeg is killed', async () => {
    const r = await rig()
    await watching(r)
    r.frame()
    r.casts[0]!.opts.onClose?.()
    expect(r.f.procs[0]!.killed).toEqual(['SIGKILL'])
  })

  test('the browser restarts with the viewer still there: a new ffmpeg, a new key', async () => {
    const r = await rig()
    const a = await watching(r)
    r.frame()
    r.hub.onBrowserStop('helperbot')
    r.hub.onBrowserStart('helperbot', 'ws://127.0.0.1:9/devtools/browser/helperbot')
    await tick()
    expect(r.casts).toHaveLength(2)
    r.frame()
    expect(r.f.procs).toHaveLength(2)
    expect(r.f.procs[0]!.killed).toEqual(['SIGKILL'])
    expect(r.f.procs[1]!.killed).toEqual([])
    r.f.procs[1]!.out(bytes(sps(), pps(), idr(), delta(1)))
    await tick()
    expect(a.kinds().at(-1)).toBe(KIND_H264_KEY)
  })

  test('the daemon shuts down: every ffmpeg is killed', async () => {
    const r = await rig()
    await watching(r)
    r.frame()
    r.hub.shutdown()
    expect(r.f.procs[0]!.killed).toEqual(['SIGKILL'])
    expect(r.casts[0]!.closed).toBe(true)
  })

  test('a viewer that leaves while the screencast is still connecting leaves no ffmpeg', async () => {
    const r = await rig()
    const a = await watching(r)
    r.hub.close(a.v)
    r.frame()
    expect(r.f.procs).toHaveLength(0)
  })
})

needs('listen').describe('the idle guard', () => {
  test('10 minutes with no input and no new picture pauses the encoder; the last picture stays; input resumes it', async () => {
    const r = await rig({ auto: true })
    const a = await watching(r)
    r.frame()
    const p = r.f.procs[0]!
    r.c.advance(VIDEO_IDLE_MS - 1)
    expect(p.killed).toEqual([])
    r.c.advance(1)
    expect(p.killed).toEqual(['SIGKILL'])
    expect(r.logs.some(l => l.includes('paused'))).toBe(true)
    // The screencast stays up, and a late picture does not wake the encoder.
    expect(r.casts[0]!.closed).toBe(false)
    r.frame()
    expect(r.f.procs).toHaveLength(1)
    // Any viewer message resumes it, starting from the picture on screen.
    await r.hub.message(a.v, JSON.stringify({ t: 'size', width: 800, height: 600, scale: 2 }))
    expect(r.f.procs).toHaveLength(2)
    expect(r.f.procs[1]!.written).toHaveLength(START_COPIES)
  })

  test('input or a new picture before the deadline moves the deadline', async () => {
    const r = await rig({ auto: true })
    const a = await watching(r)
    r.frame()
    const p = r.f.procs[0]!
    r.c.advance(VIDEO_IDLE_MS - 1000)
    r.frame() // a new picture
    r.c.advance(VIDEO_IDLE_MS - 1000)
    await r.hub.message(a.v, JSON.stringify({ t: 'size', width: 800, height: 600 })) // input
    r.c.advance(VIDEO_IDLE_MS - 1000)
    expect(p.killed).toEqual([])
    r.c.advance(2000)
    expect(p.killed).toEqual(['SIGKILL'])
  })

  test('a paused view that closes leaves no timer behind', async () => {
    const r = await rig({ auto: true })
    const a = await watching(r)
    r.frame()
    r.c.advance(VIDEO_IDLE_MS)
    r.hub.close(a.v)
    expect(r.c.pending()).toBe(0)
    expect(r.f.procs).toHaveLength(1)
  })
})

// ---- the viewer's player ------------------------------------------------------------------------------
function fakeDecoder() {
  const made: Array<{ d: DecoderLike & { chunks: Array<{ type: string }>; configured: string[]; closed: boolean }; init: { output: (f: PictureLike) => void; error: (e: unknown) => void } }> = []
  const env = {
    makeDecoder: (init: { output: (f: PictureLike) => void; error: (e: unknown) => void }) => {
      const d = {
        chunks: [] as Array<{ type: string }>,
        configured: [] as string[],
        closed: false,
        configure: (c: { codec: string; optimizeForLatency: boolean }) => { d.configured.push(`${c.codec}:${c.optimizeForLatency}`) },
        decode: (c: unknown) => { d.chunks.push(c as { type: string }) },
        close: () => { d.closed = true },
      }
      made.push({ d, init })
      return d
    },
    makeChunk: (i: { type: 'key' | 'delta'; timestamp: number; data: Uint8Array }) => ({ type: i.type, timestamp: i.timestamp }),
  }
  return { env, made }
}

describe('the viewer player', () => {
  test('deltas are dropped until the first key; the decoder is configured for low latency', () => {
    const { env, made } = fakeDecoder()
    const p = createVideoPlayer({ env, onPicture: () => {}, onNeedKey: () => {} })
    p.decode(false, Uint8Array.of(1)) // no config yet
    p.configure('avc1.640033')
    p.decode(false, Uint8Array.of(1))
    expect(made[0]!.d.chunks).toHaveLength(0)
    p.decode(true, Uint8Array.of(1))
    p.decode(false, Uint8Array.of(2))
    expect(made[0]!.d.chunks.map(c => c.type)).toEqual(['key', 'delta'])
    expect(made[0]!.d.configured).toEqual(['avc1.640033:true'])
  })

  test('a decode error resets the decoder and asks for a key; the next key starts over', () => {
    const { env, made } = fakeDecoder()
    let asked = 0
    const p = createVideoPlayer({ env, onPicture: () => {}, onNeedKey: () => { asked++ } })
    p.configure('avc1.640033')
    p.decode(true, Uint8Array.of(1))
    made[0]!.init.error(new Error('bad'))
    expect(asked).toBe(1)
    expect(made[0]!.d.closed).toBe(true)
    p.decode(false, Uint8Array.of(2)) // dropped
    expect(made).toHaveLength(1)
    p.decode(true, Uint8Array.of(3))
    expect(made).toHaveLength(2)
    expect(made[1]!.d.chunks.map(c => c.type)).toEqual(['key'])
  })

  test('every picture is closed after it is drawn; a new codec makes a new decoder', () => {
    const { env, made } = fakeDecoder()
    const drawn: number[] = []
    const p = createVideoPlayer({ env, onPicture: pic => { drawn.push(pic.displayWidth) }, onNeedKey: () => {} })
    p.configure('avc1.640033')
    let closed = 0
    made[0]!.init.output({ displayWidth: 1600, displayHeight: 1200, close: () => { closed++ } })
    expect(drawn).toEqual([1600])
    expect(closed).toBe(1)
    p.configure('avc1.640033')
    expect(made).toHaveLength(1)
    p.configure('avc1.64002a')
    expect(made).toHaveLength(2)
    expect(made[0]!.d.closed).toBe(true)
  })
})
