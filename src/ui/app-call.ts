// Live talk inside the See Your AI Android app: a call on the phone while Live is on.
//
// The app is a thin shell around this page and offers it `window.seeyourai` (capability `call`,
// version 2). While a call is on, Android keeps the microphone and the page's timers running
// when the person switches apps or locks the screen, and shows a call notification they can
// hang up from. So, in the app and only there:
//
//   Live starts for bot X   →  once the microphone is open (Live is past 'opening'):
//                              call.start {bot: X, startedAt}, then call.answered once it listens
//                              (startedAt: epoch ms when Live went on, the page's own clock, for a
//                              chronometer in the call notification; an app that does not know it ignores it)
//   Live ends               →  call.end
//   the app ends the call   →  Live ends (hung up from the notification, a headset, a phone call)
//   the app refuses a call  →  Live is stopped again and a notice says why
//   no microphone           →  no call; a notice says the app needs it (Live ended 'mic-blocked')
//
// WHY call.start waits for the microphone: on a fresh install the page's getUserMedia puts up
// Android's microphone question. A call.start sent at the same moment (Live is "on" from
// 'opening') reached an app that saw no microphone permission yet and refused the call; the page
// then stopped Live, the grant that followed went to nobody, and Call had to be tapped twice. Once
// the microphone is open the permission is there, whatever app version answers.
//   another bot picked      →  the call for the old one ends, then one starts for the new one
//
// Muting the microphone (call capability 3, and only then; an older app is never sent these):
//
//   the microphone is muted/unmuted on the page  →  call.muted {muted: boolean}, so the call
//                                                   notification can show it
//   the app asks (its Mute button)                →  event call.mute {muted?: boolean} (omitted =
//                                                   toggle); the page mutes Live's microphone and
//                                                   answers with call.muted, whatever came of it
//
// The speaker (call capability 4, and only then):
//
//   call.start also carries controls: ['mute']   →  the page answers call.mute, so the app may put
//                                                   Mute in its call notification
//   the app reports where the call's sound is     →  event call.audio {speaker: boolean,
//                                                   speakerAvailable: boolean, route?: string},
//                                                   when the call is on and on every change
//   the page's Speaker button                     →  call.speaker {on: boolean}; resolves with the
//                                                   state at that moment (the change itself is told
//                                                   by call.audio), rejects when it cannot switch
//
// The button shows what the app reports. A tap shows the wish at once (pending) until the app's
// report agrees, the request is refused, any report arrives after the request's answer (agreeing
// or not: the app was switched again, say from its notification), or SPEAKER_PENDING_MS pass;
// then the report is the truth.
//
// A call starts unmuted and the app is told only of a change from that. The call itself stays up
// while muted: only what the microphone hears stops counting.
//
// Live in the app also keeps going when the page is hidden and does not give up after 60 s of
// silence, and a mute does not run out either (APP_LIVE): the call is what the person ends it with. Everywhere else (no bridge, an
// older app) createAppCall returns null and nothing here touches the page.
//
// The bridge's contract is the app's; its page-side names are all in AppBridge below.

import type { LiveOptions } from '../../packages/talk-sdk/src/browser/live.ts'
import { brand } from './brand.ts'

/** The part of `window.seeyourai` this page uses. */
export interface AppBridge {
  capabilities?: Record<string, number>
  /** Rejects with an Error that has a `code` ("unsupported", "failed", "bad-args"). */
  call(name: string, args?: unknown): Promise<unknown>
  /**
   * `call.ended` {reason}: hangup, another-call, aborted, stopped, app-closed, page-reloaded.
   * `call.mute` {muted?: boolean} (capability 3): the app's Mute button; omitted = toggle.
   * `call.audio` {speaker, speakerAvailable, route?} (capability 4): where the call's sound is.
   */
  on(event: string, handler: (data: unknown) => void): () => void
}

/** The least `capabilities.call` that has `call.start {bot}` without a ring, and `call.answered`. */
export const CALL_CAPABILITY = 2
/** The least `capabilities.call` that has `call.muted` (page to app) and the `call.mute` event (app to page). */
export const CALL_MUTE_CAPABILITY = 3
/** The least `capabilities.call` that has `call.speaker` (page to app), the `call.audio` event, and `controls` on `call.start`. */
export const CALL_SPEAKER_CAPABILITY = 4
/** How long a tapped Speaker shows the wish before the app's report is believed again. */
export const SPEAKER_PENDING_MS = 3000

/** Where the call's sound goes, as the app reports it. `on` may be a wish not yet confirmed (`pending`). */
export interface CallSpeaker {
  on: boolean
  available: boolean
  pending: boolean
}

/** A `call.audio` (or `call.speaker` result) that is well formed, else null. */
export function readCallAudio(data: unknown): { speaker: boolean; speakerAvailable: boolean } | null {
  const d = data as { speaker?: unknown; speakerAvailable?: unknown } | null | undefined
  if (!d || typeof d !== 'object' || typeof d.speaker !== 'boolean' || typeof d.speakerAvailable !== 'boolean') return null
  return { speaker: d.speaker, speakerAvailable: d.speakerAvailable }
}

/** Shown when Live could not open the microphone in the app: the system question was refused (or Android no longer asks). */
export const micNotice = (): string => `Live talk needs the microphone. Allow it when the app asks, or turn it on in Android's Settings (Apps, ${brand().name}, Permissions, Microphone), then tap Call again.`

/** Live talk's limits while an app call holds the microphone: it goes on hidden, and until hung up. */
export const APP_LIVE: LiveOptions = { keepWhenHidden: true, idleOffMs: Infinity, mutedMaxMs: Infinity }

/** The app's bridge, if this page is in the app and the app can do calls; else null. */
export function appBridge(w: object): AppBridge | null {
  const b = (w as { seeyourai?: unknown }).seeyourai as Partial<AppBridge> | undefined
  if (!b || typeof b !== 'object') return null
  if (typeof b.call !== 'function' || typeof b.on !== 'function') return null
  const v = b.capabilities?.call
  if (typeof v !== 'number' || v < CALL_CAPABILITY) return null
  return b as AppBridge
}

/** What of the SDK it follows and drives. */
export interface AppCallSdk {
  getState(): { bot: string | null; live: { on: boolean; phase: string; micMuted?: boolean; startedAt?: number | null; end?: string | null } }
  subscribe(fn: () => void): () => void
  live: { stop(): Promise<void> | void; mute?(on?: boolean): Promise<boolean> | boolean }
}
export interface AppCallHost {
  setLive(patch: LiveOptions | null): void
  /** Tells the SDK its Live talk is a call in the app, so a spoken question says so to the bot. */
  setSurface?(s: 'app-call' | null): void
}

export interface AppCall {
  /** A call is on, or being placed, for the bot in Live now. */
  active(): boolean
  /**
   * The speaker, while a call is on in an app that can switch it (capability 4) and has said where
   * the sound is; null otherwise (no button then: a browser owns its own audio output).
   */
  speaker(): CallSpeaker | null
  /** Ask the app for the speaker on or off. False: there is nothing to switch now. */
  setSpeaker(on: boolean): boolean
  /** Told whenever speaker() may have changed. */
  subscribe(fn: () => void): () => void
  dispose(): void
}

export interface AppCallTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(t: unknown): void
}

export function createAppCall(o: {
  bridge: AppBridge | null
  sdk: AppCallSdk
  host: AppCallHost
  /** A line for the page to show (null: take it down). */
  notice(text: string | null): void
  /** Tests: the clock for SPEAKER_PENDING_MS. */
  timers?: AppCallTimers
  /**
   * How the app's Mute button (call.mute) is carried out: true = mute, false = unmute, undefined =
   * toggle. Default sdk.live.mute. The call screen's On the go passes its own (TalkView: an Unmute
   * turns the big mic on, a Mute sends what was said). Either way the app is answered with what the
   * microphone then reads.
   */
  mute?: (on?: boolean) => Promise<boolean> | boolean
}): AppCall | null {
  const { bridge, sdk, host, notice } = o
  const timers: AppCallTimers = o.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: t => clearTimeout(t as ReturnType<typeof setTimeout>) }
  if (!bridge) return null
  /** This app knows the mute messages; an older one is told nothing of it. */
  const muteMessages = (bridge.capabilities?.call ?? 0) >= CALL_MUTE_CAPABILITY
  /** This app can switch the speaker and says where the sound is. */
  const speakerMessages = (bridge.capabilities?.call ?? 0) >= CALL_SPEAKER_CAPABILITY

  /** The bot a call was asked for and not ended yet (placing it counts). */
  let held: string | null = null
  /** The call is on in the app, and its bot was told it was picked up. */
  let on = false
  let answered = false
  /** What the app was last told about the microphone (a call starts unmuted). */
  let told = false
  let disposed = false
  /** Everything said to the app goes through here, one after the other. */
  let queue: Promise<void> = Promise.resolve()
  const later = (fn: () => Promise<void>) => { queue = queue.then(fn).catch(() => {}) }
  const say = (name: string, args: unknown) => bridge.call(name, args).catch(() => null)

  // ---- the speaker: what the app last reported, and a tapped wish not yet confirmed
  const listeners = new Set<() => void>()
  const changed = () => { for (const fn of [...listeners]) fn() }
  let reported: { speaker: boolean; speakerAvailable: boolean } | null = null
  let wish: boolean | null = null
  let wishTimer: unknown = null
  /** The app has answered the wish's call.speaker: every report from now on is newer than the request. */
  let wishAnswered = false
  /** Bumped by every tap: an answer to an older tap says nothing about this wish. */
  let wishSeq = 0
  const dropWish = () => {
    if (wishTimer !== null) { timers.clearTimeout(wishTimer); wishTimer = null }
    wish = null
    wishAnswered = false
  }
  /**
   * A report from the app: the truth. A wish it agrees with is done; so is one it disagrees with
   * once the app has answered the request (it reports only changes, so that report is newer than
   * the move: switched back from the notification, or the move failed). A report from before the
   * answer may predate the request, so the wish stands until it or SPEAKER_PENDING_MS ends it.
   */
  const report = (a: { speaker: boolean; speakerAvailable: boolean }) => {
    reported = a
    if (wish !== null && (a.speaker === wish || !a.speakerAvailable || wishAnswered)) dropWish()
    changed()
  }
  const forgetSpeaker = () => {
    if (reported === null && wish === null) return
    reported = null
    dropWish()
    changed()
  }

  host.setLive(APP_LIVE)
  host.setSurface?.('app-call') // in the app, Live is a call

  /** Tell the app the microphone is muted or not: when it changed, or `again` (it asked, so it hears the answer). */
  const tellMute = (again = false) => {
    if (!muteMessages || !on || !held) return
    const bot = held
    const muted = sdk.getState().live.micMuted === true
    if (muted === told && !again) return
    told = muted
    later(async () => { if (held === bot) await say('call.muted', { muted }) })
  }

  const answer = (bot: string) => {
    if (!on || answered || held !== bot || sdk.getState().live.phase !== 'listening') return
    answered = true
    later(async () => { if (held === bot) await say('call.answered', {}) })
  }

  const place = async (bot: string) => {
    on = answered = told = false
    try {
      // startedAt only where the SDK knows it (else just the bot, exactly as before).
      const startedAt = sdk.getState().live.startedAt
      const args: Record<string, unknown> = typeof startedAt === 'number' ? { bot, startedAt } : { bot }
      // (An app at 4 learns the page answers call.mute, so its notification may offer Mute.)
      if (speakerMessages) args.controls = ['mute']
      await bridge.call('call.start', args)
    } catch (err) {
      if (held !== bot) return // already over (the person stopped it, or the app said so)
      held = null
      const why = err instanceof Error && err.message ? `: ${err.message}` : ''
      notice(`Live talk needs a call on this phone, and the app could not start one${why}. Live was not started.`)
      void sdk.live.stop()
      return
    }
    if (held !== bot) { await say('call.end', {}); return } // over while it was being placed
    on = true
    notice(null)
    if (reported) changed() // (the app said where the sound is before its answer came)
    answer(bot)
    tellMute() // (muted while the call was being placed)
  }

  /** Live was opening the microphone (for the notice when that fails). */
  let opening = false
  const sync = () => {
    if (disposed) return
    const s = sdk.getState()
    // Live opening the microphone ended without it: refused, or Android did not ask any more.
    if (opening && !s.live.on && s.live.end === 'mic-blocked') notice(micNotice())
    opening = s.live.on && s.live.phase === 'opening'
    // No call until the microphone is open (see WHY above).
    const want = s.live.on && s.live.phase !== 'opening' && s.bot ? s.bot : null
    if (want === held) { if (held) { answer(held); tellMute() } return }
    const old = held
    held = want
    if (old) forgetSpeaker()
    later(async () => {
      if (old && on) { on = false; await say('call.end', {}) }
      if (want && held === want) await place(want)
    })
  }

  const offEnded = bridge.on('call.ended', () => {
    if (!held) return
    // The call is over in the app already: nothing to hang up, and Live goes with it.
    held = null
    on = false
    forgetSpeaker()
    void sdk.live.stop()
  })
  // Where the app says the call's sound is. Only for a call on now (a late one is dropped).
  const offAudio = speakerMessages ? bridge.on('call.audio', data => {
    if (disposed || !held) return
    const a = readCallAudio(data)
    if (a) report(a)
  }) : () => {}
  // The app's Mute button. Only while Live is on for a call; the answer says what became of it.
  const offMute = muteMessages ? bridge.on('call.mute', data => {
    const mute = o.mute ?? (sdk.live.mute ? (on?: boolean) => sdk.live.mute!(on) : null)
    if (disposed || !held || !mute) return
    const m = (data as { muted?: unknown } | null | undefined)?.muted
    if (m !== undefined && typeof m !== 'boolean') return
    const bot = held, before = told
    // (A change is told as it happens; only an answer that changed nothing needs saying again.)
    const reply = () => { if (held === bot && told === before) tellMute(true) }
    void Promise.resolve(mute(m)).then(reply, reply)
  }) : () => {}
  const unsub = sdk.subscribe(sync)
  sync()

  return {
    active: () => held !== null,
    speaker() {
      if (!speakerMessages || !held || !on || !reported) return null
      return { on: wish ?? reported.speaker, available: reported.speakerAvailable, pending: wish !== null }
    },
    setSpeaker(want: boolean) {
      if (disposed || !speakerMessages || !held || !on || !reported?.speakerAvailable) return false
      const bot = held
      dropWish()
      wish = want
      const mine = ++wishSeq
      wishTimer = timers.setTimeout(() => { wishTimer = null; if (wish !== null) { wish = null; changed() } }, SPEAKER_PENDING_MS)
      changed()
      later(async () => {
        if (held !== bot) return
        try {
          const a = readCallAudio(await bridge.call('call.speaker', { on: want }))
          if (held !== bot) return
          // (Already so: the answer is the truth. Not yet: call.audio will say when it is.)
          if (a && a.speaker === want) report(a)
          else if (mine === wishSeq && wish === want) wishAnswered = true
        } catch {
          // Refused (no call, or no speaker now): back to what the app reported.
          if (held === bot && mine === wishSeq && wish === want) { dropWish(); changed() }
        }
      })
      return true
    },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    dispose() {
      if (disposed) return
      disposed = true
      unsub()
      offEnded()
      offMute()
      offAudio()
      dropWish()
      listeners.clear()
      host.setLive(null)
      host.setSurface?.(null)
      if (held) { held = null; later(async () => { if (on) { on = false; await say('call.end', {}) } }) }
    },
  }
}
