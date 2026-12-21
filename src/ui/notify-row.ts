// "Get notified when a bot writes": the Android app's message notifications, turned on and off from
// the page (components/NotifyRow.tsx draws it). Pure, so the tests compile it.
//
// The app (apps/android, capability `notify`, Bridge.kt) keeps one quiet connection to this
// dashboard and posts a notification when a bot writes in web chat. Nothing goes through anyone
// else's push service. Off until the person turns it on here; Android asks for the notification
// permission at that moment, not at first launch.
//
//   outside the app, or an app without `notify`  ->  nothing
//   off                                          ->  Home: the offer, with Turn on and ×; More: the same, without ×
//   refused (the permission is off)              ->  the offer again, saying where to turn it on
//   on                                           ->  Home: nothing (unless it needs the person); More: its state + Turn off
//   on, but signed out                           ->  Home and More: "paused, sign in again"
//   on, and Android limits its battery           ->  More: a second line, with "Allow" (notify.battery)

import { brand } from './brand.ts'

/** The least `capabilities.notify` that has notify.status/enable/disable/viewing. */
export const NOTIFY_CAPABILITY = 1
/** The least `capabilities.notify` that knows a clone's chat from its agent's (`notify.viewing {bot, thread}`). */
export const NOTIFY_THREADS_CAPABILITY = 2

export type NotifyState = 'off' | 'connecting' | 'connected' | 'retrying' | 'signed-out' | 'unsupported'

export interface NotifyStatus {
  enabled: boolean
  /** The app may post notifications. */
  permission: 'granted' | 'off'
  state: NotifyState
  /** What the app calls this computer ("demo-host"). */
  computer: string
  /** Android may hold the connection back to save battery. */
  batteryLimited: boolean
}

const STATES: readonly NotifyState[] = ['off', 'connecting', 'connected', 'retrying', 'signed-out', 'unsupported']

/** Can this page turn notifications on: in the app, with `notify`? */
export function canNotify(w: object): boolean {
  const b = (w as { seeyourai?: unknown }).seeyourai as { capabilities?: Record<string, unknown>; call?: unknown; on?: unknown } | undefined
  const cap = b && typeof b === 'object' ? b.capabilities?.notify : undefined
  return typeof cap === 'number' && cap >= NOTIFY_CAPABILITY && typeof b!.call === 'function' && typeof b!.on === 'function'
}

/** A `notify.status` result (or event) that is well formed, else null. */
export function readNotifyStatus(d: unknown): NotifyStatus | null {
  const s = d as Partial<Record<keyof NotifyStatus, unknown>> | null | undefined
  if (!s || typeof s !== 'object' || typeof s.enabled !== 'boolean') return null
  const state = STATES.includes(s.state as NotifyState) ? (s.state as NotifyState) : 'off'
  const computer = typeof s.computer === 'string' && /^[\p{L}\p{N}._-]{1,63}$/u.test(s.computer) ? s.computer : ''
  return { enabled: s.enabled, permission: s.permission === 'granted' ? 'granted' : 'off', state, computer, batteryLimited: s.batteryLimited === true }
}

/** Where the Turn on / Turn off button is. */
export type NotifyPhase = 'idle' | 'working' | 'denied' | 'failed'

/** A rejection's `.code` from notify.enable, as a phase. */
export function enableOutcome(error: unknown): NotifyPhase {
  return (error as { code?: unknown } | null)?.code === 'denied' ? 'denied' : 'failed'
}

export interface NotifyView {
  /** For the test ids and the tests. */
  kind: 'offer' | 'denied' | 'on' | 'paused' | 'unsupported'
  title: string
  line: string
  /** The button: what it says and what it does; null = none. */
  button: { label: string; action: 'enable' | 'disable'; disabled: boolean } | null
  /** "Allow" (Android's battery settings for the app), with its line. */
  battery: string | null
}

export const OFFER_TITLE = 'Get notified when an agent writes'
export const OFFER_LINE = 'The app keeps a quiet connection to your own computer. Nothing goes through anyone else.'

/** What the row says on Notifications (null = nothing), and on Home (only the offer and a pause; null when dismissed). */
export function notifyRow(i: { can: boolean; status: NotifyStatus | null; phase: NotifyPhase; dismissed: boolean }): { more: NotifyView | null; home: NotifyView | null } {
  if (!i.can || !i.status) return { more: null, home: null }
  const s = i.status
  const where = s.computer || 'your computer'
  const working = i.phase === 'working'
  let more: NotifyView
  if (s.state === 'unsupported' && s.enabled) {
    more = { kind: 'unsupported', title: 'Message notifications', line: 'This computer\'s seeyourai is too old for them. Update it, then turn them on again.', button: { label: 'Turn off', action: 'disable', disabled: working }, battery: null }
  } else if (!s.enabled) {
    const denied = i.phase === 'denied'
    more = denied
      ? { kind: 'denied', title: OFFER_TITLE, line: `Notifications are off for this app. Turn them on in Android\'s settings (Apps › ${brand().name} › Notifications), then try again.`, button: { label: 'Try again', action: 'enable', disabled: working }, battery: null }
      : { kind: 'offer', title: OFFER_TITLE, line: i.phase === 'failed' ? 'That did not work. Try again.' : OFFER_LINE, button: { label: working ? 'Turning on…' : 'Turn on', action: 'enable', disabled: working }, battery: null }
  } else if (s.state === 'signed-out') {
    more = { kind: 'paused', title: 'Message notifications paused', line: `Sign in to ${where} again in the app; they start again by themselves.`, button: { label: 'Turn off', action: 'disable', disabled: working }, battery: null }
  } else {
    const line = s.permission === 'off'
      ? 'On, but Android is not showing them: turn on notifications for this app in Android\'s settings.'
      : s.state === 'connected' ? `On · connected to ${where}`
      : s.state === 'retrying' ? `On · trying to reach ${where}`
      : `On · connecting to ${where}…`
    more = {
      kind: 'on', title: 'Message notifications', line,
      button: { label: working ? 'Turning off…' : 'Turn off', action: 'disable', disabled: working },
      battery: s.batteryLimited ? 'Android may delay them to save battery.' : null,
    }
  }
  const forHome = more.kind === 'paused' || ((more.kind === 'offer' || more.kind === 'denied') && !i.dismissed)
  return { more, home: forHome ? more : null }
}

/** The chat on screen, for the app: no notification for the chat the person is looking at (null: none). `clone`: the thread of one of the bot's clones. */
export function tellAppViewing(bot: string | null, clone?: string, w: object = globalThis): void {
  if (!canNotify(w)) return
  const b = (w as { seeyourai: { capabilities: Record<string, number>; call(n: string, a?: unknown): Promise<unknown> } }).seeyourai
  // An older app would take a clone's chat for its agent's, and hold back the agent's messages.
  if (clone && b.capabilities.notify! < NOTIFY_THREADS_CAPABILITY) return
  b.call('notify.viewing', clone && bot ? { bot, thread: clone } : { bot }).catch(() => {})
}
