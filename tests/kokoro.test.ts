// lib/voice/kokoro (config, voice allowlist, the resident worker) and Kokoro inside
// lib/voice/voice + /api/voice/speak. No test here starts python or loads a model: the
// worker is an in-memory fake, except one test that runs a tiny BUN script
// speaking the same protocol, to prove a real child process is stopped.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  bunWorkerSpawner,
  kokoroAvailability,
  kokoroConfigFromEnv,
  kokoroLang,
  kokoroVoiceIds,
  KokoroWorker,
  KokoroWorkerError,
  zipMemberNames,
  type KokoroConfig,
  type WorkerProc,
  type Timers,
  type WorkerSpawner,
} from '../src/lib/voice/kokoro.ts'
import { createVoiceService, type RunResult, type Runner, type VoiceConfig } from '../src/lib/voice/voice.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { voiceOf } from '../src/lib/voice/bot-voice.ts'
import { fakeClock, flush } from './talk-sdk-fakes.ts'
import { Changes } from './wait.ts'
import { mkdtemp } from './tmp'

let tmpRoot: string
beforeEach(async () => { tmpRoot = await mkdtemp(join(tmpdir(), 'syai-kokoro-test-')) })
afterEach(async () => { await rm(tmpRoot, { recursive: true, force: true }) })

/** A minimal stored zip: what an npz of voices looks like to the allowlist. */
function zipOf(names: string[]): Uint8Array {
  const enc = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let off = 0
  for (const n of names) {
    const nb = enc.encode(n)
    const lh = new Uint8Array(30 + nb.length)
    const lv = new DataView(lh.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(26, nb.length, true)
    lh.set(nb, 30)
    const ch = new Uint8Array(46 + nb.length)
    const cv = new DataView(ch.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(28, nb.length, true)
    cv.setUint32(42, off, true)
    ch.set(nb, 46)
    locals.push(lh)
    centrals.push(ch)
    off += lh.length
  }
  const cdSize = centrals.reduce((a, c) => a + c.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, names.length, true)
  ev.setUint16(10, names.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, off, true)
  const out = new Uint8Array(off + cdSize + 22)
  let p = 0
  for (const b of [...locals, ...centrals, eocd]) { out.set(b, p); p += b.length }
  return out
}

const VOICE_FILES = ['am_adam.npy', 'af_sky.npy', 'af_bella.npy', 'bf_emma.npy', 'af_heart.npy', 'jf_alpha.npy', 'zm_yunxi.npy', 'README']

async function voicesBin(): Promise<string> {
  const f = join(tmpRoot, 'voices-v1.0.bin')
  await writeFile(f, zipOf(VOICE_FILES))
  return f
}

describe('config', () => {
  test('defaults to the hand-installed int8 model, af_heart, 10 min idle', () => {
    const c = kokoroConfigFromEnv({})!
    expect(c.python).toEndWith('.local/share/kokoro/venv/bin/python')
    expect(c.model).toEndWith('models/kokoro-v1.0.int8.onnx')
    expect(c.voicesFile).toEndWith('models/voices-v1.0.bin')
    expect(c.voice).toBe('af_heart')
    expect(c.idleMs).toBe(10 * 60_000)
    expect(c.worker).toEndWith('src/lib/voice/kokoro-worker.py')
  })
  test('every path is overridable; off switches it off; a namespaced default voice is accepted', () => {
    const c = kokoroConfigFromEnv({
      SEEYOURAI_KOKORO_PYTHON: '/py', SEEYOURAI_KOKORO_MODEL: '/m.onnx', SEEYOURAI_KOKORO_VOICES: '/v.bin',
      SEEYOURAI_KOKORO_VOICE: 'kokoro:af_bella', SEEYOURAI_KOKORO_IDLE_MINUTES: '2', SEEYOURAI_KOKORO_WORKER: '/w.py',
    })!
    expect(c).toEqual({ python: '/py', model: '/m.onnx', voicesFile: '/v.bin', voice: 'af_bella', idleMs: 120_000, worker: '/w.py' })
    for (const off of ['off', '0', 'false', 'NO']) expect(kokoroConfigFromEnv({ SEEYOURAI_KOKORO: off })).toBeNull()
    expect(kokoroConfigFromEnv({ SEEYOURAI_KOKORO_IDLE_MINUTES: 'x' })!.idleMs).toBe(600_000)
  })
  test('British voices speak en-gb, the rest en-us', () => {
    expect(kokoroLang('bf_emma')).toBe('en-gb')
    expect(kokoroLang('af_heart')).toBe('en-us')
  })
})

describe('voice allowlist', () => {
  test('reads member names from the zip central directory', async () => {
    expect(zipMemberNames(await voicesBin())).toEqual(VOICE_FILES)
  })
  test('English voices only, Heart and Bella first, then American, then British', async () => {
    expect(kokoroVoiceIds(await voicesBin())).toEqual(['af_heart', 'af_bella', 'af_sky', 'am_adam', 'bf_emma'])
  })
  test('a missing or non-zip file yields no voices', async () => {
    expect(kokoroVoiceIds(join(tmpRoot, 'nope.bin'))).toEqual([])
    const junk = join(tmpRoot, 'junk.bin')
    await writeFile(junk, 'not a zip at all')
    expect(kokoroVoiceIds(junk)).toEqual([])
  })
  test('availability namespaces ids and names what is missing', async () => {
    const cfg: KokoroConfig = { python: '/py', model: '/m', voicesFile: await voicesBin(), voice: 'af_heart', idleMs: 1000, worker: '/w' }
    const a = kokoroAvailability(cfg, () => true)
    expect(a.ok).toBe(true)
    expect(a.voice).toBe('kokoro:af_heart')
    expect(a.voices[1]).toBe('kokoro:af_bella')
    const b = kokoroAvailability(cfg, p => p !== '/py')
    expect(b.ok).toBe(false)
    expect(b.missing.join()).toContain('SEEYOURAI_KOKORO_PYTHON')
    expect(kokoroAvailability(null).ok).toBe(false)
  })
})

// ---------------------------------------------------------------- the fake worker

interface FakeOpts {
  /** Never send ready (start timeout). */
  silent?: boolean
  /** Exit as soon as a request arrives (a crash mid-render). */
  crashOnRender?: boolean
  /** Never answer a request (a wedged render). */
  hang?: boolean
  /** Gone this long after it was told to stop (Infinity = never), by `timers`. */
  slowExitMs?: number
  /** What slowExitMs is counted on: a test passes the worker's fake clock. Default: the real one. */
  timers?: Timers
  /** Answer ok:false (one bad request; the worker lives). */
  reject?: boolean
  /** Called when a worker says it is ready. */
  onReady?: () => void
}

function fakeSpawner(opts: FakeOpts = {}) {
  let peak = 0
  const procs: Array<{ pid: number; killed: string[]; alive: boolean; requests: Record<string, unknown>[] }> = []
  const spawn: WorkerSpawner = cmd => {
    const queue: string[] = []
    let wake: (() => void) | null = null
    let exit!: (code: number | null) => void
    const exited = new Promise<number | null>(r => { exit = r })
    const rec = { pid: 1000 + procs.length, killed: [] as string[], alive: true, requests: [] as Record<string, unknown>[], cmd }
    procs.push(rec)
    peak = Math.max(peak, procs.filter(p => p.alive).length)
    const push = (msg: unknown) => { queue.push(JSON.stringify(msg)); wake?.() }
    const die = (code: number | null) => { if (!rec.alive) return; rec.alive = false; exit(code); wake?.() }
    if (!opts.silent) setTimeout(() => { push({ ready: true, pid: rec.pid, load_ms: 5 }); opts.onReady?.() }, 1)
    const lines: AsyncIterable<string> = {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          while (queue.length) yield queue.shift()!
          if (!rec.alive) return
          await new Promise<void>(r => { wake = r })
          wake = null
        }
      },
    }
    const proc: WorkerProc = {
      pid: rec.pid,
      send: line => {
        const req = JSON.parse(line)
        rec.requests.push(req)
        if (opts.crashOnRender) return void setTimeout(() => die(1), 1)
        if (opts.hang) return
        void writeFile(String(req.out), new Uint8Array(4096)).then(() =>
          push(opts.reject ? { id: req.id, ok: false, error: 'bad text' } : { id: req.id, ok: true, sr: 24000, ms: 3, seconds: 1.5 }))
      },
      lines,
      exited,
      kill: sig => {
        rec.killed.push(sig)
        if (!opts.slowExitMs) die(null)
        else if (opts.slowExitMs !== Infinity) (opts.timers ?? globalThis).setTimeout(() => die(null), opts.slowExitMs)
      },
      closeStdin: () => { if (!opts.slowExitMs) setTimeout(() => die(0), 1) },
    }
    return proc
  }
  return { spawn, procs, /** The most that were alive at once. */ get peak() { return peak } }
}

const req = (n = 0) => ({ text: 'hi', voice: 'af_heart', speed: 1, lang: 'en-us', out: join(tmpRoot, `o${n}.wav`) })

/** stop() a worker whose fake takes `ms` on `clock` to go away. */
async function stopped(w: KokoroWorker, clock: ReturnType<typeof fakeClock>, ms: number) {
  const stopping = w.stop()
  clock.advance(ms)
  await stopping
}

describe('KokoroWorker lifecycle', () => {
  test('lazy: nothing starts until the first render; one process serves many', async () => {
    const f = fakeSpawner()
    const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 60_000, log: () => {} })
    expect(w.starts).toBe(0)
    expect(w.running).toBe(false)
    expect(await w.render(req(1))).toEqual({ sr: 24000, ms: 3, seconds: 1.5 })
    await w.render(req(2))
    await w.render(req(3))
    expect(w.starts).toBe(1)
    expect(f.procs[0]!.requests).toHaveLength(3)
    await w.stop()
    expect(w.running).toBe(false)
  })

  test('exits after the idle timeout, and the next render starts a fresh one', async () => {
    const f = fakeSpawner()
    const clock = fakeClock()
    const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 40, log: () => {}, timers: clock })
    await w.render(req())
    clock.advance(39)
    expect(w.running).toBe(true)
    clock.advance(1)
    expect(w.running).toBe(false)
    expect(f.procs[0]!.alive).toBe(false)
    expect(f.procs[0]!.killed).toContain('SIGTERM')
    await w.render(req())
    expect(w.starts).toBe(2)
    await w.stop()
  })

  test('the idle clock restarts with every render', async () => {
    const f = fakeSpawner()
    const clock = fakeClock()
    const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 80, log: () => {}, timers: clock })
    for (let i = 0; i < 4; i++) { await w.render(req(i)); clock.advance(79) }
    expect(w.running).toBe(true)
    expect(w.starts).toBe(1)
    clock.advance(1) // 80 since the last one
    expect(w.running).toBe(false)
  })

  test('a crash mid-render is a KokoroWorkerError and the next render restarts', async () => {
    const f = fakeSpawner({ crashOnRender: true })
    const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 60_000, log: () => {} })
    expect(await w.render(req()).catch(e => e)).toBeInstanceOf(KokoroWorkerError)
    expect(w.running).toBe(false)
    expect(await w.render(req()).catch(e => e)).toBeInstanceOf(KokoroWorkerError)
    expect(w.starts).toBe(2)
  })

  test('a start that never reports ready times out and the process is killed', async () => {
    const f = fakeSpawner({ silent: true })
    const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 60_000, startTimeoutMs: 30, log: () => {} })
    const e = await w.render(req()).catch(e => e)
    expect(e).toBeInstanceOf(KokoroWorkerError)
    expect(e.message).toContain('did not start')
    expect(f.procs[0]!.alive).toBe(false)
    expect(w.running).toBe(false)
  })

  test('a wedged render times out and the worker is killed, not left holding RAM', async () => {
    const f = fakeSpawner({ hang: true })
    const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 60_000, renderTimeoutMs: 30, log: () => {} })
    const e = await w.render(req()).catch(e => e)
    expect(e.message).toContain('timed out')
    expect(f.procs[0]!.alive).toBe(false)
  })

  test('one rejected request does NOT kill the worker', async () => {
    const f = fakeSpawner({ reject: true })
    const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 60_000, log: () => {} })
    const e = await w.render(req()).catch(e => e)
    expect(e).not.toBeInstanceOf(KokoroWorkerError)
    expect(e.message).toContain('bad text')
    expect(w.running).toBe(true)
    await w.stop()
  })

  test('three worker failures in a row → cool-down: no further spawns until it passes', async () => {
    const f = fakeSpawner({ crashOnRender: true })
    let now = 1_000_000
    const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 60_000, coolDownMs: 60_000, now: () => now, log: () => {} })
    for (let i = 0; i < 3; i++) await w.render(req()).catch(() => {})
    expect(w.starts).toBe(3)
    expect((await w.render(req()).catch(e => e)).message).toContain('cooling down')
    expect(w.starts).toBe(3)
    now += 61_000
    await w.render(req()).catch(() => {})
    expect(w.starts).toBe(4)
  })

  test('killNow (the process-exit hook) SIGKILLs synchronously', async () => {
    const f = fakeSpawner()
    const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 60_000, log: () => {} })
    await w.render(req())
    w.killNow()
    expect(f.procs[0]!.killed).toEqual(['SIGKILL'])
    expect(w.running).toBe(false)
  })

  test('a REAL child process (bun, same protocol) is gone after stop()', async () => {
    const script = join(tmpRoot, 'fake-worker.ts')
    await writeFile(script, `
      const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n')
      out({ ready: true, pid: process.pid, load_ms: 1 })
      let buf = ''
      for await (const c of Bun.stdin.stream()) {
        buf += new TextDecoder().decode(c)
        let i
        while ((i = buf.indexOf('\\n')) >= 0) {
          const r = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1)
          await Bun.write(r.out, new Uint8Array(2048))
          out({ id: r.id, ok: true, sr: 24000, ms: 1, seconds: 1 })
        }
      }
    `)
    const w = new KokoroWorker([process.execPath, script], { spawn: bunWorkerSpawner, idleMs: 60_000, log: () => {} })
    expect((await w.render(req())).sr).toBe(24000)
    const pid = w.pid!
    expect(() => process.kill(pid, 0)).not.toThrow()
    await w.stop()
    expect(() => process.kill(pid, 0)).toThrow()
  })
})

// ---------------------------------------------------------------- inside the voice service

const ok = (): RunResult => ({ code: 0, stdout: '', stderr: '', timedOut: false })

async function voiceCfg(): Promise<VoiceConfig> {
  return {
    ffmpeg: '/bin/ffmpeg', whisper: '/bin/whisper-cli', model: '/m.bin', threads: 4, promptOverride: null,
    piper: '/bin/piper', piperVoices: join(tmpRoot, 'piper'), piperVoice: 'en_US-lessac-medium',
    kokoro: { python: '/py', model: '/k.onnx', voicesFile: await voicesBin(), voice: 'af_heart', idleMs: 60_000, worker: '/w.py' },
  }
}

function runner(cfg: VoiceConfig) {
  const calls: string[][] = []
  const run: Runner = async cmd => {
    calls.push(cmd)
    if (cmd[0] === cfg.piper) await writeFile(cmd[cmd.indexOf('-f') + 1]!, new Uint8Array(8000))
    if (cmd[0] === cfg.ffmpeg) await writeFile(cmd[cmd.length - 1]!, new Uint8Array(8000))
    return ok()
  }
  return { run, calls }
}

async function kokoroService(fake = fakeSpawner(), exists: (p: string) => boolean = () => true) {
  const cfg = await voiceCfg()
  const r = runner(cfg)
  const svc = createVoiceService(cfg, { run: r.run, exists, tmpRoot, log: () => {}, spawnWorker: fake.spawn })
  return { svc, cfg, fake, calls: r.calls }
}

describe('warming', () => {
  const worker = (f: ReturnType<typeof fakeSpawner>, o: { idleMs?: number; now?: () => number; startTimeoutMs?: number; timers?: Timers } = {}) =>
    new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 60_000, log: () => {}, ...o })
  test('it starts the worker; the render after it uses that one', async () => {
    const f = fakeSpawner()
    const w = worker(f)
    await w.warm()
    expect(w.running).toBe(true)
    await w.render(req())
    expect(w.starts).toBe(1)
    await w.stop()
  })
  test('a render that comes while it loads waits for the same worker', async () => {
    const f = fakeSpawner()
    const w = worker(f)
    const [, r] = await Promise.all([w.warm(), w.render(req())])
    expect(r.sr).toBe(24000)
    expect(w.starts).toBe(1)
    await w.stop()
  })
  test('not used: it goes away after the idle time like any other', async () => {
    const f = fakeSpawner()
    const clock = fakeClock()
    const w = worker(f, { idleMs: 30, timers: clock })
    await w.warm()
    expect(w.running).toBe(true)
    clock.advance(30)
    expect(w.running).toBe(false)
    expect(f.procs[0]!.killed).toContain('SIGTERM')
  })
  test('one that is there already is not started again, and its idle time starts over', async () => {
    const f = fakeSpawner()
    const clock = fakeClock()
    const w = worker(f, { idleMs: 80, timers: clock })
    await w.render(req())
    clock.advance(50)
    await w.warm()
    clock.advance(79)
    expect(w.running).toBe(true)
    expect(w.starts).toBe(1)
    clock.advance(1)
    expect(w.running).toBe(false)
  })
  test('one attempt a minute; a worker that will not start is stopped at once, and warm() does not throw', async () => {
    const f = fakeSpawner({ silent: true })
    let now = 1_000_000
    const w = worker(f, { startTimeoutMs: 10, now: () => now })
    await w.warm()
    expect(f.procs[0]!.alive).toBe(false)
    expect(w.running).toBe(false)
    now += 59_000
    await w.warm()
    expect(w.starts).toBe(1)
    now += 2_000
    await w.warm()
    expect(w.starts).toBe(2)
    await w.stop()
  })
  describe('never two workers', () => {
    test('after a failed render, while the old one is still going away: no warming, and the next render waits for it', async () => {
      const clock = fakeClock()
      const opts: FakeOpts = { hang: true, slowExitMs: 60, timers: clock }
      const f = fakeSpawner(opts)
      let sent!: () => void
      const asked = new Promise<void>(r => { sent = r })
      // The fake's worker, which says when a request has been sent to it.
      const spawn: WorkerSpawner = (cmd, log) => { const p = f.spawn(cmd, log); const real = p.send; p.send = l => { real(l); sent() }; return p }
      const w = new KokoroWorker(['py'], { spawn, idleMs: 60_000, log: () => {}, renderTimeoutMs: 20, timers: clock })
      const failing = w.render(req(1)).catch(e => e)
      await asked // the request is out: its timer is set
      clock.advance(20)
      await flush()
      expect(f.procs[0]!.killed).toContain('SIGTERM')
      expect(f.procs[0]!.alive).toBe(true)
      await w.warm()
      expect(f.procs.length).toBe(1)
      opts.hang = false
      const next = w.render(req(2))
      await flush()
      clock.advance(59) // it waits for the old one to be gone
      await flush()
      expect(f.procs.length).toBe(1)
      clock.advance(1)
      expect((await next).sr).toBe(24000)
      expect(await failing).toBeInstanceOf(KokoroWorkerError)
      expect(f.procs.length).toBe(2)
      expect(f.peak).toBe(1)
      await stopped(w, clock, 60)
    })
    test('warming after an idle stop that takes a while', async () => {
      const clock = fakeClock()
      const f = fakeSpawner({ slowExitMs: 60, timers: clock })
      const w = worker(f, { idleMs: 10, timers: clock })
      await w.render(req())
      clock.advance(10)
      expect(w.running).toBe(false)
      await w.warm()
      expect(f.procs.length).toBe(1)
      const r = w.render(req())
      await flush()
      expect(f.procs.length).toBe(1)
      clock.advance(60)
      await r
      expect(f.peak).toBe(1)
      await stopped(w, clock, 60)
      expect(f.procs.every(p => !p.alive)).toBe(true)
    })
    test('one that never goes: the render fails, it does not wait for ever', async () => {
      const f = fakeSpawner({ slowExitMs: Infinity })
      const clock = fakeClock()
      const w = new KokoroWorker(['py'], { spawn: f.spawn, idleMs: 60_000, log: () => {}, goneTimeoutMs: 30, timers: clock })
      await w.render(req())
      void w.stop()
      let err: unknown
      const failed = w.render(req()).catch(e => (err = e))
      // Each wait for it to go is 30ms: one before the render, one in the stop after it failed.
      for (let i = 0; i < 5 && !err; i++) { await flush(); clock.advance(30); await flush() }
      await failed
      expect(err).toBeInstanceOf(KokoroWorkerError)
      expect(f.procs.length).toBe(1)
    })
    test('two renders that wait for it start one', async () => {
      const clock = fakeClock()
      const f = fakeSpawner({ slowExitMs: 30, timers: clock })
      const w = worker(f, { timers: clock })
      await w.render(req())
      void w.stop()
      const both = Promise.all([w.render(req(1)), w.render(req(2))])
      await flush()
      clock.advance(30)
      await both
      expect(f.procs.length).toBe(2)
      expect(f.peak).toBe(1)
      await stopped(w, clock, 30)
    })
  })
  describe('unwarm', () => {
    test('a load that nobody waits for is stopped, and gone when it resolves', async () => {
      const clock = fakeClock()
      const f = fakeSpawner({ silent: true, slowExitMs: 20, timers: clock })
      const w = worker(f, { timers: clock })
      const warming = w.warm()
      expect(w.onlyWarming).toBe(true)
      const unwarmed = w.unwarm(1000)
      clock.advance(20)
      await unwarmed
      expect(f.procs[0]!.alive).toBe(false)
      await warming
      expect(w.onlyWarming).toBe(false)
    })
    test('but not for ever; and asked twice, the second waits as well', async () => {
      const clock = fakeClock()
      const f = fakeSpawner({ silent: true, slowExitMs: 150, timers: clock })
      const w = worker(f, { timers: clock })
      void w.warm()
      let first = false
      const once = w.unwarm(20).then(() => { first = true })
      clock.advance(19)
      await flush()
      expect(first).toBe(false)
      clock.advance(1) // 20: it stops waiting, while the worker is still going away
      await once
      expect(f.procs[0]!.alive).toBe(true)
      const twice = w.unwarm(1000)
      clock.advance(130) // 150: gone
      await twice
      expect(f.procs[0]!.alive).toBe(false)
    })
    test('not one a render waits for, not one that is there', async () => {
      const f = fakeSpawner()
      const w = worker(f)
      const both = Promise.all([w.warm(), w.render(req())])
      await w.unwarm(1000)
      await both
      await w.unwarm(1000)
      expect(w.running).toBe(true)
      expect(f.procs[0]!.killed).toEqual([])
      await w.stop()
    })
  })
  test('not while cooling down', async () => {
    const f = fakeSpawner({ crashOnRender: true })
    const w = worker(f)
    for (let i = 0; i < 3; i++) await w.render(req()).catch(() => {})
    await w.warm()
    expect(w.starts).toBe(3)
  })
  describe('in the service', () => {
    const make = async (o: FakeOpts = {}) => {
      const cfg = await voiceCfg()
      const fake = fakeSpawner(o)
      const whispers: ((heard: string) => void)[] = []
      const started = new Changes() // a whisper run started
      /** Kokoro workers that were alive when a whisper started. */
      const beside: number[] = []
      const run: Runner = cmd => {
        if (cmd[0] !== cfg.whisper) return Promise.resolve(ok())
        beside.push(fake.procs.filter(p => p.alive).length)
        return new Promise(res => { whispers.push(heard => res({ ...ok(), stdout: heard })); started.ping() })
      }
      const svc = createVoiceService(cfg, { run, exists: () => true, tmpRoot, log: () => {}, spawnWorker: fake.spawn })
      const clip = (opts = {}) => svc.transcribe(new Uint8Array(4096), 'audio/webm', opts)
      const until = async (n: number) => { await started.until(() => whispers.length >= n, `whisper run ${n}`); expect(whispers.length).toBe(n) }
      return { svc, fake, whispers, beside, clip, until }
    }
    test('somebody else is waiting to be transcribed: not yet', async () => {
      const s = await make()
      const a = s.clip(), b = s.clip()
      await s.until(1); s.whispers[0]!('One.'); await a
      await s.until(2)
      expect(s.fake.procs.length).toBe(0)
      s.whispers[1]!('Two.'); await b
      expect(s.fake.procs.length).toBe(1)
      await s.svc.close()
    })
    test('not for an early clip: the real one may be a second away', async () => {
      const s = await make()
      const a = s.clip({ early: true })
      await s.until(1); s.whispers[0]!('One.'); await a
      expect(s.fake.procs.length).toBe(0)
    })
    test('not when the answer will be in a Piper voice; for a Kokoro voice, yes', async () => {
      for (const [voice, n] of [['en_US-amy-medium', 0], ['kokoro:af_bella', 1], [null, 1]] as const) {
        const s = await make()
        const a = s.clip({ voice })
        await s.until(1); s.whispers[0]!('One.'); await a
        expect(s.fake.procs.length).toBe(n)
        await s.svc.close()
      }
    })
    test('a clip that comes while it loads: the load is stopped and gone before whisper starts; an early one is refused', async () => {
      const s = await make({ silent: true, slowExitMs: 40 })
      const a = s.clip()
      await s.until(1); s.whispers[0]!('One.'); await a
      expect(s.fake.procs.length).toBe(1)
      expect((await s.clip({ early: true }).catch(e => e)).status).toBe(429)
      const b = s.clip()
      await s.until(2); s.whispers[1]!('Two.')
      expect((await b).text).toBe('Two.')
      expect(s.beside).toEqual([0, 0])
      await s.svc.close()
    })
    test('a worker that is loaded stays: transcribing does not stop it', async () => {
      let loaded!: () => void
      const ready = new Promise<void>(r => { loaded = r })
      const s = await make({ onReady: () => loaded() })
      const a = s.clip()
      await s.until(1); s.whispers[0]!('One.'); await a
      await ready // warmed after the first clip, and loaded
      await flush()
      const b = s.clip()
      await s.until(2); s.whispers[1]!('Two.'); await b
      expect(s.fake.procs.length).toBe(1)
      expect(s.fake.procs[0]!.killed).toEqual([])
      await s.svc.close()
    })
  })
  test('the service warms it once somebody was heard, after whisper is done; not for silence, not for a Piper host', async () => {
    const make = async (heard: string, kokoro = true) => {
      const cfg = await voiceCfg()
      const fake = fakeSpawner()
      const order: string[] = []
      const run: Runner = async cmd => {
        if (cmd[0] !== cfg.whisper) return ok()
        order.push(`whisper ${fake.procs.length}`)
        return { ...ok(), stdout: heard }
      }
      const svc = createVoiceService(kokoro ? cfg : { ...cfg, kokoro: null }, { run, exists: () => true, tmpRoot, log: () => {}, spawnWorker: fake.spawn })
      await svc.transcribe(new Uint8Array(4096), 'audio/webm')
      return { svc, fake, order }
    }
    const a = await make('What is a comet?')
    expect(a.fake.procs.length).toBe(1)
    expect(a.order).toEqual(['whisper 0'])
    await a.svc.close()
    expect((await make('')).fake.procs.length).toBe(0)
    expect((await make('What is a comet?', false)).fake.procs.length).toBe(0)
  })
})

describe('Kokoro in the voice service', () => {
  test('availability: Kokoro voices first, af_heart is the default, Piper still listed', async () => {
    const { svc } = await kokoroService()
    const s = svc.availability().speak
    expect(s.ok).toBe(true)
    expect(s.voice).toBe('kokoro:af_heart')
    expect(s.voices.slice(0, 2)).toEqual(['kokoro:af_heart', 'kokoro:af_bella'])
    expect(s.engines.kokoro).toMatchObject({ ok: true, running: false, pid: null })
    expect(s.engines.piper.ok).toBe(true)
  })

  test('no voice asked for → Kokoro af_heart; the worker only starts then', async () => {
    const { svc, fake, calls } = await kokoroService()
    expect(fake.procs).toHaveLength(0)
    const r = await svc.render('hello there', { rate: 1.25, pitch: 1.4 })
    expect(r.engine).toBe('kokoro')
    expect(fake.procs[0]!.requests[0]).toMatchObject({ text: 'hello there', voice: 'af_heart', speed: 1.25, lang: 'en-us' })
    // Pitch through the shared ffmpeg pass at Kokoro's 24 kHz; no -3 dB trim.
    const af = calls.find(c => c.includes('-af'))!
    expect(af[af.indexOf('-af') + 1]).toBe('asetrate=33600,aresample=24000,atempo=0.7143,adelay=180:all=1')
    expect(calls.some(c => c[0] === '/bin/piper')).toBe(false)
    expect(await readdir(tmpRoot)).toEqual(['voices-v1.0.bin']) // temp dir cleaned
    await svc.close()
    expect(fake.procs[0]!.alive).toBe(false)
  })

  test('British voice → en-gb; an unlisted Kokoro voice is refused before the worker sees it', async () => {
    const { svc, fake } = await kokoroService()
    await svc.speak('hi', { voice: 'kokoro:bf_emma' })
    expect(fake.procs[0]!.requests[0]).toMatchObject({ voice: 'bf_emma', lang: 'en-gb' })
    for (const bad of ['kokoro:jf_alpha', 'kokoro:../x', 'kokoro:', 'af_heart']) {
      expect((await svc.speak('hi', { voice: bad }).catch(e => e)).status).toBe(400)
    }
    expect(fake.procs[0]!.requests).toHaveLength(1)
    await svc.close()
  })

  test('a Kokoro crash falls back to Piper (default voice), and says so', async () => {
    const { svc, calls } = await kokoroService(fakeSpawner({ crashOnRender: true }))
    const r = await svc.render('hello', { voice: 'kokoro:af_bella', rate: 2 })
    expect(r.engine).toBe('piper')
    expect(r.fallback).toContain('exited')
    const piper = calls.find(c => c[0] === '/bin/piper')!
    expect(piper[piper.indexOf('-m') + 1]).toBe('en_US-lessac-medium')
    expect(piper[piper.indexOf('--length-scale') + 1]).toBe('0.5000')
  })

  test("engine 'piper': the voice a fallback would have, without trying Kokoro; a Piper voice is used as given", async () => {
    const { svc, cfg, calls, fake } = await kokoroService()
    const r = await svc.render('the rest of it', { voice: 'kokoro:af_bella', rate: 2, engine: 'piper' })
    expect(r.engine).toBe('piper')
    expect(r.fallback).toBeUndefined()
    expect(fake.procs).toHaveLength(0)
    const piper = calls.find(c => c[0] === '/bin/piper')!
    expect(piper[piper.indexOf('-m') + 1]).toBe('en_US-lessac-medium')
    expect(piper[piper.indexOf('--length-scale') + 1]).toBe('0.5000')
    await mkdir(cfg.piperVoices, { recursive: true })
    await writeFile(join(cfg.piperVoices, 'en_US-amy-medium.onnx'), '')
    await writeFile(join(cfg.piperVoices, 'en_US-amy-medium.onnx.json'), '{}')
    await svc.render('hi', { voice: 'en_US-amy-medium', engine: 'piper' })
    expect(calls.filter(c => c[0] === '/bin/piper')[1]).toContain('en_US-amy-medium')
    const none = await kokoroService(fakeSpawner(), p => p !== '/bin/piper')
    expect((await none.svc.render('hi', { engine: 'piper' }).catch(e => e)).status).toBe(503)
    expect(none.fake.procs).toHaveLength(0)
  })

  test('a Piper voice still goes to Piper and never starts the worker', async () => {
    const { svc, cfg, fake } = await kokoroService()
    await mkdir(cfg.piperVoices, { recursive: true })
    await writeFile(join(cfg.piperVoices, 'en_US-amy-medium.onnx'), '')
    await writeFile(join(cfg.piperVoices, 'en_US-amy-medium.onnx.json'), '{}')
    expect(svc.availability().speak.voices).toContain('en_US-amy-medium')
    expect((await svc.render('hi', { voice: 'en_US-amy-medium' })).engine).toBe('piper')
    expect(fake.procs).toHaveLength(0)
  })

  test('Kokoro failing with no Piper installed → an error (the page then uses browser speech)', async () => {
    const { svc } = await kokoroService(fakeSpawner({ crashOnRender: true }), p => p !== '/bin/piper')
    expect(svc.availability().speak.voices.every(v => v.startsWith('kokoro:'))).toBe(true)
    expect((await svc.speak('hi').catch(e => e)).status).toBe(502)
  })

  test('no Kokoro installed → exactly the Piper-only behaviour', async () => {
    const { svc, fake } = await kokoroService(fakeSpawner(), p => p !== '/py')
    const s = svc.availability().speak
    expect(s.voice).toBe('en_US-lessac-medium')
    expect(s.voices.some(v => v.startsWith('kokoro:'))).toBe(false)
    expect((await svc.render('hi')).engine).toBe('piper')
    expect((await svc.speak('hi', { voice: 'kokoro:af_heart' }).catch(e => e)).status).toBe(400)
    expect(fake.procs).toHaveLength(0)
  })
})

describe('/api/voice/speak contract', () => {
  async function web(fake = fakeSpawner()) {
    const { svc } = await kokoroService(fake)
    return {
      svc,
      route: webRoute({ port: 0, botsDir: join(tmpRoot, 'bots'), seeyouraiHome: tmpRoot, hasSession: async () => false, voice: svc }),
    }
  }
  const speak = (body: unknown) => new Request('http://h/api/voice/speak', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })

  test('audio/wav as ever, plus x-voice-engine', async () => {
    const { route, svc } = await web()
    const res = (await route(speak({ text: 'hello', voice: 'kokoro:af_heart' })))!
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('audio/wav')
    expect(res.headers.get('x-voice-engine')).toBe('kokoro')
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThanOrEqual(1024)
    const a = (await (await route(new Request('http://h/api/voice')))!.json()) as { speak: { engines: { kokoro: { running: boolean } } } }
    expect(a.speak.engines.kokoro.running).toBe(true)
    await svc.close()
  })
  test("engine: 'piper' stays off Kokoro; any other value changes nothing", async () => {
    const { route, svc } = await web()
    const stay = (await route(speak({ text: 'hello', voice: 'kokoro:af_heart', engine: 'piper' })))!
    expect(stay.headers.get('x-voice-engine')).toBe('piper')
    expect(stay.headers.get('x-voice-fallback')).toBeNull()
    const other = (await route(speak({ text: 'hello', voice: 'kokoro:af_heart', engine: 'x' })))!
    expect(other.headers.get('x-voice-engine')).toBe('kokoro')
    await svc.close()
  })
  test('a fallback is visible in x-voice-fallback; an unknown voice is a 400 with the list', async () => {
    const { route } = await web(fakeSpawner({ crashOnRender: true }))
    const res = (await route(speak({ text: 'hello', voice: 'kokoro:af_heart' })))!
    expect(res.status).toBe(200)
    expect(res.headers.get('x-voice-engine')).toBe('piper')
    expect(res.headers.get('x-voice-fallback')).toContain('exited')
    const bad = (await route(speak({ text: 'hello', voice: 'kokoro:--help' })))!
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { voices: string[] }).voices).toContain('kokoro:af_bella')
  })
})

describe('per-bot voice in page.json', () => {
  test('a Kokoro voice the host lists is kept; one it does not is dropped', async () => {
    const { svc } = await kokoroService()
    const voices = svc.availability().speak.voices
    expect(voiceOf({ voice: { name: 'kokoro:af_bella', pitch: 1.2 } }, voices)).toEqual({ name: 'kokoro:af_bella', pitch: 1.2, rate: null })
    expect(voiceOf({ voice: { name: 'kokoro:jf_alpha' } }, voices).name).toBeNull()
  })
})
