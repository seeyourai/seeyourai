// THE APP TALK API, v1: an application server on this machine lets ITS users talk to
// specific bots. The contract is docs/app-talk-api.md; keep the two in step.
//
//   GET  /api/app/v1/health                       { bots: { <bot>: { awake, busy, running, waking, state } }, features, talk_sdk, talk_sdk_sources }
//   POST /api/app/v1/bots/<bot>/transcribe        raw audio (+ X-Speech-Context) → { text, empty, reason? }
//   POST /api/app/v1/bots/<bot>/messages          { text, idempotency_key? } → { id, busy } (202 + waking when asleep)
//   GET  /api/app/v1/bots/<bot>/messages          ?after=<id>&waitMs=<n> → { lines: [...] }
//   POST /api/app/v1/bots/<bot>/speak             { text, voice?, engine? } → audio/wav (?envelope=1 → JSON)
//
// It has its own listener on 127.0.0.1, and the dashboard port answers 404 for these paths:
// there, `tailscale serve` or any local proxy delivers REMOTE callers from 127.0.0.1, so a
// loopback check would not mean "a local caller". The handler re-checks (appApiGuard): a
// non-loopback peer, a forwarding header, an Origin header (a browser) or a Host that is not
// loopback (DNS rebinding) is refused before the token is looked at.
//
// The API never calls a model: a message goes to the bot's own web-chat thread `app`, and
// whatever that bot may or may not do applies unchanged.

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { authDir } from '../lib/access/auth-store.ts'
import { appMayUse, loadAppTokens, parseBearer, verifyAppToken, type AppToken } from '../lib/access/app-tokens.ts'
import { BOT_NAME_RE } from '../lib/bot/bot-name.ts'
import { botVoice, type BotVoice } from '../lib/voice/bot-voice.ts'
import { showsTurn } from '../lib/claude/turn.ts'
import { capturePane as tmuxCapturePane } from '../lib/system/tmux.ts'
import { readBotSpeechModel } from '../lib/voice/speech-model.ts'
import { SPEECH_HOLD_S } from '../lib/core/hold-timeout.ts'
import { MAX_AUDIO_BYTES, MAX_SPEAK_CHARS, readCappedBody, VoiceError, type SpeakOpts, type VoiceService } from '../lib/voice/voice.ts'
import { WavError, wavEnvelope } from '../lib/voice/wav-envelope.ts'
import { speakable } from '../lib/voice/speech-text.ts'
import { splitMarkers } from '../lib/channels/chat-markers.ts'
import { appendMessage, defaultHome, readThread, waitForReply, type ChatMessage } from './chat.ts'
import { resolveBotRef, type BotRef, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { sourceHash } from '../../packages/talk-sdk/release.ts'
import { repoVersion } from '../lib/core/release-version.ts'
import { assets, SOURCE_ROOT } from '../lib/core/assets.ts'
import { errorText, NO_STORE } from './route-kit.ts'
import { isLoopback } from '../lib/access/request-guard.ts'

/**
 * What this host's talk SDK is, so an app can check its copy: the checkout's version (its release
 * tag; src/lib/core/release-version.ts) and the sha256 of the SDK's sources. Read at the first /health
 * and kept: a running process serves the code it started with. Sources null when the tree cannot
 * say (not a git checkout).
 */
let talkSdkIdentity: { talk_sdk: string; talk_sdk_sources: string | null } | undefined
function talkSdk(): { talk_sdk: string; talk_sdk_sources: string | null } {
  if (talkSdkIdentity) return talkSdkIdentity
  // A binary says what it was built from: it has no checkout to look at.
  const built = assets().build()
  if (built) return (talkSdkIdentity = { talk_sdk: built.version, talk_sdk_sources: built.talkSdkSources ?? null })
  const root = SOURCE_ROOT
  let sources: string | null = null
  try { sources = sourceHash(root) } catch { /* not a git checkout */ }
  return (talkSdkIdentity = { talk_sdk: repoVersion(root).version, talk_sdk_sources: sources })
}

/** What a client may ask for that an older host would misread (GET /health). Only ever grows. */
const ROUTE_TRANSCRIBE_RE = /\/bots\/[^/]+\/transcribe$/
const FEATURES = ['early-transcribe'] as const

export const APP_API_BASE = '/api/app/v1'
/** Default loopback port; SEEYOURAI_APP_PORT overrides, `off` disables. */
export const DEFAULT_APP_API_PORT = 4302
/** The web-chat thread every app message lands on, per bot. */
export const APP_THREAD = 'app'
export const MAX_MESSAGE_CHARS = 4000
/** Longest a messages long-poll is held. */
const MAX_APP_WAIT_MS = 25_000
/** Lines returned when no `after` is given. */
const DEFAULT_LINES = 30
/** Most lines one read returns after an anchor; page forward with the last id. */
const MAX_LINES_AFTER = 200
const IDEMPOTENCY_TTL_MS = 10 * 60_000
const IDEMPOTENCY_MAX_KEYS = 1000
/** JSON bodies (messages, speak) are small; this caps what is buffered. */
const MAX_JSON_BYTES = 64 * 1024
/** Retry-After for a bot that is not running at all (an operator has to start it). */
const RETRY_NOT_RUNNING_S = 30
/** Retry-After for a bot that is waking up (idle-stop; see botLiveState). */
const RETRY_WAKING_S = 5

/** Audio the transcribe endpoint accepts (parameters such as `;codecs=opus` are allowed). */
const TRANSCRIBE_TYPES = new Set(['audio/webm', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mp4', 'audio/m4a', 'audio/x-m4a'])

// ------------------------------------------------------------------ live state

/**
 * A bot's sleep state from <BOT_DIR>/.watchdog/idle-state.json. No file, an unreadable
 * file or an unknown value mean `awake`: a bot whose state cannot be read must be treated
 * as running.
 */
export type SleepState = 'awake' | 'sleeping' | 'asleep' | 'waking'
const SLEEP_STATES: readonly SleepState[] = ['awake', 'sleeping', 'asleep', 'waking']

export const idleStateFile = (botDir: string): string => join(botDir, '.watchdog', 'idle-state.json')

export function parseSleepState(text: string | null): SleepState {
  if (!text) return 'awake'
  try {
    const o = JSON.parse(text) as { state?: unknown }
    if (o && typeof o === 'object' && SLEEP_STATES.includes(o.state as SleepState)) return o.state as SleepState
  } catch { /* corrupt → awake */ }
  return 'awake'
}

export async function readSleepState(botDir: string): Promise<SleepState> {
  return parseSleepState(await readFile(idleStateFile(botDir), 'utf8').catch(() => null))
}

export interface BotLiveState {
  /** Its tmux session exists (an idle-stopped bot keeps its session: asleep is not down). */
  running: boolean
  /** Mid-turn (Claude Code's "esc to interrupt" status line is showing). */
  busy: boolean
  /** Ready to take a message now. */
  awake: boolean
  /** Being woken; message POSTs answer 503 + Retry-After until it is awake. */
  waking: boolean
  /** `stopped` = no session at all; otherwise the idle-stop sleep state (awake when absent). */
  state: SleepState | 'stopped'
}

/** The tmux session, the pane (busy), and the sleep state. */
export async function botLiveState(
  ref: BotRef,
  deps: {
    hasSession: (s: string) => Promise<boolean>
    capturePane: (s: string) => Promise<string | null>
    sleepState?: (botDir: string) => Promise<SleepState>
  },
): Promise<BotLiveState> {
  const running = await deps.hasSession(ref.session).catch(() => false)
  if (!running) return { running: false, busy: false, awake: false, waking: false, state: 'stopped' }
  const sleep = await (deps.sleepState ?? readSleepState)(ref.dir).catch(() => 'awake' as const)
  if (sleep !== 'awake') return { running: true, busy: false, awake: false, waking: sleep === 'waking', state: sleep }
  const pane = await deps.capturePane(ref.session).catch(() => null)
  const busy = pane !== null && showsTurn(pane, { spinner: false })
  return { running: true, busy, awake: true, waking: false, state: 'awake' }
}

// ------------------------------------------------------------------ responses

export function apiError(status: number, code: string, error: string, headers: Record<string, string> = {}): Response {
  return Response.json({ error, code }, { status, headers: { ...NO_STORE, ...headers } })
}

const ok = (body: unknown): Response => Response.json(body, { headers: NO_STORE })

/** A VoiceError's status mapped onto the API's codes. Engine failures are 502 (or 504 for a timeout). */
function voiceFailure(err: unknown): Response {
  if (!(err instanceof VoiceError)) {
    return apiError(500, 'internal', errorText(err))
  }
  switch (err.status) {
    case 400: return apiError(400, 'bad_request', err.message)
    case 413: return apiError(413, 'too_large', err.message)
    case 429: return apiError(429, 'voice_busy', err.message, { 'retry-after': '2' })
    case 503: return apiError(503, 'voice_unavailable', err.message, { 'retry-after': '60' })
    case 504: return apiError(504, 'voice_timeout', err.message)
    default: return apiError(502, 'voice_failed', err.message)
  }
}

// ------------------------------------------------------------------ the guard

const LOOPBACK_HOST_RE = /^(?:127(?:\.\d{1,3}){3}|localhost|\[::1\])(?::\d{1,5})?$/i
const FORWARDING_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip']

/** Refuse anything that is not a direct local call, BEFORE the token is read. See the
 *  header. */
function appApiGuard(req: Request, peerIp: string | null | undefined): Response | null {
  if (!isLoopback(peerIp)) return apiError(403, 'not_loopback', 'this API is served to local callers only')
  for (const h of FORWARDING_HEADERS) {
    if (req.headers.has(h)) return apiError(403, 'proxied', `refusing a proxied request (${h} header) — call this API directly on 127.0.0.1`)
  }
  if (req.headers.has('origin')) return apiError(403, 'browser_origin', 'browsers may not call this API; call it from your server')
  const host = req.headers.get('host') ?? ''
  if (!LOOPBACK_HOST_RE.test(host)) return apiError(403, 'bad_host', 'Host must be 127.0.0.1, localhost or [::1]')
  return null
}

// ------------------------------------------------------------------ idempotency

/**
 * `idempotency_key → message id`, for a client retrying a POST whose response it lost. In
 * memory only: that happens within seconds. Pending sends are promises, so two concurrent
 * requests with one key send once.
 */
export class IdempotencyCache {
  private readonly map = new Map<string, { at: number; textHash: string; id: Promise<string> }>()
  constructor(
    private readonly ttlMs = IDEMPOTENCY_TTL_MS,
    private readonly max = IDEMPOTENCY_MAX_KEYS,
    private readonly now: () => number = Date.now,
  ) {}

  private prune(): void {
    const cutoff = this.now() - this.ttlMs
    for (const [k, v] of this.map) {
      if (v.at >= cutoff) break // insertion order = age order
      this.map.delete(k)
    }
  }

  /** The cached entry for a key, or undefined. */
  get(key: string): { textHash: string; id: Promise<string> } | undefined {
    this.prune()
    return this.map.get(key)
  }

  set(key: string, textHash: string, id: Promise<string>): void {
    this.prune()
    this.map.delete(key)
    while (this.map.size >= this.max) {
      const oldest = this.map.keys().next().value
      if (oldest === undefined) break
      this.map.delete(oldest)
    }
    this.map.set(key, { at: this.now(), textHash, id })
    // A send that failed must not pin its key: the retry should really retry.
    id.catch(() => { if (this.map.get(key)?.id === id) this.map.delete(key) })
  }

  get size(): number {
    return this.map.size
  }
}

const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{1,200}$/

// ------------------------------------------------------------------ lines

export interface AppLine {
  id: string
  role: 'user' | 'bot'
  /** The text without its attachment marker lines: a marker names an absolute host path. A
   *  marker outside the bot's attachments dir is no attachment and stays. */
  text: string
  ts: string
  /** Bot lines only: what the talk page would read aloud (markers, code, links and markdown removed). */
  speech?: string
  /** Attachments the line carried (kind + file name). Not downloadable in v1. */
  attachments?: { kind: 'image' | 'file' | 'audio' | 'video'; name: string }[]
}

function toAppLine(bot: string, m: ChatMessage): AppLine {
  const role = m.direction === 'out' ? 'bot' : 'user'
  const raw = String(m.text ?? '')
  const parts = splitMarkers(bot, raw)
  const text = parts.flatMap(p => (p.kind === 'text' ? [p.text] : [])).join('\n').trim()
  const line: AppLine = { id: String(m.id ?? ''), role, text, ts: String(m.ts ?? '') }
  if (role === 'bot') line.speech = speakable(raw)
  const atts = parts.flatMap(p => (p.kind === 'text' ? [] : [{ kind: p.kind, name: p.name }]))
  if (atts.length) line.attachments = atts
  return line
}

/** An attachment marker, which the bot is told to Read. An app user must not name a host
 *  path that way, so a message with one is refused. */
const MARKER_LINE_RE = /^\s*\[attached (?:image|file|audio):/im

// ------------------------------------------------------------------ speech context

/** The hint for /transcribe. A header, because a query string ends up in access logs;
 *  percent-encoded UTF-8. UNTRUSTED: voice.ts sanitises it, and no error echoes it. */
const CONTEXT_HEADER = 'x-speech-context'
/** Encoded length cap: MAX_CONTEXT_CHARS of 4-byte characters, %XX-encoded, with room to spare. */
export const MAX_CONTEXT_HEADER = 8192

function speechContext(req: Request): { ok: true; context: string | null } | { ok: false; res: Response } {
  const raw = req.headers.get(CONTEXT_HEADER)
  if (raw === null) return { ok: true, context: null }
  const bad = (why: string) => ({ ok: false as const, res: apiError(400, 'bad_context', `X-Speech-Context ${why}`) })
  if (raw.length > MAX_CONTEXT_HEADER) return bad(`is over ${MAX_CONTEXT_HEADER} bytes`)
  if (/[^\x20-\x7e]/.test(raw)) return bad('must be percent-encoded UTF-8 (encodeURIComponent)')
  try {
    return { ok: true, context: decodeURIComponent(raw) }
  } catch {
    return bad('must be percent-encoded UTF-8 (encodeURIComponent)')
  }
}

// ------------------------------------------------------------------ the handler

export interface AppApiOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
  voice: VoiceService
  /** Pane reader for `busy`; injectable for tests. */
  capturePane?: (session: string) => Promise<string | null>
  /** Live state per bot; injectable for tests. Defaults to botLiveState(). */
  botState?: (ref: BotRef) => Promise<BotLiveState>
  /** Long-poll re-read interval (tests shorten it). */
  pollMs?: number
  idempotency?: IdempotencyCache
  log?: (line: string) => void
}

export type AppApiHandler = (req: Request, ctx: { peerIp?: string | null }) => Promise<Response>

export function createAppApi(opts: AppApiOpts): AppApiHandler {
  const home = defaultHome(opts.seeyouraiHome)
  const aDir = authDir(home)
  const gather: RosterOpts = { botsDir: opts.botsDir, seeyouraiHome: home, includeDeclared: true, hasSession: opts.hasSession }
  const capture = opts.capturePane ?? (s => tmuxCapturePane(s))
  const state = opts.botState ?? (ref => botLiveState(ref, { hasSession: opts.hasSession, capturePane: capture }))
  const idem = opts.idempotency ?? new IdempotencyCache()
  const log = opts.log ?? ((l: string) => process.stderr.write(`app-api: ${l}\n`))

  // Refusals are logged so a misconfigured app is diagnosable — once per
  // (reason, app) per hour, and never with a token or a body in the line.
  const lastLogged = new Map<string, number>()
  const note = (key: string, line: string) => {
    const now = Date.now()
    if ((lastLogged.get(key) ?? 0) > now - 3_600_000) return
    lastLogged.set(key, now)
    log(line)
  }

  const notRunning = (st: BotLiveState, bot: string): Response | null => {
    if (st.waking) return apiError(503, 'bot_waking', `${bot} is waking up — retry shortly`, { 'retry-after': String(RETRY_WAKING_S) })
    if (!st.running) return apiError(503, 'bot_not_running', `${bot} is not running`, { 'retry-after': String(RETRY_NOT_RUNNING_S) })
    return null
  }

  async function readJson(req: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; res: Response }> {
    let bytes: Uint8Array
    try {
      bytes = await readCappedBody(req, MAX_JSON_BYTES)
    } catch (err) {
      if (err instanceof VoiceError && err.status === 413) return { ok: false, res: apiError(413, 'too_large', `request body over ${MAX_JSON_BYTES} bytes`) }
      throw err
    }
    try {
      const body = JSON.parse(new TextDecoder().decode(bytes)) as unknown
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object')
      return { ok: true, body: body as Record<string, unknown> }
    } catch {
      return { ok: false, res: apiError(400, 'bad_request', 'body must be a JSON object') }
    }
  }

  async function health(app: AppToken): Promise<Response> {
    type H = { awake: boolean; busy: boolean; running: boolean; waking: boolean; state: BotLiveState['state']; exists?: false }
    const bots: Record<string, H> = {}
    let anyWaking = false
    for (const b of app.bots) {
      const ref = await resolveBotRef(b, gather).catch(() => null)
      if (!ref) {
        bots[b] = { awake: false, busy: false, running: false, waking: false, state: 'stopped', exists: false }
        continue
      }
      const st = await state(ref)
      if (st.waking) anyWaking = true
      bots[b] = { awake: st.awake, busy: st.busy, running: st.running, waking: st.waking, state: st.state }
    }
    // 503 + Retry-After while a bot is waking, with the full body, so a client watching
    // several bots can tell WHICH one.
    if (anyWaking) {
      return Response.json({ bots, features: FEATURES, ...talkSdk() }, { status: 503, headers: { ...NO_STORE, 'retry-after': String(RETRY_WAKING_S) } })
    }
    return ok({ bots, features: FEATURES, ...talkSdk() })
  }

  /** The bot's own voice (memory/page.json), if it names one that is installed. */
  async function ownVoice(dir: string): Promise<BotVoice> {
    let installed: string[] = []
    try { installed = opts.voice.availability().speak.voices } catch { /* none: no preference applies */ }
    return botVoice(dir, installed)
  }

  async function transcribe(req: Request, url: URL, bot: string, dir: string): Promise<Response> {
    const ct = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
    if (!TRANSCRIBE_TYPES.has(ct)) {
      return apiError(415, 'unsupported_media_type', `Content-Type must be one of audio/webm, audio/ogg, audio/wav, audio/mp4 (got '${ct || 'none'}')`)
    }
    const ctx = speechContext(req)
    if (!ctx.ok) return ctx.res
    const early = url.searchParams.get('early') === '1' ? { early: true, signal: req.signal } : {}
    try {
      const audio = await readCappedBody(req, MAX_AUDIO_BYTES)
      const voice = (await ownVoice(dir)).name
      // vocab 'caller': an app's user has no use for this host's bot names, so
      // neither the roster nor the bot's own name is put in front of the decoder.
      const r = await opts.voice.transcribe(audio, req.headers.get('content-type'), {
        ...early,
        ...(voice ? { voice } : {}),
        vocab: 'caller',
        context: ctx.context,
        // SPEECH_MODEL in the bot's .env, the same choice /api/voice/transcribe
        // makes: a bot is heard by one model whichever surface its audio arrives on.
        altModel: (await readBotSpeechModel(home, bot, log)) === 'alt',
      })
      return ok(r.reason ? { text: r.text, empty: r.empty, reason: r.reason } : { text: r.text, empty: r.empty })
    } catch (err) {
      return voiceFailure(err)
    }
  }

  async function postMessage(req: Request, app: AppToken, ref: BotRef): Promise<Response> {
    const parsed = await readJson(req)
    if (!parsed.ok) return parsed.res
    const { body } = parsed
    if (typeof body.text !== 'string' || !body.text.trim()) return apiError(400, 'bad_request', '`text` (a non-empty string) is required')
    const text = body.text
    if (text.length > MAX_MESSAGE_CHARS) return apiError(413, 'too_large', `text is ${text.length} characters; the limit is ${MAX_MESSAGE_CHARS}`)
    if (MARKER_LINE_RE.test(text)) return apiError(400, 'attachment_marker', 'text may not contain an `[attached …: …]` marker line')
    let key: string | null = null
    if (body.idempotency_key !== undefined && body.idempotency_key !== null) {
      if (typeof body.idempotency_key !== 'string' || !IDEMPOTENCY_KEY_RE.test(body.idempotency_key)) {
        return apiError(400, 'bad_request', '`idempotency_key` must be 1-200 printable ASCII characters')
      }
      key = `${app.name}\0${ref.name}\0${body.idempotency_key}`
    }
    const textHash = createHash('sha256').update(text).digest('hex')
    if (key) {
      const hit = idem.get(key)
      if (hit) {
        if (hit.textHash !== textHash) return apiError(409, 'idempotency_conflict', 'that idempotency_key was already used with different text')
        try {
          return ok({ id: await hit.id, busy: (await state(ref)).busy, duplicate: true })
        } catch {
          /* the first attempt failed and released the key: fall through and send */
        }
      }
    }
    const st = await state(ref)
    const down = notRunning(st, ref.name)
    if (down) return down
    // Asleep: ACCEPT. The line on the thread is what wakes the bot, so a refusal would leave
    // it asleep forever. Only `waking` is a 503: a retry lands on a live session.
    const asleep = st.state === 'asleep' || st.state === 'sleeping'
    // Not a 429 when busy: Claude Code queues it behind the current turn. `busy` is reported.
    const send = appendMessage(home, ref.name, APP_THREAD, 'in', text).then(rec => rec.id)
    if (key) idem.set(key, textHash, send)
    try {
      const id = await send
      if (asleep) return Response.json({ id, busy: false, waking: true }, { status: 202, headers: NO_STORE })
      return ok({ id, busy: st.busy })
    } catch (err) {
      return apiError(500, 'internal', errorText(err))
    }
  }

  async function getMessages(url: URL, bot: string): Promise<Response> {
    const rawAfter = url.searchParams.get('after')
    const after = rawAfter === null ? null : rawAfter.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
    if (rawAfter !== null && !after) return apiError(400, 'bad_request', '`after` must be a message id')
    const rawWait = url.searchParams.get('waitMs')
    const waitNum = rawWait === null ? 0 : Number(rawWait)
    if (!Number.isFinite(waitNum) || waitNum < 0) return apiError(400, 'bad_request', '`waitMs` must be a non-negative number')
    const waitMs = Math.min(MAX_APP_WAIT_MS, Math.floor(waitNum))
    if (!after) {
      const msgs = await readThread(home, bot, APP_THREAD, DEFAULT_LINES)
      return ok({ lines: msgs.map(m => toAppLine(bot, m)) })
    }
    // The long-poll holds until a BOT line lands after the anchor or the wait expires. An
    // anchor that is not there fails at once: the POST has returned, so its id is on disk.
    let msgs = await readThread(home, bot, APP_THREAD)
    if (waitMs > 0 && msgs.some(m => m?.id === after)) {
      msgs = await waitForReply(home, bot, APP_THREAD, { after, waitMs, pollMs: opts.pollMs })
    }
    const at = msgs.findIndex(m => m?.id === after)
    if (at < 0) return apiError(404, 'unknown_after', `no message '${after}' in the recent history — read again without \`after\``)
    return ok({ lines: msgs.slice(at + 1, at + 1 + MAX_LINES_AFTER).map(m => toAppLine(bot, m)) })
  }

  async function speak(req: Request, url: URL, ref: BotRef): Promise<Response> {
    const parsed = await readJson(req)
    if (!parsed.ok) return parsed.res
    const { body } = parsed
    if (typeof body.text !== 'string' || !body.text.trim()) return apiError(400, 'bad_request', '`text` (a non-empty string) is required')
    const text = body.text.trim()
    if (text.length > MAX_SPEAK_CHARS) return apiError(413, 'too_large', `text is ${text.length} characters; speech is limited to ${MAX_SPEAK_CHARS}`)
    if (body.voice !== undefined && body.voice !== null && typeof body.voice !== 'string') return apiError(400, 'bad_request', '`voice` must be a string')
    const asked = typeof body.voice === 'string' && body.voice.trim() ? body.voice.trim() : null
    try {
      let voiceOpts: SpeakOpts = { voice: asked }
      if (!asked) {
        // The bot's own voice (memory/page.json), pitch and rate included. An
        // explicit `voice` from the caller is used plainly, without them.
        const v = await ownVoice(ref.dir)
        voiceOpts = { voice: v.name, pitch: v.pitch ?? undefined, rate: v.rate ?? undefined }
      }
      // The rest of a reply spoken in pieces stays in the engine it fell back to.
      if (body.engine === 'piper') voiceOpts.engine = 'piper'
      const r = await opts.voice.render(text, voiceOpts)
      const engine: Record<string, string> = { 'x-voice-engine': r.engine }
      if (r.fallback) engine['x-voice-fallback'] = r.fallback.replace(/[^\x20-\x7e]/g, '?').slice(0, 200)
      if (url.searchParams.get('envelope') === '1') {
        let env
        try {
          env = wavEnvelope(r.wav)
        } catch (err) {
          if (err instanceof WavError) return apiError(502, 'voice_failed', `speech engine returned an unreadable WAV: ${err.message}`)
          throw err
        }
        return Response.json(
          {
            audio_b64: Buffer.from(r.wav).toString('base64'),
            sample_rate: env.sampleRate,
            duration_ms: env.durationMs,
            window_ms: env.windowMs,
            envelope: env.envelope,
            engine: r.engine,
          },
          { headers: { ...NO_STORE, ...engine } },
        )
      }
      return new Response(r.wav, { headers: { 'content-type': 'audio/wav', ...engine, ...NO_STORE } })
    } catch (err) {
      return voiceFailure(err)
    }
  }

  const ROUTE_RE = /^\/bots\/([^/]+)\/(transcribe|messages|speak)$/

  return async (req, ctx) => {
    const refused = appApiGuard(req, ctx.peerIp)
    if (refused) {
      note(`guard:${ctx.peerIp ?? '?'}`, `REFUSED ${ctx.peerIp ?? '<unknown>'} ${req.method} ${new URL(req.url).pathname}`)
      return refused
    }
    const url = new URL(req.url)
    if (url.pathname !== APP_API_BASE && !url.pathname.startsWith(`${APP_API_BASE}/`)) {
      return apiError(404, 'not_found', `this port serves ${APP_API_BASE} only`)
    }

    // Auth before anything that could reveal which paths or bots exist.
    const app = await verifyAppToken(await loadAppTokens(aDir), parseBearer(req.headers.get('authorization')))
    if (!app) {
      note('401', `401 for ${req.method} ${url.pathname} (missing or unknown token)`)
      return apiError(401, 'unauthorized', 'a valid `Authorization: Bearer <token>` is required', { 'www-authenticate': 'Bearer' })
    }

    const rest = url.pathname.slice(APP_API_BASE.length)
    try {
      if (rest === '/health') {
        if (req.method !== 'GET') return apiError(405, 'method_not_allowed', 'GET only', { allow: 'GET' })
        return await health(app)
      }
      const m = ROUTE_RE.exec(rest)
      if (!m) return apiError(404, 'not_found', `unknown path '${url.pathname}'`)
      let bot: string
      try { bot = decodeURIComponent(m[1]!) } catch { return apiError(400, 'bad_request', 'bad bot name encoding') }
      const action = m[2]!
      const allowed = action === 'messages' ? ['GET', 'POST'] : ['POST']
      if (!allowed.includes(req.method)) return apiError(405, 'method_not_allowed', `${allowed.join(' or ')} only`, { allow: allowed.join(', ') })
      if (!BOT_NAME_RE.test(bot) || !appMayUse(app, bot)) {
        note(`403:${app.name}:${bot.slice(0, 64)}`, `403 app '${app.name}' asked for bot '${bot.slice(0, 64)}' (not in its list)`)
        return apiError(403, 'forbidden', `this token may not use bot '${bot.slice(0, 64)}'`)
      }
      const ref = await resolveBotRef(bot, gather)
      if (!ref) return apiError(404, 'unknown_bot', `no bot '${bot}' on this host`)

      if (action === 'transcribe') return await transcribe(req, url, bot, ref.dir)
      if (action === 'speak') return await speak(req, url, ref)
      if (req.method === 'POST') return await postMessage(req, app, ref)
      return await getMessages(url, bot)
    } catch (err) {
      return apiError(500, 'internal', errorText(err))
    }
  }
}

// ------------------------------------------------------------------ the listener

/** The app API's port from the environment: a number, or null when disabled (`off`/`0`). */
export function appApiPortFromEnv(env: Record<string, string | undefined> = process.env): number | null {
  const raw = (env.SEEYOURAI_APP_PORT ?? '').trim().toLowerCase()
  if (!raw) return DEFAULT_APP_API_PORT
  if (raw === 'off' || raw === '0' || raw === 'false' || raw === 'no') return null
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : DEFAULT_APP_API_PORT
}

export interface AppApiListener {
  port: number
  url: string
  stop: () => void
}

/** Bind the app API on 127.0.0.1:<port>. Never throws: on a taken port the daemon carries on
 *  without it, logged. `port: 0` picks a free port (tests). */
export function startAppApiListener(opts: AppApiOpts & { port: number }): AppApiListener | null {
  const handle = createAppApi(opts)
  const log = opts.log ?? ((l: string) => process.stderr.write(`app-api: ${l}\n`))
  try {
    const server = Bun.serve({
      port: opts.port,
      // Loopback ONLY. Never take this from the dashboard's hostname option.
      hostname: '127.0.0.1',
      // Bun closes a connection idle for 10 s by default, which would cut a
      // messages long-poll (up to 25 s) mid-wait.
      idleTimeout: 60,
      fetch: (req, s) => {
        // A long clip is transcribed for longer than that (voice.ts whisperTimeoutMs).
        if (req.method === 'POST' && ROUTE_TRANSCRIBE_RE.test(new URL(req.url).pathname)) s.timeout(req, SPEECH_HOLD_S)
        return handle(req, { peerIp: s.requestIP(req)?.address })
      },
    })
    const port = server.port ?? opts.port
    log(`listening on http://127.0.0.1:${port}${APP_API_BASE} (loopback only)`)
    return { port, url: `http://127.0.0.1:${port}`, stop: () => server.stop(true) }
  } catch (err) {
    log(`could NOT listen on 127.0.0.1:${opts.port} — the app API is OFF: ${errorText(err)}`)
    return null
  }
}
