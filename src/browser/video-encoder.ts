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
/**
 * A picture over this many pixels (a 2x view of a big pane, 4 times the pixels of 1x) is encoded with a cheaper
 * preset: veryfast costs about 4 times the CPU of the same preset on a 1x picture, ultrafast about 1.5 times, for
 * about 1.5 times the bytes. Measured with 1400 x 900 CSS panes at ratio 2 (see the PR).
 */
export const BIG_PICTURE_PIXELS = 2_500_000
export const BIG_PICTURE_PRESET = 'ultrafast'
export const BIG_PICTURE_CRF = 22

/** The encoder's own choice for a picture size, unless the caller fixed a value. */
export function settingsFor(size: EncodeSize, fixed: { crf?: number; preset?: string }): { crf: number; preset: string } {
  const big = size.width * size.height > BIG_PICTURE_PIXELS
  return {
    crf: fixed.crf ?? (big ? BIG_PICTURE_CRF : DEFAULT_CRF),
    preset: fixed.preset ?? (big ? BIG_PICTURE_PRESET : DEFAULT_PRESET),
  }
}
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

export type H264Encoder = 'libx264' | 'h264_videotoolbox'
/** Hardware encoder bitrate: about what libx264 at crf 16 spends on a page that moves. */
export const VT_BITRATE = '8M'

/** Encoders the ffmpeg binary lists, read once per binary. Empty when it cannot be run. */
const probed = new Map<string, ReadonlySet<string>>()
export function probeEncoders(
  ffmpeg: string,
  run: (cmd: string[]) => string = cmd => {
    try { return new TextDecoder().decode(Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'ignore' }).stdout) } catch { return '' }
  },
): ReadonlySet<string> {
  const hit = probed.get(ffmpeg)
  if (hit) return hit
  const names = new Set<string>()
  for (const line of run([ffmpeg, '-hide_banner', '-encoders']).split('\n')) {
    const m = /^\s*V\S*\s+(\S+)/.exec(line)
    if (m) names.add(m[1]!)
  }
  probed.set(ffmpeg, names)
  return names
}

/** VideoToolbox on a Mac when ffmpeg has it and it has not already failed here; libx264 everywhere else. */
export function chooseEncoder(o: { platform: string; available: ReadonlySet<string>; hardwareFailed: boolean }): H264Encoder {
  return o.platform === 'darwin' && o.available.has('h264_videotoolbox') && !o.hardwareFailed ? 'h264_videotoolbox' : 'libx264'
}

/** Set once VideoToolbox has failed to start, so this process does not try it again. */
let hardwareFailed = false

/** Whole even pixels: H.264 4:2:0 needs them. */
const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2)

export function ffmpegArgs(ffmpeg: string, o: { crf: number; profile: string; preset?: string; size: EncodeSize; encoder?: H264Encoder }): string[] {
  const hw = o.encoder === 'h264_videotoolbox'
  const codec = hw
    ? ['-c:v', 'h264_videotoolbox', '-realtime', '1', '-prio_speed', '1', '-profile:v', o.profile, '-b:v', VT_BITRATE, '-bf', '0', '-g', '120']
    : ['-c:v', 'libx264', '-preset', o.preset ?? DEFAULT_PRESET, '-tune', 'zerolatency', '-profile:v', o.profile,
      '-crf', String(o.crf), '-threads', '1', '-bf', '0', '-g', '120',
      '-x264-params', 'repeat-headers=1:slices=1:sliced-threads=0:rc-lookahead=0']
  return [
    ffmpeg, '-loglevel', 'error', '-nostdin',
    '-fflags', 'nobuffer', '-flags', 'low_delay', '-probesize', '32', '-analyzeduration', '0',
    '-threads', '1', '-framerate', '60', '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', '-',
    '-an', '-fps_mode', 'passthrough',
    // Every frame is made the stream's size: Chrome sometimes sends one at device pixels among the CSS-pixel ones.
    '-vf', `scale=${o.size.width}:${o.size.height}:flags=bicubic,format=yuv420p`,
    ...codec,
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
  /** Force an encoder (tests). Default: chosen from the platform and what ffmpeg lists. */
  encoder?: H264Encoder
  platform?: string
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
/** Tests: forget a recorded hardware failure and the probe cache. */
export function resetEncoderChoice() { hardwareFailed = false; probed.clear() }

export function createVideoEncoder(opts: VideoEncoderOpts) {
  const spawn = opts.spawn ?? defaultEncoderSpawn
  const now = opts.now ?? Date.now
  const schedule = opts.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const cancelSchedule = opts.cancelSchedule ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>))
  const profile = opts.profile ?? DEFAULT_PROFILE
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
  let encoder: H264Encoder | null = null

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
    encoder = opts.encoder ?? chooseEncoder({
      platform: opts.platform ?? process.platform,
      available: opts.spawn ? new Set() : probeEncoders(opts.ffmpeg),
      hardwareFailed,
    })
    const usedEncoder = encoder
    let produced = false
    const chosen = settingsFor(s, { crf: opts.crf, preset: opts.preset })
    const p = spawn(ffmpegArgs(opts.ffmpeg, { crf: chosen.crf, profile, preset: chosen.preset, size: s, encoder: usedEncoder }))
    proc = p
    live.add(handle)
    hookExit()
    const mine = ++generation
    void (async () => {
      try {
        for await (const chunk of p.stdout) {
          if (mine !== generation || stopped) return
          for (const unit of splitter.push(chunk)) {
            produced = true
            inflight = Math.max(0, inflight - 1)
            lastUnitAt = now()
            opts.onUnit(unit)
          }
        }
      } catch { /* the child went away */ }
      // ffmpeg ended without being asked to: the next frame starts a new one.
      if (mine === generation && !stopped) {
        if (usedEncoder === 'h264_videotoolbox' && !produced) {
          if (!hardwareFailed) opts.log?.('daemon: BROWSER VIDEO h264_videotoolbox did not start; using libx264')
          hardwareFailed = true
          if (opts.encoder === 'h264_videotoolbox') opts.encoder = 'libx264'
        }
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
     * A new screencast picture (JPEG). Dropped if ffmpeg is behind. `hint` is the picture's size in device pixels (the
     * size Chrome sends frames at), which is the size of the stream; without it the first picture's size is used, and a picture with a different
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
