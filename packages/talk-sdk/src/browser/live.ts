// LIVE TALK, a hands-free conversation. The microphone and meter are injected; the page
// decides what a turn does (onUtterance) and draws the states.
//
//   off → opening → listening ⇄ hearing → busy → speaking → listening …
//                                       busy ⇄ hearing (they talk on while it thinks)
//
// BUSY STILL LISTENS. What somebody says is a message, whenever they say it: while a turn is
// being transcribed, sent and answered (busy) the mic is listened to and recorded as when it
// listens. Talking then starts a new turn ('hearing') and the one being answered goes on: if the
// new one comes to nothing (a cough), it is busy again; if it is handed over, the earlier one is
// PASSED (LiveTurn.passed): it is not aborted (what it was sending still goes, in its order), it
// just does not lead any more (its speaking() and its end move nothing) and its answer is not read
// by it. No answer is read while somebody talks (LiveTurn.floor()). Nothing in busy is the bot's
// voice (it is 'speaking' once audible), except what a turn says is audible (LiveTurn.audible()):
// then talking must be over it, as in speaking, and stops it.
//
// Talking over the answer (speaking) stops it and starts a turn. It must be clearly a voice over the
// speaker's leak (turns.ts: overMs, overDb; the browser's echoCancellation does the rest), and
// after MAX_BARGE_INS in a row that never came to a sent line (LiveTurn.sent()), it may be hearing
// itself: the next answer plays on, and onIgnored says a sound over it was not taken, never silently.
//
// WHEN A TURN ENDS: after `pauseMs` of quiet; with a prepare hook and `endpoint`, the words so far
// (at earlyMs of quiet) choose it (endpoint.ts): sooner after a finished sentence, later after one
// that stops on "to" or "about".
//
// THE FIRST WORD. A MediaRecorder cannot be rewound, so one always runs while listening. A
// clip cannot lose its head either (the container header is there), so every ROLL_MS of quiet
// a second one starts, and the old one is dropped once the new has OVERLAP_MS behind it.
//
// NOTHING IS OPEN FOR EVER. When the meter stops (a phone call, a suspended AudioContext) no
// pause or cap would ever fire, so a watchdog ends it. It counts its own ticks, not the clock:
// a page that merely froze is not one that went deaf.
//
// A HOOK MAY DO ANYTHING, stop() and start() included: state is put in order before a hook
// runs, and `gen` is checked after it.
//
// MUTE (mute(), not pause): the person's microphone is switched off for the page and Live goes on.
// Nothing they say counts: no turn is detected, no clip is recorded or sent, claps are not heard,
// a sentence under way is dropped. The bot may still answer and speak (an answer under way, a late
// line). The mic stream stays open, its tracks only disabled, so unmuting is instant. The idle
// clock does not run while muted (a muted mic is not a silent person), but a forgotten mute does
// not hold the mic open for ever: after `mutedMaxMs` (MUTED_MAX_MS) Live ends ('idle'). Muting
// ends with Live; the next one starts unmuted.
//
// HOLD TO TALK INSIDE LIVE (hold() / release()): push-to-talk without leaving the call. hold()
// opens the microphone (unmutes it, if it was muted) for ONE turn that lasts exactly as long as
// the hold: no pause ends it, and maxTurnMs does not cut it; only release() does, or `holdMaxMs`
// (HOLD_MAX_MS, generous) as a last resort, which sends what was heard ('cap'). Holding while the
// bot speaks talks over it (always: an explicit press is not counted against maxBargeIns); while it
// is busy (the last turn is being transcribed, sent, answered) it is a new turn, and that one goes on
// (BUSY STILL LISTENS). Only a clip held for a clap refuses it.
// release() ends the turn at once, without waiting for a pause: the clip keeps recording for
// TAIL_MS (ptt-timing.ts: people let go while finishing the last word), then it is handed over
// if anything was said in it, and thrown away if not ('empty'). A release within MIN_HOLD_MS of
// the press is a tap ('tap'): nothing is sent. A press during the tail carries on the same turn.
// `release(false)` throws the turn away. Afterwards the microphone is as it was before hold():
// muted again if it was muted. mute(true), a pause or the end drop a hold ('dropped'). onHold
// says when a hold begins and how it ended; `held` is true from hold() until its clip is cut
// (the tail included), so a muted mic is unmuted exactly while held.
//
// LATCHED (release({ latch: true }) / latch()): the same hold, made a toggle, for one big button
// that is both a mute/unmute and push-to-talk. The mic opens at the press as always (no waiting to
// see whether it is a tap); at the release, a press shorter than MIN_HOLD_MS with `latch` is not a
// 'tap' that sends nothing: the hold stays on with no finger on it (`latched`, onLatch). It is a
// held turn in every way: no pause ends it, holdMaxMs still sends it ('cap'), mute(true), a pause
// or the end drop it. The next release() ends it, however short that press was (it is never a
// tap): a tail, then sent if anything was said. latch() opens a latched turn without a press (a
// screen reader's toggle, a call notification's Unmute), or latches the hold that is on.
//
// CLAP CLAP (`clap` option, off by default; clap.ts hears it in the meter's own samples):
//
//   listening · hearing · busy · speaking  ⇄ (two claps) ⇄  paused
//
// (`clap: { claps: 1 }`: one clap pauses, two resume (`resumeClaps`, 1 for one each way). The
// one detector is switched (setClaps) as it pauses and resumes, keeping what it knows of the room.)
//
// Pausing throws away the turn under way (its clip, a prepared transcription, an answer being
// waited for or played) and closes every recorder: while PAUSED no audio leaves the device;
// nothing is recorded or handed to the page, only the meter's samples are looked at, on the
// device, for the next claps. The end of a turn (and its length cap) waits for a clap that may
// be coming (`pending`, at most CLAP_HOLD_MS), so a sentence is never handed over, and so never
// asked, IF the first clap lands within the turn-end pause (pauseMs, 900 ms): `discardedTurn:
// 'unsent'`. Later than that, the turn was already handed over and the pause only aborts it
// ('handed-over': it may have been asked). With early transcription (prepare), 400 ms (earlyMs)
// of quiet before the first clap may already have uploaded it for transcription: aborted, never
// asked, but it left the device. Waiting never makes a clip longer than maxTurnMs: a turn that
// reaches it while a clap may be coming has its recorder stopped there (busy, as at any end), and
// the finished clip waits, unsent, while the meter goes on listening for the clap; then it is
// sent, or thrown away. The wait is CLAP_HOLD_MS, longer for slower claps (`clap` options), never
// more than CLAP_HOLD_MAX_MS. Unknown is not "no clap": if a clap was heard in the turn and the
// samples went missing before it was decided (a hidden page with keepWhenHidden, late readings),
// nothing toggles and the turn is NOT sent: onUtterance gets an empty clip, as for a noise ("didn't
// catch that"), and they say it again. Each toggle plays a cue (deps.cue), and the mic is not
// listened to while it plays, so the cue is never a clap or a turn.

import { createClapDetector, pendingMaxMs, type ClapOptions } from './clap.ts'
import { END_PAUSE_DONE_MS, END_PAUSE_OPEN_MS, type Endpoint } from './endpoint.ts'
import { createTurnDetector, TURN_DEFAULTS, type TurnOptions } from './turns.ts'
import type { Level, MeterFrame } from './level.ts'
import { MIN_HOLD_MS, TAIL_MS } from './ptt-timing.ts'
import type { RecorderDeps, RecorderLike, StreamLike } from './recorder.ts'

export const ROLL_MS = 4000
export const OVERLAP_MS = 1000
/** Sooner while an answer plays: talking over it should not carry much of it along. */
export const ROLL_OVER_MS = 1500
/** Nobody has said anything for this long: hand the microphone back. */
export const IDLE_OFF_MS = 60_000
/** Waiting for an answer to begin, and playing one, are given up after this long. */
export const BUSY_MAX_MS = 180_000
export const SPEAK_MAX_MS = 300_000
/** The watchdog's tick, and how many in a row without one reading mean it is deaf. */
export const WATCH_MS = 500
export const WATCH_MISSES = 5
/** Answers talked over in a row that never came to a sent line (LiveTurn.sent()); the next plays to its end, in case it was hearing itself. */
export const MAX_BARGE_INS = 3
/** Turns in a row cut off by maxTurnMs with never a pause: that is not a person. */
export const MAX_CAPS = 3
/** With a prepare hook: this much quiet makes it worth preparing the turn, so often at most in one turn. */
export const EARLY_MS = 400
export const MAX_PREPARES = 3
/** Nothing is known about this long without a level reading: somebody may have talked on. */
export const BLIND_MS = 200
/** Paused this long: the mic is handed back (an end, 'idle'). */
export const PAUSED_MAX_MS = 300_000
/** Muted this long: the mic is handed back (an end, 'idle'). A forgotten mute must not hold it open for ever. */
export const MUTED_MAX_MS = 1_800_000
/** A cue is not listened to for its length and this long after (its echo); a cue that does not say how long it is is taken to be CUE_MS. */
export const CUE_GUARD_MS = 150
export const CUE_MS = 300
/**
 * The end of a turn waits at least this long for a clap that may be coming (two claps take
 * ~1.7 s at most), longer if the claps are set to take longer (pendingMaxMs), but never more than
 * CLAP_HOLD_MAX_MS. Recording stops at maxTurnMs all the same: a clip cut there waits, unsent.
 */
export const CLAP_HOLD_MS = 2000
/** However slow the claps are set to be, a turn is held no longer than this: then it is sent. */
export const CLAP_HOLD_MAX_MS = 5000
/** The hold also covers how far apart the meter's readings come (the hold is looked at in them). */
const HOLD_SLACK_MS = 150
/** A held turn (hold()) is sent when it has been held this long: the only limit on it, and a generous one. */
export const HOLD_MAX_MS = 900_000

export type LivePhase = 'off' | 'opening' | 'listening' | 'hearing' | 'busy' | 'speaking' | 'paused'
/**
 * How a hold (hold()) ended. `sent`: let go, and what was said was handed over. `cap`: held for
 * holdMaxMs, and what was said was handed over. `tap`: let go within MIN_HOLD_MS, nothing sent.
 * `empty`: nothing was said in it, nothing sent. `dropped`: release(false), mute(true) or a pause
 * threw it away.
 */
export type HoldEnd = 'sent' | 'cap' | 'tap' | 'empty' | 'dropped'
/** `discard`: a pause that threw away a turn under way. */
export type ClapCue = 'pause' | 'resume' | 'discard'
/**
 * What a toggle did. `by`: claps, or the page's pause()/resume(). `cue`: what was played (null =
 * none). `discarded`: something the person said was thrown away; `discardedTurn` says where it was:
 *   'unsent'      the clip was never handed to onUtterance, so never asked (with early
 *                 transcription it may already have been uploaded for transcription);
 *   'handed-over' onUtterance had it, and its turn.signal is aborted: the page may already have
 *                 asked it (createConverse: then the answer comes, and is not spoken).
 * null when nothing was (and on resume).
 */
export interface ClapNews {
  action: 'paused' | 'resumed'
  discarded: boolean
  discardedTurn: 'unsent' | 'handed-over' | null
  by: 'clap' | 'call'
  cue: ClapCue | null
}
export interface LiveClapOptions extends Partial<ClapOptions> {
  /**
   * Claps that resume a pause: 2 (the default, whatever `claps` is), or 1. With `claps: 1`, one
   * clap pauses and a double clap resumes: one sharp sound is easy to make by accident, and a
   * false resume opens the mic again, so the way back in asks for more.
   */
  resumeClaps?: 1 | 2
  /** The cues: true (default) plays deps.cue; false none; a function plays the app's own, returning how long it lasts (ms). */
  cues?: boolean | ((cue: ClapCue) => number | void)
}
/** Why it is off. `error` = no meter; `mic-lost` = the mic or its meter went away; `timeout` =
 *  an answer never came or ended; `noisy` = sound without a pause. */
export type LiveEnd = 'stopped' | 'idle' | 'hidden' | 'mic-lost' | 'mic-blocked' | 'error' | 'timeout' | 'noisy'

export interface LiveDeps extends Omit<RecorderDeps, 'vibrate'> {
  /** Report the stream's loudness (dBFS) every LEVEL_EVERY_MS until the returned function is called; clap clap needs `frame`. */
  meter(stream: StreamLike, onDb: (db: number, frame?: MeterFrame) => void): () => void
  /** Call `fn` when the page is hidden or closing, until the returned function is called. */
  onHidden?(fn: () => void): () => void
  /** The page is hidden now (with keepWhenHidden): claps are not listened for. */
  hidden?(): boolean
  /** Play a clap toggle's cue now; returns how long it lasts (ms). */
  cue?(cue: ClapCue): number | void
}

export interface LiveOptions extends Partial<TurnOptions> {
  /**
   * Two claps (or one, with `{ claps: 1 }`) pause live talk, two resume it (`resumeClaps`). Off
   * by default. A sentence the claps cut is never asked if the first clap lands within the
   * turn-end pause (pauseMs); with early transcription it may already have been uploaded for
   * transcription. ClapNews.discardedTurn says which case it was.
   */
  clap?: boolean | LiveClapOptions
  /** Paused this long (pause(), or claps) ends live talk ('idle'). */
  pausedMaxMs?: number
  /**
   * Muted this long (mute()) ends live talk ('idle'). The idle clock itself (`idleOffMs`) does not
   * run while muted: a muted mic is not a quiet person. Infinity: never (a phone call is ended
   * with its hang-up, as it is not ended by silence either).
   */
  mutedMaxMs?: number
  /** A held turn (hold()) is sent after this long held (HOLD_MAX_MS). */
  holdMaxMs?: number
  idleOffMs?: number
  busyMaxMs?: number
  speakMaxMs?: number
  /** 0 = answers cannot be talked over. */
  maxBargeIns?: number
  /** Do not end when the page is hidden (hide() still does). */
  keepWhenHidden?: boolean
  /**
   * Listen while busy (BUSY STILL LISTENS; the default). false: busy is deaf, as it once was, for a
   * page that can only have one question under way (createConverse): talking while it thinks is
   * not heard, and hold() is refused then.
   */
  listenWhileBusy?: boolean
}

export interface LiveTurn {
  /** Aborted when this turn no longer matters: talked over, or live talk ended. */
  readonly signal: AbortSignal
  /** The answer is audible from now on, and may be talked over. */
  speaking(): void
  /** What prepare() promised, if nothing was said after the clip it got; else null. May reject: then do it the long way. */
  readonly prepared: Promise<unknown> | null
  /**
   * Aborted when the person talked on and a newer turn of theirs was handed over while this one
   * was still worked on (see BUSY STILL LISTENS). Not `signal`: what it sends still goes; it only
   * leads no more, and its answer is not for it to read.
   */
  readonly passed: AbortSignal
  /**
   * Resolves true when nobody is talking (now, or once they stop), false when this turn no longer
   * leads (passed, aborted, off). Wait for it before each line read aloud.
   */
  floor(): Promise<boolean>
  /**
   * Something is audible while busy (not this turn's answer: speaking() is for that), as an earlier
   * answer read before this turn is sent: talking is then judged over it, and stops it. false: quiet again.
   */
  audible(on: boolean): void
  /** What was said in this turn went out as a message: it was a person, so talking over answers counts from 0 again. */
  sent(): void
  /** When the turn was decided over (deps.now()): its pause ran out, it was let go, flushed or capped (call-speed.ts). */
  readonly endedAt: number
  /** When its speech went quiet, if a pause ended it (turns.ts endedQuietAt); else null (call-speed.ts). */
  readonly quietAt: number | null
}

export interface LiveHooks {
  /** `detail` is the browser's own words when it could not start: for a log, not for a person. */
  onPhase(p: LivePhase, why?: LiveEnd, detail?: string): void
  /** ~30 a second while the mic is open and wanted; one null when it stops being (busy, off). */
  onLevel?(l: Level | null): void
  /** A finished turn. Transcribe it, send it, speak the answer; resolve when done. */
  onUtterance(audio: Blob, turn: LiveTurn): Promise<void>
  /**
   * They paused, and it may be the end: start on the clip so far (transcribe it), to
   * be taken up in `turn.prepared`. Aborted when they talk on. Do not act on it here.
   */
  prepare?(audio: Blob, signal: AbortSignal): Promise<unknown>
  /** Talked over, or ended: stop the answer's sound NOW. */
  stopSpeech(): void
  /** Paused or resumed (after onPhase). */
  onClap?(n: ClapNews): void
  /**
   * The words so far of a turn under way (what prepare() resolved with, at a pause): do they end
   * like a finished sentence ('done': the turn ends sooner) or mid-sentence ('open': later)? null =
   * cannot tell (`pauseMs`). endpoint.ts endpointOf() does it for a transcript.
   */
  endpoint?(prepared: unknown): Endpoint | null
  /**
   * Talking over the answer was not taken (MAX_BARGE_INS: it may have been its own voice): the
   * answer plays on. Told once an answer.
   */
  onIgnored?(): void
  /**
   * The microphone was muted or unmuted (mute()). `discarded`: a sentence under way (or a clip held
   * for a clap) was thrown away, unsent. Not called when live talk ends muted: onPhase('off') says that.
   */
  onMute?(muted: boolean, discarded: boolean): void
  /**
   * A hold began (true), or ended (false, with how). Told before the mute that goes with it
   * (a hold unmutes a muted mic, and its end mutes it again), so a page reading both never sees
   * the mic open with no hold. Not called when live talk ends: onPhase('off') says that.
   */
  onHold?(held: boolean, how?: HoldEnd): void
  /**
   * The hold that is on was latched (see LATCHED): it stays on until the next release(). Its end
   * is told by onHold(false, how), as any hold's.
   */
  onLatch?(): void
}

interface Slot { rec: RecorderLike; chunks: Blob[]; at: number; keep: ((b: Blob) => void) | null; /** The data asked for (requestData) and not delivered yet. */ asked: Prep | null }
interface Prep { ac: AbortController; result: Promise<unknown> | null }
/** A finished clip waiting for a clap to decide: `go` once none is coming (sent when it is here). */
interface Held { blob: Blob | null; go: boolean; p: Prep | null; at: When }
/** When a turn was decided over, and when its speech went quiet (LiveTurn.endedAt, quietAt). */
interface When { endedAt: number; quietAt: number | null }

const words = (err: unknown): string => {
  const e = err as { name?: unknown; message?: unknown } | null
  return e && typeof e === 'object' && 'name' in e ? `${String(e.name)}: ${String(e.message ?? '')}` : String(err)
}

export function createLive(deps: LiveDeps, hooks: LiveHooks, options: LiveOptions = {}) {
  const {
    idleOffMs = IDLE_OFF_MS, busyMaxMs = BUSY_MAX_MS, speakMaxMs = SPEAK_MAX_MS, maxBargeIns = MAX_BARGE_INS,
    keepWhenHidden = false, listenWhileBusy = true, clap: clapOption, pausedMaxMs = PAUSED_MAX_MS, mutedMaxMs = MUTED_MAX_MS, holdMaxMs = HOLD_MAX_MS, ...turnOptions
  } = options
  const clapO: LiveClapOptions | null = clapOption === true ? {} : clapOption || null
  /** The longest a turn may be, from its first sound. */
  const turnLimit = turnOptions.maxTurnMs ?? TURN_DEFAULTS.maxTurnMs
  const det = createTurnDetector({ ...turnOptions, earlyMs: hooks.prepare ? turnOptions.earlyMs ?? EARLY_MS : 0 })
  /** The pause that ends a turn when its words say nothing (endpoint). */
  const basePause = turnOptions.pauseMs ?? TURN_DEFAULTS.pauseMs
  const claps = clapO ? createClapDetector(clapO) : null
  /** How many claps pause, and how many resume. */
  const pauseClaps = clapO?.claps ?? 2
  const resumeClaps = clapO?.resumeClaps ?? 2
  /** How long a turn's end waits for a clap that may be coming (only listening claps pause). */
  const holdMs = clapO ? Math.min(CLAP_HOLD_MAX_MS, Math.max(CLAP_HOLD_MS, pendingMaxMs(clapO, pauseClaps) + HOLD_SLACK_MS)) : 0
  /** A clap was heard in this turn and samples went missing before it was decided: it may have
   *  been the claps over it. Its clip is not sent (a turn not caught), and nothing toggles. */
  let unheard = false
  /** The mic is not listened to until then: a cue is playing. */
  let cueUntil = 0
  /** The turn ended while a clap may have been coming: still recording (they may talk on), sent once none is. */
  let heldEnd = false
  /** The turn's clip, stopped at its limit while a clap may have been coming. */
  let heldClip: Held | null = null
  /** When it was held, and when the turn (taken up again after a held end, the same turn) began. */
  let heldAt = 0
  let turnFrom = 0
  /** Somebody was talking when the first of the claps came. */
  let hearingAtClap = false
  /** The busy turn is somebody's words (not say()). */
  let userTurn = false
  /** The microphone is muted (mute()): nothing it hears counts. */
  let muted = false
  let mutedAt = 0
  /** A hold is on (see HOLD TO TALK): from hold() until its clip is cut, the tail included. */
  let holding = false
  let holdFrom = 0
  /** Somebody was heard in the hold (a turn started in it): only then is it sent. */
  let holdVoiced = false
  /** The mic was muted before hold(): it is muted again after. */
  let holdWasMuted = false
  /** Let go: the tail is recording, and this timer cuts it. */
  let holdTail: unknown = null
  /** The hold is latched (see LATCHED): on with no finger on it, until the next release(). */
  let latched = false
  /** Bumped by a pause: a clip still on its way from before it is not a turn. */
  let epoch = 0
  let phase: LivePhase = 'off'
  let phaseAt = 0
  /** Bumped by every start and every end: anything older is not ours. */
  let gen = 0
  let stream: StreamLike | null = null
  let unmeter: (() => void) | null = null
  let unhide: (() => void) | null = null
  let cur: Slot | null = null
  let next: Slot | null = null
  let abort: AbortController | null = null
  let quietFrom = 0
  let watch: unknown = null
  let readings = 0
  let misses = 0
  let seenAny = false
  let levelOn = false
  let bargeIns = 0
  let caps = 0
  let prep: Prep | null = null
  let prepares = 0
  let readAt = 0
  /** onIgnored was told for this answer. */
  let ignoredTold = false
  /** Busy, and something is audible (LiveTurn.audible): talking is judged over it. */
  let busyOver = false
  /** The leading turn's `passed`. */
  let passing: AbortController | null = null
  /** Turns passed and still worked on: aborted when live talk ends or pauses. */
  const behind = new Set<AbortController>()
  /** floor() waiters: each says whether it is settled (and is then dropped). */
  let floors: (() => boolean)[] = []
  /** A finished turn of somebody's is on its way to onUtterance. */
  let handing = false

  const call = (fn: () => void) => { try { fn() } catch { /* a page's bug must not leave the mic open */ } }
  const noLevel = () => { if (levelOn) { levelOn = false; call(() => hooks.onLevel?.(null)) } }
  const set = (p: LivePhase) => {
    if (p === phase) return
    phase = p
    phaseAt = deps.now()
    const g = gen
    if (p === 'busy') noLevel()
    if (g === gen && phase === p) call(() => hooks.onPhase(p))
    wake()
  }
  /** Something changed that a floor() may be waiting on. */
  const wake = () => { if (floors.length) floors = floors.filter(f => !f()) }
  /** A newer turn takes the lead: the one being worked on goes on behind it (see BUSY STILL LISTENS). */
  const pass = () => {
    const ac = abort, pc = passing
    abort = passing = null
    if (!ac) return
    if (!ac.signal.aborted) behind.add(ac)
    pc?.abort()
    wake()
  }
  /** Turns passed and still worked on: no longer wanted. */
  const dropBehind = () => { const b = [...behind]; behind.clear(); for (const ac of b) ac.abort() }

  /** The recorder can throw (the mic was taken away): that ends live talk, visibly. */
  const orEnd = (fn: () => void) => { const g = gen; try { fn() } catch (err) { if (g === gen) end('mic-lost', words(err)) } }

  const open = (): Slot => {
    const mime = deps.mime()
    const rec = deps.makeRecorder(stream!, mime)
    const s: Slot = { rec, chunks: [], at: deps.now(), keep: null, asked: null }
    rec.ondataavailable = e => {
      if (e.data && e.data.size) s.chunks.push(e.data)
      const p = s.asked
      s.asked = null
      if (p && prep === p) begin(p, s)
    }
    rec.onstop = () => {
      if (s.keep) { const k = s.keep; s.keep = null; k(new Blob(s.chunks, { type: rec.mimeType || mime || 'audio/webm' })); return }
      s.chunks = []
    }
    rec.start()
    return s
  }
  const drop = (s: Slot | null) => { if (s) { s.keep = null; s.chunks = []; if (s.rec.state !== 'inactive') call(() => s.rec.stop()) } }
  const unprepare = () => { const p = prep; prep = null; p?.ac.abort() }
  const notBlind = () => { if (deps.now() - readAt > BLIND_MS) unprepare() }
  const begin = (p: Prep, s: Slot) => call(() => {
    const r = p.result = hooks.prepare!(new Blob(s.chunks, { type: s.rec.mimeType || 'audio/webm' }), p.ac.signal)
    r.catch(() => {}) // looked at again in the turn, if at all
    if (hooks.endpoint) void r.then(words => endpoint(p, words), () => {})
  })
  /** The words so far choose when the turn ends (see WHEN A TURN ENDS). */
  const endpoint = (p: Prep, words: unknown) => {
    if (prep !== p || phase !== 'hearing' || holding) return // they talked on, or it is over
    let e: Endpoint | null = null
    call(() => { e = hooks.endpoint!(words) })
    det.endAfter(e === 'done' ? Math.min(basePause, END_PAUSE_DONE_MS) : e === 'open' ? Math.max(basePause, END_PAUSE_OPEN_MS) : null)
  }
  const prepare = () => {
    const s = cur
    // Data does not say which request it answers, and what an earlier pause asked for
    // ends before what was said since: one request at a time, or none at this pause.
    if (!s || s.asked || prepares >= MAX_PREPARES) return
    prepares++
    const p: Prep = { ac: new AbortController(), result: null }
    prep = s.asked = p
    try { s.rec.requestData!() } catch { s.asked = null } // a bonus: the turn itself is not affected
  }

  const dropBoth = () => { drop(cur); drop(next); cur = next = null }
  const stopTail = () => { if (holdTail !== null) { deps.clearTimeout(holdTail); holdTail = null } }
  /** The stream's tracks follow the mute: a disabled track gives silence, so not even the meter or a recorder hears the room. */
  const setTracks = () => { for (const t of stream?.getTracks() ?? []) call(() => { t.enabled = !muted }) }
  /**
   * A hold is over without its clip going anywhere (a mute, a pause): the page is told, and (`remute`)
   * a mic that was muted before the hold is muted again. The caller drops the clip.
   */
  const forgetHold = (remute: boolean) => {
    if (!holding) return
    const g = gen
    stopTail()
    holding = holdVoiced = latched = false
    const back = remute && holdWasMuted && !muted
    if (back) { muted = true; mutedAt = deps.now(); setTracks() }
    call(() => hooks.onHold?.(false, 'dropped'))
    if (back && g === gen) call(() => hooks.onMute?.(true, false))
  }
  /** A held clip is not sent (its stop, if still on its way, sees `gen` or `epoch` moved on). */
  const dropHeld = () => { const h = heldClip; heldClip = null; if (h) { h.go = false; h.blob = null; h.p?.ac.abort(); handing = false } }

  const end = (why: LiveEnd, detail?: string) => {
    if (phase === 'off') return
    const g = ++gen
    const ac = abort, s = stream, um = unmeter, uh = unhide
    abort = stream = unmeter = unhide = null
    phase = 'off'
    if (watch !== null) deps.clearTimeout(watch)
    watch = null
    stopTail()
    holding = holdVoiced = latched = false
    passing = null
    handing = busyOver = false
    unprepare()
    dropBoth()
    dropHeld()
    dropBehind()
    call(() => um?.())
    call(() => uh?.())
    // (A stream an app hands out again must not stay switched off for whoever uses it next.)
    for (const t of s?.getTracks() ?? []) { if (muted) call(() => { t.enabled = true }); call(() => t.stop()) }
    muted = false
    call(() => deps.meterOff?.())
    det.reset()
    claps?.reset()
    heldEnd = hearingAtClap = userTurn = unheard = false
    cueUntil = 0
    ac?.abort()
    wake()
    call(() => hooks.stopSpeech())
    // One of those may have started it again: the page has been told about that one.
    if (g === gen) noLevel()
    if (g === gen) call(() => hooks.onPhase('off', why, detail))
  }

  /** `said` false: nobody said anything (a cough), so the idle clock runs on. */
  const listen = (said = true) => {
    if (phase === 'speaking') dropBoth() // it caught the answer, not a person
    det.setOver(false, deps.now())
    if (said) quietFrom = deps.now()
    if (deps.now() >= cueUntil && !muted) cur ??= open() // (else at the first reading after the cue: not in the clip. Muted: nothing records)
    set('listening')
  }
  /**
   * What they began came to nothing (a cough, a dropped hold, a mute): back to listening, or, while
   * a turn is still worked on, back to busy with it (it never stopped).
   */
  const rest = (said = true) => {
    if (abort === null || phase !== 'hearing') { listen(said); return }
    det.setOver(false, deps.now())
    if (said) quietFrom = deps.now()
    if (deps.now() >= cueUntil && !muted) cur ??= open()
    set('busy')
  }

  const run = (work: (turn: LiveTurn) => Promise<void>, p: Prep | null, at: When = { endedAt: deps.now(), quietAt: null }) => {
    const ac = new AbortController()
    const pc = new AbortController()
    if (p) ac.signal.addEventListener('abort', () => p.ac.abort())
    abort = ac // end(), talking over it and a newer turn (pass) all clear this
    passing = pc
    busyOver = false
    const mine = () => abort === ac
    const turn: LiveTurn = {
      signal: ac.signal,
      passed: pc.signal,
      prepared: p?.result ?? null,
      speaking() {
        if (!mine()) return
        // Somebody began to talk as it began: they have the floor (the answer stays on the page).
        if (phase === 'hearing') { call(() => hooks.stopSpeech()); return }
        if (phase !== 'busy') return
        orEnd(() => {
          det.setOver(true, deps.now())
          busyOver = false
          ignoredTold = false
          dropBoth()
          if (!muted) cur = open()
          set('speaking')
        })
      },
      floor() {
        return new Promise<boolean>(res => {
          const settled = () => {
            if (!mine()) { res(false); return true }
            if (phase === 'hearing') return false
            res(true)
            return true
          }
          if (!settled()) floors.push(settled)
        })
      },
      audible(on) {
        if (!mine() || phase !== 'busy' || on === busyOver) return
        busyOver = on
        det.setOver(on, deps.now())
        if (on) { ignoredTold = false; dropBoth() } // (a recorder that heard it: the next one opens at the next reading)
      },
      sent() { if (!ac.signal.aborted) bargeIns = 0 },
      endedAt: at.endedAt,
      quietAt: at.quietAt,
    }
    const done = () => {
      behind.delete(ac)
      if (!mine()) return
      passing = null
      busyOver = false
      abort = null
      userTurn = false
      // Talking over it already began: that turn carries on.
      if (phase === 'busy' || phase === 'speaking') orEnd(listen)
    }
    let answered: Promise<void>
    try { answered = work(turn) } catch { answered = Promise.resolve() }
    Promise.resolve(answered).then(done, done)
  }
  /**
   * The turn is over. `hold`: a clap may be coming, so the clip waits (heldClip) until release().
   * `lost`: a clap in it was cut short by unheard time (`unheard`): its clip is not sent.
   */
  const finish = (how: 'send' | 'hold' | 'lost' = 'send') => {
    notBlind()
    const s = cur!
    const g = gen, ep = epoch
    const p = prep
    const at: When = { endedAt: deps.now(), quietAt: det.endedQuietAt }
    prep = null // the turn's from here on
    heldEnd = unheard = false
    drop(next)
    cur = next = null
    userTurn = true
    // They talked on while a turn was worked on: this one leads now, that one goes on behind it.
    pass()
    if (g !== gen) return
    det.setOver(false, deps.now())
    handing = true
    if (how === 'lost') { p?.ac.abort(); drop(s); set('busy'); handing = false; if (g === gen && ep === epoch) notCaught(); return }
    const h: Held = { blob: null, go: how === 'send', p, at }
    if (how === 'hold') heldClip = h
    set('busy')
    // (If the page stopped or paused it there, the clip is stopped all the same, and dropped.)
    s.keep = b => { if (g === gen && ep === epoch) { h.blob = b; if (h.go) send(h) } else { if (g === gen) handing = false; p?.ac.abort() } }
    s.rec.stop()
  }
  const send = (h: Held) => { const b = h.blob!; h.blob = null; handing = false; run(t => hooks.onUtterance(b, t), h.p, h.at) }
  /** No clap came: the held clip goes (now, or when its recorder hands it over). */
  const release = () => { const h = heldClip!; heldClip = null; h.go = true; if (h.blob) send(h) }
  /** A turn not caught: an empty clip, as for a noise (the page's "didn't catch that"). No audio. */
  const notCaught = () => run(t => hooks.onUtterance(new Blob([], { type: 'audio/webm' }), t), null)

  /** Play a toggle's cue, and do not listen while it plays. */
  const cue = (kind: ClapCue): ClapCue | null => {
    const how = clapO?.cues ?? clapO !== null
    const play = typeof how === 'function' ? how : how ? deps.cue : undefined
    if (!play) return null
    let ms: unknown
    try { ms = play(kind) } catch { /* a cue is a bonus: listened past all the same */ }
    const len = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : CUE_MS
    cueUntil = deps.now() + len + CUE_GUARD_MS
    claps?.clear()
    return kind
  }

  /** Two claps, or pause(): throw away what is under way and stop listening for anything but claps. */
  const pauseNow = (by: ClapNews['by']): boolean => {
    if (phase === 'off' || phase === 'opening' || phase === 'paused') return false
    const was = phase
    const discardedTurn = heldClip ? 'unsent' : was === 'busy' && userTurn ? 'handed-over'
      : (by === 'clap' ? hearingAtClap || heldEnd : was === 'hearing') ? 'unsent' : null
    const discarded = discardedTurn !== null
    const g = gen
    forgetHold(true)
    if (g !== gen) return true
    epoch++
    heldEnd = hearingAtClap = userTurn = unheard = false
    unprepare()
    dropHeld()
    const ac = abort
    abort = passing = null
    handing = busyOver = false
    ac?.abort()
    dropBehind()
    wake()
    if (was === 'speaking' || was === 'busy') call(() => hooks.stopSpeech())
    if (g !== gen) return true
    dropBoth()
    det.clear()
    noLevel()
    if (g !== gen) return true
    set('paused')
    if (g !== gen || (phase as LivePhase) !== 'paused') return true
    claps?.setClaps(resumeClaps)
    const c = cue(discarded ? 'discard' : 'pause')
    call(() => hooks.onClap?.({ action: 'paused', discarded, discardedTurn, by, cue: c }))
    return true
  }
  const resumeNow = (by: ClapNews['by']): boolean => {
    if (phase !== 'paused') return false
    const g = gen
    hearingAtClap = false
    claps?.setClaps(pauseClaps)
    const c = cue('resume')
    orEnd(() => listen())
    if (g !== gen || (phase as LivePhase) !== 'listening') return true
    call(() => hooks.onClap?.({ action: 'resumed', discarded: false, discardedTurn: null, by, cue: c }))
    return true
  }

  /**
   * Mute or unmute (see MUTE). A sentence under way (said, or finished and held for a clap) is
   * dropped, never sent. What was already handed over is answered as before.
   */
  const muteNow = (on: boolean): boolean => {
    if (phase === 'off' || on === muted) return muted
    const g = gen
    const inTurn = phase === 'hearing' || heldEnd || (phase === 'busy' && heldClip !== null)
    // (Only a mute can meet a hold here: a hold's mic is never muted.) The turn it held is dropped below.
    if (on) { forgetHold(false); if (g !== gen) return muted }
    muted = on
    mutedAt = deps.now()
    setTracks()
    unprepare()
    det.clear()
    claps?.clear()
    if (on) {
      epoch++ // a clip still on its way from before is not a turn
      dropHeld()
      heldEnd = hearingAtClap = unheard = false
      if (inTurn) userTurn = false
      // Nothing records while muted (a recorder under a turn that was handed over is not there: busy has none).
      dropBoth()
      noLevel()
      if (g !== gen) return muted
      if (inTurn && phase !== 'paused') orEnd(() => rest(false))
    } else {
      quietFrom = deps.now() // the idle clock starts again from here
      if (deps.now() >= cueUntil && (phase === 'listening' || phase === 'speaking' || (phase === 'busy' && !heldClip && listenWhileBusy))) orEnd(() => { cur ??= open() })
    }
    if (g === gen) call(() => hooks.onMute?.(muted, on && inTurn))
    return muted
  }

  /** Hold (see HOLD TO TALK): false = not now (off, opening, paused, a clip held for a clap). */
  const holdNow = (): boolean => {
    if (phase === 'off' || phase === 'opening' || phase === 'paused' || (phase === 'busy' && (heldClip || !listenWhileBusy))) return false
    if (holding) { stopTail(); return true } // pressed again in the tail: the same turn goes on
    const g = gen
    holding = true
    latched = false
    holdFrom = deps.now()
    holdWasMuted = muted
    holdVoiced = phase === 'hearing' // (already talking, unmuted: the turn under way is the held one)
    unprepare()
    dropHeld()
    heldEnd = hearingAtClap = unheard = false
    claps?.clear()
    if (phase === 'speaking') {
      // Talking over the answer, as a voice does (not counted: this one was meant).
      const ac = abort
      abort = passing = null
      ac?.abort()
      call(() => hooks.stopSpeech())
      if (g !== gen) return false
    } else if (busyOver) {
      // Over what is audible while busy: it stops; the turn being worked on goes on.
      busyOver = false
      call(() => hooks.stopSpeech())
      if (g !== gen) return false
    }
    muted = false
    setTracks()
    call(() => hooks.onHold?.(true))
    if (g !== gen || !holding) return holding
    if (holdWasMuted) call(() => hooks.onMute?.(false, false))
    if (g !== gen || !holding) return holding
    if (!holdVoiced) {
      // A clip of its own, from the press: not the rolling one, not one that caught the answer.
      dropBoth()
      if (phase === 'busy') {
        // (Busy: what is being worked on goes on; the held turn passes it when it is sent.)
        det.setOver(false, deps.now())
        quietFrom = deps.now()
        orEnd(() => { cur = open() })
      } else orEnd(() => listen())
    }
    return g === gen && holding
  }
  /** The held clip is cut now: handed over if somebody spoke in it, else thrown away; the mic as it was before. */
  const cutHold = (how: 'sent' | 'cap' | 'empty' | 'tap' | 'dropped') => {
    if (!holding) return
    const g = gen
    stopTail()
    const send = (how === 'sent' || how === 'cap') && holdVoiced && phase === 'hearing' && cur !== null
    const ended: HoldEnd = send ? how : how === 'sent' || how === 'cap' ? 'empty' : how
    holding = holdVoiced = latched = false
    if (send) {
      if (recorderDied()) { end('mic-lost'); return }
      det.clear()
      caps = 0
      orEnd(finish)
    } else {
      unprepare()
      dropBoth()
      det.clear()
      if (phase === 'hearing') orEnd(() => rest(false))
    }
    if (g !== gen) return
    const back = holdWasMuted && !muted
    if (back) { muted = true; mutedAt = deps.now(); setTracks(); dropBoth(); noLevel() }
    call(() => hooks.onHold?.(false, ended))
    if (back && g === gen) call(() => hooks.onMute?.(true, false))
  }
  /** The hold that is on is latched now (see LATCHED). */
  const latchIt = () => {
    if (latched) return
    latched = true
    call(() => hooks.onLatch?.())
  }
  /** Let go (see HOLD TO TALK; `latch`: a tap latches, see LATCHED). False = no hold, or already let go. */
  const releaseNow = (sendIt: boolean, latch = false): boolean => {
    if (!holding || holdTail !== null) return false
    if (!sendIt) { cutHold('dropped'); return true }
    if (!latched && deps.now() - holdFrom < MIN_HOLD_MS) {
      if (latch) latchIt()
      else cutHold('tap')
      return true
    }
    const g = gen
    holdTail = deps.setTimeout(() => { holdTail = null; if (g === gen) cutHold('sent') }, TAIL_MS)
    return true
  }

  /** Keep the recorder young while nobody is talking (see THE FIRST WORD). */
  const roll = (t: number) => {
    if (!cur) return
    if (!next && t - cur.at >= (phase === 'speaking' || busyOver ? ROLL_OVER_MS : ROLL_MS)) next = open()
    else if (next && t - next.at >= OVERLAP_MS) { drop(cur); cur = next; next = null }
  }

  const recorderDied = () => cur !== null && cur.rec.state === 'inactive'
  const deafened = (s: StreamLike) => { const t = s.getTracks(); return t.length > 0 && t.every(x => x.muted === true) }

  const reading = (db: number, frame?: MeterFrame) => {
    if (!stream || phase === 'off' || phase === 'opening') return
    const t = deps.now()
    if (stream.active && deafened(stream)) return // digital silence, not a quiet room
    readings++
    seenAny = true
    if (claps) {
      // A cue playing is not a clap; nothing heard (no samples, a hidden page) is not quiet.
      let hidden = false
      call(() => { hidden = deps.hidden?.() === true })
      const cut = claps.cut
      if (t < cueUntil) claps.clear()
      else if (!frame || hidden || muted || holding) claps.gap() // (muted: the mic hears nothing that counts; held: claps do nothing)
      else {
        const s = claps.push(frame.samples, frame.sampleRate, t, frame.missed)
        if (s?.kind === 'clap' && s.n === 1) hearingAtClap = phase === 'hearing'
        else if (s && s.kind !== 'clap') { if (phase === 'paused') resumeNow('clap'); else pauseNow('clap'); return }
      }
      // Unknown is not "no": claps over this turn may have gone unheard. It is not sent.
      if (claps.cut !== cut && (phase === 'hearing' || heldClip)) unheard = true
      if (heldClip && unheard) { unheard = false; dropHeld(); notCaught() }
      // No clap came after all, or it took too long (applause): the held clip goes.
      else if (heldClip && (!claps.pending || t - heldAt >= holdMs)) release()
    }
    // (Busy listens (see BUSY STILL LISTENS), but not while a finished clip waits for a clap.)
    if (phase === 'paused' || (phase === 'busy' && (heldClip || !listenWhileBusy))) return
    if (!stream.active || recorderDied()) { end('mic-lost'); return }
    if (t < cueUntil) return // the cue, not somebody
    // Muted: the meter is still read (it is how a dead mic is noticed), but nothing it hears is a voice.
    if (muted) return
    if ((phase === 'listening' || phase === 'busy') && !cur) cur = open()
    notBlind()
    readAt = t
    let ev = det.push(db, t)
    const g = gen, was = phase
    levelOn = true
    call(() => hooks.onLevel?.(det.level))
    if (g !== gen || phase !== was) return
    if (holding) {
      // A held turn: only the release ends it (or holdMaxMs). The detector only says whether
      // somebody spoke in it; its pauses, caps and noises end nothing.
      if (ev === 'start') {
        holdVoiced = true
        if (phase !== 'hearing') { prepares = 0; turnFrom = det.startedAt ?? t; set('hearing') }
      }
      if (g === gen && holding && t - holdFrom >= holdMaxMs) cutHold('cap')
      return
    }
    // A turn taken up again after a held end is the same turn: its cap counts from its first sound.
    if (claps && !heldEnd && phase === 'hearing' && (ev === null || ev === 'pause' || ev === 'resume') && t - turnFrom >= turnLimit) {
      det.clear()
      ev = 'cap'
    }
    if (heldEnd && ev !== 'start') {
      // A clap cut short by unheard time: not sent. No clap came after all, or it took too long
      // (applause): send it. Or the turn is at its limit: its recording stops here, and the clip
      // waits for the clap.
      if (unheard) { caps = 0; finish('lost') }
      else if (!claps?.pending || t - heldAt >= holdMs) { caps = 0; finish() }
      else if (t - turnFrom >= turnLimit) { caps = 0; finish('hold') }
    } else if (ev === 'start') {
      if (phase === 'speaking') {
        if (bargeIns >= maxBargeIns) {
          det.clear()
          if (!ignoredTold) { ignoredTold = true; call(() => hooks.onIgnored?.()) }
          return
        }
        bargeIns++
        quietFrom = t // they were being answered: only now can they have gone quiet
        const ac = abort
        abort = passing = null
        ac?.abort()
        wake()
        call(() => hooks.stopSpeech())
        if (g !== gen) return
      } else if (phase === 'busy') {
        // They talk on while it thinks: a new turn; the one being worked on goes on (see BUSY STILL LISTENS).
        quietFrom = t
        if (busyOver) {
          if (bargeIns >= maxBargeIns) {
            det.clear()
            if (!ignoredTold) { ignoredTold = true; call(() => hooks.onIgnored?.()) }
            return
          }
          bargeIns++
          busyOver = false
          call(() => hooks.stopSpeech())
          if (g !== gen) return
        } else bargeIns = 0
      } else bargeIns = 0
      prepares = 0
      if (heldEnd) heldEnd = false // they talk on after a held end: the same turn
      else { turnFrom = det.startedAt ?? t; unheard = false }
      set('hearing')
    } else if (ev === 'pause') { if (!claps?.pending) prepare() } // (not a clip with a clap in it)
    else if (ev === 'resume') unprepare()
    else if (ev === 'end') { if (unheard) { caps = 0; finish('lost') } else if (claps?.pending) { heldEnd = true; heldAt = t } else { caps = 0; finish() } }
    else if (ev === 'cap') { if (++caps >= MAX_CAPS) end('noisy'); else { heldAt = t; finish(unheard ? 'lost' : claps?.pending ? 'hold' : 'send') } }
    else if (ev === 'false') rest(false)
    else if (phase === 'listening' || phase === 'speaking' || phase === 'busy') {
      roll(t)
      if (phase === 'listening' && t - quietFrom >= idleOffMs) end('idle')
    }
  }

  const tick = () => {
    watch = null
    if (!stream) return
    const heardAny = readings > 0
    readings = 0
    // (A held clip waits on the meter: if it goes quiet the clip is not sent, live talk ends.)
    misses = heardAny || (phase === 'busy' && !heldClip) ? 0 : misses + 1
    const inPhase = deps.now() - phaseAt
    if (!stream.active || recorderDied()) end('mic-lost')
    else if (misses >= (!seenAny && deafened(stream) ? 2 * WATCH_MISSES : WATCH_MISSES)) {
      // (A headset that is still waking up is muted for a while.)
      end(seenAny ? 'mic-lost' : 'error', 'no level readings')
    }
    else if ((phase === 'busy' && inPhase >= busyMaxMs) || (phase === 'speaking' && inPhase >= speakMaxMs)) end('timeout')
    else if (phase === 'paused' && inPhase >= pausedMaxMs) end('idle')
    else if (muted && deps.now() - mutedAt >= mutedMaxMs) end('idle')
    else watch = deps.setTimeout(tick, WATCH_MS)
  }

  return {
    get phase() { return phase },
    /** A finished turn of somebody's is on its way to onUtterance (busy, before it gets there). */
    get handing() { return handing },
    /** Call inside a tap: opening the mic and its meter needs one. */
    async start(): Promise<void> {
      if (phase !== 'off') return
      const g = ++gen
      bargeIns = caps = misses = readings = 0
      seenAny = false
      if (!keepWhenHidden) call(() => { unhide = deps.onHidden?.(() => end('hidden')) ?? null })
      set('opening')
      if (g !== gen) return
      let s: StreamLike
      try { s = await deps.getStream() } catch (err) { if (g === gen) end('mic-blocked', words(err)); return }
      if (g !== gen) { for (const t of s.getTracks()) call(() => t.stop()); return }
      stream = s
      det.reset()
      try {
        if (muted) setTracks()
        claps?.reset()
        unmeter = deps.meter(s, (db, frame) => { if (g === gen) orEnd(() => reading(db, frame)) })
        watch = deps.setTimeout(tick, WATCH_MS)
        listen()
      } catch (err) { if (g === gen) end('error', words(err)) }
    },
    stop(): void { end('stopped') },
    /** The page was hidden or is closing. */
    hide(): void { end('hidden') },
    /**
     * Say something nobody asked for just now (the rest of an answer): `work` is a turn
     * like onUtterance, without the clip. False = not now: only while it listens.
     */
    say(work: (turn: LiveTurn) => Promise<void>): boolean {
      if (phase !== 'listening' || holding) return false
      const g = gen
      det.clear()
      dropBoth()
      userTurn = false
      set('busy')
      if (g !== gen || (phase as LivePhase) !== 'busy') return false
      run(work, null)
      return true
    },
    /**
     * Stop listening, as claps do: what is under way is thrown away (not handed over, or aborted
     * if it was) and nothing is recorded until resume(). False = not on, or already paused.
     */
    pause(): boolean { return pauseNow('call') },
    /** Listen again. False = not paused. */
    resume(): boolean { return resumeNow('call') },
    /** The microphone is muted: Live is on, but nothing it hears counts (see MUTE). */
    get muted() { return muted },
    /**
     * Mute (true), unmute (false), or toggle (omitted). Returns whether it is muted now; false
     * when live talk is off (nothing is muted then, and the next one starts unmuted). A sentence
     * under way is dropped, never sent; the bot may go on speaking.
     */
    mute(on?: boolean): boolean { return muteNow(on ?? !muted) },
    /** A hold is on (see HOLD TO TALK): from hold() until its clip is cut, the short tail after release() included. */
    get held() { return holding },
    /** While held: when it will be sent by itself (deps.now() time: the press + holdMaxMs); else null. */
    get heldUntil(): number | null { return holding ? holdFrom + holdMaxMs : null },
    /**
     * Hold to talk inside Live (see HOLD TO TALK): the mic opens (unmuted) for one turn that lasts
     * until release(), whatever pauses are in it. Talks over an answer being spoken; while busy, the
     * turn being worked on goes on (BUSY STILL LISTENS). False = not now: off, opening, paused, or a
     * clip held for a clap. Call it inside a press.
     */
    hold(): boolean { return holdNow() },
    /** The hold is latched (see LATCHED): on with no finger on it, until the next release(). */
    get latched() { return holding && latched },
    /**
     * A latched turn (see LATCHED) without a press: the mic opens now as hold() opens it, and stays
     * open until release(). A hold already on is latched (pressed during its tail: the same turn goes
     * on). False = not now, as hold(): off, opening, paused, or a clip held for a clap.
     */
    latch(): boolean {
      if (holding) { stopTail(); latchIt(); return true }
      if (!holdNow()) return false
      if (holding) latchIt()
      return holding
    },
    /**
     * Let go: the held turn ends at once (no pause waited for), after a TAIL_MS tail, and is sent if
     * anything was said in it; `send` false throws it away. A release within MIN_HOLD_MS is a tap:
     * nothing is sent; with `latch` true it latches instead (see LATCHED). A latched hold's release is
     * never a tap. onHold says how it ended. False = nothing was held (or it was let go already).
     */
    release(send = true, latch = false): boolean { return releaseNow(send, latch) },
    /** Send what has been said so far without waiting for the pause. */
    flush(): void {
      if (phase !== 'hearing') return
      if (recorderDied()) { end('mic-lost'); return }
      det.clear()
      caps = 0
      orEnd(finish)
    },
  }
}
export type Live = ReturnType<typeof createLive>
