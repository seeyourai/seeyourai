// THE TALK SDK: createPageSDK({ profile }). Every method asks profiles.refusal() first.
//
// The microphone, voices, storage and HTTP calls are injected (dom-base.ts has the real ones;
// the dashboard adds its HTTP in src/ui/talk-dom.ts).
//
// Every method is async, but its synchronous PREFIX runs inside the caller's gesture: talk.start()
// and chat.send() prime speech before their first await, which lets Android speak the answer.

import { isMessageId, isReactionEmoji, type ReactionSummary } from '../../../../src/lib/channels/chat-reactions.ts'
import { turnSpeed, type SpeedRecord, type TurnSpeed } from './call-speed.ts'
import { elapsed, freshReplies, shouldSpeakReply, spokenNote, THREAD, toSdkLine, type ChatLine, type SdkLine, type SpokenMode } from './conversation.ts'
import {
  NO_VOICE_HOST, readStoredVoice, resolveVoice, sampleName, writeVoicePatch,
  type KV, type StoredVoice, type VoiceHost, type VoicePatch, type VoicePrefs, type VoiceState,
} from './prefs.ts'
import { hasCapability, PROFILES, refusal, SdkRefused, type Capability, type ProfileName, type SdkMethod } from './profiles.ts'
import type { Level } from './level.ts'
import { TURN_DEFAULTS } from './turns.ts'
import { HOLD_MAX_MS, type HoldEnd, type LiveDeps, type LiveOptions, type LivePhase } from './live.ts'
import { createLiveChat, type LiveChatEnd, type LiveNote, type TranscribeOptions, type Transcript } from './live-chat.ts'
import { createQuestions, GIVE_UP_MS, type Question } from './questions.ts'
import { interruptionNote } from './interruption.ts'
import { createRecorder, MIN_BLOB_BYTES, type RecDrop, type RecorderDeps, type RecPhase } from './recorder.ts'
import { createSpeaker, type SpeechMarks, type SpeechOutputs } from './speaker.ts'
import { createTurnNews, type TurnNews, type TurnReason } from './turn-news.ts'

export const SDK_VERSION = 1
export { GIVE_UP_MS }

export type TalkPhase = 'idle' | 'starting' | 'recording' | 'transcribing' | 'sending' | 'waiting' | 'speaking' | 'error'
const BUSY: ReadonlySet<TalkPhase> = new Set(['starting', 'recording', 'transcribing', 'sending'])
const QUIET: ReadonlySet<TalkPhase> = new Set(['idle', 'error', 'waiting', 'speaking'])

/** What the page knows about a bot. The owner page's roster carries more (channels…). */
export interface SdkBot { bot: string; running: boolean }

/** The HTTP side, injected (the dashboard's src/ui/talk-dom.ts wires its api.ts). Errors carry the server's message. */
export interface Transport {
  /** `o` only from live talk: `early` is asked for only when VoiceHost.early says the host knows it. */
  transcribe(audio: Blob, bot: string, o?: TranscribeOptions): Promise<Transcript>
  /** `replyTo`: the id of the message this one answers (a quote); a transport without replies may ignore it. */
  chatSend(bot: string, thread: string, text: string, replyTo?: string): Promise<{ id: string }>
  /** Pictures + a caption as one message (owner only). `files` are the browser's File objects. */
  chatAttach(bot: string, thread: string, files: unknown[], caption: string, replyTo?: string): Promise<{ id: string }>
  chatImage(bot: string, name: string): Promise<Blob>
  /** An emoji on a message (remove: take it back; omitted: toggle). Answers that message's reactions afterwards. */
  chatReact(bot: string, thread: string, id: string, emoji: string, remove?: boolean): Promise<{ reactions: ReactionSummary[] }>
  /** Keep how fast a Live turn was answered (call-speed.ts). Optional: without it nothing is kept, only shown. */
  saveSpeed?(bot: string, rec: SpeedRecord): Promise<unknown>
}

/** Live talk, for drawing. Codes only: the words are the page's. */
export interface LiveState {
  on: boolean
  phase: LivePhase
  /** Why it went off last time; null while it is on, and once something else was begun. */
  end: LiveChatEnd | null
  /** What came of the last thing said, when that was not an answer. Gone when they talk again. */
  note: LiveNote | null
  /** An error's own words, where there are any. */
  detail: string
  /** The microphone is muted (live.mute): Live is on, but nothing it hears counts. Always false while it is off. */
  micMuted: boolean
  /**
   * When the call began (ms, the SDK's clock): the moment Live went on. Null while it is off. One
   * call is one stretch of `on`: a pause, a mute or a bot talking over you does not restart it, and
   * only Live going off (or a switch of bot, which stops it) ends it.
   */
  startedAt: number | null
  /**
   * Hold to talk inside Live (live.hold): a hold is on, from live.hold() until its clip is cut (a
   * moment after live.release()). While held the mic is open even if it was muted before, and
   * `micMuted` says so. Always false while Live is off.
   */
  held: boolean
  /** While held: when the hold will be sent by itself (ms, the SDK's clock; its limit, holdMaxMs). Else null. */
  heldUntil: number | null
  /** How the last hold ended (live.ts HoldEnd); null once a new hold begins, and while Live is off. */
  holdEnd: HoldEnd | null
  /**
   * The hold that is on is latched (live.ts LATCHED: a tap released with `latch`, or live.latch()):
   * on with no finger on it until the next live.release(). Only while `held`; always false while off.
   */
  latched: boolean
}
/** What this page lacks for live talk: https, a browser that records, a recorder with a `meter`. */
export type LiveMissing = 'secure' | 'mic' | 'meter'
const LIVE_OFF: LiveState = { on: false, phase: 'off', end: null, note: null, detail: '', micMuted: false, startedAt: null, held: false, heldUntil: null, holdEnd: null, latched: false }

export interface SdkState {
  bot: string | null
  phase: TalkPhase
  /** A sentence about the last thing that happened ('' = nothing to say). */
  status: string
  /** The last question: what was heard (or typed). */
  heard: string
  heardTyped: boolean
  /** The bot's answers to the last question, as raw lines (markers intact, for drawing pictures). */
  replies: ChatLine[]
  /** When we started waiting for an answer (null = not waiting). */
  waitStart: number | null
  speaking: boolean
  autoSpeak: boolean
  /** This browser can record at all (secure page + MediaRecorder). */
  mic: boolean
  voice: VoiceState
  /** While it is on, `phase` above moves with it ('recording' = it is listening). */
  live: LiveState
  /**
   * How fast each Live turn on this page was answered (call-speed.ts), by the id of the first line
   * of its answer. This bot's, since the page opened it; forgotten when the bot changes.
   */
  speeds: Readonly<Record<string, TurnSpeed>>
}

export interface SdkInfo {
  bot: string | null
  sdk: number
  profile: ProfileName
  mic: boolean
  voices: string[]
}

export interface SdkEvents {
  /** The talk state moved. */
  talk: { phase: TalkPhase; heard: string; status: string }
  /** The bot answered the last question. */
  reply: SdkLine
  /** Any line the page had not seen yet (history included on first load). */
  line: SdkLine
  /** Live talk moved. */
  live: LiveState
  /** One turn after the other, holding or live: for an avatar (turn-news.ts). */
  turn: TurnNews
  /** How loud the mic is while recording, ~30 a second; null when the take ends. Draw it directly: it is not state. */
  level: Level | null
  /** How fast a Live turn was answered (call-speed.ts), once per sent turn. */
  speed: { bot: string; replyId: string | null; speed: TurnSpeed }
}

export interface SpeakOptions {
  pitch?: number
  rate?: number
  voice?: string
  /** The first sound is about to be heard: once per call, however many pieces (live talk's turn.speaking()). Not over the bridge. */
  onStart?: () => void
}
export interface SendOptions {
  /**
   * Don't treat the bot's next lines as "the answer" (no replies panel, not read
   * aloud). The owner's chat view: the person is reading, not listening.
   */
  quiet?: boolean
  /** The id of a message on the thread this one replies to (shown as a quote). */
  replyTo?: string
}

/** The SDK, as every page sees it. */
export interface PageSDK<B extends SdkBot = SdkBot> {
  readonly profile: ProfileName
  readonly version: number
  /** Does this page have a UI capability? */
  can(cap: Capability): boolean
  /** Why a method would be refused (null = allowed). */
  refusal(method: SdkMethod): string | null
  getState(): SdkState
  /** Called after every state change (for useSyncExternalStore). */
  subscribe(fn: () => void): () => void
  on<K extends keyof SdkEvents>(event: K, fn: (data: SdkEvents[K]) => void): () => void

  info(): Promise<SdkInfo>
  talk: {
    /** Start holding (push-to-talk down). */
    start(): Promise<void>
    /** Let go: transcribe on this host and send (the last word is still recorded for a moment). */
    stop(): Promise<void>
    /** Throw it away: nothing is sent. Works while held and just after letting go. */
    cancel(): Promise<void>
    /** Read answers to spoken/typed questions aloud (default true). */
    autoSpeak(on: boolean): Promise<boolean>
    /** Say the last answer again (an explicit ask: plays even when muted). */
    replay(): Promise<void>
  }
  live: {
    /** Talk hands-free until stop(). Call it inside a tap. Refused while a recording is on its way. */
    start(): Promise<void>
    /** Off, at once: the mic is closed, and nothing is sent that was not sent yet. */
    stop(): Promise<void>
    /** Why it can never start on this page; null = it can. */
    missing(): LiveMissing | null
    /**
     * Mute (true), unmute (false) or toggle (omitted) the MICROPHONE while Live is on: nothing it
     * hears counts (no turn, nothing sent, a sentence under way is dropped), the bot may still
     * speak, and Live stays on. Resolves to whether it is muted now. Not on: resolves false and
     * does nothing. Muting ends with Live. Separate from `talk.autoSpeak` (the bot's voice).
     */
    mute(on?: boolean): Promise<boolean>
    /**
     * Hold to talk without leaving Live (push-to-talk inside the call): the mic opens (unmuted, if
     * it was muted) for ONE turn that lasts exactly as long as the hold: no pause ends it, only
     * release() (or the generous holdMaxMs, which sends it). Holding while the bot speaks talks over
     * it. Resolves false when it cannot be held now: Live is off or opening, paused, or busy with the
     * last turn (it is being transcribed, sent and answered). Call it inside the press.
     */
    hold(): Promise<boolean>
    /**
     * Let go: the held turn ends now, without waiting for a pause (it keeps recording a short tail,
     * as hold-to-talk does), and is sent if anything was said in it; `{ send: false }` throws it
     * away. A release very soon after the press is a tap: nothing is sent. The mic is then as it
     * was before the hold (muted again, if it was muted). `live.holdEnd` says how it ended.
     * Resolves false when nothing was held. `{ latch: true }`: a tap (released very soon after the
     * press) does not send nothing: it LATCHES the hold, which stays on with no finger on it, and
     * `live.latched` says so, until the next release() (never a tap: it sends). See live.ts LATCHED.
     */
    release(o?: { send?: boolean; latch?: boolean }): Promise<boolean>
    /**
     * A latched turn without a press (live.ts LATCHED): the mic opens as live.hold() opens it and
     * stays open, with no pause ending it, until live.release() sends it. A hold already on is
     * latched. For a toggle with no press to time (a screen reader, a call notification's Unmute).
     * Resolves false when it cannot be held now (as live.hold()).
     */
    latch(): Promise<boolean>
  }
  chat: {
    send(text: string, o?: SendOptions): Promise<{ id: string }>
    attach(files: unknown[], caption?: string, o?: SendOptions): Promise<{ id: string }>
    lines(limit?: number): Promise<SdkLine[]>
    image(name: string): Promise<Blob>
    /** Put `emoji` on line `id` (remove: take it back; omitted: toggle). Needs the 'react' capability. */
    react(id: string, emoji: string, remove?: boolean): Promise<{ reactions: ReactionSummary[] }>
  }
  /** 'muted' also in live talk when it is not listening just now: nothing is said over anybody. */
  speak(text: string, o?: SpeakOptions): Promise<'done' | 'muted'>
  hush(): Promise<void>
  voice: {
    get(): Promise<VoiceState>
    /** Change voice prefs (saved on this device). sample: say a short line in the new voice. */
    set(patch: VoicePatch, o?: { sample?: boolean }): Promise<VoiceState>
    /** "Hi! This is Heart." in the current voice. */
    sample(): Promise<void>
  }
  bots: {
    list(): Promise<B[]>
    select(name: string): Promise<void>
  }
}

export interface SdkCallbacks {
  /** An answer landed. */
  onReply?: () => void
  /** bots.select (owner): the page navigates. */
  onSelectBot?: (bot: string) => void
  /** Re-read the thread now (after our own send), instead of waiting for the socket. */
  refreshThread?: () => void
  /** A reaction landed: show the line's new reactions without waiting for the socket. */
  onReactions?: (id: string, reactions: ReactionSummary[]) => void
}

export interface PageSdkOptions {
  profile: ProfileName
  bot: string | null
  kv: KV
  transport: Transport
  /** Live talk needs `meter`; `onHidden` ends it by itself; `cue` plays clap clap's cues (`live.clap`). */
  recorder: RecorderDeps & Pick<Partial<LiveDeps>, 'onHidden' | 'hidden' | 'cue'>
  /** Pauses and limits of live talk. */
  live?: LiveOptions
  /** Keep the screen on until the returned function is called (while live talk is on). */
  stayAwake?(): () => void
  speech: SpeechOutputs
  mic: boolean
  /** "The microphone needs https" vs "this browser cannot record". */
  secure: boolean
  now?: () => number
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (t: unknown) => void
  callbacks?: SdkCallbacks
  /**
   * Appended to every SPOKEN question, whatever the mode. Left out: the dashboard's note, which
   * says how it was spoken (spokenNote). An app whose server frames every line itself passes ''.
   */
  spokenSuffix?: string
}

/** What the page that HOSTS the SDK feeds it. */
export interface SdkHost<B extends SdkBot> {
  setBot(bot: string | null): void
  /** The thread, in thread order (from useChatThread). */
  setLines(lines: readonly ChatLine[]): void
  setVoiceHost(h: VoiceHost): void
  setBots(bots: readonly B[]): void
  setCallbacks(c: SdkCallbacks): void
  /**
   * Say a line nobody asked for as the call begins (the page's greeting): through the same voice and
   * the same turn as a bot's reply, so it can be talked over. false = not said (Live is off or not
   * listening, the person is talking, or the voice is muted). The first question of the call then
   * tells the bot what was said.
   */
  greet(text: string): Promise<boolean>
  /** Where Live runs: 'app-call' = a call inside the See Your AI app (the note says so); null = the browser. */
  setSurface(s: 'app-call' | null): void
  /** The page was hidden or is closing: drop a hold, send a finished question now, hand the mic back. */
  hidden(): void
  /**
   * Limits for the NEXT live talk, over PageSdkOptions.live (null: back to those); a live talk
   * already on keeps the ones it began with. An app that holds the microphone for the page
   * (a call) uses it for `keepWhenHidden` and a longer `idleOffMs`.
   */
  setLive(patch: LiveOptions | null): void
  /** Live talk is on and was begun with `keepWhenHidden`: a page that is merely hidden need not call hidden(). */
  keepsWhenHidden(): boolean
  releaseMic(): void
  dispose(): void
}

export function createPageSDK<B extends SdkBot = SdkBot>(o: PageSdkOptions): { sdk: PageSDK<B>; host: SdkHost<B> } {
  const profile = PROFILES[o.profile]
  const now = o.now ?? Date.now
  const setT = o.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
  const clearT = o.clearTimeout ?? (t => clearTimeout(t as ReturnType<typeof setTimeout>))
  let cb: SdkCallbacks = { ...(o.callbacks ?? {}) }
  let surface: 'app-call' | null = null

  // ---- state
  let bot = o.bot
  let voiceHost: VoiceHost = NO_VOICE_HOST
  let stored: StoredVoice = readStoredVoice(o.kv)
  let bots: B[] = []
  let lines: readonly ChatLine[] = []

  let state: SdkState = {
    bot, phase: 'idle', status: '', heard: '', heardTyped: false, replies: [], waitStart: null,
    speaking: false, autoSpeak: true, mic: o.mic,
    voice: resolveVoice(stored, voiceHost),
    live: LIVE_OFF,
    speeds: {},
  }
  const subs = new Set<() => void>()
  const listeners = new Map<keyof SdkEvents, Set<(d: never) => void>>()
  const emit = <K extends keyof SdkEvents>(event: K, data: SdkEvents[K]) => {
    const ls = listeners.get(event) as Set<(d: SdkEvents[K]) => void> | undefined
    if (ls) for (const fn of [...ls]) { try { fn(data) } catch { /* a listener's bug is not ours */ } }
  }
  const commit = (patch: Partial<SdkState>) => {
    state = { ...state, ...patch }
    for (const fn of [...subs]) { try { fn() } catch { /* */ } }
  }
  const revoice = () => commit({ voice: resolveVoice(stored, voiceHost) })

  // ---- conversation (anchor by POSITION; see conversation.ts)
  let conv = 0 // bumps on a bot switch: anything in flight for the old bot is dropped
  let anchor: string | null = null
  let handled = new Set<string>()
  /** The lines this page sent: any other question on the thread was asked elsewhere. */
  let mine = new Map<string, Question>()
  let seen = new Set<string>()
  let giveUp: unknown = null
  /** The answer still to come is only shown: live talk was stopped, or talked over it. */
  let silent = false
  /** Live: a quiet line was sent after the question, and what answers that is not read aloud. */
  let quietAfter = false
  /** Bumped when live talk goes off: what was asked before that is not read aloud. */
  let offs = 0
  /** Bumped by every question, so one that was sent late does not take over from a newer one. */
  let askSeq = 0
  const questions = createQuestions({ now, setTimeout: setT, clearTimeout: clearT })
  let disposed = false
  const clearGiveUp = () => { if (giveUp !== null) { clearT(giveUp); giveUp = null } }

  // ---- talk phase
  const setPhase = (p: TalkPhase, status?: string) => {
    const changed = p !== state.phase
    if (!changed && (status === undefined || status === state.status)) return
    commit(status === undefined ? { phase: p } : { phase: p, status })
    if (changed && QUIET.has(p)) recorder.scheduleRelease()
    emit('talk', { phase: state.phase, heard: state.heard, status: state.status })
  }

  // ---- what an avatar follows
  const news = createTurnNews(n => emit('turn', n), now)
  const speaker = createSpeaker(o.speech, { now, setTimeout: setT, clearTimeout: clearT })
  /** True while a live-call reply (not greet/sample) is being spoken by speaker. */
  let speakingReply = false
  /** One-line note prepended to the next sent live-call turn when a spoken reply was cut off. */
  let interruptedNote: string | null = null
  /** Stop what is being said. */
  const cut = () => {
    news.cut()
    liveChat.quiet()
    const info = speaker.hush()
    if (info && speakingReply && liveChat.on) interruptedNote = interruptionNote(info)
  }
  /** The voice has stopped, or there was none. */
  const spoken = () => {
    if (state.waitStart !== null) news.step('thinking')
    else if (state.phase === 'recording') news.step('listening') // a late answer, while the next question was held
    else if (!BUSY.has(state.phase)) news.end('done')
  }
  speaker.onChange(speaking => {
    commit({ speaking })
    if (liveChat.on) return // it moves its own phase on
    if (!speaking && news.speaking) spoken()
    if (speaking && (state.phase === 'waiting' || state.phase === 'idle')) setPhase('speaking')
    else if (!speaking && state.phase === 'speaking') setPhase('idle')
  })

  const ask = (id: string, heard: string, typed: boolean, unsaid = false) => {
    try { cb.refreshThread?.() } catch { /* */ }
    anchor = id
    silent = unsaid
    quietAfter = false
    askSeq++
    if (typed) news.begin('typed')
    commit({ replies: [], heard, heardTyped: typed })
    news.step('thinking')
    waitFor()
    take() // the answer may have overtaken the response to the question
  }
  const waitFor = () => {
    clearGiveUp()
    const t = now()
    commit({ waitStart: t })
    setPhase('waiting', '')
    giveUp = setT(() => {
      giveUp = null
      if (state.phase === 'waiting' && state.waitStart === t && !liveChat.on) { // (which has its own limit)
        commit({ waitStart: null })
        setPhase('idle', `No reply after ${elapsed(now() - t)}. If one arrives it will still appear here.`)
        news.end('timeout')
      }
    }, GIVE_UP_MS)
  }
  /** Send a line, and keep in mind that it was not answered yet. */
  const post = async (quiet: boolean, fn: () => Promise<{ id: string }>): Promise<{ id: string }> => {
    const q = questions.ask(quiet)
    try {
      const rec = await fn()
      mine.set(rec.id, q)
      questions.sent(q, rec.id)
      questions.lines(lines)
      return rec
    } catch (e) { questions.drop(q); throw e }
  }

  /** The note after a spoken question: fixed when the app gave one, else by how it was spoken. */
  const note = (mode: SpokenMode) => {
    // The opening line goes with the first question of the call only.
    const opened = opening ?? undefined
    if (mode !== 'clip') opening = null
    const spokenReply = shouldSpeakReply({
      inCall: mode !== 'clip' || liveChat.on,
      speakReplies: state.voice.speakReplies,
      muted: state.voice.muted,
      autoSpeak: state.autoSpeak,
    })
    return o.spokenSuffix ?? spokenNote({ mode, spokenReply, ...(opened ? { opened } : {}) })
  }
  /** What the page said aloud when this call began (host.greet), until the first question tells the bot. */
  let opening: string | null = null

  const sendAudio = async (blob: Blob) => {
    const b = bot
    const myConv = conv
    if (!b) return
    if (blob.size < MIN_BLOB_BYTES) { setPhase('idle', "I didn't catch that."); news.end('not-heard'); return }
    try {
      setPhase('transcribing')
      const t = await o.transport.transcribe(blob, b)
      if (myConv !== conv) return
      if (t.empty || !t.text) {
        setPhase('idle', t.reason === 'silence' ? 'That was silent — is the mic muted?'
          : t.reason === 'too-short' ? 'Too short — hold the button while you talk.'
            : "I didn't hear anything.")
        news.end('not-heard', t.reason)
        return
      }
      commit({ heard: t.text, heardTyped: false })
      setPhase('sending')
      const rec = await post(false, () => o.transport.chatSend(b, THREAD, t.text + note('clip')))
      if (myConv !== conv) return
      ask(rec.id, t.text, false)
    } catch (e) {
      if (myConv !== conv) return
      setPhase('error', e instanceof Error ? e.message : String(e))
      news.end('failed', state.status)
    }
  }
  /** The recorder moved: the avatar's side of it. */
  const recNews = (p: RecPhase, status?: string, drop?: RecDrop) => {
    if (p === 'recording') news.open()
    else if (p === 'transcribing') news.step('understanding')
    else if (p === 'error') news.end('mic-blocked', status)
    else if (p === 'idle') news.end(drop ?? 'cancelled')
  }

  /** The conversation the current recording belongs to. */
  let pressConv = 0
  const recorder = createRecorder(o.recorder, {
    maxRecordMs: profile.maxRecordMs,
    onPhase: (p: RecPhase, status?: string, drop?: RecDrop) => { setPhase(p, status); recNews(p, status, drop) },
    onLevel: l => { emit('level', l); if (l) news.heard(l.heard) },
    // No listener, no AudioContext.
    wantsLevel: () => !!listeners.get('level')?.size || !!listeners.get('turn')?.size,
    // The bot changed while the recorder was flushing: that question is dropped.
    onAudio: blob => { if (pressConv === conv) void sendAudio(blob) },
  })

  // ---- the gate: every method goes through here first
  const gate = (m: SdkMethod) => {
    const why = refusal(profile, m)
    if (why) throw new SdkRefused(why)
  }
  const needBot = (): string => {
    if (!bot) throw new SdkRefused('no agent to talk to')
    return bot
  }

  const sayWith = (text: string, prefs: VoicePrefs, engine = state.voice.effEngine, onStart?: () => void, marks?: SpeechMarks) => speaker.say(
    text, engine, prefs,
    () => { onStart?.(); news.step('speaking') },
    (envelope, clock) => news.piece(envelope, clock),
    marks,
  )
  /** Not an answer, but said when asked to. In live talk only while it listens, or its mic would take it for a person. */
  const sayNow = async (work: (onStart?: () => void) => Promise<unknown>): Promise<boolean> => {
    if (!liveChat.on) { news.begin('say'); await work(); return true }
    let over!: () => void
    const done = new Promise<void>(r => { over = r })
    if (!liveChat.say(async turn => { try { await work(() => turn.speaking()) } finally { over() } })) return false
    await done
    return true
  }

  // ---- live talk: the loop is in live-chat.ts
  let awake: (() => void) | null = null
  const setLive = (patch: Partial<LiveState>) => {
    commit({ live: { ...state.live, ...patch } })
    emit('live', state.live)
  }
  /** Why the turn before this one ended. */
  let lastTurn: TurnReason | undefined
  /** What was shown while busy when they began to talk over it (live talk), to show again if that came to nothing. */
  let thinking: TalkPhase | null = null
  /** live.start() is under way: a listener may not open the microphone as well. */
  let starting = false
  /** host.setLive(): limits for the next live talk. */
  let liveOver: LiveOptions = {}
  /** Whether the live talk that is on began with keepWhenHidden. */
  let liveKeeps = false
  const rec = o.recorder
  const liveChat = createLiveChat({
    // One by one: an app's recorder may be a class instance.
    mic: {
      getStream: () => rec.getStream(),
      makeRecorder: (s, mime) => rec.makeRecorder(s, mime),
      mime: () => rec.mime(),
      now: () => rec.now(),
      setTimeout: (fn, ms) => rec.setTimeout(fn, ms),
      clearTimeout: t => rec.clearTimeout(t),
      meter(s, onDb) {
        if (!rec.meter) throw new SdkRefused('there is no level meter')
        return rec.meter(s, onDb)
      },
      meterOff: () => rec.meterOff?.(),
      onHidden: fn => rec.onHidden?.(fn) ?? (() => {}),
      ...(rec.hidden ? { hidden: () => rec.hidden!() } : {}),
      ...(rec.cue ? { cue: (c: Parameters<NonNullable<LiveDeps['cue']>>[0]) => rec.cue!(c) } : {}),
    },
    // Read when live talk starts (a getter), so setLive() reaches the next one.
    get options(): LiveOptions {
      return {
        ...(profile.maxRecordMs !== null && profile.maxRecordMs < TURN_DEFAULTS.maxTurnMs ? { maxTurnMs: profile.maxRecordMs } : {}),
        ...o.live,
        ...liveOver,
      }
    },
    questions,
    transcribe: (audio, so) => o.transport.transcribe(audio, needBot(), so),
    early: () => voiceHost.early === true,
    async send(text, q, signal) {
      const b = needBot()
      const myConv = conv
      const seq = ++askSeq
      anchor = null // a line that comes meanwhile belongs to what was asked before
      quietAfter = false
      clearGiveUp()
      const prefix = interruptedNote ? `${interruptedNote}\n` : ''
      interruptedNote = null
      const rec = await o.transport.chatSend(b, THREAD, prefix + text + note(surface ? 'call' : 'live'))
      mine.set(rec.id, q)
      questions.sent(q, rec.id)
      if (myConv !== conv || seq !== askSeq || disposed) return
      try { cb.refreshThread?.() } catch { /* */ }
      anchor = rec.id
      silent = signal.aborted
      if (!signal.aborted) news.step('thinking')
      // Stopped while it was being sent: the answer is still waited for, silently.
      if (!signal.aborted || (!liveChat.on && state.phase === 'idle')) waitFor()
      take()
    },
    say(l, onStart, marks) {
      const v = state.voice
      if (!shouldSpeakReply({ inCall: true, speakReplies: v.speakReplies, muted: v.muted, autoSpeak: state.autoSpeak })) return Promise.resolve()
      speakingReply = true
      return sayWith(l.text, { voice: v.voice, pitch: v.pitch, rate: v.rate }, undefined, onStart, marks)
        .finally(() => { speakingReply = false })
    },
    onSpeed(marks, replyId) {
      const b = bot
      if (!b || disposed) return
      const speed = turnSpeed(marks)
      if (replyId !== null) commit({ speeds: { ...state.speeds, [replyId]: speed } })
      emit('speed', { bot: b, replyId, speed })
      const rec: SpeedRecord = { ...speed, replyId, surface: surface ? 'app-call' : 'browser' }
      // Kept on the host when it can (a bonus: a call never waits on it, or fails for it).
      try { void o.transport.saveSpeed?.(b, rec)?.catch(() => { /* */ }) } catch { /* */ }
    },
    aloud: () => shouldSpeakReply({ inCall: true, speakReplies: state.voice.speakReplies, muted: state.voice.muted, autoSpeak: state.autoSpeak }),
    hush: cut,
    silence: () => { silent = true },
    onPhase(p, end, detail, unsent) {
      if (p !== 'opening' && p !== 'off' && !awake) { try { awake = o.stayAwake?.() ?? null } catch { /* a bonus */ } }
      if (p === 'off') {
        interruptedNote = null
        try { awake?.() } catch { /* */ }
        awake = null
        silent = true // off means quiet: until the next question
        opening = null
        offs++
        // A question already asked is still being answered; that phase ends itself.
        const waiting = state.phase === 'waiting' && state.waitStart !== null && end !== 'timeout'
        if (!waiting) { clearGiveUp(); commit({ waitStart: null }); setPhase('idle', '') }
        setLive({ on: false, phase: 'off', micMuted: false, startedAt: null, held: false, heldUntil: null, holdEnd: null, latched: false, end: end ?? 'stopped', note: unsent ? 'not-sent' : null, detail: detail ?? '' })
        news.end(end ?? 'stopped', detail)
        return
      }
      const was = state.live.phase
      // They talked while it thought (live.ts BUSY STILL LISTENS): what it was doing is shown again
      // if that came to nothing (`unsent` false: no new line on its way).
      const back = p === 'busy' && was === 'hearing' && !unsent ? thinking : null
      thinking = p === 'hearing' && was === 'busy' ? state.phase : null
      if (p === 'opening') setPhase('starting', '')
      else if (p === 'listening' || p === 'hearing') setPhase('recording', '')
      else if (back) setPhase(back)
      else if (p === 'speaking') setPhase('speaking', '')
      else if (p === 'paused') setPhase('idle', '')
      setLive({ on: true, phase: p, startedAt: state.live.on ? state.live.startedAt : now(), ...(p === 'hearing' ? { note: null, detail: '' } : {}) })
      if (p === 'listening') {
        if (was === 'opening') news.open()
        else { news.step('listening', lastTurn); lastTurn = undefined }
      } else if (p === 'hearing') { lastTurn = undefined; news.step('hearing') }
      else if (back) news.step(back === 'transcribing' ? 'understanding' : back === 'speaking' ? 'speaking' : 'thinking')
      else if (p === 'paused') { lastTurn = undefined; news.step('paused') }
    },
    onStep(s) {
      if (s === 'transcribing') { lastTurn = 'done'; setPhase('transcribing'); news.step('understanding') }
      else if (s === 'sending') { if (state.live.note === 'queued') setLive({ note: null }); setPhase('sending') }
      else if (s === 'queued') { setPhase('waiting', ''); news.step('thinking') }
      else if (s === 'reading') setPhase('speaking')
      // ('waiting' began in send(), with its clock)
    },
    onMute(muted) { setLive({ micMuted: muted }) },
    // (One change: the mic and the hold together, so the state never shows the mic open with no hold.)
    onHold(held, how, until) {
      setLive(held
        ? { held: true, heldUntil: until ?? now() + HOLD_MAX_MS, holdEnd: null, latched: false, micMuted: liveChat.muted }
        : { held: false, heldUntil: null, holdEnd: how, latched: false, micMuted: liveChat.muted })
    },
    onLatch() { setLive({ latched: true }) },
    onNote(n, detail) {
      if (n === 'not-heard' || n === 'failed') lastTurn = n
      setLive({ note: n, detail: detail ?? '' })
    },
    onHeard: text => commit({ heard: text, heardTyped: false, replies: [] }),
    onLevel: l => emit('level', l),
  })

  const sample = () => {
    const v = state.voice
    if (v.muted) return
    // Not over an answer, and not even primed: that would end the clip that plays.
    if (liveChat.on && liveChat.phase !== 'listening') return
    if (!liveChat.on) cut()
    speaker.prime()
    void sayNow(onStart => sayWith(`Hi! This is ${sampleName(v.effEngine, v.voice, v.host)}.`, { voice: v.voice, pitch: v.pitch, rate: v.rate }, undefined, onStart))
  }

  /** Asked to be quiet: nothing follows. */
  const quiet = () => {
    cut()
    if (!liveChat.on && state.waitStart === null && !BUSY.has(state.phase)) news.end('stopped')
  }
  const sending = () => {
    cut()
    speaker.prime()
    if (state.live.end) setLive(LIVE_OFF)
  }
  /** Nothing follows what was cut off. */
  const notSent = (e: unknown): never => { if (news.last === 'interrupted' && !liveChat.on) news.end('failed'); throw e }
  const afterSend = (id: string, heard: string, quiet: boolean, unsaid: boolean) => {
    if (liveChat.on) {
      // The turn that waits keeps its place: this line is answered after it.
      try { cb.refreshThread?.() } catch { /* */ }
      const waiting = state.phase === 'sending' || state.phase === 'waiting'
      if (quiet) { if (waiting) quietAfter = true; else anchor = null; return }
      if (waiting) return
      anchor = id
      askSeq++
      silent = unsaid
      quietAfter = false
      commit({ replies: [], heard, heardTyped: true })
      take()
    } else if (quiet) {
      try { cb.refreshThread?.() } catch { /* */ }
      anchor = null
      clearGiveUp()
      commit({ waitStart: null })
      setPhase('idle', '')
      news.end('stopped')
    } else ask(id, heard, true, unsaid)
  }

  /** The bot's lines that answer the last question. */
  const take = () => {
    const asked = anchor === null ? undefined : mine.get(anchor)
    const open = !!asked && questions.waits(asked) // before these lines answer it
    questions.lines(lines)
    const fresh = freshReplies(lines, anchor, handled, mine, open)
    if (!fresh.length) return
    const b = bot ?? ''
    for (const l of fresh) handled.add(l.id)
    clearGiveUp()
    commit({ replies: [...state.replies, ...fresh], waitStart: null, status: '' })
    for (const l of fresh) emit('reply', toSdkLine(b, l))
    const v = state.voice
    if (silent) { /* shown, not said */ }
    else if (liveChat.on) liveChat.reply(fresh)
    else if (shouldSpeakReply({ inCall: false, speakReplies: v.speakReplies, muted: v.muted, autoSpeak: state.autoSpeak })) {
      news.begin('say')
      for (const l of fresh) void sayWith(l.text, { voice: v.voice, pitch: v.pitch, rate: v.rate })
    }
    if (quietAfter) { anchor = null; quietAfter = false }
    try { cb.onReply?.() } catch { /* */ }
    if (liveChat.on) return
    if (state.phase === 'waiting' && !speaker.speaking) setPhase('idle')
    if (!speaker.speaking) spoken()
  }

  const sdk: PageSDK<B> = {
    profile: o.profile,
    version: SDK_VERSION,
    can: cap => hasCapability(profile, cap),
    refusal: m => refusal(profile, m),
    getState: () => state,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn) } },
    on(event, fn) {
      let set = listeners.get(event)
      if (!set) { set = new Set(); listeners.set(event, set) }
      const s = set as Set<typeof fn>
      s.add(fn)
      if (event === 'level' || event === 'turn') recorder.startMeter()
      return () => { s.delete(fn) }
    },

    async info() {
      gate('info')
      return { bot, sdk: SDK_VERSION, profile: o.profile, mic: o.mic, voices: [...voiceHost.voices] }
    },
    talk: {
      async start() {
        gate('talk.start')
        if (!o.mic) {
          throw new SdkRefused(o.secure ? 'this browser cannot record'
            : 'the microphone needs a secure (https) page')
        }
        const ifLive = () => { if (starting || liveChat.on) throw new SdkRefused('live talk is on') }
        ifLive()
        // Busy with the last question — except in its tail: that press resumes it (recorder.ts).
        if (!bot || (BUSY.has(state.phase) && !recorder.tailing)) return
        cut()            // a new question stops the previous answer mid-sentence
        speaker.prime()  // banks the user activation while we genuinely hold one
        pressConv = conv
        if (state.live.end) setLive(LIVE_OFF)
        if (!recorder.tailing) news.begin('hold')
        ifLive() // (a listener may have started it just now)
        recorder.press()
      },
      async stop() { gate('talk.stop'); recorder.release() },
      async cancel() { gate('talk.cancel'); recorder.cancel() },
      async autoSpeak(on) { gate('talk.autoSpeak'); commit({ autoSpeak: !!on }); return !!on },
      async replay() {
        gate('talk.replay')
        if (!liveChat.on) cut()
        const v = state.voice
        const replies = state.replies
        if (!replies.length) return
        void sayNow(onStart => Promise.all(replies.map(r => sayWith(r.text, { voice: v.voice, pitch: v.pitch, rate: v.rate }, undefined, onStart))))
      },
    },

    live: {
      async start() {
        gate('live.start')
        if (!o.mic) {
          throw new SdkRefused(o.secure ? 'this browser cannot record'
            : 'the microphone needs a secure (https) page')
        }
        if (!o.recorder.meter) throw new SdkRefused('there is no level meter')
        needBot()
        if (disposed || starting || liveChat.on) return
        if (BUSY.has(state.phase)) throw new SdkRefused('busy with the last question')
        starting = true
        let on: Promise<void>
        try {
          cut()
          speaker.prime()
          recorder.releaseMic() // one open stream at a time: some phones have no second one
          clearGiveUp()
          lastTurn = undefined
          commit({ waitStart: null, live: LIVE_OFF })
          news.begin('live')
          if (disposed) return
          liveKeeps = (liveOver.keepWhenHidden ?? o.live?.keepWhenHidden) === true
          on = liveChat.start()
        } finally { starting = false }
        await on
      },
      async stop() { gate('live.stop'); liveChat.stop('stopped') },
      async mute(on) {
        gate('live.mute')
        if (on !== undefined && typeof on !== 'boolean') throw new SdkRefused('mute takes true, false or nothing')
        return liveChat.mute(on)
      },
      async hold() { gate('live.hold'); return liveChat.hold() },
      async release(ro) {
        gate('live.release')
        if (ro !== undefined && (typeof ro !== 'object' || ro === null || (ro.send !== undefined && typeof ro.send !== 'boolean') || (ro.latch !== undefined && typeof ro.latch !== 'boolean'))) throw new SdkRefused('release takes { send?: boolean, latch?: boolean }')
        return liveChat.release(ro?.send ?? true, ro?.latch ?? false)
      },
      async latch() { gate('live.latch'); return liveChat.latch() },
      missing: () => (!o.mic ? (o.secure ? 'mic' : 'secure') : o.recorder.meter ? null : 'meter'),
    },

    chat: {
      async send(text, so) {
        gate('chat.send')
        const b = needBot()
        if (typeof text !== 'string' || !text.trim()) throw new SdkRefused('there is nothing to send')
        // Inside the send gesture: stop the last answer, bank the activation.
        sending()
        commit({ status: '' })
        const myConv = conv
        const myOffs = offs
        const rec = await post(!!so?.quiet, () => o.transport.chatSend(b, THREAD, text, so?.replyTo || undefined)).catch(notSent)
        if (myConv === conv) afterSend(rec.id, text, !!so?.quiet, myOffs !== offs)
        return { id: rec.id }
      },
      async attach(files, caption = '', so) {
        gate('chat.attach')
        const b = needBot()
        if (!Array.isArray(files) || files.length === 0) throw new SdkRefused('there is no picture to send')
        sending()
        const myConv = conv
        const myOffs = offs
        const rec = await post(!!so?.quiet, () => o.transport.chatAttach(b, THREAD, files, caption, so?.replyTo || undefined)).catch(notSent)
        if (myConv === conv) afterSend(rec.id, caption, !!so?.quiet, myOffs !== offs)
        return { id: rec.id }
      },
      async lines(limit = 30) {
        gate('chat.lines')
        const b = bot ?? ''
        const n = Math.max(1, Math.min(100, Math.floor(limit) || 30))
        return lines.slice(-n).map(l => toSdkLine(b, l))
      },
      async image(name) { gate('chat.image'); return o.transport.chatImage(needBot(), name) },
      async react(id, emoji, remove) {
        gate('chat.react')
        const b = needBot()
        if (!isMessageId(id) || !lines.some(l => l.id === id)) throw new SdkRefused('there is no such line to react to')
        if (!isReactionEmoji(emoji)) throw new SdkRefused('a reaction is one emoji')
        const r = await o.transport.chatReact(b, THREAD, id, emoji, remove)
        const reactions = Array.isArray(r?.reactions) ? r.reactions : []
        try { cb.onReactions?.(id, reactions) } catch { /* */ }
        return { reactions }
      },
    },

    async speak(text, so = {}) {
      gate('speak')
      const v = state.voice
      if (v.muted) return 'muted'
      const clamp = (n: number | undefined, d: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(2, Math.max(0.5, n)) : d)
      const named = so.voice && voiceHost.voices.includes(so.voice) ? so.voice : null
      const said = await sayNow(onStart => sayWith(String(text), { voice: named ?? v.voice, pitch: clamp(so.pitch, v.pitch), rate: clamp(so.rate, v.rate) },
        named && voiceHost.ok ? 'piper' : v.effEngine, () => { onStart?.(); so.onStart?.() }))
      return said ? 'done' : 'muted'
    },
    async hush() { gate('hush'); quiet() },

    voice: {
      async get() { gate('voice.get'); return state.voice },
      async set(patch, vo) {
        gate('voice.set')
        stored = writeVoicePatch(o.kv, stored, patch ?? {})
        revoice()
        if (patch?.muted === true) quiet()
        if (vo?.sample) sample()
        return state.voice
      },
      async sample() { gate('voice.sample'); sample() },
    },

    bots: {
      async list() {
        gate('bots.list')
        return bots.map(b => ({ ...b }))
      },
      async select(name) {
        gate('bots.select')
        if (!bots.some(b => b.bot === name)) throw new SdkRefused(`no agent called ${name}`)
        if (name !== bot) cb.onSelectBot?.(name)
      },
    },
  }

  const host: SdkHost<B> = {
    setBot(b) {
      if (b === bot) return
      liveChat.stop('bot-changed')
      recorder.cancel() // a question for the old bot must not reach the new one (held, or in its tail)
      bot = b
      conv++
      anchor = null
      handled = new Set()
      mine = new Map()
      seen = new Set()
      lines = []
      questions.reset()
      silent = quietAfter = false
      clearGiveUp()
      cut()
      interruptedNote = null
      news.end('bot-changed')
      commit({ bot, replies: [], heard: '', heardTyped: false, status: '', waitStart: null, voice: resolveVoice(stored, voiceHost), speeds: {} })
      setPhase('idle')
    },
    setLines(next) {
      lines = next
      const b = bot ?? ''
      for (const l of next) {
        if (seen.has(l.id)) continue
        seen.add(l.id)
        emit('line', toSdkLine(b, l))
      }
      take()
    },
    setVoiceHost(h) { voiceHost = h; revoice() },
    setBots(list) { bots = [...list] },
    setCallbacks(c) { cb = { ...cb, ...c } },
    setSurface(s) { surface = s },
    async greet(text) {
      const t = text.trim()
      const v = state.voice
      if (!t || !liveChat.on || !shouldSpeakReply({ inCall: true, speakReplies: v.speakReplies, muted: v.muted, autoSpeak: state.autoSpeak })) return false
      // Set as it begins, not when it ends: talking over it sends the first question at once.
      const said = await sayNow(onStart => sayWith(t, { voice: v.voice, pitch: v.pitch, rate: v.rate }, undefined, () => { if (liveChat.on) opening = t; onStart?.() }))
      return said
    },
    setLive(patch) { liveOver = patch ? { ...patch } : {} },
    keepsWhenHidden: () => liveChat.on && liveKeeps,
    hidden() {
      liveChat.hide()
      recorder.hide()
    },
    releaseMic() { recorder.releaseMic() },
    dispose() {
      disposed = true
      liveChat.stop('stopped')
      conv++
      clearGiveUp()
      questions.reset()
      recorder.dispose()
      cut()
      interruptedNote = null
      news.end('stopped')
      subs.clear()
    },
  }

  return { sdk, host }
}
