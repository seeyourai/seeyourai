// One long-lived ffmpeg child that turns the screencast's JPEG frames into H.264 for the owner's live view.
//
// It exists only while someone is watching an agent's browser that is alive: the owner of this object
// (the live view hub) calls stop() on every way that ends, and a process 'exit' hook kills anything
// still running so no ffmpeg is ever left behind. ffmpeg also ends by itself when its stdin closes.
// The spawner and the clock are injected, so tests run with a fake child and no real sleeps.

import { existsSync } from 'node:fs'
import { jpegSize } from './controls.ts'
import { createAuSplitter, type AccessUnit } from './h264.ts'

/** What the encoder needs from a child process. A Bun subprocess satisfies this. */
export interface EncoderProc {
  pid?: number
  stdin: { write: (chunk: Uint8Array) => unknown; flush?: () => unknown; end?: () => unknown }
  stdout: AsyncIterable<Uint8Array>
  kill: (signal?: NodeJS.Signals) => void
}

export type EncoderSpawn = (cmd: string[]) => EncoderProc

export const defaultEncoderSpawn: EncoderSpawn = cmd => {
  const p = Bun.spawn(cmd, { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
  return {
    pid: p.pid,
    stdin: p.stdin,
    stdout: p.stdout as unknown as AsyncIterable<Uint8Array>,
    kill: sig => { try { p.kill(sig) } catch { /* already gone */ } },
  }
}

/** Where ffmpeg may live. PATH first, then the usual places (a daemon's PATH is short). */
export function findFfmpeg(which: (name: string) => string | null = n => Bun.which(n), exists: (p: string) => boolean = existsSync): string | null {
  const onPath = which('ffmpeg')
  if (onPath) return onPath
  for (const p of ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg']) {
    if (exists(p)) return p
  }
  return null
}

/** Encoder settings. Chosen by measurement (see docs/BROWSER.md): sharp small text, cheap on the CPU. */
export const DEFAULT_CRF = 16
export const DEFAULT_PROFILE = 'high'
export const DEFAULT_PRESET = 'veryfast'
/** Frames written to ffmpeg and not yet answered. Beyond this the newest frame is dropped, so latency stays bounded. */
export const MAX_INFLIGHT = 8
/**
 * The last frame is written again this long after it, and once more after that. ffmpeg's JPEG reader only knows a
 * frame has ended when the next one starts, and the H.264 splitter only knows a picture has ended when the next
 * start code shows up: two copies push the settled picture through both, and let it refine.
 */
export const ECHO_MS = 40
export const ECHOES = 2
/**
 * A new ffmpeg shows nothing until it has read a few frames (its input probing, its filter graph, then one frame of
 * reader lag). The first frame is written this many times so the first picture is out at once, not after the page moves.
 */
export const START_COPIES = 5
/** With the queue full and no output for this long, ffmpeg is taken to be stuck and is restarted. */
export const STUCK_MS = 2_000

export interface EncodeSize { width: number; height: number }

/** Whole even pixels: H.264 4:2:0 needs them. */
const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2)

export function ffmpegArgs(ffmpeg: string, o: { crf: number; profile: string; preset?: string; size: EncodeSize }): string[] {
  return [
    ffmpeg, '-loglevel', 'error', '-nostdin',
    '-fflags', 'nobuffer', '-flags', 'low_delay', '-probesize', '32', '-analyzeduration', '0',
    '-threads', '1', '-framerate', '60', '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', '-',
    '-an', '-fps_mode', 'passthrough',
    // Every frame is made the stream's size: Chrome sometimes sends one at device pixels among the CSS-pixel ones.
    '-vf', `scale=${o.size.width}:${o.size.height}:flags=bicubic,format=yuv420p`,
    '-c:v', 'libx264', '-preset', o.preset ?? DEFAULT_PRESET, '-tune', 'zerolatency', '-profile:v', o.profile,
    '-crf', String(o.crf), '-threads', '1', '-bf', '0', '-g', '120',
    '-x264-params', 'repeat-headers=1:slices=1:sliced-threads=0:rc-lookahead=0',
    '-flush_packets', '1', '-f', 'h264', 'pipe:1',
  ]
}

export interface VideoEncoderOpts {
  ffmpeg: string
  spawn?: EncoderSpawn
  now?: () => number
  schedule?: (fn: () => void, ms: number) => unknown
  cancelSchedule?: (t: unknown) => void
  /** A finished picture. */
  onUnit: (unit: AccessUnit) => void
  /** The stream was started over (a new picture size): a new key comes first. */
  onRestart?: () => void
  crf?: number
  profile?: string
  preset?: string
  echoMs?: number
  maxInflight?: number
  log?: (line: string) => void
}

export type VideoEncoder = ReturnType<typeof createVideoEncoder>

/** Every encoder that is running, so the process 'exit' hook can end them. */
const live = new Set<{ kill: () => void }>()
let hooked = false
function hookExit() {
  if (hooked) return
  hooked = true
  process.on('exit', () => { for (const e of [...live]) e.kill() })
}
/** Encoders still running (tests check none is left). */
export const liveEncoderCount = () => live.size

export function createVideoEncoder(opts: VideoEncoderOpts) {
  const spawn = opts.spawn ?? defaultEncoderSpawn
  const now = opts.now ?? Date.now
  const schedule = opts.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const cancelSchedule = opts.cancelSchedule ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>))
  const crf = opts.crf ?? DEFAULT_CRF
  const profile = opts.profile ?? DEFAULT_PROFILE
  const preset = opts.preset ?? DEFAULT_PRESET
  const echoMs = opts.echoMs ?? ECHO_MS
  const maxInflight = opts.maxInflight ?? MAX_INFLIGHT

  let proc: EncoderProc | null = null
  let splitter = createAuSplitter()
  let size: EncodeSize | null = null
  let inflight = 0
  let lastUnitAt = 0
  let lastJpeg: Uint8Array | null = null
  let echoTimer: unknown = null
  let stopped = false
  let dropped = 0
  let generation = 0

  const handle = { kill: () => killProc() }

  function killProc() {
    const p = proc
    proc = null
    generation++
    if (!p) return
    try { p.kill('SIGKILL') } catch { /* already gone */ }
    // Closing the input of a child that is already dying can fail (EPIPE), after the fact.
    try { (p.stdin.end?.() as Promise<unknown> | undefined)?.catch?.(() => {}) } catch { /* closing */ }
  }

  function cancelEcho() {
    if (echoTimer === null) return
    cancelSchedule(echoTimer)
    echoTimer = null
  }

  function start(s: EncodeSize) {
    size = s
    splitter = createAuSplitter()
    inflight = 0
    lastUnitAt = now()
    const p = spawn(ffmpegArgs(opts.ffmpeg, { crf, profile, preset, size: s }))
    proc = p
    live.add(handle)
    hookExit()
    const mine = ++generation
    void (async () => {
      try {
        for await (const chunk of p.stdout) {
          if (mine !== generation || stopped) return
          for (const unit of splitter.push(chunk)) {
            inflight = Math.max(0, inflight - 1)
            lastUnitAt = now()
            opts.onUnit(unit)
          }
        }
      } catch { /* the child went away */ }
      // ffmpeg ended without being asked to: the next frame starts a new one.
      if (mine === generation && !stopped) {
        opts.log?.('daemon: BROWSER VIDEO ffmpeg ended by itself; starting over on the next frame')
        proc = null
        size = null
        inflight = 0
      }
    })()
  }

  function write(jpeg: Uint8Array): boolean {
    if (!proc) return false
    if (inflight >= maxInflight) {
      if (now() - lastUnitAt > STUCK_MS) {
        opts.log?.('daemon: BROWSER VIDEO ffmpeg stopped answering; restarting it')
        killProc()
        size = null
        opts.onRestart?.()
      } else {
        dropped++
      }
      return false
    }
    try {
      proc.stdin.write(jpeg)
      proc.stdin.flush?.()
      inflight++
      return true
    } catch {
      return false
    }
  }

  return {
    /**
     * A new screencast picture (JPEG). Dropped if ffmpeg is behind. `hint` is the page's size in CSS pixels, which
     * is the size of the stream; without it the first picture's size is used, and a picture with a different
     * shape (the window was resized) starts a new stream.
     */
    push(jpeg: Uint8Array, hint?: EncodeSize | null) {
      if (stopped) return
      const own = jpegSize(jpeg)
      if (!own) return
      const target = hint && hint.width > 0 && hint.height > 0 ? { width: even(hint.width), height: even(hint.height) } : null
      if (proc && size) {
        const changed = target
          ? target.width !== size.width || target.height !== size.height
          : Math.abs(own.width / own.height - size.width / size.height) > 0.02 * (size.width / size.height)
        if (changed) {
          // A new picture shape needs a new stream.
          killProc()
          opts.onRestart?.()
        }
      }
      const fresh = !proc
      if (fresh) start(target ?? { width: even(own.width), height: even(own.height) })
      lastJpeg = jpeg
      if (fresh) {
        for (let i = 0; i < START_COPIES; i++) {
          try { proc?.stdin.write(jpeg); proc?.stdin.flush?.(); inflight++ } catch { break }
        }
      } else write(jpeg)
      // Copies of the newest frame follow it (see ECHOES).
      cancelEcho()
      const echo = (left: number) => {
        echoTimer = schedule(() => {
          echoTimer = null
          if (stopped || !lastJpeg) return
          write(lastJpeg)
          if (left > 1) echo(left - 1)
        }, echoMs)
      }
      echo(ECHOES)
    },
    /** Kill ffmpeg now (by pid) and stay stopped. Safe to call more than once. */
    stop() {
      if (stopped) return
      stopped = true
      cancelEcho()
      killProc()
      lastJpeg = null
      live.delete(handle)
    },
    get running(): boolean { return proc !== null && !stopped },
    get pid(): number | undefined { return proc?.pid },
    get stopped(): boolean { return stopped },
    get dropped(): number { return dropped },
  }
}
