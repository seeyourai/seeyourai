// LIVE CHAT: a whole spoken conversation on top of live.ts. sdk.ts hands in the transport, the
// voice and the thread.
//
//   stopped before the words are sent   nothing is sent
//   stopped later, or talked over       the rest of the answer lands in the thread, silently
//   talked on while it thinks           the new line is sent too, at once and after the one
//                                       before it (live.ts BUSY STILL LISTENS); the answer
//                                       that comes is read once nobody is talking
//   an earlier question is unanswered   the next line waits for it (questions.ts), unless it
//                                       was asked in this live talk; that answer is read
//                                       out first (and talking over it stops it)
//   the answer comes in several lines   those that come while it listens are spoken too
//   it heard its own voice              a line that is mostly the words just read aloud is not
//                                       sent, and the page says so ('echo')
//   no answer                           it ends: whatever came later could be the answer to anything
//
// The silence that ends a turn is endpoint.ts's: END_PAUSE_MS, chosen from the words so far
// when the host transcribes early.
//
// HOW FAST (call-speed.ts): each sent turn's marks (quiet, end, heard, sent, the first line of its
// answer, its first audio ready and playing) go to onSpeed once: as that audio starts, or when the
// turn is over without it (the voice muted, talked over, no answer). Nothing about a turn changes.

import type { TurnMarks } from './call-speed.ts'
import type { ChatLine } from './conversation.ts'
import { END_PAUSE_MS, endpointOf } from './endpoint.ts'
import { createLive, type HoldEnd, type Live, type LiveDeps, type LiveEnd, type LiveOptions, type LivePhase, type LiveTurn } from './live.ts'
import { GIVE_UP_MS, type Question, type Questions } from './questions.ts'
import { MIN_BLOB_BYTES } from './recorder.ts'
import type { SpeechMarks } from './speaker.ts'

/** A code, for the page to put into words. */
export type LiveChatEnd = LiveEnd | 'bot-changed'
/** `queued` = it waits for the answer to an earlier line; `not-heard` = no words in it; `failed`
 *  = not transcribed or sent; `reacted` = answered with a reaction; `not-sent` = it went off
 *  before the last line was sent; `echo` = not sent, it was the bot's own voice (detail: the
 *  words, '' when a sound over the answer was not even taken, live.ts onIgnored). */
export type LiveNote = 'queued' | 'not-heard' | 'failed' | 'reacted' | 'not-sent' | 'echo'

/** A line read aloud this recently may come back into the mic. */
export const ECHO_WINDOW_MS = 30_000
/** An echo has at least this many words (a short "stop", "wait", "no" is always somebody)… */
export const ECHO_MIN_WORDS = 3
/** …and at least this share of them are in what was just read aloud. */
export const ECHO_SHARE = 0.8

const wordsOf = (t: string): string[] => t.toLowerCase().replace(/’/gu, "'").match(/[\p{L}\p{N}']+/gu) ?? []
/**
 * Is `heard` the bot's own voice coming back (the speaker into the mic, past echo cancellation)?
 * Most of its words were in `spoken` (what was read aloud just now), and it is not a word or two.
 */
export function soundsLikeEcho(heard: string, spoken: readonly string[]): boolean {
  const h = wordsOf(heard)
  if (h.length < ECHO_MIN_WORDS || !spoken.length) return false
  const said = new Set(spoken.flatMap(wordsOf))
  return h.filter(w => said.has(w)).length / h.length >= ECHO_SHARE
}
/** `reading` = the answer a queued line waited for is read out. */
export type LiveStep = 'transcribing' | 'queued' | 'reading' | 'sending' | 'waiting'

export interface Transcript { text: string; empty?: boolean; reason?: string }
/** `early`: the clip so far (only for a host that says it knows it); `signal`: nobody wants it any more. */
export interface TranscribeOptions { early?: boolean; signal?: AbortSignal }

export interface LiveChatHost {
  mic: LiveDeps
  options?: LiveOptions
  questions: Questions
  transcribe(audio: Blob, o: TranscribeOptions): Promise<Transcript>
  /** The host takes clips that may not be finished (TranscribeOptions.early). */
  early(): boolean
  /** Put the words on the thread; from then on reply() gets the lines that answer them. */
  send(text: string, q: Question, signal: AbortSignal): Promise<void>
  /** Read one line aloud; settles when it has ended, was cut off, or is not to be read. `marks`: tell them (speaker.ts). */
  say(line: ChatLine, onStart: () => void, marks?: SpeechMarks): Promise<void>
  /** Is anything read aloud at all (mute)? */
  aloud(): boolean
  hush(): void
  /** What is asked now is not to be read aloud any more. */
  silence(): void
  /**
   * `unsent`: going off, it went off with a finished line that was not sent; going busy, a finished
   * line is on its way (false: what they began came to nothing, and what was going on goes on).
   */
  onPhase(p: LivePhase, end?: LiveChatEnd, detail?: string, unsent?: boolean): void
  /** The microphone was muted or unmuted (`discarded`: a sentence under way was dropped). Optional: a host that does not show it need not hear it. */
  onMute?(muted: boolean, discarded: boolean): void
  /** A hold began, or ended and how (live.ts onHold). `until`: while held, when it is sent by itself. Optional, as onMute. */
  onHold?(held: boolean, how: HoldEnd | null, until: number | null): void
  /** The hold that is on was latched (live.ts LATCHED). Optional, as onHold. */
  onLatch?(): void
  onStep(s: LiveStep): void
  onNote(n: LiveNote, detail?: string): void
  /** These words are being sent now. */
  onHeard(text: string): void
  onLevel: NonNullable<Parameters<typeof createLive>[1]['onLevel']>
  /**
   * How fast a sent turn was answered (call-speed.ts turnSpeed()), once per turn. `replyId`: the
   * first line of its answer, null when none came. Optional.
   */
  onSpeed?(marks: TurnMarks, replyId: string | null): void
}

/** What a turn reads aloud; and, once its line is sent, its marks (see HOW FAST). */
interface Reading {
  inbox: ChatLine[]
  speed?: { marks: TurnMarks; replyId: string | null; armed: boolean; told: boolean }
}

export function createLiveChat(h: LiveChatHost) {
  let live: Live | null = null
  /** The turn that is taking answers now, and what it has not spoken yet. */
  let cur: Reading | null = null
  /** Lines nobody is reading (the turn that took them was passed, or it was busy): the next turn reads them, or they are read when it listens. */
  let spare: ChatLine[] = []
  let why: LiveChatEnd | null = null
  /** Somebody finished a line, and it is not on its way yet. */
  let unsent = false
  /** The questions asked in this live talk: a later line of it does not wait for them. */
  const own = new Set<Question>()
  /** The last line's send: the next waits for it, so lines go out in the order they were said. */
  let chain: Promise<void> = Promise.resolve()
  /** What was read aloud lately, and when (an echo of it is not somebody). */
  let readOut: { text: string; at: number }[] = []
  const spokenLately = () => { const t = h.mic.now() - ECHO_WINDOW_MS; readOut = readOut.filter(r => r.at >= t); return readOut.map(r => r.text) }

  const stop = (as: LiveChatEnd) => {
    if (!live) return
    why = as
    live.stop()
  }

  /** The turn's marks go out (once). */
  const tell = (sp: NonNullable<Reading['speed']>) => {
    if (sp.told) return
    sp.told = true
    try { h.onSpeed?.({ ...sp.marks }, sp.replyId) } catch { /* a page's bug is not ours */ }
  }
  /** Marks for saying `line`: from the first line of the turn's answer on, until one is heard. */
  const marksFor = (c: Reading, line: ChatLine): SpeechMarks | undefined => {
    const sp = c.speed
    if (!sp || sp.marks.playingAt !== null) return undefined
    if (!sp.armed && line.id !== sp.replyId) return undefined
    sp.armed = true
    const m = sp.marks
    return {
      ready: () => { m.readyAt ??= h.mic.now() },
      playing: () => { if (m.playingAt === null) { m.playingAt = h.mic.now(); m.readyAt ??= m.playingAt; tell(sp) } },
    }
  }
  /** Read what `c` has, a line at a time, each once nobody is talking (LiveTurn.floor). */
  const speak = async (c: Reading, turn: LiveTurn, onStart = () => turn.speaking()) => {
    while (c.inbox.length && !turn.signal.aborted) {
      if (!(await turn.floor())) return // passed or over: what is left is someone else's to read
      const line = c.inbox.shift()
      if (!line) return
      readOut.push({ text: line.text, at: h.mic.now() })
      const marks = marksFor(c, line)
      await (marks ? h.say(line, onStart, marks) : h.say(line, onStart))
    }
  }
  /** Lines with no turn to read them: read now if it listens, else kept for the next chance. */
  const readSpare = () => {
    if (!spare.length || !live) return
    if (!h.aloud()) { spare = []; return }
    const lines = spare
    const ok = live.say(async turn => {
      const c = cur = { inbox: lines }
      turn.signal.addEventListener('abort', () => h.silence())
      try { await speak(c, turn) } finally { if (cur === c) cur = null }
    })
    if (ok) spare = []
  }

  const hear = async (audio: Blob, turn: LiveTurn): Promise<Transcript> => {
    if (turn.prepared) {
      // An early clip that had no words, or was refused: the whole one decides.
      const t = await (turn.prepared as Promise<Transcript>).catch(() => null)
      if (t?.text && !t.empty) return t
      if (turn.signal.aborted) return { text: '' }
    }
    if (audio.size < MIN_BLOB_BYTES) return { text: '', empty: true, reason: 'too-short' }
    return h.transcribe(audio, { signal: turn.signal })
  }

  const turnOf = async (audio: Blob, turn: LiveTurn): Promise<void> => {
    const { signal, passed } = turn
    /** A newer turn of theirs leads: this one only sends what it has (in its order), and says nothing. */
    const leads = () => !passed.aborted
    const failed = (e: unknown) => {
      if (signal.aborted) return
      unsent = false
      h.onNote('failed', e instanceof Error ? e.message : String(e))
    }
    // Lines go out in the order they were said: this one after the one before it has gone (or not).
    const before = chain
    let free!: () => void
    chain = new Promise<void>(r => { free = r })
    let c: Reading | null = null
    const marks: TurnMarks = { quietAt: turn.quietAt, endAt: turn.endedAt, heardAt: null, sentAt: null, replyAt: null, readyAt: null, playingAt: null }
    /** Passed: what it was given to read goes to whoever reads next. */
    const handOn = () => { if (c && cur === c) { cur = null; spare.push(...c.inbox.splice(0)) } }
    passed.addEventListener('abort', handOn)
    try {
      h.onStep('transcribing')
      let t: Transcript
      try { t = await hear(audio, turn) } catch (e) { failed(e); return }
      if (signal.aborted) return
      marks.heardAt = h.mic.now()
      if (t.empty || !t.text) { unsent = false; if (leads()) h.onNote('not-heard', t.reason); return }
      if (soundsLikeEcho(t.text, spokenLately())) { unsent = false; h.onNote('echo', t.text); return }
      c = { inbox: leads() ? spare.splice(0) : [] }
      if (leads()) cur = c
      signal.addEventListener('abort', () => h.silence())
      await Promise.race([before, new Promise<void>(r => signal.addEventListener('abort', () => r(), { once: true }))])
      if (signal.aborted) return
      if (h.questions.waitsBesides(own)) h.onNote('queued', t.text)
      while (h.questions.waitsBesides(own) && !signal.aborted) {
        h.onStep('queued')
        await h.questions.settled(signal, own)
        // (Not turn.speaking(): talked over, the line that waits would be lost. Audible: talking over it stops it.)
        await speak(c, turn, () => { h.onStep('reading'); turn.audible(true) })
        turn.audible(false)
      }
      if (signal.aborted) return
      if (leads()) h.onStep('sending')
      h.onHeard(t.text)
      if (signal.aborted) return // (by the page, just now)
      unsent = false
      const q = h.questions.ask()
      own.add(q)
      marks.sentAt = h.mic.now()
      c.speed = { marks, replyId: null, armed: false, told: false }
      try { await h.send(t.text, q, signal) } catch (e) { h.questions.drop(q); c.speed = undefined; failed(e); return }
      free()
      if (signal.aborted) return
      turn.sent()
      if (!leads()) return
      h.onStep('waiting')
      const how = await h.questions.outcome(q, signal)
      if (signal.aborted || !leads()) return
      if (how === 'timeout') { stop('timeout'); return }
      if (how === 'reacted') h.onNote('reacted')
      await speak(c, turn)
    } finally {
      free()
      if (c?.speed) tell(c.speed) // (over without a sound: what is known of it)
      passed.removeEventListener('abort', handOn)
      if (c && cur === c) cur = null
    }
  }

  return {
    get on() { return live !== null },
    get phase(): LivePhase { return live?.phase ?? 'off' },
    /** Call inside a tap. */
    start(): Promise<void> {
      if (live) return Promise.resolve()
      why = null
      unsent = false
      spare = []
      own.clear()
      chain = Promise.resolve()
      readOut = []
      let was: LivePhase = 'off'
      const me: Live = createLive(h.mic, {
        onPhase(p, w, detail) {
          if (live !== me) return
          const handing = p === 'busy' && was === 'hearing' && me.handing
          if (handing) unsent = true
          // (Claps threw it away, on purpose: onClap says so. A clip held for a clap is busy too.)
          else if (p === 'paused') unsent = false
          was = p
          if (p === 'off') { live = null; cur = null; spare = []; h.onPhase(p, why ?? w ?? 'stopped', detail, unsent) }
          else if (p === 'busy') h.onPhase(p, undefined, undefined, handing)
          else h.onPhase(p)
          if (p === 'listening' && live === me) readSpare()
        },
        onLevel: l => h.onLevel(l),
        onMute(muted, discarded) {
          if (live !== me) return
          if (discarded) unsent = false // (a clip held for a clap went with the mute)
          h.onMute?.(muted, discarded)
        },
        onHold(held, how) {
          if (live !== me) return
          if (!held && how !== 'sent' && how !== 'cap') unsent = false // (nothing of it is on its way)
          h.onHold?.(held, how ?? null, me.heldUntil)
        },
        onLatch() {
          if (live !== me) return
          h.onLatch?.()
        },
        onIgnored() {
          if (live !== me) return
          h.onNote('echo', '')
        },
        onUtterance: turnOf,
        ...(h.early() ? {
          prepare: (audio: Blob, signal: AbortSignal) => h.transcribe(audio, { early: true, signal }),
          endpoint: (words: unknown) => { const t = words as Transcript | null; return t && !t.empty && typeof t.text === 'string' ? endpointOf(t.text) : null },
        } : {}),
        stopSpeech: () => h.hush(),
      }, {
        // The questions have their own limits; this one is for a host that never answers at all.
        busyMaxMs: 2 * GIVE_UP_MS + 60_000,
        pauseMs: END_PAUSE_MS,
        ...h.options,
      })
      live = me
      return me.start()
    },
    stop,
    hide(): void { live?.hide() },
    /** Mute, unmute or toggle the microphone (Live stays on); false = not on, or unmuted. */
    mute(on?: boolean): boolean { return live?.mute(on) ?? false },
    get muted(): boolean { return live?.muted ?? false },
    /** Hold to talk inside Live (live.ts HOLD TO TALK); false = not on, or not now. */
    hold(): boolean { return live?.hold() ?? false },
    /** Let go of a hold (send it, or `send` false: throw it away; `latch`: a tap latches it, live.ts LATCHED); false = nothing held. */
    release(send = true, latch = false): boolean { return live?.release(send, latch) ?? false },
    /** A latched turn without a press (live.ts LATCHED); false = not on, or not now. */
    latch(): boolean { return live?.latch() ?? false },
    get held(): boolean { return live?.held ?? false },
    get latched(): boolean { return live?.latched ?? false },
    /** Say something nobody asked for just now; false = not while they talk or it is busy. */
    say(work: (turn: LiveTurn) => Promise<void>): boolean { return live?.say(work) ?? false },
    /** Quiet: what is being read stops, and the rest of it is not read. */
    quiet(): void { if (cur) cur.inbox = []; spare = [] },
    /** The bot's lines, as they come. */
    reply(lines: readonly ChatLine[]): void {
      if (cur) {
        const sp = cur.speed
        if (sp && sp.marks.replyAt === null && lines.length) { sp.marks.replyAt = h.mic.now(); sp.replyId = lines[0]!.id }
        cur.inbox.push(...lines)
        return
      }
      if (!h.aloud() || !live) return
      // Busy with a turn that does not read them yet, or somebody talking: read them when it can.
      spare.push(...lines)
      if (live.phase === 'listening') readSpare()
    },
  }
}
export type LiveChat = ReturnType<typeof createLiveChat>
