// Device prefs and the voice choice. Pure: storage is injected.
//
// THE KEYS ARE A CONTRACT: renaming one silently resets people's voice.
//   sya:talk-muted         '1' | '0'
//   sya:talk-speak-replies '1' | '0'  (opt-in chat read-aloud; off by default)
//   sya:talk-engine        'piper' (= the host's voice, Kokoro or Piper) | 'browser'
//   sya:talk-voice   a host voice id ('kokoro:af_heart', a Piper name, '' = host default)
//   sya:talk-pitch   0.5–2
//   sya:talk-rate    0.5–2
// Page-level keys (not voice): sya:talk-bot, sya:talk-full.

export interface KV {
  get(key: string): string | null
  set(key: string, value: string): void
}

/** A KV over a Storage-like object that may be missing or throw (private mode, quota). */
export function safeKV(get: () => { getItem(k: string): string | null; setItem(k: string, v: string): void } | null | undefined): KV {
  return {
    get(key) { try { return get()?.getItem(key) ?? null } catch { return null } },
    set(key, value) { try { get()?.setItem(key, value) } catch { /* private mode / quota */ } },
  }
}

/** An in-memory KV (tests, and when there is no storage at all). */
export function memoryKV(init: Record<string, string> = {}): KV & { dump(): Record<string, string> } {
  const m = new Map(Object.entries(init))
  return { get: k => m.get(k) ?? null, set: (k, v) => { m.set(k, v) }, dump: () => Object.fromEntries(m) }
}

export const VOICE_KEYS = {
  muted: 'sya:talk-muted',
  speakReplies: 'sya:talk-speak-replies',
  engine: 'sya:talk-engine',
  voice: 'sya:talk-voice',
  pitch: 'sya:talk-pitch',
  rate: 'sya:talk-rate',
} as const

export type Engine = 'browser' | 'piper'
/** How replies sound. voice = a host voice id — "kokoro:af_heart" or a Piper name ('' = the host's default). */
export interface VoicePrefs { voice: string; pitch: number; rate: number }

/** "Higher voice": a pitch shift (speed kept), for a voice higher than any Kokoro or Piper has. */
export const HIGH_PITCH = 1.4
/** Featured voices: starred at the top of the Kokoro list. */
export const FEATURED_VOICES: ReadonlySet<string> = new Set(['kokoro:af_heart', 'kokoro:af_bella'])
export const isKokoro = (v: string) => v.startsWith('kokoro:')
const prettyPiper = (v: string) => v.replace(/^en_(US|GB)-/, '').replace(/[-_](x_low|low|medium|high)$/, m => m === '-medium' ? '' : ` (${m.slice(1)})`).replace(/_/g, ' ')
/** "kokoro:af_heart" → "Heart (US ♀)"; Piper names tidied. */
export const prettyVoice = (v: string) => {
  const k = /^kokoro:([ab])([fm])_([a-z]+)$/.exec(v)
  if (!k) return prettyPiper(v.replace(/^kokoro:/, ''))
  return `${k[3]!.charAt(0).toUpperCase()}${k[3]!.slice(1)} (${k[1] === 'a' ? 'US' : 'UK'} ${k[2] === 'f' ? '♀' : '♂'})`
}

/** What the host can do for speech (the parts of GET /api/voice the voice choice needs). */
export interface VoiceHost {
  /** A host voice works at all (Kokoro or Piper). */
  ok: boolean
  /** Kokoro is installed (then the host voice is the default engine). */
  kokoroOk: boolean
  /** The host's default voice id. */
  defaultVoice: string
  voices: string[]
  /** Piper is set up — the fallback when a Kokoro render fails (absent = unknown, treated as no). */
  piperOk?: boolean
  /** It transcribes clips that may not be finished (?early=1). Absent = it does not know them. */
  early?: boolean
}
export const NO_VOICE_HOST: VoiceHost = { ok: false, kokoroOk: false, defaultVoice: '', voices: [], piperOk: false }

/** What was chosen ON THIS DEVICE (null = never chosen, so the host default applies). */
export interface StoredVoice { muted: boolean; speakReplies: boolean; engine: Engine | null; voice: string | null; pitch: number | null; rate: number | null }

const inRange = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0.5 && n <= 2
const numOrNull = (raw: string | null): number | null => {
  const n = raw === null ? NaN : Number(raw)
  return inRange(n) ? n : null
}

export function readStoredVoice(kv: KV): StoredVoice {
  const e = kv.get(VOICE_KEYS.engine)
  return {
    muted: kv.get(VOICE_KEYS.muted) === '1',
    speakReplies: kv.get(VOICE_KEYS.speakReplies) === '1',
    engine: e === 'piper' || e === 'browser' ? e : null,
    voice: kv.get(VOICE_KEYS.voice),
    pitch: numOrNull(kv.get(VOICE_KEYS.pitch)),
    rate: numOrNull(kv.get(VOICE_KEYS.rate)),
  }
}

/** The voice as resolved for speaking and for drawing the controls. */
export interface VoiceState extends VoicePrefs {
  muted: boolean
  /** Explicit opt-in to read chat replies aloud outside a live call (off by default). */
  speakReplies: boolean
  /** The chosen engine (stored, else the default). */
  engine: Engine
  /** What will actually speak: the host voice only when the host can. */
  effEngine: Engine
  host: VoiceHost
}

/** The device's choice, else the host default: the host voice when Kokoro is installed.
 *  'piper' is the stored value for "the host's voice". */
export function resolveVoice(stored: StoredVoice, host: VoiceHost): VoiceState {
  const engine: Engine = stored.engine ?? (host.kokoroOk ? 'piper' : 'browser')
  const pitch = stored.pitch ?? 1
  const rate = stored.rate ?? 1
  // A remembered voice that has since been removed falls back to the default.
  const voice = stored.voice !== null && host.voices.includes(stored.voice) ? stored.voice : ''
  return { muted: stored.muted, speakReplies: stored.speakReplies, engine, effEngine: engine === 'piper' && host.ok ? 'piper' : 'browser', voice, pitch, rate, host }
}

export interface VoicePatch { muted?: boolean; speakReplies?: boolean; engine?: Engine; voice?: string; pitch?: number; rate?: number }

/** Write the changed voice prefs (only the fields given). Returns the new stored state. */
export function writeVoicePatch(kv: KV, prev: StoredVoice, patch: VoicePatch): StoredVoice {
  const next = { ...prev }
  if (patch.muted !== undefined) { next.muted = patch.muted; kv.set(VOICE_KEYS.muted, patch.muted ? '1' : '0') }
  if (patch.speakReplies !== undefined) { next.speakReplies = patch.speakReplies; kv.set(VOICE_KEYS.speakReplies, patch.speakReplies ? '1' : '0') }
  if (patch.engine !== undefined) { next.engine = patch.engine; kv.set(VOICE_KEYS.engine, patch.engine) }
  if (patch.voice !== undefined) { next.voice = patch.voice; kv.set(VOICE_KEYS.voice, patch.voice) }
  if (patch.pitch !== undefined && inRange(patch.pitch)) { next.pitch = patch.pitch; kv.set(VOICE_KEYS.pitch, String(patch.pitch)) }
  if (patch.rate !== undefined && inRange(patch.rate)) { next.rate = patch.rate; kv.set(VOICE_KEYS.rate, String(patch.rate)) }
  return next
}

/** In words, which engine will read replies out. The host picks it by the voice id ("kokoro:" →
 *  Kokoro, else Piper) and falls back to Piper when Kokoro fails. */
export function speechEngineSentence(v: Pick<VoiceState, 'effEngine' | 'voice' | 'host'>): string {
  if (v.effEngine !== 'piper') return "your browser's own voice"
  const id = v.voice || v.host.defaultVoice
  if (isKokoro(id)) return `a local Kokoro voice on this host${v.host.piperOk ? ' (Piper if Kokoro fails)' : ''}`
  return 'a local Piper voice on this host'
}

export function sampleName(engine: Engine, voice: string, host: VoiceHost): string {
  return engine === 'piper' ? prettyVoice(voice || host.defaultVoice).replace(/\s*\(.*\)$/, '') : 'the browser voice'
}
