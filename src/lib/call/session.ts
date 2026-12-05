// ONE PHONE CALL with a bot, on the daemon: the caller's audio in, the bot's spoken answers out.
// No audio device and no socket here — the transport (commands/call-ws.ts) feeds it bytes and
// sends what it says; the thread file is read and written through `deps`. Every timer comes
// from deps, and turn timing comes from the audio's own sample clock, so it is tested without
// waiting.
//
// The same pieces as live talk in the browser, reused, not re-made: turns.ts (whose turn it is,
// coughs and fans rejected, talking over an answer), rmsDb, splitSpeech, speakable, and the
// voice service's transcribe (with `early`) and render.
//
//   ringing ──bot's first reply──▶ speaking ──played──▶ listening ──speech──▶ hearing
//      │ 30 s: no-answer             ▲   │ talked over: stop ──────────────────▲  │ end/cap
//      ▼                             │   └────────────────────────────────────────┘  ▼
//    ended ◀── hangup / end_call    thinking ◀──posted── understanding (transcribe)
//
// While understanding or thinking the call is deaf, as live talk is: a line said while the
// bot is answering would be taken for a reply to the wrong question.

import { createTurnDetector, type TurnOptions } from '../../../packages/talk-sdk/src/browser/turns.ts'
import { rmsDb } from '../../../packages/talk-sdk/src/browser/level.ts'
import { splitSpeech } from '../../../packages/talk-sdk/src/browser/sentences.ts'
import { speakable } from '../voice/speech-text.ts'
import { parseWav } from '../voice/wav-envelope.ts'
import type { TranscribeResult, VoiceService } from '../voice/voice.ts'
import { concat, createFramer, wavFromPcm, type Reading } from './pcm.ts'

export type CallState = 'ringing' | 'listening' | 'hearing' | 'understanding' | 'thinking' | 'speaking' | 'ended'
export type CallEnd = 'hangup' | 'bot' | 'no-answer' | 'too-long' | 'error'

/** The bot has this long to pick up (its first reply). */
export const RING_MS = 30_000
/** A forgotten call still ends. */
export const MAX_CALL_MS = 60 * 60_000
/** Kept from before a turn was recognised (turns.ts needs startMs of sound to say 'start'). */
export const PRE_ROLL_MS = 300
/** After the last piece should have finished playing, listen even if the phone never said so. */
export const PLAY_GRACE_MS = 600
/** Live talk's early transcription: a 400 ms pause starts one, speech after it throws it away. */
export const CALL_TURNS: Partial<TurnOptions> = { earlyMs: 400 }

/** What the bot sees when the phone starts ringing, and when the caller hangs up. */
export const CALL_STARTED = '📞 (phone call: pick up with a short spoken hello)'
export const CALLER_HUNG_UP = '📞 (the caller hung up — no reply needed)'
export const NO_ANSWER_NOTE = '📞 (missed call: you did not pick up in time — no reply needed)'

/** A thread line, as much of it as a call needs. */
export interface CallLine {
  id: string
  direction: 'in' | 'out'
  text: string
  /** The bot hung up with this line (reply { end_call: true }). */
  end_call?: boolean
}

export interface CallDeps {
  bot: string
  thread: string
  voice: Pick<VoiceService, 'transcribe' | 'render'>
  /** Append an "in" line (mode "call") to the call's thread. */
  post(text: string): Promise<{ id: string }>
  /** The call thread's lines, oldest first. */
  read(): Promise<readonly CallLine[]>
  /** To the phone: a JSON text frame or a WAV. */
  send(frame: string | Uint8Array): void
  /** Close the transport (after the `end` frame). */
  close(): void
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(t: unknown): void
  log?(line: string): void
  ringMs?: number
  maxCallMs?: number
  turns?: Partial<TurnOptions>
}

export function createCallSession(deps: CallDeps) {
  const log = (s: string) => deps.log?.(`call ${deps.thread}: ${s}`)
  const det = createTurnDetector({ ...CALL_TURNS, ...deps.turns })
  const framer = createFramer()
  const preRollReadings = Math.max(1, Math.round(PRE_ROLL_MS / 33))

  let state: CallState = 'ringing'
  /** Our last "in" line: "out" lines after it are the bot's answers. */
  let anchor: string | null = null
  const taken = new Set<string>()
  let queue: CallLine[] = []
  /** Bumped by talking over an answer and by the end: a piece rendered for an older one is dropped. */
  let gen = 0
  let pumping = false
  let allSent = true
  let phonePlaying = false
  let playUntil = 0
  let preRoll: Reading[] = []
  let clip: Uint8Array[] = []
  let early: { ac: AbortController; result: Promise<TranscribeResult | null> } | null = null
  let ringTimer: unknown = null
  let maxTimer: unknown = null
  let playTimer: unknown = null
  let reading: Promise<void> = Promise.resolve()

  /** Lines go into the thread in the order they were said (a hang-up note after the ring, never before). */
  let posts: Promise<unknown> = Promise.resolve()
  const post = (text: string): Promise<{ id: string }> => {
    const p = posts.then(() => deps.post(text))
    posts = p.catch(() => undefined)
    return p
  }

  const json = (o: object) => { try { deps.send(JSON.stringify(o)) } catch { /* closing */ } }
  const set = (s: CallState) => {
    if (s === state || state === 'ended') return
    state = s
    json({ type: 'state', state: s })
  }
  const stopTimer = (t: unknown) => { if (t !== null) deps.clearTimeout(t) }

  const listen = () => {
    if (state === 'ended') return
    stopTimer(playTimer)
    playTimer = null
    det.setOver(false, framer.ms)
    set('listening')
    void pump() // a line that came in meanwhile ("on it", then the result)
  }

  const end = (reason: CallEnd) => {
    if (state === 'ended') return
    log(`ended: ${reason}`)
    gen++
    early?.ac.abort()
    early = null
    for (const t of [ringTimer, maxTimer, playTimer]) stopTimer(t)
    ringTimer = maxTimer = playTimer = null
    queue = []
    state = 'ended'
    json({ type: 'end', reason })
    try { deps.close() } catch { /* already closed */ }
  }

  /** A note for the bot as the call ends; the call ends whether or not it is written. */
  const noteAndEnd = (note: string, reason: CallEnd) => {
    if (state === 'ended') return
    end(reason)
    post(note).catch(e => log(`could not note the end: ${e}`))
  }

  /** Speak what is queued, a piece at a time, each sent as soon as it is rendered. */
  const pump = async (): Promise<void> => {
    if (pumping || !queue.length) return
    // Not while they are talking or being understood: it waits for the turn to be over.
    if (state === 'hearing' || state === 'understanding' || state === 'ended') return
    pumping = true
    const my = gen
    let hangUpAfter = false
    try {
      while (queue.length && my === gen) {
        const line = queue.shift()!
        allSent = false
        const text = speakable(line.text)
        for (const piece of text ? splitSpeech(text) : []) {
          let wav: Uint8Array
          try {
            wav = (await deps.voice.render(piece)).wav
          } catch (e) {
            log(`could not speak a piece: ${e}`)
            continue
          }
          if (my !== gen) return
          if (state !== 'speaking') {
            det.setOver(true, framer.ms) // from here on, only talking clearly over it is a turn
            set('speaking')
          }
          json({ type: 'said', text: piece })
          try { deps.send(wav) } catch { /* closing */ }
          playUntil = Math.max(playUntil, deps.now()) + wavMs(wav)
        }
        if (line.end_call) { hangUpAfter = true; break }
      }
    } finally {
      pumping = false
    }
    if (my !== gen) return
    allSent = true
    // The phone has every WAV; it plays them out before it disconnects.
    if (hangUpAfter) return end('bot')
    if (state !== 'speaking') return listen() // nothing sayable in it
    stopTimer(playTimer)
    playTimer = deps.setTimeout(() => { playTimer = null; if (!phonePlaying && state === 'speaking') listen() }, Math.max(0, playUntil - deps.now()) + PLAY_GRACE_MS)
  }

  /** New lines in the thread: the bot's answers after our anchor are queued (and the first one picks up). */
  const check = () => {
    reading = reading.then(async () => {
      if (state === 'ended' || anchor === null) return
      let lines: readonly CallLine[]
      try { lines = await deps.read() } catch (e) { log(`could not read the thread: ${e}`); return }
      const at = lines.findIndex(l => l.id === anchor)
      if (at < 0) return // the read raced our own append
      for (const l of lines.slice(at + 1)) {
        if (l.direction !== 'out' || taken.has(l.id) || !(l.text.trim() || l.end_call)) continue
        taken.add(l.id)
        queue.push(l)
      }
      if (!queue.length) return
      if (state === 'ringing') {
        stopTimer(ringTimer)
        ringTimer = null
        json({ type: 'answered' })
      }
      void pump()
    })
    return reading
  }

  const transcribe = (pcm: Uint8Array, opts: { early?: boolean; signal?: AbortSignal } = {}) =>
    deps.voice.transcribe(wavFromPcm(pcm), 'audio/wav', { bot: deps.bot, ...opts })

  const finishTurn = async () => {
    const pcm = concat(clip)
    clip = []
    const e = early
    early = null
    const my = gen
    set('understanding')
    // An early clip nobody talked after (else 'resume' threw it away) holds the whole turn.
    let r = e ? await e.result : null
    if (my !== gen) return
    if (!r) {
      try {
        r = await transcribe(pcm)
      } catch (err) {
        log(`transcription failed: ${err}`)
        r = null
      }
    }
    if (my !== gen) return
    if (!r || r.empty || !r.text.trim()) {
      json({ type: 'heard', text: '' })
      return listen()
    }
    json({ type: 'heard', text: r.text })
    try {
      anchor = (await post(r.text)).id
    } catch (err) {
      log(`could not post the turn: ${err}`)
      return end('error')
    }
    if (my !== gen) return
    set('thinking')
    void check()
  }

  const onReading = (r: Reading) => {
    preRoll.push(r)
    if (preRoll.length > preRollReadings) preRoll.shift()
    if (state !== 'listening' && state !== 'hearing' && state !== 'speaking') return
    if (state === 'hearing') clip.push(r.pcm)
    const ev = det.push(rmsDb(r.samples), r.t)
    if (ev === 'start') {
      if (state === 'speaking') {
        // Talked over: the phone stops at once, the rest of the answer stays in the thread unsaid.
        gen++
        queue = []
        allSent = true
        stopTimer(playTimer)
        playTimer = null
        json({ type: 'stop' })
      }
      clip = preRoll.map(p => p.pcm)
      set('hearing')
    } else if (state !== 'hearing') {
      return
    } else if (ev === 'pause') {
      const ac = new AbortController()
      early = { ac, result: transcribe(concat(clip), { early: true, signal: ac.signal }).catch(() => null) }
    } else if (ev === 'resume') {
      early?.ac.abort()
      early = null
    } else if (ev === 'false') {
      early?.ac.abort()
      early = null
      clip = []
      listen()
    } else if (ev === 'end' || ev === 'cap') {
      void finishTurn()
    }
  }

  return {
    get state(): CallState { return state },
    get thread(): string { return deps.thread },

    /** Ring the bot: the call's first line goes into its thread. */
    async start(): Promise<void> {
      try {
        anchor = (await post(CALL_STARTED)).id
      } catch (e) {
        log(`could not ring: ${e}`)
        return end('error')
      }
      if (state === 'ended') return
      // The thread exists now: the phone may open it.
      json({ type: 'call', thread: deps.thread, bot: deps.bot })
      json({ type: 'state', state })
      ringTimer = deps.setTimeout(() => { ringTimer = null; if (state === 'ringing') noteAndEnd(NO_ANSWER_NOTE, 'no-answer') }, deps.ringMs ?? RING_MS)
      maxTimer = deps.setTimeout(() => { maxTimer = null; end('too-long') }, deps.maxCallMs ?? MAX_CALL_MS)
      await check()
    },

    /** The thread file changed. Resolves when it has been read. */
    changed: (): Promise<void> => check(),

    /** PCM s16le 16 kHz mono from the phone, any size. */
    audio(bytes: Uint8Array) {
      if (state === 'ended') return
      for (const r of framer.push(bytes)) onReading(r)
    },

    /** The phone started / finished playing what it was sent. */
    playback(on: boolean) {
      phonePlaying = on
      if (!on && allSent && state === 'speaking') listen()
    },

    /** The caller hung up (or the connection went away). */
    hangup() { noteAndEnd(CALLER_HUNG_UP, 'hangup') },

    end,
  }
}

export type CallSession = ReturnType<typeof createCallSession>

function wavMs(wav: Uint8Array): number {
  try {
    const w = parseWav(wav)
    return (w.frames * 1000) / w.sampleRate
  } catch {
    return 0
  }
}
