// The "Open in app" bar: a phone browser on Android offers to open this page in the Android app, by a
// link of the app's own kind (seeyourai://open?url=<this page>). Android cannot let an app claim web
// links for every person's own private address, so the page offers the app's link instead. Pure, so
// the tests compile it: when the bar shows, and the link it carries. The app (apps/android
// OpenLink.kt) only opens the address if it is the dashboard it is connected to.

import { isAndroidUa } from './app-notice.ts'
import type { Surface } from '../lib/channels/surface.ts'

/** The one localStorage key: the time (ms) the person hid the bar. */
export const OPEN_IN_APP_KEY = 'sya:open-in-app-dismissed'
/** A dismissal lasts this long, then the bar may come back. */
export const OPEN_IN_APP_DISMISS_MS = 30 * 24 * 60 * 60 * 1000

/** The facts the bar depends on. */
export interface OpenInAppInput {
  /** The page's surface (surface.ts currentSurface); undefined = unknown (server render). */
  surface: Surface | undefined
  userAgent: string
  /** The stored dismissal (OPEN_IN_APP_KEY), as read; null = none. */
  dismissedAt: string | null
  /** The clock, in ms (injected). */
  now: number
}

/** Was a dismissal made less than 30 days ago? A time in the future, or unreadable, does not count. */
export function dismissalHolds(dismissedAt: string | null, now: number): boolean {
  if (!dismissedAt || !/^\d{1,16}$/.test(dismissedAt)) return false
  const t = Number(dismissedAt)
  return t <= now && now - t < OPEN_IN_APP_DISMISS_MS
}

/** Shown only: in a phone browser (never in the app, never a computer), on Android, not hidden within 30 days. */
export function showOpenInApp(i: OpenInAppInput): boolean {
  return i.surface === 'phone-browser' && isAndroidUa(i.userAgent) && !dismissalHolds(i.dismissedAt, i.now)
}

/** The app's link for this page; null unless the page is plain http or https. */
export function openInAppHref(pageUrl: string): string | null {
  if (typeof pageUrl !== 'string' || pageUrl.length > 4096 || !/^https?:\/\/[^\s/?#]/i.test(pageUrl)) return null
  return `seeyourai://open?url=${encodeURIComponent(pageUrl)}`
}
