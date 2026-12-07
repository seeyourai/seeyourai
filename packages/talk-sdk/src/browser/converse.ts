// A CONVERSATION OVER AN APP'S OWN SERVER: hold to talk, live talk and typing, for a page whose
// server returns the bot's answer, and its voice if it has one, in one go. Pure: the microphone,
// the clock and every call are injected, so it runs under `bun test`.
//
//   hear(audio)       → what was said ('' = nothing)
//   ask(text)         → the line's id on the bot's thread
//   waitReply(after)  → the answer after that line, or null (not yet: it is asked again)
//   play(reply)       → its sound, on the page's own player (a face, an orb); resolves when ended
//
// SENTENCE BY SENTENCE: with `renderPiece` and `playPiece`, an answer that comes WITHOUT a sound
// is cut into pieces (sentences.ts) and said one after the other, the next fetched while one
// plays (pieces.ts): the first sound is one sentence away, not one whole answer. An answer that
// brings its own `audio` is played as it is, and nothing more is fetched for it. No piece is
// stepped over: what cannot be said goes to `sayRest` (with a `fallback` event), or is an error
// with the failure that ended the pieces.
//
// The talk SDK (sdk.ts) follows a whole thread and renders speech itself; this is the small loop
// for an app that does both on its server (docs/talk-sdk.md). Both tell an avatar what is going
// on with the same events (turn-news.ts). One question at a time: while one is being understood
// or answered, another is refused; once its answer is here (being said, or its first piece
// readied), a new one cuts it off.

import { speakable } from '../../../../src/lib/voice/speech-text.ts'
import { END_PAUSE_MS, endpointOf } from './endpoint.ts'
import type { Level } from './level.ts'
import { createLive, type ClapNews, type Live, type LiveDeps, type LiveEnd, type LiveOptions, type LiveTurn } from './live.ts'
import { MAX_GAP_MS, playPieces } from './pieces.ts'
import { createRecorder, MIN_BLOB_BYTES, type RecDrop, type RecorderDeps } from './recorder.ts'
import { splitSpeech } from './sentences.ts'
import type { SpeechEnvelope } from './speaker.ts'
import { createTurnNews, type TurnNews } from './turn-news.ts'

/** An answer. Anything else the app's server sends with it rides along (`R extends …`). */
export interface ConverseReply {
  id: string
  text: string
  /** Its sound, whatever `play` takes. None: the answer is shown, not heard (or, with `renderPiece`, said piece by piece). */
  audio?: unknown
  /** How loud it is, for an avatar: sent with the first `speaking`. */
  envelope?: SpeechEnvelope | null
  /** The words to read aloud, as they are, when they are not `text` (said piece by piece). */
  speech?: string
}

/** One piece of an answer, rendered (`renderPiece`). */
export interface ConversePiece {
  /** Whatever `playPiece` takes. */
  clip: unknown
  /** How loud it is, for an avatar: told when it starts to sound (a promise: when it is known). */
  envelope?: SpeechEnvelope | Promise<SpeechEnvelope | null> | null
  /** The engine that spoke it, and whether that is not the one asked for (pieces.ts: ONE VOICE). */
  engine?: string | null
  fellBack?: boolean
}

export interface ConverseIO<R extends ConverseReply = ConverseReply> {
  /** `early`: the clip so far, at a pause (only with `early: true` in the options). */
  hear(audio: Blob, o: { signal: AbortSignal; early?: boolean }): Promise<string>
  /** Aborted: stopped before it was sent, so do not send it. */
  ask(text: string, o: { signal: AbortSignal }): Promise<string>
  /** One look (a long poll is best). null = nothing yet. */
  waitReply(after: string, o: { signal: AbortSignal }): Promise<R | null>
  /** Call onStart right before it is audible. Must settle soon after stop(). */
  play(reply: R, o: { signal: AbortSignal; onStart(): void }): Promise<void>
  /** Stop the sound now. */
  stop(): void
  /**
   * Optional, with `playPiece` (one without the other throws): render one piece of `reply`, an
   * answer that came without `audio` (a server that will not voice any text a page sends can
   * check it is a piece of that line), the `index`th `of` them. `engine`: stay with this one
   * (null = the voice's own). Reject with the HTTP status as `status`; with `retry: false` (or a
   * 4xx) it is not asked for again.
   */
  renderPiece?(text: string, o: { signal: AbortSignal; engine: string | null; reply: R; index: number; of: number }): Promise<ConversePiece>
  /** Play a rendered piece; resolves when it has ended. Must settle soon after stop(). */
  playPiece?(piece: ConversePiece, o: { signal: AbortSignal }): Promise<void>
  /**
   * Optional: say what the pieces could not (another voice: the browser's), from the first piece
   * not said on. Must stop when `signal` aborts or stop() is called. Each hand-over is a
   * `fallback` event. Without it, what was not said is an `error` (during 'play'), never
   * silence: the words are on the page.
   */
  sayRest?(text: string, o: { signal: AbortSignal }): Promise<void>
  /**
   * Optional: the words of `reply` to say piece by piece. Default: `reply.speech` as it is, else
   * speakable(`reply.text`). '' = nothing to say.
   */
  speechText?(reply: R): string
}

export type ConversePhase = 'idle' | 'starting' | 'recording' | 'listening' | 'hearing' | 'understanding' | 'thinking' | 'speaking' | 'paused'
/** What came of the last try, when it was not an answer. Codes: the words are the page's. */
export type ConverseNote = RecDrop | LiveEnd | 'not-heard' | 'failed' | 'timeout'

export interface ConverseState {
  phase: ConversePhase
  /** Live talk is on: the mic stays open between turns. Show that it is, all the time. */
  live: boolean
  /** The microphone is muted (live.mute()): live talk is on, but nothing it hears counts. Always false while it is off. */
  micMuted: boolean
  /** The last thing heard or typed. */
  heard: string
  note: ConverseNote | null
}

export interface ConverseEvents<R extends ConverseReply> {
  /** One step after the other, for an avatar (turn-news.ts). */
  turn: TurnNews
  /** Mic loudness, ~30 a second while it is listened to; null when that stops. Not state. */
  level: Level | null
  heard: string
  /** An answer, also one that is not read aloud (stopped meanwhile, or no sound). */
  reply: R
  /**
   * A call failed (after its retries). `note` is 'failed' too (not for 'play': the words are on
   * the page). `cause`: when `sayRest` failed, why the pieces had handed it the rest.
   */
  error: { error: unknown; during: 'hear' | 'ask' | 'wait' | 'play'; cause?: unknown }
  /**
   * The rest of an answer, from piece `from` (0-based) of `of` on, was handed to `sayRest`:
   * `error` is why (the failure that ended the pieces, or a TimeoutError). Not an error, as it is
   * still heard, but log it or show it to whoever runs the page: a host refusing every piece looks like this.
   * (Not `ConversePiece.fellBack`, which is another engine for one piece.)
   */
  fallback: { error: unknown; from: number; of: number }
  /**
   * Live talk was paused or resumed (claps, or live.pause()/resume()). `discardedTurn`: 'unsent'
   * = never asked; 'handed-over' = it may have been asked, and then its answer comes but is not spoken.
   */
  clap: ClapNews
}

export interface ConverseOptions {
  /** domRecorder() in a browser. Live talk needs its `meter`; clap clap its samples and, for the cues, `cue`. */
  recorder: RecorderDeps & Partial<Pick<LiveDeps, 'meter' | 'onHidden' | 'hidden' | 'cue'>>
  /** Pauses and limits of live talk (live.ts). */
  live?: LiveOptions
  /** A held recording is cut off after this long (60 s; null = never). */
  maxRecordMs?: number | null
  /** Live talk starts transcribing at a pause (only if the host says it can: `early-transcribe`). */
  early?: boolean
  /** No answer after this long: 'timeout' (120 s). */
  giveUpMs?: number
  /** A failed look for the answer is tried again this often (4), after `retryMs` (2000). */
  retries?: number
  retryMs?: number
  /** A look that came back empty faster than this waits out the rest (1000). */
  minPollMs?: number
  /** Keep the screen on until the returned function is called (while live talk is on). */
  stayAwake?(): () => void
}

const sleep = (deps: RecorderDeps, ms: number, signal: AbortSignal) => new Promise<void>(res => {
  if (ms <= 0 || signal.aborted) return res()
  const stop = () => { deps.clearTimeout(t); res() }
  const t = deps.setTimeout(() => { signal.removeEventListener('abort', stop); res() }, ms)
  signal.addEventListener('abort', stop, { once: true })
})

export function createConverse<R extends ConverseReply = ConverseReply>(io: ConverseIO<R>, o: ConverseOptions) {
  if (Boolean(io.renderPiece) !== Boolean(io.playPiece)) {
    throw new TypeError(`createConverse: renderPiece and playPiece go together (only ${io.renderPiece ? 'renderPiece' : 'playPiece'} was given)`)
  }
  const deps = o.recorder
  const now = () => deps.now()
  const giveUpMs = o.giveUpMs ?? 120_000
  const retries = o.retries ?? 4
  const retryMs = o.retryMs ?? 2000
  const minPollMs = o.minPollMs ?? 1000

  let state: ConverseState = { phase: 'idle', live: false, micMuted: false, heard: '', note: null }
  const subs = new Set<() => void>()
  const listeners = new Map<keyof ConverseEvents<R>, Set<(d: never) => void>>()
  const emit = <K extends keyof ConverseEvents<R>>(event: K, data: ConverseEvents<R>[K]) => {
    for (const fn of [...(listeners.get(event) ?? [])] as ((d: ConverseEvents<R>[K]) => void)[]) { try { fn(data) } catch { /* a listener's bug is not ours */ } }
  }
  const commit = (patch: Partial<ConverseState>) => {
    state = { ...state, ...patch }
    for (const fn of [...subs]) { try { fn() } catch { /* */ } }
  }
  const news = createTurnNews(n => emit('turn', n), now)

  let disposed = false
  /** The question being understood or answered; aborted = not aloud any more (and not sent, if it was not yet). */
  let work: AbortController | null = null
  /** The wait for an answer; aborted only by a newer question or dispose: a stopped one still lands, silently. */
  let waiting: AbortController | null = null
  /** The newest line known: what follow() waits after. */
  let lastId: string | null = null
  let lv: Live | null = null
  let awake: (() => void) | null = null
  /** How many times hush() was called: an answer that was waited for across one is not read. */
  let hushes = 0

  /** The answer that has come and whose first piece is being rendered: not sounding yet. */
  let voicing: AbortSignal | null = null
  const rendering = () => voicing !== null && !voicing.aborted
  /** A question is being understood or answered (or its answer readied to be said). */
  const asking = () => state.phase === 'understanding' || state.phase === 'thinking'
  /** Another question has to wait. Not while an answer that came is readied: that is cut off, as it is while it speaks. */
  const busy = () => asking() && !rendering()
  /** Back to rest, unless live talk moves the phase on itself. */
  const settle = () => { if (!state.live) commit({ phase: 'idle' }) }
  const failed = (error: unknown, during: ConverseEvents<R>['error']['during']) => {
    commit({ note: 'failed' })
    emit('error', { error, during })
    if (!state.live) news.end('failed', error instanceof Error ? error.message : String(error))
  }

  async function waitFor(after: string, signal: AbortSignal): Promise<R | null> {
    const until = now() + giveUpMs
    let misses = 0
    while (!signal.aborted && !disposed && now() < until) {
      const at = now()
      try {
        const r = await io.waitReply(after, { signal })
        misses = 0
        if (r) return r
        await sleep(deps, minPollMs - (now() - at), signal)
      } catch (e) {
        if (signal.aborted) return null
        if (++misses > retries) throw e
        await sleep(deps, retryMs, signal)
      }
    }
    return null
  }

  /** What of an answer is said piece by piece: '' when it brings its own sound, or the page cannot. */
  const pieceText = (reply: R): string => {
    if (reply.audio || !io.renderPiece || !io.playPiece) return ''
    const own = reply.speech ?? speakable(reply.text)
    try { return String(io.speechText ? io.speechText(reply) : own).trim() } catch { return own.trim() } // a page's bug is not ours
  }
  /** It will be heard: it has a sound, or words to say piece by piece. */
  const audible = (reply: R): boolean => Boolean(reply.audio) || pieceText(reply) !== ''

  /** Read an answer aloud, if it can be and `aloud` still holds. */
  async function speak(reply: R, aloud: AbortSignal, turn: LiveTurn | null): Promise<void> {
    if (aloud.aborted) return
    let started = false
    const start = (envelope?: SpeechEnvelope | null) => {
      if (started || aloud.aborted) return
      started = true
      turn?.speaking()
      commit({ phase: 'speaking' })
      news.step('speaking')
      if (envelope) news.piece(envelope)
    }
    if (!reply.audio) { const text = pieceText(reply); if (text) await sayPieces(reply, text, aloud, start); return }
    try {
      await io.play(reply, { signal: aloud, onStart: () => start(reply.envelope) })
    } catch (e) {
      if (!aloud.aborted) emit('error', { error: e, during: 'play' }) // the words are on the page
    }
  }

  /**
   * Say `text` a sentence at a time (pieces.ts: one fetched ahead, ONE VOICE, NEVER QUIETLY
   * SHORTER). What it could not say goes to `sayRest`, or is an error: never silence.
   */
  async function sayPieces(reply: R, text: string, aloud: AbortSignal, start: () => void): Promise<void> {
    const render = io.renderPiece!.bind(io), playOne = io.playPiece!.bind(io)
    // No cap: pieces are fetched one at a time, so a long answer costs nothing up front.
    const pieces = splitSpeech(text, Infinity)
    // Why the pieces stopped: only a failure that ENDED them. Not what giving up aborted (the piece
    // fetched ahead), nor a hush, nor a render that failed and was then asked again.
    /** A piece that sounded and then failed, or playPieces itself: nothing comes after it. */
    let ended: unknown = null
    /** The last render that failed: forgotten when another render begins (the retry, or the next piece). */
    let refused: unknown = null
    const mine = voicing = aloud
    const ready = () => { if (voicing === mine) voicing = null }
    let left: string[]
    try {
      left = await playPieces<ConversePiece>(pieces, {
        render: async (t, p) => {
          refused = null
          try {
            const piece = await render(t, { ...p, reply })
            void Promise.resolve(piece.envelope).catch(() => { /* a piece that is never played */ })
            return { clip: piece, engine: piece.engine ?? null, fellBack: piece.fellBack ?? false }
          } catch (e) { if (!p.signal.aborted) refused = e; throw e }
        },
        play: piece => {
          const t0 = now()
          let over = false
          // How loud it is from now on (an envelope that comes late skips what has been heard).
          const tell = (e: SpeechEnvelope | null) => {
            const rest = e?.envelope.slice(Math.floor(Math.max(0, now() - t0) / e.windowMs))
            if (e && rest?.length && !over && !aloud.aborted) news.piece({ windowMs: e.windowMs, envelope: rest })
          }
          if (piece.envelope instanceof Promise) void piece.envelope.then(tell).catch(() => { /* it stays unknown */ })
          else if (piece.envelope) tell(piece.envelope)
          return playOne(piece, { signal: aloud })
            .catch(e => {
              over = true
              // It stopped in the middle: the mouth stops with it (its envelope is not true any more).
              if (!aloud.aborted) { ended ??= e; news.cut() }
              throw e
            })
            .finally(() => { over = true })
        },
        onStart: () => { ready(); start() },
        // Never stepped over: what is left from a piece that cannot be had is said another way, or is an error.
        skip: false,
        setTimeout: (fn, ms) => deps.setTimeout(fn, ms),
        clearTimeout: t => deps.clearTimeout(t),
      }, aloud).catch(e => { if (!aloud.aborted) ended ??= e; return pieces })
    } finally { ready() }
    if (!left.length || aloud.aborted) return
    const why = ended ?? refused ?? Object.assign(
      new Error(`no sound from the host in ${MAX_GAP_MS / 1000} s: ${left.length} of ${pieces.length} pieces not said`), { name: 'TimeoutError' })
    if (!io.sayRest) { emit('error', { error: why, during: 'play' }); return } // the words are on the page
    // Said another way: not an error (it is heard), but never invisible either (a host that
    // refuses every piece would otherwise go unseen, every answer in the browser's voice).
    emit('fallback', { error: why, from: pieces.length - left.length, of: pieces.length })
    try {
      start()
      if (news.last === 'interrupted') news.step('speaking') // said on, in another voice
      await io.sayRest(left.join(' '), { signal: aloud })
    } catch (e) {
      // Its own failure is the error; why it was needed rides along.
      if (!aloud.aborted) emit('error', { error: e, during: 'play', cause: why })
    }
  }

  /** Ask, wait, show, say. `aloud` aborted: not sent if it was not yet; the answer lands silently. */
  async function answer(text: string, aloud: AbortSignal, turn: LiveTurn | null): Promise<void> {
    commit({ phase: 'thinking', heard: text, note: null })
    emit('heard', text)
    news.step('thinking')
    let id: string
    try { id = await io.ask(text, { signal: aloud }) } catch (e) {
      if (!aloud.aborted) failed(e, 'ask')
      return
    }
    lastId = id
    turn?.sent() // somebody's words went out (not its own voice): talking over answers counts from 0
    waiting?.abort()
    const w = waiting = new AbortController()
    let reply: R | null
    try { reply = await waitFor(id, w.signal) } catch (e) {
      if (!aloud.aborted) failed(e, 'wait')
      return
    } finally { if (waiting === w) waiting = null }
    if (!reply) {
      if (w.signal.aborted || disposed || aloud.aborted) return
      commit({ note: 'timeout' })
      if (!state.live) news.end('timeout')
      return
    }
    lastId = reply.id
    emit('reply', reply)
    await speak(reply, aloud, turn)
  }

  /** A new question begins: whatever was going on before is over. */
  const begin = (): AbortController => {
    work?.abort()
    io.stop()
    return (work = new AbortController())
  }
  /** It is over: rest, unless something newer has begun meanwhile (or live talk leads). */
  const finish = (ac: AbortController) => { if (work === ac) { work = null; settle() } }

  // ---- holding
  const recorder = createRecorder(deps, {
    maxRecordMs: o.maxRecordMs === undefined ? 60_000 : o.maxRecordMs,
    onPhase(p, _status, drop) {
      if (p === 'starting') commit({ phase: 'starting', note: null })
      else if (p === 'recording') { commit({ phase: 'recording' }); news.open() }
      else if (p === 'transcribing') { commit({ phase: 'understanding' }); news.step('understanding') }
      else if (p === 'error') { commit({ phase: 'idle', note: 'mic-blocked' }); news.end('mic-blocked') }
      else if (p === 'idle' && drop) {
        commit({ phase: 'idle', note: drop === 'cancelled' ? null : drop })
        news.end(drop)
      }
    },
    onLevel(l) { emit('level', l); if (l) news.heard(l.heard) },
    onAudio(blob) { void held(blob) },
  })

  async function held(blob: Blob): Promise<void> {
    const ac = begin()
    try {
      if (blob.size < MIN_BLOB_BYTES) { commit({ note: 'not-heard' }); news.end('not-heard'); return }
      let text: string
      try { text = (await io.hear(blob, { signal: ac.signal })).trim() } catch (e) {
        if (!ac.signal.aborted) failed(e, 'hear')
        return
      }
      if (ac.signal.aborted) return
      if (!text) { commit({ note: 'not-heard' }); news.end('not-heard'); return }
      await answer(text, ac.signal, null)
      if (!ac.signal.aborted) news.end('done') // (a no-op after failed or timeout)
    } finally {
      finish(ac)
      recorder.scheduleRelease()
    }
  }

  /** Something nobody asked for just now, read out (follow()). */
  async function sayIt(reply: R, turn: LiveTurn | null): Promise<void> {
    const ac = begin()
    if (!turn) news.begin('say')
    const stop = () => ac.abort()
    turn?.signal.addEventListener('abort', stop, { once: true })
    try {
      await speak(reply, ac.signal, turn)
      if (!turn && !ac.signal.aborted) news.end('done')
    } finally {
      turn?.signal.removeEventListener('abort', stop)
      finish(ac)
    }
  }

  // ---- live
  const offPhase = (why: LiveEnd | undefined, detail?: string) => {
    try { awake?.() } catch { /* */ }
    awake = null
    if (why && why !== 'stopped') commit({ note: why })
    commit({ live: false, micMuted: false })
    news.end(why ?? 'stopped', detail)
    // A question already asked is still being answered: that phase ends itself.
    if (state.phase !== 'thinking') commit({ phase: 'idle' })
  }
  const makeLive = (): Live | null => {
    const meter = deps.meter
    if (!meter) return null
    return createLive({
      getStream: () => deps.getStream(),
      makeRecorder: (s, mime) => deps.makeRecorder(s, mime),
      mime: () => deps.mime(),
      now: () => deps.now(),
      setTimeout: (fn, ms) => deps.setTimeout(fn, ms),
      clearTimeout: t => deps.clearTimeout(t),
      meter: (s, onDb) => meter.call(deps, s, onDb),
      meterOff: () => deps.meterOff?.(),
      onHidden: fn => deps.onHidden?.(fn) ?? (() => {}),
      ...(deps.hidden ? { hidden: () => deps.hidden!.call(deps) } : {}),
      ...(deps.cue ? { cue: (c: Parameters<NonNullable<LiveDeps['cue']>>[0]) => deps.cue!.call(deps, c) } : {}),
    }, {
      onPhase(p, why, detail) {
        if (p === 'off') { offPhase(why, detail); return }
        if (p !== 'opening' && !awake) { try { awake = o.stayAwake?.() ?? null } catch { /* a bonus */ } }
        commit({ live: true })
        if (p === 'opening') commit({ phase: 'starting', note: null })
        else if (p === 'listening') {
          const was = news.last
          commit({ phase: 'listening' })
          if (was === null || was === 'ended') news.open(); else news.step('listening')
        } else if (p === 'hearing') { commit({ phase: 'hearing', note: null }); news.step('hearing') }
        else if (p === 'paused') { commit({ phase: 'paused' }); news.step('paused') }
      },
      onClap: n => emit('clap', n),
      onMute: muted => commit({ micMuted: muted }),
      onLevel: l => emit('level', l),
      prepare: o.early ? (audio, signal) => io.hear(audio, { signal, early: true }) : undefined,
      endpoint: o.early ? words => (typeof words === 'string' ? endpointOf(words) : null) : undefined,
      async onUtterance(audio, turn) {
        const ac = begin()
        const stop = () => ac.abort()
        turn.signal.addEventListener('abort', stop, { once: true })
        commit({ phase: 'understanding' })
        news.step('understanding')
        try {
          // An empty clip: a turn live talk could not catch (claps over it may have gone unheard).
          if (audio.size === 0) { commit({ note: 'not-heard' }); return }
          let text: string
          try {
            const early = turn.prepared ? await turn.prepared.then(t => (typeof t === 'string' ? t : null), () => null) : null
            text = (early ?? await io.hear(audio, { signal: ac.signal })).trim()
          } catch (e) {
            if (!ac.signal.aborted) failed(e, 'hear')
            return
          }
          if (ac.signal.aborted) return
          if (!text) { commit({ note: 'not-heard' }); return } // a noise: just listen again
          await answer(text, ac.signal, turn)
        } finally {
          turn.signal.removeEventListener('abort', stop)
          if (work === ac) work = null
          // Live went off while this was answered: now it is over.
          if (!state.live && state.phase !== 'idle') commit({ phase: 'idle' })
        }
      },
      stopSpeech() { news.cut(); io.stop() },
    }, {
      pauseMs: END_PAUSE_MS,
      // One question at a time here (a new one cuts the last off), so it does not listen while one
      // is answered: what was said then would cut off what was said before it.
      listenWhileBusy: false,
      ...o.live,
    })
  }

  const unhide = deps.onHidden?.(() => recorder.hide()) ?? null

  return {
    getState: (): ConverseState => state,
    /** Called after every state change (useSyncExternalStore). */
    subscribe(fn: () => void): () => void { subs.add(fn); return () => { subs.delete(fn) } },
    on<K extends keyof ConverseEvents<R>>(event: K, fn: (data: ConverseEvents<R>[K]) => void): () => void {
      let set = listeners.get(event)
      if (!set) listeners.set(event, set = new Set())
      set.add(fn as (d: never) => void)
      return () => { set.delete(fn as (d: never) => void) }
    },

    /** Hold to talk: the button went down. False while a question is under way, while already held, or live is on. */
    press(): boolean {
      if (disposed || state.live) return false
      // Down again while the last word is still recorded: the same recording goes on.
      if (recorder.tailing) { recorder.press(); return true }
      // Down again while held (a second finger, a repeated key): the hold goes on, untouched.
      if (recorder.holding || busy()) return false
      news.begin('hold')
      // Cut off (detached, as by hush(): its end must not put the phase back to rest while this records).
      if (state.phase === 'speaking' || rendering()) { const ac = work; work = null; ac?.abort(); io.stop() }
      recorder.press()
      return true
    },
    /** Let go: what was said is heard and asked (a tap is thrown away). */
    release(): void { recorder.release() },
    /** Throw the recording away: nothing is sent. */
    cancel(): void { recorder.cancel() },

    /** Ask in writing. False while another question is under way. */
    send(text: string): boolean {
      const t = text.trim()
      if (disposed || !t || busy() || state.live || recorder.holding) return false
      news.begin('typed')
      const ac = begin()
      void (async () => {
        try {
          await answer(t, ac.signal, null)
          if (!ac.signal.aborted) news.end('done')
        } finally { finish(ac) }
      })()
      return true
    },

    live: {
      /** Hands-free until stop(). Call inside a tap. False: busy, already on, or no meter. */
      async start(): Promise<boolean> {
        if (disposed || state.live || busy() || recorder.holding) return false
        lv ??= makeLive()
        if (!lv) return false
        work?.abort()
        io.stop()
        recorder.releaseMic() // one open stream at a time (phones)
        news.begin('live')
        commit({ live: true, note: null })
        await lv.start()
        return true
      },
      /** Off, at once: the mic is closed and nothing unsent is sent. */
      stop(): void { lv?.stop() },
      get on() { return state.live },
      /** Send what has been said so far without waiting for the pause. */
      flush(): void { lv?.flush() },
      /** What claps do (`live.clap` option): stop listening, throwing away what is under way (aborted if already handed over). False = not on or already paused. */
      pause(): boolean { return lv?.pause() ?? false },
      /** Listen again. False = not paused. */
      resume(): boolean { return lv?.resume() ?? false },
      /** Mute (true), unmute (false) or toggle (omitted) the MICROPHONE: live talk stays on, nothing it hears counts, the bot may still speak. Returns whether it is muted now (false when live talk is off). */
      mute(on?: boolean): boolean { return lv?.mute(on) ?? false },
      /** Hold to talk inside live talk (live.ts HOLD TO TALK): one turn as long as the hold, no pause ends it. False = not now. */
      hold(): boolean { return lv?.hold() ?? false },
      /** Let go of a hold: sent at once if anything was said (`send` false: thrown away; `latch`: a tap latches it, live.ts LATCHED). False = nothing held. */
      release(send = true, latch = false): boolean { return lv?.release(send, latch) ?? false },
      /** A latched turn without a press (live.ts LATCHED). False = not now. */
      latch(): boolean { return lv?.latch() ?? false },
      /** A hold is on. */
      get held(): boolean { return lv?.held ?? false },
      /** The hold that is on is latched (live.ts LATCHED). */
      get latched(): boolean { return lv?.latched ?? false },
      /** Why it can never start here: no level meter. null = it can. */
      missing(): 'meter' | null { return deps.meter ? null : 'meter' },
    },

    /**
     * Wait for a line nobody asked for just now (an answer that comes later, from somewhere
     * else) and read it out when it comes, if nothing else is going on then. Ends (null) when a
     * question is asked, or after `maxMs` (30 min). Null at once while a question is under way.
     */
    async follow(opts: { maxMs?: number } = {}): Promise<R | null> {
      if (!lastId || disposed || busy()) return null
      const quiet = hushes
      waiting?.abort()
      const w = waiting = new AbortController()
      const until = now() + (opts.maxMs ?? 30 * 60_000)
      let reply: R | null = null
      try {
        while (!reply && !w.signal.aborted && !disposed && now() < until) reply = await waitFor(lastId, w.signal).catch(() => null)
      } finally { if (waiting === w) waiting = null }
      if (!reply || w.signal.aborted || disposed) return null
      lastId = reply.id
      emit('reply', reply)
      if (!audible(reply) || hushes !== quiet || busy() || rendering() || recorder.holding || state.phase === 'speaking') return reply
      const r = reply
      if (state.live) lv?.say(turn => sayIt(r, turn))
      else await sayIt(r, null)
      return reply
    },
    /** The newest line the page already has (its history): follow() waits after it. */
    seen(id: string): void { lastId = id },

    /** Be quiet: the sound ends, and an answer still on its way is shown, not read. */
    hush(): void {
      hushes++
      const ac = work
      work = null
      ac?.abort()
      news.cut()
      io.stop()
      if (!state.live && (state.phase === 'speaking' || asking())) { news.end('stopped'); commit({ phase: 'idle' }) }
    },
    /** The page was hidden or is closing: a hold is dropped (a finished one is sent), the mic handed back. */
    hide(): void { recorder.hide(); lv?.hide() },
    releaseMic(): void { recorder.releaseMic() },
    dispose(): void {
      disposed = true
      try { unhide?.() } catch { /* */ }
      work?.abort(); waiting?.abort()
      lv?.stop()
      recorder.dispose()
      io.stop()
    },
  }
}
export type Converse<R extends ConverseReply = ConverseReply> = ReturnType<typeof createConverse<R>>
