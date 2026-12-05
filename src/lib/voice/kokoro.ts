// Kokoro text-to-speech for the /talk page: config, the voice allowlist, and the ONE resident
// python worker (src/lib/voice/kokoro-worker.py). Kokoro is installed by hand; without it the page
// uses Piper.
//
// MEMORY IS THE CONSTRAINT (~600 MB, beside whisper's ~2 GB per transcription). The worker:
//   * starts LAZILY, on the first Kokoro request;
//   * is ONE process, with every request serialized through it;
//   * is STOPPED after an idle spell (default 10 min);
//   * is killed on a timeout: voice.ts falls back to Piper, the page to browser speech;
//   * can't outlive the daemon: it exits on stdin EOF or reparenting, and the daemon SIGKILLs
//     it on exit. Spawned DIRECTLY, because killing only a wrapper can orphan the model;
//   * cools down after repeated failures: one failed attempt per 5 minutes, not per reply.

import { closeSync, existsSync, fstatSync, openSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { assets } from '../core/assets.ts'

// ---------------------------------------------------------------- config

export interface KokoroConfig {
  /** The kokoro venv's python (kokoro-onnx is not a harness dependency). */
  python: string
  /** The ONNX model. int8 (88 MB) is the default — half the RAM of fp32. */
  model: string
  /** voices-v1.0.bin — an npz (zip) of voice style vectors; also the allowlist's source. */
  voicesFile: string
  /** Default voice, bare id (e.g. "af_heart"). */
  voice: string
  /** Stop the worker after this long with nothing to say. */
  idleMs: number
  /** The worker script shipped next to this file. */
  worker: string
}

/** Voice ids are namespaced so one picker can mix engines: "kokoro:af_heart" vs "en_US-lessac-medium". */
export const KOKORO_PREFIX = 'kokoro:'
/** Featured voices, first in every list. */
const FEATURED_KOKORO = ['af_heart', 'af_bella']
const DEFAULT_KOKORO_IDLE_MINUTES = 10

/** null when Kokoro is switched off (SEEYOURAI_KOKORO=off|0|false). */
export function kokoroConfigFromEnv(env: Record<string, string | undefined> = process.env): KokoroConfig | null {
  if (/^(0|off|false|no)$/i.test(env.SEEYOURAI_KOKORO ?? '')) return null
  const root = join(homedir(), '.local/share/kokoro')
  const idleMin = Number(env.SEEYOURAI_KOKORO_IDLE_MINUTES)
  return {
    python: env.SEEYOURAI_KOKORO_PYTHON || join(root, 'venv/bin/python'),
    model: env.SEEYOURAI_KOKORO_MODEL || join(root, 'models/kokoro-v1.0.int8.onnx'),
    voicesFile: env.SEEYOURAI_KOKORO_VOICES || join(root, 'models/voices-v1.0.bin'),
    voice: (env.SEEYOURAI_KOKORO_VOICE || 'af_heart').replace(/^kokoro:/, ''),
    idleMs: (Number.isFinite(idleMin) && idleMin > 0 ? idleMin : DEFAULT_KOKORO_IDLE_MINUTES) * 60_000,
    // python runs it, so it must be a real file: in a binary, written out first (assets.ts).
    worker: env.SEEYOURAI_KOKORO_WORKER || assets().path('src/lib/voice/kokoro-worker.py'),
  }
}

// ---------------------------------------------------------------- voices

/** The voices for ENGLISH, American (a*) and British (b*). The others are for other
 *  languages. */
const ENGLISH_VOICE = /^[ab][fm]_[a-z]+$/

export function kokoroLang(id: string): 'en-us' | 'en-gb' {
  return id.startsWith('b') ? 'en-gb' : 'en-us'
}

/** Featured first, then American, then British, each alphabetical. */
function orderKokoroVoices(ids: string[]): string[] {
  const rank = (v: string) => {
    const f = FEATURED_KOKORO.indexOf(v)
    return f >= 0 ? f : v.startsWith('a') ? 10 : 20
  }
  return [...ids].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

/** Member names of a zip, from its central directory only, not the 28 MB of vectors. */
export function zipMemberNames(path: string): string[] {
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const tailLen = Math.min(size, 65_557) // EOCD (22) + max comment (65,535)
    const tail = Buffer.alloc(tailLen)
    readSync(fd, tail, 0, tailLen, size - tailLen)
    let eocd = -1
    for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
    if (eocd < 0) throw new Error('not a zip (no end-of-central-directory record)')
    const count = tail.readUInt16LE(eocd + 10)
    const cdSize = tail.readUInt32LE(eocd + 12)
    const cdOff = tail.readUInt32LE(eocd + 16)
    if (cdOff + cdSize > size || cdSize > 4 * 1024 * 1024) throw new Error('implausible central directory')
    const cd = Buffer.alloc(cdSize)
    readSync(fd, cd, 0, cdSize, cdOff)
    const names: string[] = []
    let p = 0
    for (let n = 0; n < count && p + 46 <= cdSize; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      names.push(cd.toString('utf8', p + 46, p + 46 + nameLen))
      p += 46 + nameLen + extraLen + commentLen
    }
    return names
  } finally {
    closeSync(fd)
  }
}

let voiceCache: { key: string; ids: string[] } | null = null

/** The voice ids the page may ask for: the ALLOWLIST. Cached per (path, size, mtime); [] when
 *  the file is missing or unreadable. */
export function kokoroVoiceIds(voicesFile: string): string[] {
  try {
    const fd = openSync(voicesFile, 'r')
    let key: string
    try {
      const st = fstatSync(fd)
      key = `${voicesFile}:${st.size}:${st.mtimeMs}`
    } finally {
      closeSync(fd)
    }
    if (voiceCache?.key === key) return voiceCache.ids
    const ids = orderKokoroVoices(
      zipMemberNames(voicesFile)
        .filter(n => n.endsWith('.npy'))
        .map(n => n.slice(0, -4))
        .filter(n => ENGLISH_VOICE.test(n)),
    )
    voiceCache = { key, ids }
    return ids
  } catch {
    return []
  }
}

export interface KokoroAvailability {
  ok: boolean
  missing: string[]
  /** Namespaced default ("kokoro:af_heart"). */
  voice: string
  /** Namespaced, featured first. */
  voices: string[]
}

export function kokoroAvailability(cfg: KokoroConfig | null | undefined, exists: (p: string) => boolean = existsSync): KokoroAvailability {
  if (!cfg) return { ok: false, missing: ['kokoro is switched off (SEEYOURAI_KOKORO)'], voice: '', voices: [] }
  const need = (p: string, what: string, env: string): string | null =>
    exists(p) ? null : `${what} not found at ${p} (set ${env})`
  const missing = [
    need(cfg.python, 'kokoro python', 'SEEYOURAI_KOKORO_PYTHON'),
    need(cfg.model, 'kokoro model', 'SEEYOURAI_KOKORO_MODEL'),
    need(cfg.voicesFile, 'kokoro voices', 'SEEYOURAI_KOKORO_VOICES'),
    need(cfg.worker, 'kokoro worker script', 'SEEYOURAI_KOKORO_WORKER'),
  ].filter((m): m is string => m !== null)
  const ids = missing.length ? [] : kokoroVoiceIds(cfg.voicesFile)
  if (!missing.length && !ids.length) missing.push(`no English voices readable in ${cfg.voicesFile}`)
  const def = ids.includes(cfg.voice) ? cfg.voice : ids[0] ?? cfg.voice
  return {
    ok: missing.length === 0,
    missing,
    voice: KOKORO_PREFIX + def,
    voices: ids.map(v => KOKORO_PREFIX + v),
  }
}

// ---------------------------------------------------------------- the worker process

/** The slice of a child process the worker needs; injectable so tests use a fake. */
export interface WorkerProc {
  pid: number
  /** Write one line (newline appended) to its stdin. */
  send(line: string): void
  /** Its stdout, line by line. */
  lines: AsyncIterable<string>
  exited: Promise<number | null>
  kill(signal: 'SIGTERM' | 'SIGKILL'): void
  closeStdin(): void
}
export type WorkerSpawner = (cmd: string[], log: (line: string) => void) => WorkerProc

async function* splitLines(stream: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const dec = new TextDecoder()
  let buf = ''
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      yield buf.slice(0, nl)
      buf = buf.slice(nl + 1)
    }
  }
  if (buf) yield buf
}

/** Real spawner: argv array, no shell, stderr forwarded to the daemon log (bounded). */
export const bunWorkerSpawner: WorkerSpawner = (cmd, log) => {
  const proc = Bun.spawn(cmd, { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  void (async () => {
    let n = 0
    for await (const l of splitLines(proc.stderr as ReadableStream<Uint8Array>)) {
      if (l.trim() && n++ < 200) log(`kokoro-worker: ${l.slice(0, 240)}`)
    }
  })().catch(() => {})
  return {
    pid: proc.pid,
    send: line => { proc.stdin.write(line + '\n'); proc.stdin.flush() },
    lines: splitLines(proc.stdout as ReadableStream<Uint8Array>),
    exited: proc.exited,
    kill: sig => { try { proc.kill(sig) } catch { /* already gone */ } },
    closeStdin: () => { try { proc.stdin.end() } catch { /* already closed */ } },
  }
}

export interface KokoroRequest { text: string; voice: string; speed: number; lang: string; out: string }
export interface KokoroReply { sr: number; ms: number; seconds: number }

/** The worker died, wedged, or would not start — as opposed to rejecting one request. */
export class KokoroWorkerError extends Error {}

export interface KokoroWorkerOpts {
  spawn?: WorkerSpawner
  idleMs: number
  startTimeoutMs?: number
  renderTimeoutMs?: number
  goneTimeoutMs?: number
  /** Consecutive worker failures before cooling down. */
  maxFailures?: number
  coolDownMs?: number
  log?: (line: string) => void
  now?: () => number
  /** Every timer it sets (idle, start, render, gone): a test passes a fake clock. */
  timers?: Timers
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
}
const realTimers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: t => clearTimeout(t as ReturnType<typeof setTimeout>) }

const KOKORO_START_TIMEOUT_MS = 30_000
// MAX_SPEAK_CHARS (2000) is ~2 min of speech; int8 renders ~8x realtime warm.
const KOKORO_RENDER_TIMEOUT_MS = 30_000

/** The least time between two attempts to warm a worker that is not running. */
const WARM_EVERY_MS = 60_000

/** A stopped worker is SIGKILLed after 2 s; nobody waits longer than this for one to go. */
const GONE_TIMEOUT_MS = 5000

interface Waiter { resolve: (r: KokoroReply) => void; reject: (e: Error) => void }

/** ONE resident worker, replaced when the old one has exited. Callers must serialize, but
 *  concurrent render() calls are safe: replies are matched by id. */
export class KokoroWorker {
  private proc: WorkerProc | null = null
  private ready: Promise<void> | null = null
  private waiters = new Map<number, Waiter>()
  private nextId = 1
  private idleTimer: unknown = null
  private failures = 0
  private coolUntil = 0
  private warmedAt = -Infinity
  /** warm() is loading the model. */
  private warming = false
  private renders = 0
  /** Settles when a worker that was told to stop is gone. */
  private dying: Promise<unknown> | null = null
  private readonly spawn: WorkerSpawner
  private readonly log: (line: string) => void
  private readonly now: () => number
  private readonly timers: Timers
  /** How many times a worker process was started (for tests and /api/voice). */
  starts = 0
  lastError: string | null = null
  private readonly exitHook = () => this.killNow()

  constructor(private readonly cmd: string[], private readonly opts: KokoroWorkerOpts) {
    this.spawn = opts.spawn ?? bunWorkerSpawner
    this.log = opts.log ?? (l => process.stderr.write(`voice: ${l}\n`))
    this.now = opts.now ?? Date.now
    this.timers = opts.timers ?? realTimers
  }

  get running(): boolean { return this.proc !== null }
  get pid(): number | null { return this.proc?.pid ?? null }
  get coolingDown(): boolean { return this.now() < this.coolUntil }

  async render(req: KokoroRequest): Promise<KokoroReply> {
    if (this.coolingDown) {
      throw new KokoroWorkerError(`kokoro is cooling down after repeated failures (${this.lastError ?? 'unknown'})`)
    }
    this.clearIdle()
    this.renders++
    try {
      await this.ensure()
      const reply = await this.request(req, this.opts.renderTimeoutMs ?? KOKORO_RENDER_TIMEOUT_MS)
      this.failures = 0
      return reply
    } catch (err) {
      if (err instanceof KokoroWorkerError) {
        this.lastError = err.message
        await this.stop('failed: ' + err.message)
        if (++this.failures >= (this.opts.maxFailures ?? 3)) {
          this.failures = 0
          this.coolUntil = this.now() + (this.opts.coolDownMs ?? 5 * 60_000)
          this.log(`kokoro: ${this.opts.maxFailures ?? 3} failures in a row — not retrying for ${Math.round((this.opts.coolDownMs ?? 300_000) / 60_000)} min`)
        }
      }
      throw err
    } finally {
      this.renders--
      this.armIdle()
    }
  }

  /** Load the model now. Never throws and never counts as a failure. At most once a minute, and
   *  not while cooling down, rendering, or while the last worker is going away. */
  async warm(): Promise<void> {
    if (this.warming || this.renders > 0 || this.dying) return
    if (this.proc) { this.armIdle(); return }
    if (this.coolingDown || this.now() - this.warmedAt < WARM_EVERY_MS) return
    this.warmedAt = this.now()
    this.warming = true
    const ready = this.ensure()
    const p = this.proc
    try {
      await ready
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      this.log(`kokoro: warming failed (${why})`)
      if (p && this.proc === p) await this.stop('warming failed: ' + why)
    } finally {
      this.warming = false
    }
    // (A render that came meanwhile arms it itself, when it is done.)
    if (this.renders === 0) this.armIdle()
  }

  /** The model is being loaded, and only because of warm(). */
  get onlyWarming(): boolean { return this.warming && this.renders === 0 }

  /** Give up a load nobody waits for. Resolves when its memory is free, or after `mostMs`. */
  async unwarm(mostMs: number): Promise<void> {
    if (this.onlyWarming) await this.stop('something else is needed first', mostMs)
  }

  /** Wait until a worker that was told to stop is gone, at most `ms`. Is it? */
  private async gone(ms = this.opts.goneTimeoutMs ?? GONE_TIMEOUT_MS): Promise<boolean> {
    if (!this.dying) return true
    let timer: unknown
    await Promise.race([this.dying, new Promise<void>(r => { timer = this.timers.setTimeout(r, ms) })])
    this.timers.clearTimeout(timer)
    return this.dying === null
  }

  private async ensure(): Promise<void> {
    if (this.dying) { // (no await without: the rest of it happens in the caller's turn)
      if (!(await this.gone())) throw new KokoroWorkerError('the last worker has not exited')
    }
    if (this.proc && this.ready) return this.ready
    const t0 = this.now()
    const p = this.spawn(this.cmd, this.log)
    this.proc = p
    this.starts++
    process.once('exit', this.exitHook)
    this.log(`kokoro: worker starting (pid ${p.pid})`)
    let settle!: { resolve: () => void; reject: (e: Error) => void }
    const ready = new Promise<void>((resolve, reject) => { settle = { resolve, reject } })
    ready.catch(() => {}) // observed by render(); never an unhandled rejection
    const startTimer = this.timers.setTimeout(
      () => settle.reject(new KokoroWorkerError(`worker did not start within ${(this.opts.startTimeoutMs ?? KOKORO_START_TIMEOUT_MS) / 1000}s`)),
      this.opts.startTimeoutMs ?? KOKORO_START_TIMEOUT_MS,
    )
    void (async () => {
      for await (const line of p.lines) {
        let msg: { ready?: boolean; load_ms?: number; id?: number; ok?: boolean; error?: string } & Partial<KokoroReply>
        try { msg = JSON.parse(line) } catch { this.log(`kokoro: ignoring non-protocol line ${JSON.stringify(line.slice(0, 120))}`); continue }
        if (msg.ready) {
          this.timers.clearTimeout(startTimer)
          this.log(`kokoro: worker ready in ${this.now() - t0}ms (model load ${msg.load_ms ?? '?'}ms)`)
          settle.resolve()
          continue
        }
        const w = typeof msg.id === 'number' ? this.waiters.get(msg.id) : undefined
        if (!w) continue
        this.waiters.delete(msg.id!)
        if (msg.ok) w.resolve({ sr: Number(msg.sr) || 24000, ms: Number(msg.ms) || 0, seconds: Number(msg.seconds) || 0 })
        else w.reject(new Error(`kokoro: ${msg.error ?? 'render failed'}`))
      }
    })().catch(() => {})
    void p.exited.then(code => {
      this.timers.clearTimeout(startTimer)
      const why = `worker exited (${code ?? 'signal'})`
      settle.reject(new KokoroWorkerError(why))
      if (this.proc === p) {
        this.proc = null
        this.ready = null
        this.clearIdle()
        process.off('exit', this.exitHook)
        this.log(`kokoro: ${why}`)
      }
      for (const [id, w] of this.waiters) { this.waiters.delete(id); w.reject(new KokoroWorkerError(why)) }
    })
    this.ready = ready
    return ready
  }

  private request(req: KokoroRequest, timeoutMs: number): Promise<KokoroReply> {
    const p = this.proc
    if (!p) return Promise.reject(new KokoroWorkerError('worker is not running'))
    const id = this.nextId++
    return new Promise<KokoroReply>((resolve, reject) => {
      const timer = this.timers.setTimeout(() => {
        this.waiters.delete(id)
        reject(new KokoroWorkerError(`render timed out after ${timeoutMs / 1000}s`))
      }, timeoutMs)
      this.waiters.set(id, {
        resolve: r => { this.timers.clearTimeout(timer); resolve(r) },
        reject: e => { this.timers.clearTimeout(timer); reject(e) },
      })
      try {
        p.send(JSON.stringify({ id, ...req }))
      } catch (err) {
        this.waiters.delete(id)
        this.timers.clearTimeout(timer)
        reject(new KokoroWorkerError(`could not write to worker: ${err instanceof Error ? err.message : String(err)}`))
      }
    })
  }

  private armIdle(): void {
    this.clearIdle()
    if (!this.proc) return
    this.idleTimer = this.timers.setTimeout(() => { void this.stop(`idle ${Math.round(this.opts.idleMs / 1000)}s`) }, this.opts.idleMs)
    ;(this.idleTimer as { unref?: () => void } | null)?.unref?.()
  }

  private clearIdle(): void {
    if (this.idleTimer) this.timers.clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  /** Stop the worker: EOF + SIGTERM, SIGKILL if it is still there after 2 s. Resolves when it is gone, or after `mostMs`. */
  async stop(reason = 'stopped', mostMs?: number): Promise<void> {
    const p = this.proc
    this.clearIdle()
    if (!p) { await this.gone(mostMs); return }
    this.proc = null
    this.ready = null
    process.off('exit', this.exitHook)
    this.log(`kokoro: stopping worker pid ${p.pid} (${reason})`)
    p.closeStdin()
    p.kill('SIGTERM')
    const hard = this.timers.setTimeout(() => p.kill('SIGKILL'), 2000)
    const gone = p.exited.finally(() => {
      this.timers.clearTimeout(hard)
      if (this.dying === gone) this.dying = null
    })
    this.dying = gone
    await this.gone(mostMs)
  }

  /** Synchronous last resort for process exit: no awaiting is possible there. */
  killNow(): void {
    const p = this.proc
    if (!p) return
    this.proc = null
    this.ready = null
    p.kill('SIGKILL')
  }
}
