// A TYPED CLIENT for the app talk API (docs/app-talk-api.md), for an app's own SERVER. The API
// listens on loopback only and refuses a browser (an Origin header), so a page never calls it:
// the page calls the app's server, and the app's server calls this.
//
// fetch and node:crypto only: it runs on Node 18+ and Bun with no dependency (server-side only). It knows nothing about what an app
// is for (no users, rules or framing: those are the app's). The token is given, or a function
// that reads it on every call, so rotating it needs no restart. Errors are AppTalkError, with the
// host's code; pass them on to a browser as your own words, never the host's body.
//
// Part of the talk SDK (packages/talk-sdk, the `server` entry). The harness's own tests run it
// against the real handler (tests/app-talk-client.test.ts), so it cannot drift from the API.

import { randomUUID } from 'node:crypto'
import { BOT_NAME_RE } from '../../../src/lib/bot/bot-name.ts'

export const APP_TALK_BASE = 'http://127.0.0.1:4302/api/app/v1'
/** A bot's name as the API takes it (the server's own rule). Checked before any URL is made. */
export const BOT_NAME = BOT_NAME_RE

/** A failed call. `status` 0: it was never answered (`code` unreachable, timeout, aborted, no_token, bad_bot). */
export class AppTalkError extends Error {
  readonly status: number
  readonly code: string
  /** Seconds, from Retry-After (every 503 and 429 has one). */
  readonly retryAfter: number | null
  constructor(status: number, code: string, message: string, retryAfter: number | null = null) {
    super(message)
    this.name = 'AppTalkError'
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

export type BotLiveState = 'awake' | 'sleeping' | 'asleep' | 'waking' | 'stopped'
export interface BotHealth { awake: boolean; busy: boolean; running: boolean; waking: boolean; state: BotLiveState; exists?: false }
export interface AppTalkHealth {
  bots: Record<string, BotHealth>
  /** What the host can do that an older one could not (`early-transcribe`). Ignore names you do not know. */
  features: string[]
  /** The host's version, which is its talk SDK's: 2026.12.1, or `<tag>-dev+<sha>` off a release (null: an older host that does not say). */
  talkSdk: string | null
  /** The sha256 of the host's talk SDK sources (what a build's `dist/build.json` calls `sources`), or null if it does not say. */
  talkSdkSources: string | null
}
export interface SentLine {
  /** The line's id: wait for the answer after it. */
  id: string
  busy: boolean
  /** The bot was asleep: the line wakes it, so the answer takes longer. */
  waking: boolean
  /** The same idempotency key was sent before: not delivered again. */
  duplicate: boolean
}
export interface ThreadLine {
  id: string
  role: 'user' | 'bot'
  text: string
  /** Bot lines: the text as it should be read aloud (feed it to speak). */
  speech?: string
  ts: string
  attachments?: { kind: string; name: string }[]
}
export interface Heard { text: string; empty: boolean; reason?: string }
export interface Spoken {
  wav: ArrayBuffer
  /** X-Voice-Engine. */
  engine: string | null
  /** X-Voice-Fallback: why another engine spoke (null: the one asked for did). */
  fallback: string | null
}
export interface SpokenWithEnvelope {
  /** The WAV, base64. */
  audioB64: string
  sampleRate: number
  durationMs: number
  /** One loudness value (0..1) per this many ms. */
  windowMs: number
  envelope: number[]
  engine: string | null
}

type Token = string | null | undefined
export interface AppTalkClientOptions {
  /** The app's token (`seeyourai app create`), or a function that reads it per call. */
  token: Token | (() => Token | Promise<Token>)
  /** Default APP_TALK_BASE. */
  base?: string
  /** Default the global fetch. */
  fetch?: typeof fetch
  /** Per call, unless the call says otherwise: 30 s; transcribe and speak 60 s. */
  timeoutMs?: number
  /** How a wait between tries is waited (tests pass a fast one). It may end early on `signal`. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

export interface CallOptions { signal?: AbortSignal; timeoutMs?: number }

const LONG_POLL_MS = 25_000

const enc = encodeURIComponent

/** An abort signal from the caller's, ended after `ms` as well. */
function deadline(signal: AbortSignal | undefined, ms: number): { signal: AbortSignal; timedOut: () => boolean; done: () => void } {
  const ac = new AbortController()
  let out = false
  const t = setTimeout(() => { out = true; ac.abort() }, ms)
  const stop = () => ac.abort()
  if (signal?.aborted) ac.abort(); else signal?.addEventListener('abort', stop, { once: true })
  return { signal: ac.signal, timedOut: () => out, done: () => { clearTimeout(t); signal?.removeEventListener('abort', stop) } }
}

export function createAppTalkClient(o: AppTalkClientOptions) {
  const base = (o.base ?? APP_TALK_BASE).replace(/\/+$/, '')
  const timeoutMs = o.timeoutMs ?? 30_000
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const sleep = o.sleep ?? ((ms: number, signal?: AbortSignal) => new Promise<void>(res => {
    // An abort clears the timer; the timer firing drops the abort listener.
    const stop = () => { clearTimeout(t); res() }
    const t = setTimeout(() => { signal?.removeEventListener('abort', stop); res() }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  }))

  async function token(): Promise<string> {
    const t = typeof o.token === 'function' ? await o.token() : o.token
    const s = (t ?? '').trim()
    if (!s) throw new AppTalkError(0, 'no_token', 'no app talk token')
    return s
  }

  interface Got { status: number; headers: Headers; body: ArrayBuffer }
  /** One request, body read, under one deadline. Resolves only when ok (or `okAlso` lists its status). */
  async function call(path: string, init: RequestInit & CallOptions & { okAlso?: number[] }, ms = timeoutMs): Promise<Got> {
    const { okAlso = [], timeoutMs: own, signal, ...req } = init
    const auth = await token()
    const limit = own ?? ms
    const d = deadline(signal ?? undefined, limit)
    const lost = (e: unknown) => d.timedOut() ? new AppTalkError(0, 'timeout', `app talk API: no answer in ${limit} ms`)
      : signal?.aborted ? new AppTalkError(0, 'aborted', 'aborted')
      : new AppTalkError(0, 'unreachable', `app talk API unreachable: ${e instanceof Error ? e.message : String(e)}`)
    try {
      let r: Response, body: ArrayBuffer
      try {
        r = await f(`${base}${path}`, { ...req, headers: { ...(req.headers as Record<string, string> | undefined), authorization: `Bearer ${auth}` }, signal: d.signal })
        body = await r.arrayBuffer()
      } catch (e) { throw lost(e) }
      if (r.ok || okAlso.includes(r.status)) return { status: r.status, headers: r.headers, body }
      let code = `http_${r.status}`, message = `app talk API ${r.status}`
      try {
        const j = JSON.parse(new TextDecoder().decode(body)) as { error?: unknown; code?: unknown }
        if (typeof j.code === 'string') code = j.code
        if (typeof j.error === 'string') message = j.error
      } catch { /* not JSON */ }
      const ra = r.headers.get('retry-after')
      throw new AppTalkError(r.status, code, message, ra !== null && Number.isFinite(Number(ra)) ? Number(ra) : null)
    } finally { d.done() }
  }
  const json = <T>(g: Got): T => JSON.parse(new TextDecoder().decode(g.body)) as T
  const botPath = (bot: string, what: string) => {
    if (!BOT_NAME.test(bot)) throw new AppTalkError(0, 'bad_bot', `not an agent name: ${JSON.stringify(bot).slice(0, 80)}`)
    return `/bots/${enc(bot)}/${what}`
  }
  /** sleep(), cut short by `signal` (then AppTalkError aborted). The signal goes to sleep() too, so the
   *  default one clears its timer; the race covers a sleep that ignores it. */
  async function nap(ms: number, signal?: AbortSignal): Promise<void> {
    if (!signal) return sleep(ms)
    if (signal.aborted) throw new AppTalkError(0, 'aborted', 'aborted')
    let on = () => {}
    const cut = new Promise<void>(res => { on = () => res(); signal.addEventListener('abort', on, { once: true }) })
    try { await Promise.race([sleep(ms, signal), cut]) } finally { signal.removeEventListener('abort', on) }
    if (signal.aborted) throw new AppTalkError(0, 'aborted', 'aborted')
  }

  const api = {
    /** The token's bots: awake, busy, asleep… A waking bot is a 503 with the same body: returned, not thrown. */
    async health(c: CallOptions = {}): Promise<AppTalkHealth> {
      const j = json<{ bots?: Record<string, BotHealth>; features?: unknown; talk_sdk?: unknown; talk_sdk_sources?: unknown }>(await call('/health', { ...c, method: 'GET', okAlso: [503] }))
      if (!j.bots) throw new AppTalkError(503, 'unavailable', 'app talk API: no health body')
      return {
        bots: j.bots,
        features: Array.isArray(j.features) ? j.features.filter((x): x is string => typeof x === 'string') : [],
        talkSdk: typeof j.talk_sdk === 'string' ? j.talk_sdk : null,
        talkSdkSources: typeof j.talk_sdk_sources === 'string' && /^[0-9a-f]{64}$/.test(j.talk_sdk_sources) ? j.talk_sdk_sources : null,
      }
    },

    /**
     * Put a line on the bot's `app` thread. An idempotency key is made if none is given, and a
     * waking bot (503 bot_waking) is tried again with the SAME key, up to `wakeTries` (3) times,
     * so a retry can never deliver twice.
     */
    async send(bot: string, text: string, c: CallOptions & { idempotencyKey?: string; wakeTries?: number } = {}): Promise<SentLine> {
      const key = c.idempotencyKey ?? randomUUID()
      for (let i = 1; ; i++) {
        try {
          const r = await call(botPath(bot, 'messages'), {
            ...c, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, idempotency_key: key }),
          })
          const j = json<{ id: string; busy?: boolean; waking?: boolean; duplicate?: boolean }>(r)
          return { id: String(j.id), busy: !!j.busy, waking: !!j.waking, duplicate: !!j.duplicate }
        } catch (e) {
          if (!(e instanceof AppTalkError) || e.code !== 'bot_waking' || i >= (c.wakeTries ?? 3) || c.signal?.aborted) throw e
          await nap(Math.min(5, e.retryAfter ?? 5) * 1000, c.signal)
        }
      }
    },

    /**
     * The thread: no `after` = the last 30 lines; `after` = every line after it (at most 200).
     * With `waitMs` it is held until a BOT line lands, or that long (capped at 25 s): [] = nothing yet.
     * An `after` the host no longer has is AppTalkError 404 `unknown_after`: read again without it.
     */
    async lines(bot: string, c: CallOptions & { after?: string; waitMs?: number } = {}): Promise<ThreadLine[]> {
      const q = new URLSearchParams()
      if (c.after) q.set('after', c.after)
      if (c.waitMs) q.set('waitMs', String(Math.min(LONG_POLL_MS, Math.max(0, Math.round(c.waitMs)))))
      const qs = q.toString()
      const r = await call(botPath(bot, 'messages') + (qs ? `?${qs}` : ''), { ...c, method: 'GET' }, (c.waitMs ?? 0) + timeoutMs)
      return json<{ lines?: ThreadLine[] }>(r).lines ?? []
    },

    /** The bot's next line after `after` (long polls of 25 s), or null after `maxMs` (120 s). */
    async waitForReply(bot: string, after: string, c: CallOptions & { maxMs?: number } = {}): Promise<ThreadLine | null> {
      const until = Date.now() + (c.maxMs ?? 120_000)
      for (;;) {
        const left = until - Date.now()
        if (left <= 0 || c.signal?.aborted) return null
        const got = await api.lines(bot, { signal: c.signal, after, waitMs: Math.min(LONG_POLL_MS, left) })
        const reply = got.find(l => l.role === 'bot')
        if (reply) return reply
        if (got.length) after = got[got.length - 1]!.id
      }
    },

    /**
     * The host's local speech-to-text. `contentType`: audio/webm, ogg, wav, mp4 (parameters such as
     * ;codecs=opus are fine). `context`: a few words the speaker may use, important ones last.
     * `early`: the clip so far at a pause; ONLY when health().features has `early-transcribe`.
     */
    async transcribe(bot: string, audio: Blob | ArrayBuffer | Uint8Array, contentType: string, c: CallOptions & { context?: string; early?: boolean } = {}): Promise<Heard> {
      const headers: Record<string, string> = { 'content-type': contentType }
      if (c.context) headers['x-speech-context'] = enc(c.context)
      const r = await call(botPath(bot, 'transcribe') + (c.early ? '?early=1' : ''), { ...c, method: 'POST', headers, body: audio as Blob }, 60_000)
      const j = json<{ text?: string; empty?: boolean; reason?: string }>(r)
      return { text: String(j.text ?? ''), empty: !!j.empty, ...(j.reason ? { reason: j.reason } : {}) }
    },

    /** A WAV in the bot's own voice (or `voice`; `engine: 'piper'` skips Kokoro). */
    async speak(bot: string, text: string, c: CallOptions & { voice?: string; engine?: 'piper' } = {}): Promise<Spoken> {
      const r = await call(botPath(bot, 'speak'), { ...c, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, ...(c.voice ? { voice: c.voice } : {}), ...(c.engine ? { engine: c.engine } : {}) }) }, 60_000)
      return { wav: r.body, engine: r.headers.get('x-voice-engine'), fallback: r.headers.get('x-voice-fallback') }
    },

    /** The same, as JSON with its loudness envelope, for a speaking face (?envelope=1). */
    async speakWithEnvelope(bot: string, text: string, c: CallOptions & { voice?: string; engine?: 'piper' } = {}): Promise<SpokenWithEnvelope> {
      const r = await call(botPath(bot, 'speak') + '?envelope=1', { ...c, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, ...(c.voice ? { voice: c.voice } : {}), ...(c.engine ? { engine: c.engine } : {}) }) }, 60_000)
      const j = json<{ audio_b64: string; sample_rate: number; duration_ms: number; window_ms: number; envelope: number[]; engine?: string }>(r)
      return { audioB64: j.audio_b64, sampleRate: j.sample_rate, durationMs: j.duration_ms, windowMs: j.window_ms, envelope: j.envelope, engine: j.engine ?? null }
    },
  }
  return api
}
export type AppTalkClient = ReturnType<typeof createAppTalkClient>
