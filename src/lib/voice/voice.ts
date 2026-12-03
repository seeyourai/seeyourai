// Local speech for the dashboard's /talk page: audio in -> text (whisper.cpp), and text ->
// audio (Kokoro, else Piper, else the page's browser speech).
//
// A person's voice goes to this host and nowhere else. The browser's Web Speech API
// uploads every utterance, so it is not used, not even as a fallback.
//
// Whisper runs are SERIALIZED (one at a time, a short queue, then 429) and have hard
// timeouts: a small host running several bots cannot afford several at once.

import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { readBodyUpTo } from '../core/read-body.ts'
import {
  KOKORO_PREFIX,
  KokoroWorker,
  kokoroAvailability,
  kokoroConfigFromEnv,
  kokoroLang,
  type KokoroAvailability,
  type KokoroConfig,
  type WorkerSpawner,
} from './kokoro.ts'

// ---------------------------------------------------------------- config

export interface VoiceConfig {
  ffmpeg: string
  whisper: string
  model: string
  /**
   * The ALTERNATE whisper model, for the bots that ask for it (SPEECH_MODEL=alt,
   * lib/voice/speech-model.ts); null = there isn't one.
   */
  altModel?: string | null
  /** whisper.cpp -t. 4 is fast enough on a recent laptop-class CPU. */
  threads: number
  /** Optional override of the whole initial prompt; otherwise one is built per bot. */
  promptOverride: string | null
  piper: string
  piperVoices: string
  piperVoice: string
  /** Kokoro TTS; null/absent = not used (behaves exactly as before it existed). */
  kokoro?: KokoroConfig | null
}

/** Where a program is looked for; injectable for tests. */
export interface ToolPlaces {
  platform?: NodeJS.Platform
  arch?: string
  home?: string
  exists?: (p: string) => boolean
  /** In place of the platform's own list. */
  dirs?: string[]
}

/** Where a program usually is. Not from PATH: launchd and systemd start the daemon with a short one. */
export function toolDirs(p: ToolPlaces = {}): string[] {
  const own = join(p.home ?? homedir(), '.local/bin')
  if ((p.platform ?? process.platform) === 'darwin') {
    const brew = ['/opt/homebrew/bin', '/usr/local/bin']
    return [...((p.arch ?? process.arch) === 'arm64' ? brew : brew.reverse()), own]
  }
  return [own, '/usr/local/bin', '/usr/bin', '/home/linuxbrew/.linuxbrew/bin']
}

/** A file that can be run. */
export function isProgram(p: string): boolean {
  try {
    accessSync(p, constants.X_OK)
    return statSync(p).isFile()
  } catch {
    return false
  }
}

/** The program, in its usual places and then on PATH; null = nowhere. */
export function findTool(bin: string, path: string | undefined, p: ToolPlaces = {}): string | null {
  const exists = p.exists ?? isProgram
  const onPath = (path ?? '').split(':').filter(d => isAbsolute(d))
  return [...(p.dirs ?? toolDirs(p)), ...onPath].map(d => join(d, bin)).find(exists) ?? null
}

export function voiceConfigFromEnv(env: Record<string, string | undefined> = process.env, places: ToolPlaces = {}): VoiceConfig {
  const home = places.home ?? homedir()
  // Found nowhere: where it would be.
  const usual = places.dirs?.[0] ?? ((places.platform ?? process.platform) === 'darwin' ? toolDirs(places)[0]! : '/usr/local/bin')
  const tool = (bin: string) => findTool(bin, env.PATH, places) ?? join(usual, bin)
  return {
    // Looked for at each use, so one installed while the daemon runs is found.
    get ffmpeg() { return env.SEEYOURAI_FFMPEG || tool('ffmpeg') },
    get whisper() { return env.SEEYOURAI_WHISPER || tool('whisper-cli') },
    model: env.SEEYOURAI_WHISPER_MODEL || join(home, '.local/share/whisper/ggml-small.en.bin'),
    altModel: env.SEEYOURAI_WHISPER_MODEL_ALT || null,
    threads: Math.max(1, Number(env.SEEYOURAI_WHISPER_THREADS) || 4),
    promptOverride: env.SEEYOURAI_VOICE_PROMPT || null,
    piper: env.SEEYOURAI_PIPER || join(home, '.local/share/piper/venv/bin/piper'),
    piperVoices: env.SEEYOURAI_PIPER_VOICES || join(home, '.local/share/piper/voices'),
    piperVoice: env.SEEYOURAI_PIPER_VOICE || 'en_US-lessac-medium',
    kokoro: kokoroConfigFromEnv(env),
  }
}

/** ~12 MB is minutes of opus — far more than anyone holds a button for. */
export const MAX_AUDIO_BYTES = 12 * 1024 * 1024
/** Below this there is no audio worth decoding (an empty webm header is ~200 B). */
const MIN_AUDIO_BYTES = 1024
/** Bounds piper render time; a spoken reply longer than this is not a spoken reply. */
export const MAX_SPEAK_CHARS = 2000
/** How many requests may WAIT behind the one running, before we say 429. */
export const MAX_QUEUE = 2
const UNWARM_MS = 3000

const FFMPEG_TIMEOUT_MS = 20_000
const WHISPER_TIMEOUT_MS = 90_000

/** The model one transcription uses: the alternate one when asked for, configured AND on
 *  disk, else the normal one, which is logged. */
export async function whisperModelFor(
  cfg: Pick<VoiceConfig, 'model' | 'altModel'>,
  alt: boolean,
  log: (m: string) => void = () => {},
  exists: (p: string) => Promise<boolean> = p => stat(p).then(() => true, () => false),
): Promise<string> {
  if (!alt || !cfg.altModel) return cfg.model
  if (await exists(cfg.altModel)) return cfg.altModel
  log(`alternate whisper model missing (${cfg.altModel}) — using ${cfg.model}`)
  return cfg.model
}
// A wedged piper must never eat the answer: the page falls back to browser TTS.
const PIPER_TIMEOUT_MS = 15_000

// PEAK, not mean: a long hold with one second of speech averages down toward silence.
// Digital silence peaks ~-91, a muted mic ~-70, quiet speech > -40.
const SILENCE_PEAK_DBFS = -55

// ---------------------------------------------------------------- errors

/** An error with the HTTP status the route should answer with. */
export class VoiceError extends Error {
  constructor(message: string, readonly status: number, readonly detail?: Record<string, unknown>) {
    super(message)
  }
}

// ---------------------------------------------------------------- subprocesses

export interface RunResult {
  code: number
  stdout: string
  stderr: string
  timedOut: boolean
}
export type Runner = (cmd: string[], opts: { timeoutMs: number; signal?: AbortSignal }) => Promise<RunResult>

/** argv-array spawn (no shell — transcripts and replies need no quoting) with a hard timeout. */
export const defaultRunner: Runner = async (cmd, { timeoutMs, signal }) => {
  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  } catch (err) {
    return { code: 127, stdout: '', stderr: err instanceof Error ? err.message : String(err), timedOut: false }
  }
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try { proc.kill('SIGKILL') } catch { /* already gone */ }
  }, timeoutMs)
  const abort = () => { try { proc.kill('SIGKILL') } catch { /* already gone */ } }
  signal?.addEventListener('abort', abort)
  if (signal?.aborted) abort()
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout as ReadableStream).text(),
      new Response(proc.stderr as ReadableStream).text(),
      proc.exited,
    ])
    return { code, stdout, stderr, timedOut }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

// ---------------------------------------------------------------- serialization

/** One job at a time, up to `maxQueue` waiting, the rest refused with a 429: by then the
 *  person has given up on the press. */
class Serializer {
  private tail: Promise<unknown> = Promise.resolve()
  private inFlight = 0 // running + waiting
  constructor(private readonly maxQueue: number, private readonly busyMessage: string) {}

  get pending(): number {
    return this.inFlight
  }

  run<T>(job: () => Promise<T>): Promise<T> {
    if (this.inFlight > this.maxQueue) {
      return Promise.reject(new VoiceError(this.busyMessage, 429))
    }
    this.inFlight++
    const next = this.tail.then(job, job)
    // The chain continues whether this job resolves or rejects.
    this.tail = next.catch(() => {}).finally(() => { this.inFlight-- })
    return next
  }
}

// ---------------------------------------------------------------- text helpers

/** One line, no control characters, bounded. A transcript is untrusted text. */
export function sanitizeTranscript(raw: string): string {
  return String(raw)
    .replace(/\[(BLANK_AUDIO|SILENCE|MUSIC|NOISE|INAUDIBLE)\]/gi, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2000)
}

// Whisper marks non-speech with tokens like these.
const NOISE = /^[\s.]*(\[(BLANK_AUDIO|SILENCE|MUSIC|NOISE|INAUDIBLE)\]|\(.*\)|\*.*\*)?[\s.]*$/i

// On silence whisper hallucinates a stock phrase ("you"). An utterance that is ONLY one of
// these is never a real request.
const HALLUCINATIONS = new Set([
  'you', 'so', 'okay', 'ok', 'uh', 'um', 'hmm', 'mm', 'bye', 'the',
  'thank you', 'thanks', 'thanks for watching', 'thank you for watching',
  'please subscribe', 'you know',
])
// Not above: "yeah" and "I don't know", ordinary answers. ("Okay." stays: whisper produces
// it from plain noise.) Below: answers the length floor would drop.
const SHORT_ANSWERS = new Set(['no', 'hi', 'me', 'us', 'go', 'up', 'on', 'a', 'b', 'c', 'd'])

/** True when a transcript carries nothing worth sending. */
export function isNothing(t: string): boolean {
  if (!t || NOISE.test(t)) return true
  const bare = t.toLowerCase().replace(/[^a-z ]+/g, '').replace(/\s+/g, ' ').trim()
  if (/\d/.test(t) || SHORT_ANSWERS.has(bare)) return false // "56." is an answer
  return bare.length < 3 || HALLUCINATIONS.has(bare)
}

const words = (s: string): string[] =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)

/**
 * True when a transcript is whisper reciting its prompt, which it does on a near-silent
 * clip. Either tell is enough: a 4-word run from the prompt, or (3+ words) nearly every word
 * is a prompt word. A bare bot name passes: too short to judge, and harmless.
 */
export function isPromptEcho(text: string, prompt: string): boolean {
  const t = words(text)
  const p = words(prompt)
  if (!t.length || !p.length) return false
  const grams = new Set<string>()
  for (let i = 0; i + 4 <= p.length; i++) grams.add(p.slice(i, i + 4).join(' '))
  for (let i = 0; i + 4 <= t.length; i++) if (grams.has(t.slice(i, i + 4).join(' '))) return true
  if (t.length < 3) return false
  const vocab = new Set(p)
  return t.filter(w => vocab.has(w)).length / t.length >= 0.9
}

/** Shortest clip worth transcribing. A tap, not an utterance, below this. */
export const MIN_SPEECH_MS = 400
// 16 kHz mono s16 = 32 bytes/ms, plus the 44-byte RIFF header ffmpeg writes.
const wavMs = (bytes: number): number => Math.max(0, bytes - 44) / 32

/** The initial prompt. It biases spelling toward bot names, which a general model is worst
 *  at. A hint, not a constraint. */
export function vocabPrompt(cfg: Pick<VoiceConfig, 'promptOverride'>, bot?: string | null, roster: string[] = []): string {
  if (cfg.promptOverride) return cfg.promptOverride
  const names = [...new Set([bot, ...roster].filter((n): n is string => !!n))].slice(0, 12)
  const who = bot ? `their AI assistant, ${bot}` : 'their AI assistant'
  const also = names.length ? ` Bot names that may come up: ${names.join(', ')}.` : ''
  return `Someone talking out loud to ${who}, running on See Your AI.${also}`
}

// ---------------------------------------------------------------- caller-supplied context

/** Whisper keeps the last ~224 tokens of a prompt (~4 characters each) and drops the front. */
export const MAX_CONTEXT_CHARS = 600

/**
 * Make untrusted context safe as the value of whisper's `--prompt`: one line, no
 * control/format/unpaired-surrogate characters, no bracket characters (whisper spells its
 * special tokens with them), at most MAX_CONTEXT_CHARS, cut from the FRONT. It starts with a
 * letter or digit, so it can never look like a flag.
 */
export function sanitizeContext(raw: string | null | undefined): string {
  let t = String(raw ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu, ' ')
    .replace(/[<>{}[\]|\\`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const cp = Array.from(t)
  if (cp.length > MAX_CONTEXT_CHARS) {
    const cut = cp.slice(-MAX_CONTEXT_CHARS).join('')
    const midWord = cp[cp.length - MAX_CONTEXT_CHARS - 1] !== ' '
    const sp = cut.indexOf(' ')
    t = midWord && sp >= 0 ? cut.slice(sp + 1) : cut
  }
  return t.replace(/^[^\p{L}\p{N}]+/u, '').trim()
}

/** 0..1 likeness of two transcripts by their letters and digits (1 − edit distance / longer length). */
export function transcriptLikeness(a: string, b: string): number {
  const x = words(a).join('')
  const y = words(b).join('')
  const longer = Math.max(x.length, y.length)
  if (!longer) return 1
  let row = Array.from({ length: y.length + 1 }, (_, j) => j)
  for (let i = 1; i <= x.length; i++) {
    const next = [i]
    for (let j = 1; j <= y.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1))
    }
    row = next
  }
  return 1 - row[y.length]! / longer
}

/** How alike the two listens must be for the context's wording to stand. On synthetic speech
 *  one clip heard both ways scores above this, and different phrases below. */
const CONTEXT_CONFIRM_LIKENESS = 0.4

/**
 * Pick between two listens to ONE clip: `without` any prompt, and `withContext`.
 *
 * isPromptEcho cannot help here: the context holds the very words the person may say, and
 * on noise it also breeds text that is no recital. So the unprompted listen decides WHETHER
 * anything was said, and the context only chooses the spelling: alike -> its wording, else
 * the unprompted one. The price: two whisper runs, and speech too faint to hear without the
 * hint is dropped.
 */
export function reconcileContext(withContext: string, without: string): string {
  if (isNothing(without)) return ''
  if (isNothing(withContext)) return without
  return transcriptLikeness(withContext, without) >= CONTEXT_CONFIRM_LIKENESS ? withContext : without
}

/** File extension ffmpeg should see for a MediaRecorder content type. */
export function audioExt(contentType: string | null | undefined): string {
  const c = String(contentType ?? '').toLowerCase()
  if (c.includes('mp4') || c.includes('aac') || c.includes('m4a')) return 'm4a'
  if (c.includes('ogg')) return 'ogg'
  if (c.includes('wav')) return 'wav'
  if (c.includes('mpeg') || c.includes('mp3')) return 'mp3'
  return 'webm'
}

// ---------------------------------------------------------------- availability

export interface VoiceAvailability {
  /** early = this host knows TranscribeOpts.early; one that does not would take it for an ordinary clip. */
  transcribe: { ok: boolean; missing: string[]; early: true }
  /** What the page picks from. voice = the default (Kokoro's, else Piper's); voices = Kokoro
   *  ids as "kokoro:<id>", then Piper names. ok = either engine works. */
  speak: {
    ok: boolean
    missing: string[]
    voice: string
    voices: string[]
    engines: {
      piper: { ok: boolean; missing: string[]; voice: string }
      kokoro: { ok: boolean; missing: string[]; voice: string; running?: boolean; pid?: number | null }
    }
  }
  maxBytes: number
}

const isKokoroVoice = (v: string): boolean => v.startsWith(KOKORO_PREFIX)

/** Piper voices in `dir`: both the model (`<name>.onnx`) and its config must be there. Also
 *  the allowlist, so a client can never steer piper at a path. */
export function installedVoices(dir: string): string[] {
  try {
    const files = new Set(readdirSync(dir))
    return [...files]
      .filter(f => f.endsWith('.onnx') && files.has(`${f}.json`))
      .map(f => f.slice(0, -'.onnx'.length))
      .sort()
  } catch {
    return []
  }
}

/** Speech pitch multiplier bounds: below 0.5 or above 2 nobody can follow it. */
const MIN_PITCH = 0.5
const MAX_PITCH = 2
export function clampPitch(p: unknown): number {
  const n = Number(p)
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.min(MAX_PITCH, Math.max(MIN_PITCH, Math.round(n * 100) / 100))
}

/** Speech speed multiplier bounds — the same range as pitch, for the same reason. */
const MIN_RATE = 0.5
const MAX_RATE = 2
export function clampRate(r: unknown): number {
  const n = Number(r)
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(n * 100) / 100))
}

/** Piper's `--length-scale` is the inverse of a speech rate. No flag at rate 1, so the
 *  voice's own default stands. */
export function lengthScaleArgs(rate: number): string[] {
  return rate === 1 ? [] : ['--length-scale', (1 / rate).toFixed(4)]
}

/** ffmpeg filter for pitch WITHOUT speed: asetrate raises both, aresample restores the
 *  rate, atempo undoes the speed-up. "" when pitch is 1. */
export function pitchFilter(pitch: number, sampleRate: number): string {
  if (pitch === 1) return ''
  return `asetrate=${Math.round(sampleRate * pitch)},aresample=${sampleRate},atempo=${(1 / pitch).toFixed(4)},`
}

function voiceSampleRate(dir: string, voice: string): number {
  try {
    const j = JSON.parse(readFileSync(join(dir, `${voice}.onnx.json`), 'utf8')) as { audio?: { sample_rate?: number } }
    const sr = Number(j.audio?.sample_rate)
    return Number.isFinite(sr) && sr > 0 ? sr : 22050
  } catch {
    return 22050
  }
}

export function voiceAvailability(cfg: VoiceConfig, exists: (p: string) => boolean = existsSync): VoiceAvailability {
  const program = exists === existsSync ? isProgram : exists
  const need = (p: string, what: string, env: string, there = exists): string | null =>
    there(p) ? null : `${what} not found at ${p} (set ${env})`
  const tMissing = [
    need(cfg.ffmpeg, 'ffmpeg', 'SEEYOURAI_FFMPEG', program),
    need(cfg.whisper, 'whisper-cli', 'SEEYOURAI_WHISPER', program),
    need(cfg.model, 'whisper model', 'SEEYOURAI_WHISPER_MODEL'),
  ].filter((m): m is string => m !== null)
  const sMissing = [
    need(cfg.piper, 'piper', 'SEEYOURAI_PIPER'),
    need(join(cfg.piperVoices, `${cfg.piperVoice}.onnx`), `piper voice ${cfg.piperVoice}`, 'SEEYOURAI_PIPER_VOICES / SEEYOURAI_PIPER_VOICE'),
  ].filter((m): m is string => m !== null)
  const piperOk = sMissing.length === 0
  // No kokoro config at all = a host (or a test) that predates Kokoro: report
  // it as absent without listing anything to install.
  const k: KokoroAvailability = cfg.kokoro
    ? kokoroAvailability(cfg.kokoro, exists)
    : { ok: false, missing: [], voice: '', voices: [] }
  const piperVoices = piperOk ? installedVoices(cfg.piperVoices) : []
  return {
    transcribe: { ok: tMissing.length === 0, missing: tMissing, early: true },
    // Piper's lead-in/volume pass uses ffmpeg too, but degrades without it, so
    // ffmpeg is not a hard requirement for speech.
    speak: {
      ok: piperOk || k.ok,
      // What is missing only matters when NOTHING can speak; then it is Piper's
      // list (the long-standing engine) plus Kokoro's.
      missing: piperOk || k.ok ? [] : [...sMissing, ...k.missing],
      voice: k.ok ? k.voice : cfg.piperVoice,
      voices: [...k.voices, ...piperVoices],
      engines: {
        piper: { ok: piperOk, missing: sMissing, voice: cfg.piperVoice },
        kokoro: { ok: k.ok, missing: k.missing, voice: k.voice },
      },
    },
    maxBytes: MAX_AUDIO_BYTES,
  }
}

// ---------------------------------------------------------------- the service

export interface TranscribeResult {
  text: string
  /** True when nothing worth sending was heard (silence gate or a hallucination). */
  empty: boolean
  reason?: 'silence' | 'nothing-heard' | 'too-short'
  peakDb?: number
  ms: number
}

export interface VoiceDeps {
  run?: Runner
  exists?: (p: string) => boolean
  /** Parent for the per-request private temp dirs. Defaults to the OS temp dir. */
  tmpRoot?: string
  log?: (line: string) => void
  /** How the Kokoro worker process is started; tests pass a fake. */
  spawnWorker?: WorkerSpawner
  /** Kokoro worker timeouts (tests shorten them). */
  kokoroTimeouts?: { startMs?: number; renderMs?: number }
}

/** What speech came out, and from where. */
export interface SpeakResult {
  wav: Uint8Array
  engine: 'kokoro' | 'piper'
  /** Set when Kokoro was asked for and Piper answered instead: why. */
  fallback?: string
}

export interface TranscribeOpts {
  /** Use the host's alternate whisper model (when it has one). */
  altModel?: boolean
  /**
   * Where whisper's prompt comes from.
   *   host (default)  vocabPrompt(): the bot's name and the host's roster
   *   caller          only `context` below. No bot name, roster or SEEYOURAI_VOICE_PROMPT.
   */
  vocab?: 'host' | 'caller'
  /** vocab 'host': the bot being talked to, and the names that may come up. */
  bot?: string | null
  roster?: string[]
  /** vocab 'caller': UNTRUSTED text the speech may refer to. Never logged. */
  context?: string | null
  /**
   * The clip so far, at a pause that may not be the end. 429 at once when the engine is
   * busy or loading, and 429 as soon as a real clip comes. On any error, send the finished
   * clip the ordinary way.
   */
  early?: boolean
  /** early: the caller lost interest (they went on talking). */
  signal?: AbortSignal
  /** The voice the answer will be spoken in, if known (default: the host's). */
  voice?: string | null
}

export interface VoiceService {
  config: VoiceConfig
  availability(): VoiceAvailability
  transcribe(audio: Uint8Array, contentType: string | null, opts?: TranscribeOpts): Promise<TranscribeResult>
  /** WAV bytes of `text` (Kokoro or Piper). Throws VoiceError when unavailable or failed. */
  speak(text: string, opts?: SpeakOpts): Promise<Uint8Array>
  /** speak(), plus which engine answered — the route reports it in headers. */
  render(text: string, opts?: SpeakOpts): Promise<SpeakResult>
  /** Requests currently running or waiting for whisper. */
  readonly pending: number
  /** Stop the Kokoro worker (daemon shutdown). Safe to call repeatedly. */
  close(): Promise<void>
}

export interface SpeakOpts {
  voice?: string | null
  pitch?: number
  rate?: number
  /** 'piper': do not try Kokoro. For the rest of a reply that fell back once: the voice
   *  must not switch again. */
  engine?: 'piper'
}

export function createVoiceService(cfg: VoiceConfig = voiceConfigFromEnv(), deps: VoiceDeps = {}): VoiceService {
  const run = deps.run ?? defaultRunner
  const exists = deps.exists ?? existsSync
  const tmpRoot = deps.tmpRoot ?? tmpdir()
  const log = deps.log ?? ((l: string) => process.stderr.write(`voice: ${l}\n`))
  const whisperQueue = new Serializer(MAX_QUEUE, 'transcriber is busy — try again in a moment')
  const piperQueue = new Serializer(MAX_QUEUE, 'speech is busy — try again in a moment')
  // ONE kokoro worker per service (= per daemon), and one render at a time through it.
  const kokoroQueue = new Serializer(MAX_QUEUE, 'kokoro is busy')
  const kcfg = cfg.kokoro ?? null
  const kokoro = kcfg
    ? new KokoroWorker(
      // -I: isolated (no cwd / user site / PYTHON* env on the import path); -u: unbuffered.
      [kcfg.python, '-I', '-u', kcfg.worker, '--model', kcfg.model, '--voices', kcfg.voicesFile,
        // The worker's own backstop: half again the daemon's idle timer.
        '--idle-exit', String(Math.round((kcfg.idleMs * 1.5) / 1000))],
      {
        spawn: deps.spawnWorker,
        idleMs: kcfg.idleMs,
        startTimeoutMs: deps.kokoroTimeouts?.startMs,
        renderTimeoutMs: deps.kokoroTimeouts?.renderMs,
        log,
      },
    )
    : null

  // A mkdtemp dir (0700) per request, removed in `finally`, so a crash cannot leave
  // someone's voice in /tmp.
  async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpRoot, 'sya-voice-'))
    try {
      return await fn(dir)
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }

  function failed(what: string, r: RunResult, opts: { quiet?: boolean } = {}): VoiceError {
    const why = r.timedOut ? 'timed out' : `exited ${r.code}`
    // quiet: the arguments included caller context, which stderr might repeat.
    log(opts.quiet ? `${what} ${why}` : `${what} ${why}: ${r.stderr.trim().slice(0, 300)}`)
    return new VoiceError(`${what} ${why}`, r.timedOut ? 504 : 500)
  }

  async function peakDb(wav: string): Promise<number | null> {
    const r = await run([cfg.ffmpeg, '-hide_banner', '-nostats', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-'], {
      timeoutMs: FFMPEG_TIMEOUT_MS,
    })
    const m = /max_volume:\s*(-?[\d.]+) dB/.exec(r.stderr || '')
    return m ? Number(m[1]) : null // detection failed → let whisper decide
  }

  const availability = (): VoiceAvailability => {
    const a = voiceAvailability(cfg, exists)
    if (kokoro) Object.assign(a.speak.engines.kokoro, { running: kokoro.running, pid: kokoro.pid })
    return a
  }

  /**
   * One ffmpeg pass after either engine: adelay (a device waking its audio path swallows the
   * first phoneme), an optional volume trim, and the pitch. A failure serves the raw render.
   */
  async function finish(dir: string, raw: string, pitch: number, sampleRate: number, volume: string): Promise<Uint8Array> {
    const out = join(dir, 'out.wav')
    if (exists(cfg.ffmpeg)) {
      const af = `${pitchFilter(pitch, sampleRate)}adelay=180:all=1${volume ? `,volume=${volume}` : ''}`
      const f = await run([cfg.ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-af', af, out], {
        timeoutMs: PIPER_TIMEOUT_MS,
      })
      if (f.code === 0 && !f.timedOut) {
        const bytes = await readFile(out).catch(() => null)
        if (bytes && bytes.byteLength >= 1024) return new Uint8Array(bytes)
      }
      log('lead-in padding failed; serving the unpadded render')
    }
    return new Uint8Array(await readFile(raw))
  }

  function piperSpeak(say: string, voice: string, pitch: number, rate: number): Promise<Uint8Array> {
    return piperQueue.run(() =>
      withTempDir(async dir => {
        const raw = join(dir, 'raw.wav')
        // `--` keeps a reply that starts with '-' as text, not a flag.
        const p = await run([cfg.piper, '-m', voice, '--data-dir', cfg.piperVoices, '-f', raw, ...lengthScaleArgs(rate), '--', say], {
          timeoutMs: PIPER_TIMEOUT_MS,
        })
        if (p.code !== 0 || p.timedOut) throw failed('piper', p)
        const size = await stat(raw).then(s => s.size).catch(() => 0)
        if (size < 1024) throw new VoiceError(`piper produced a suspiciously small wav (${size}B)`, 500)
        // Piper normalizes to 0 dBFS, which clips on small speakers: -3 dB.
        return finish(dir, raw, pitch, voiceSampleRate(cfg.piperVoices, voice), '-3dB')
      }),
    )
  }

  function kokoroSpeak(say: string, id: string, pitch: number, rate: number): Promise<Uint8Array> {
    return kokoroQueue.run(() =>
      withTempDir(async dir => {
        const raw = join(dir, 'raw.wav')
        const t0 = Date.now()
        // The text travels as JSON over a pipe, never argv; the voice is already
        // allowlisted; the output path is ours. Kokoro's speed IS a rate.
        const r = await kokoro!.render({ text: say, voice: id, speed: rate, lang: kokoroLang(id), out: raw })
        const size = await stat(raw).then(s => s.size).catch(() => 0)
        if (size < 1024) throw new VoiceError(`kokoro produced a suspiciously small wav (${size}B)`, 500)
        log(`kokoro: ${id} ${r.seconds}s of speech in ${r.ms}ms render, ${Date.now() - t0}ms total`)
        // Kokoro peaks well below full scale, so no trim.
        return finish(dir, raw, pitch, r.sr, '')
      }),
    )
  }

  async function render(text: string, opts: SpeakOpts = {}): Promise<SpeakResult> {
    const say = String(text ?? '').trim().slice(0, MAX_SPEAK_CHARS)
    if (!say) throw new VoiceError('text required', 400)
    const avail = voiceAvailability(cfg, exists)
    if (!avail.speak.ok) throw new VoiceError('local speech is not set up on this host', 503, { missing: avail.speak.missing })
    if (opts.voice && !avail.speak.voices.includes(opts.voice)) {
      throw new VoiceError(`unknown voice '${opts.voice}'`, 400, { voices: avail.speak.voices })
    }
    const voice = opts.voice || avail.speak.voice
    const pitch = clampPitch(opts.pitch ?? 1)
    const rate = clampRate(opts.rate ?? 1)
    if (!isKokoroVoice(voice)) return { wav: await piperSpeak(say, voice, pitch, rate), engine: 'piper' }
    if (opts.engine === 'piper') {
      if (!avail.speak.engines.piper.ok) throw new VoiceError('piper is not set up on this host', 503, { missing: avail.speak.engines.piper.missing })
      return { wav: await piperSpeak(say, cfg.piperVoice, pitch, rate), engine: 'piper' }
    }
    let why: string
    try {
      return { wav: await kokoroSpeak(say, voice.slice(KOKORO_PREFIX.length), pitch, rate), engine: 'kokoro' }
    } catch (err) {
      why = err instanceof Error ? err.message : String(err)
    }
    // Any Kokoro failure is Piper's turn — a voice that sounds different beats silence.
    if (!avail.speak.engines.piper.ok) {
      log(`kokoro failed (${why}) and piper is not set up`)
      throw new VoiceError(`kokoro failed: ${why}`, 502)
    }
    log(`kokoro failed (${why}); falling back to piper ${cfg.piperVoice}`)
    return { wav: await piperSpeak(say, cfg.piperVoice, pitch, rate), engine: 'piper', fallback: why }
  }

  /** The early clip being transcribed, if any, and when it has let go of whisper. */
  let early: { ac: AbortController; done: Promise<unknown> } | null = null
  const givenUp = () => new VoiceError('given up for a finished clip', 429)

  /** One clip, start to finish. The caller sees to it that it is the only one. */
  function listenTo(audio: Uint8Array, contentType: string | null, opts: TranscribeOpts, signal?: AbortSignal): Promise<TranscribeResult> {
    const ext = audioExt(contentType)
    const step: Runner = async (cmd, o) => {
      if (signal?.aborted) throw givenUp()
      const r = await run(cmd, { ...o, signal })
      if (signal?.aborted) throw givenUp()
      return r
    }
    return withTempDir(async dir => {
      const t0 = Date.now()
      const inFile = join(dir, `in.${ext}`)
      // NOT in.wav: a client uploading wav would hand ffmpeg the same path
      // in and out, which it refuses.
      const wav = join(dir, 'audio.16k.wav')
      await writeFile(inFile, audio, { mode: 0o600 })
      // whisper wants 16 kHz mono signed-16 PCM; ffmpeg only converts.
      const conv = await step(
        [cfg.ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', inFile, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav],
        { timeoutMs: FFMPEG_TIMEOUT_MS },
      )
      if (conv.code !== 0 || conv.timedOut) {
        const e = failed('ffmpeg', conv)
        // An undecodable upload is the client's problem, not the host's.
        throw conv.timedOut ? e : new VoiceError('could not decode that audio', 400)
      }
      const durMs = wavMs(await stat(wav).then(s => s.size).catch(() => Infinity))
      if (durMs < MIN_SPEECH_MS) {
        log(`too short: ${Math.round(durMs)}ms`)
        return { text: '', empty: true, reason: 'too-short', ms: Date.now() - t0 }
      }
      const peak = await peakDb(wav)
      if (peak !== null && peak < SILENCE_PEAK_DBFS) {
        log(`silence gate: peak ${peak} dBFS`)
        return { text: '', empty: true, reason: 'silence', peakDb: peak, ms: Date.now() - t0 }
      }
      const context = opts.vocab === 'caller' ? sanitizeContext(opts.context) : ''
      const hostPrompt = opts.vocab === 'caller' ? '' : vocabPrompt(cfg, opts.bot, opts.roster)
      const model = await whisperModelFor(cfg, opts.altModel === true, log)
      const listen = async (prompt: string): Promise<string> => {
        // -sns: suppress non-speech tokens, one less way to fill silence.
        const w = await step(
          [cfg.whisper, '-m', model, '-f', wav, '-l', 'en', '-nt', '-np', '-sns', '-t', String(cfg.threads),
            ...(prompt ? ['--prompt', prompt] : [])],
          { timeoutMs: WHISPER_TIMEOUT_MS },
        )
        if (w.code !== 0 || w.timedOut) throw failed('whisper', w, { quiet: !!context })
        return sanitizeTranscript(w.stdout)
      }
      let text = await listen(hostPrompt)
      let how = ''
      if (context && !isNothing(text)) {
        // Heard something unprompted, so there is speech to spell better. See reconcileContext.
        const picked = reconcileContext(await listen(context), text)
        how = picked === text ? ', context changed nothing' : ', context wording used'
        text = picked
      }
      const ms = Date.now() - t0
      log(`transcribed in ${ms}ms (peak ${peak ?? '?'} dBFS, ${text.length} chars${how})`)
      if (isNothing(text)) return { text: '', empty: true, reason: 'nothing-heard', peakDb: peak ?? undefined, ms }
      if (hostPrompt && isPromptEcho(text, hostPrompt)) {
        log(`dropped a prompt echo: ${JSON.stringify(text.slice(0, 80))}`)
        return { text: '', empty: true, reason: 'nothing-heard', peakDb: peak ?? undefined, ms }
      }
      // An answer comes, probably spoken, and this clip's whisper has exited. Only when it was
      // the one in the queue, and not an early clip, whose real one may be a second away.
      const voice = opts.voice || voiceAvailability(cfg, exists).speak.voice
      if (kokoro && whisperQueue.pending === 1 && isKokoroVoice(voice)) void kokoro.warm()
      return { text, empty: false, peakDb: peak ?? undefined, ms }
    })
  }

  return {
    config: cfg,
    availability,
    get pending() {
      return whisperQueue.pending
    },
    close: async () => { await kokoro?.stop('daemon shutting down') },
    render,
    speak: async (text, opts) => (await render(text, opts)).wav,

    async transcribe(audio, contentType, opts = {}) {
      if (audio.byteLength > MAX_AUDIO_BYTES) {
        throw new VoiceError(`audio is ${Math.round(audio.byteLength / 1e6)}MB; the limit is ${MAX_AUDIO_BYTES / 1e6}MB`, 413)
      }
      if (audio.byteLength < MIN_AUDIO_BYTES) throw new VoiceError('no audio (the recording was empty)', 400)
      const avail = voiceAvailability(cfg, exists)
      if (!avail.transcribe.ok) {
        throw new VoiceError('local transcription is not set up on this host', 503, { missing: avail.transcribe.missing })
      }
      if (opts.early) {
        if (whisperQueue.pending > 0 || early || kokoro?.onlyWarming) throw new VoiceError('transcriber is busy', 429)
        const ac = new AbortController()
        const abort = () => ac.abort()
        opts.signal?.addEventListener('abort', abort)
        if (opts.signal?.aborted) abort()
        const job = listenTo(audio, contentType, opts, ac.signal)
        const mine = { ac, done: job.catch(() => {}) }
        early = mine
        try {
          return await job
        } finally {
          if (early === mine) early = null
          opts.signal?.removeEventListener('abort', abort)
        }
      }
      // One whisper at a time: it has to be gone before this one starts.
      const before = early
      before?.ac.abort()
      return whisperQueue.run(async () => {
        await before?.done
        // The kokoro worker is killed after 2 s if it must be; a person does not wait longer.
        await kokoro?.unwarm(UNWARM_MS)
        return listenTo(audio, contentType, opts)
      })
    },
  }
}

/** readBodyUpTo (read-body.ts) for the voice routes: a refusal is a 413 VoiceError. */
export const readCappedBody = (req: Request, max: number): Promise<Uint8Array> =>
  readBodyUpTo(req, max, declared =>
    declared !== null
      ? new VoiceError(`audio is ${Math.round(declared / 1e6)}MB; the limit is ${max / 1e6}MB`, 413)
      : new VoiceError(`audio exceeds the ${max / 1e6}MB limit`, 413))
