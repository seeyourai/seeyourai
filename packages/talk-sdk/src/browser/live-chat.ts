// LIVE CHAT: a whole spoken conversation on top of live.ts. sdk.ts hands in the transport, the
// voice and the thread.
//
//   stopped before the words are sent   nothing is sent
//   stopped later, or talked over       the rest of the answer lands in the thread, silently
//   an earlier question is unanswered   the next line waits for it (questions.ts); that
//                                       answer is read out first, and cannot be talked over
//   the answer comes in several lines   those that come while it listens are spoken too
//   no answer                           it ends: whatever came later could be the answer to anything

import type { ChatLine } from './conversation.ts'
import { createLive, type HoldEnd, type Live, type LiveDeps, type LiveEnd, type LiveOptions, type LivePhase, type LiveTurn } from './live.ts'
import { GIVE_UP_MS, type Question, type Questions } from './questions.ts'
import { MIN_BLOB_BYTES } from './recorder.ts'

/** A code, for the page to put into words. */
export type LiveChatEnd = LiveEnd | 'bot-changed'
/** `queued` = it waits for the answer to an earlier line; `not-heard` = no words in it; `failed`
 *  = not transcribed or sent; `reacted` = answered with a reaction; `not-sent` = it went off
 *  before the last line was sent. */
export type LiveNote = 'queued' | 'not-heard' | 'failed' | 'reacted' | 'not-sent'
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
  /** Read one line aloud; settles when it has ended, was cut off, or is not to be read. */
  say(line: ChatLine, onStart: () => void): Promise<void>
  /** Is anything read aloud at all (mute)? */
  aloud(): boolean
  hush(): void
  /** What is asked now is not to be read aloud any more. */
  silence(): void
  /** `unsent`: it went off with a finished line that was not sent. */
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
}

export function createLiveChat(h: LiveChatHost) {
  let live: Live | null = null
  /** The turn that is taking answers now, and what it has not spoken yet. */
  let cur: { inbox: ChatLine[] } | null = null
  let why: LiveChatEnd | null = null
  /** Somebody finished a line, and it is not on its way yet. */
  let unsent = false

  const stop = (as: LiveChatEnd) => {
    if (!live) return
    why = as
    live.stop()
  }

  const speak = async (c: { inbox: ChatLine[] }, turn: LiveTurn, onStart = () => turn.speaking()) => {
    while (c.inbox.length && !turn.signal.aborted) await h.say(c.inbox.shift()!, onStart)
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
    const { signal } = turn
    const failed = (e: unknown) => {
      if (signal.aborted) return
      unsent = false
      h.onNote('failed', e instanceof Error ? e.message : String(e))
    }
    h.onStep('transcribing')
    let t: Transcript
    try { t = await hear(audio, turn) } catch (e) { failed(e); return }
    if (signal.aborted) return
    if (t.empty || !t.text) { unsent = false; h.onNote('not-heard', t.reason); return }
    const c = cur = { inbox: [] as ChatLine[] }
    try {
      signal.addEventListener('abort', () => h.silence())
      if (h.questions.open) h.onNote('queued', t.text)
      while (h.questions.open && !signal.aborted) {
        h.onStep('queued')
        await h.questions.settled(signal)
        // (Not turn.speaking(): talked over, the line that waits would be lost.)
        await speak(c, turn, () => h.onStep('reading'))
      }
      if (signal.aborted) return
      h.onStep('sending')
      h.onHeard(t.text)
      if (signal.aborted) return // (by the page, just now)
      unsent = false
      const q = h.questions.ask()
      try { await h.send(t.text, q, signal) } catch (e) { h.questions.drop(q); failed(e); return }
      if (signal.aborted) return
      h.onStep('waiting')
      const how = await h.questions.outcome(q, signal)
      if (signal.aborted) return
      if (how === 'timeout') { stop('timeout'); return }
      if (how === 'reacted') h.onNote('reacted')
      await speak(c, turn)
    } finally { if (cur === c) cur = null }
  }

  return {
    get on() { return live !== null },
    get phase(): LivePhase { return live?.phase ?? 'off' },
    /** Call inside a tap. */
    start(): Promise<void> {
      if (live) return Promise.resolve()
      why = null
      unsent = false
      let was: LivePhase = 'off'
      const me: Live = createLive(h.mic, {
        onPhase(p, w, detail) {
          if (live !== me) return
          if (p === 'busy' && was === 'hearing') unsent = true
          // (Claps threw it away, on purpose: onClap says so. A clip held for a clap is busy too.)
          else if (p === 'paused') unsent = false
          was = p
          if (p === 'off') { live = null; cur = null; h.onPhase(p, why ?? w ?? 'stopped', detail, unsent) }
          else h.onPhase(p)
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
        onUtterance: turnOf,
        ...(h.early() ? { prepare: (audio: Blob, signal: AbortSignal) => h.transcribe(audio, { early: true, signal }) } : {}),
        stopSpeech: () => h.hush(),
      }, {
        // The questions have their own limits; this one is for a host that never answers at all.
        busyMaxMs: 2 * GIVE_UP_MS + 60_000,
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
    quiet(): void { if (cur) cur.inbox = [] },
    /** The bot's lines, as they come. */
    reply(lines: readonly ChatLine[]): void {
      if (cur) { cur.inbox.push(...lines); return }
      if (!h.aloud()) return
      live?.say(async turn => {
        const c = cur = { inbox: [...lines] }
        turn.signal.addEventListener('abort', () => h.silence())
        try { await speak(c, turn) } finally { if (cur === c) cur = null }
      })
    },
  }
}
export type LiveChat = ReturnType<typeof createLiveChat>
