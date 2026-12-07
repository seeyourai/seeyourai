// "Notify me when a bot replies": Web Push from this browser (the daemon's side is commands/push.ts, the
// worker's is sw.js, the switch is components/PushRow.tsx). Pure and DOM-free, so the tests compile it.
//
// What the switch can do on this device, from what the browser offers:
//   no secure context (plain http)  ->  can't; says push needs the https address
//   no service worker / push        ->  can't; says this browser does not offer it
//   notifications blocked           ->  can't until the person allows them in the browser's settings
//   otherwise                       ->  the switch works; turning it on asks the browser for permission
//
// ON BY DEFAULT, as far as a browser allows. A browser only lets a site notify after the person says
// yes to its own prompt, and only asks from a tap. So:
//   - Home offers it once, plainly ("Turn on notifications", with ×), ONLY when the dashboard runs as
//     an installed app (isInstalled: display-mode standalone, window-controls-overlay or minimal-ui,
//     or iOS's navigator.standalone), where it can work and has not been answered yet (pushOffer).
//     In a plain browser tab there is no offer and nothing ever asks by itself: the owner does not
//     want a site's "allow notifications?" there. The switch on Notifications stays, and the browser's
//     question comes only from the person's own tap on it. Never in the Android app, which has its
//     own (notify-row.ts).
//   - Once the browser allows notifications for this site, this device is subscribed by itself, with
//     no prompt (autoSubscribeDue): every bot, every message addressed to the person (the daemon's
//     feed and the per-bot settings decide which, commands/chat-feed.ts).
//   - Turning it off on Notifications is remembered on this device (PUSH_OFF_KEY), so it stays off until it
//     is turned on again there or from the offer.

export interface PushEnv {
  isSecureContext: boolean
  hasServiceWorker: boolean
  hasPushManager: boolean
  hasNotification: boolean
  permission: 'default' | 'granted' | 'denied'
}

export type PushSupport =
  | { ok: true }
  | { ok: false; why: 'insecure' | 'unsupported' | 'blocked'; hint: string }

export function pushSupport(env: PushEnv): PushSupport {
  if (!env.isSecureContext) {
    return { ok: false, why: 'insecure', hint: 'Push notifications need the https address of this dashboard. Open it that way (for example the one the Tailscale or setup page gives) and turn this on there.' }
  }
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) {
    return { ok: false, why: 'unsupported', hint: 'This browser does not offer push notifications. On an iPhone, add the dashboard to the Home Screen first.' }
  }
  if (env.permission === 'denied') {
    return { ok: false, why: 'blocked', hint: 'Notifications are blocked for this site. Allow them in the browser settings, then turn this on.' }
  }
  return { ok: true }
}

/** A VAPID public key (URL-safe base64) as the bytes `pushManager.subscribe` wants. */
export function keyBytes(b64url: string): Uint8Array {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4)
  const bin = atob((b64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bin, c => c.charCodeAt(0))
}

/** Set on this device when the person turns push off; cleared when they turn it on. */
export const PUSH_OFF_KEY = 'sya:push-off'
/** Set when the person closes the Home offer with ×. */
export const PUSH_OFFER_DISMISSED_KEY = 'sya:push-offer-dismissed'

export interface PushFacts {
  support: PushSupport
  permission: PushEnv['permission']
  /** This browser has a push subscription. */
  subscribed: boolean
  /** The person turned it off here (PUSH_OFF_KEY). */
  optedOut: boolean
  /** The page is inside the Android app (it has its own notifications). */
  inApp: boolean
  /** The dashboard runs as an installed app, not in a browser tab (isInstalled). */
  installed: boolean
}

/** The display modes of an installed web app (a browser tab is `browser`). */
export const INSTALLED_DISPLAY_MODES = ['standalone', 'window-controls-overlay', 'minimal-ui'] as const

/** Is the page running as an installed app? `matches` asks one display-mode media query. */
export function isInstalled(matches: (query: string) => boolean, iosStandalone?: unknown): boolean {
  return iosStandalone === true || INSTALLED_DISPLAY_MODES.some(m => matches(`(display-mode: ${m})`))
}

/** Home shows "Turn on notifications": an installed app, it can work here, the browser has not been answered, nobody said no. */
export function pushOffer(f: PushFacts & { dismissed: boolean }): boolean {
  return f.installed && f.support.ok && f.permission === 'default' && !f.subscribed && !f.optedOut && !f.inApp && !f.dismissed
}

/** Subscribe this device now, without asking anything: the browser already allows it and nobody turned it off. */
export function autoSubscribeDue(f: PushFacts): boolean {
  return f.support.ok && f.permission === 'granted' && !f.subscribed && !f.optedOut && !f.inApp
}
