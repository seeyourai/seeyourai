// Live talk inside the See Your AI Android app: a call on the phone while Live is on.
//
// The app is a thin shell around this page and offers it `window.seeyourai` (capability `call`,
// version 2). While a call is on, Android keeps the microphone and the page's timers running
// when the person switches apps or locks the screen, and shows a call notification they can
// hang up from. So, in the app and only there:
//
//   Live starts for bot X   →  call.start {bot: X}, then call.answered once it listens
//   Live ends               →  call.end
//   the app ends the call   →  Live ends (hung up from the notification, a headset, a phone call)
//   the app refuses a call  →  Live is stopped again and a notice says why
//   another bot picked      →  the call for the old one ends, then one starts for the new one
//
// Live in the app also keeps going when the page is hidden and does not give up after 60 s of
// silence (APP_LIVE): the call is what the person ends it with. Everywhere else (no bridge, an
// older app) createAppCall returns null and nothing here touches the page.
//
// The bridge's contract is the app's; its page-side names are all in AppBridge below.

import type { LiveOptions } from '../../packages/talk-sdk/src/browser/live.ts'

/** The part of `window.seeyourai` this page uses. */
export interface AppBridge {
  capabilities?: Record<string, number>
  /** Rejects with an Error that has a `code` ("unsupported", "failed", "bad-args"). */
  call(name: string, args?: unknown): Promise<unknown>
  /** `call.ended` {reason}: hangup, another-call, aborted, stopped, app-closed, page-reloaded. */
  on(event: string, handler: (data: unknown) => void): () => void
}

/** The least `capabilities.call` that has `call.start {bot}` without a ring, and `call.answered`. */
export const CALL_CAPABILITY = 2

/** Live talk's limits while an app call holds the microphone: it goes on hidden, and until hung up. */
export const APP_LIVE: LiveOptions = { keepWhenHidden: true, idleOffMs: Infinity }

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
  getState(): { bot: string | null; live: { on: boolean; phase: string } }
  subscribe(fn: () => void): () => void
  live: { stop(): Promise<void> | void }
}
export interface AppCallHost { setLive(patch: LiveOptions | null): void }

export interface AppCall {
  /** A call is on, or being placed, for the bot in Live now. */
  active(): boolean
  dispose(): void
}

export function createAppCall(o: {
  bridge: AppBridge | null
  sdk: AppCallSdk
  host: AppCallHost
  /** A line for the page to show (null: take it down). */
  notice(text: string | null): void
}): AppCall | null {
  const { bridge, sdk, host, notice } = o
  if (!bridge) return null

  /** The bot a call was asked for and not ended yet (placing it counts). */
  let held: string | null = null
  /** The call is on in the app, and its bot was told it was picked up. */
  let on = false
  let answered = false
  let disposed = false
  /** Everything said to the app goes through here, one after the other. */
  let queue: Promise<void> = Promise.resolve()
  const later = (fn: () => Promise<void>) => { queue = queue.then(fn).catch(() => {}) }
  const say = (name: string, args: unknown) => bridge.call(name, args).catch(() => null)

  host.setLive(APP_LIVE)

  const answer = (bot: string) => {
    if (!on || answered || held !== bot || sdk.getState().live.phase !== 'listening') return
    answered = true
    later(async () => { if (held === bot) await say('call.answered', {}) })
  }

  const place = async (bot: string) => {
    on = answered = false
    try {
      await bridge.call('call.start', { bot })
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
    answer(bot)
  }

  const sync = () => {
    if (disposed) return
    const s = sdk.getState()
    const want = s.live.on && s.bot ? s.bot : null
    if (want === held) { if (held) answer(held); return }
    const old = held
    held = want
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
    void sdk.live.stop()
  })
  const unsub = sdk.subscribe(sync)
  sync()

  return {
    active: () => held !== null,
    dispose() {
      if (disposed) return
      disposed = true
      unsub()
      offEnded()
      host.setLive(null)
      if (held) { held = null; later(async () => { if (on) { on = false; await say('call.end', {}) } }) }
    },
  }
}
