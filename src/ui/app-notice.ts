// The quiet "get the app / update the app" notice (Home's slim row, More's line). Which one shows is
// decided here, from facts the page gathers (components/AppNotice.tsx); pure, so the tests compile it.
//
//   in the Android app, a newer build on offer  ->  "App update available · <version>" (the app, not
//                                                   the page, installs it: see below)
//   in the app, up to date                      ->  nothing on Home; More: "Android app <version> · up to date"
//   in an Android browser, a build on offer     ->  "Get the Android app" (Home: dismissible; More: always)
//   anything else                               ->  nothing on Home; More keeps its link when a build exists
//
// The bridge (apps/android Bridge.kt, capability `update` 1) lets the page ASK whether an update
// exists (`app.checkUpdate`, the `app.update` event) but has no message that starts the install: the
// app shows its own "Update available" prompt. So the update row has no button; it says the app
// will offer it. Only a dashboard's own answer (GET /api/android/latest) is a link to the APK.

import { type AndroidLink } from './android-app.ts'

/** The least `capabilities.update` that has `app.checkUpdate` and the `app.update` event. */
export const UPDATE_CAPABILITY = 1

/** What the app says about a newer build. */
export interface AppUpdateInfo { available: boolean; versionName?: string }

/** The app, as far as this page can tell. */
export interface AppFacts {
  /** `window.seeyourai` is there (this page is in the app). */
  inApp: boolean
  /** The app has `app.checkUpdate` / `app.update`. */
  canCheck: boolean
  /** The installed versionName the app reports, if it does. */
  installed: string | null
}

/** An `app.update` event or an `app.checkUpdate` result that is well formed, else null (nothing known). */
export function readUpdateInfo(data: unknown): AppUpdateInfo | null {
  const d = data as { available?: unknown; versionName?: unknown } | null | undefined
  if (!d || typeof d !== 'object' || typeof d.available !== 'boolean') return null
  if (!d.available) return { available: false }
  if (typeof d.versionName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(d.versionName)) return null
  return { available: true, versionName: d.versionName }
}

/** What `window.seeyourai` says about the app; all false/null outside it. */
export function readAppFacts(w: object): AppFacts {
  const b = (w as { seeyourai?: unknown }).seeyourai as { shellVersion?: unknown; capabilities?: Record<string, unknown>; call?: unknown; on?: unknown } | undefined
  if (!b || typeof b !== 'object') return { inApp: false, canCheck: false, installed: null }
  const cap = b.capabilities?.update
  const canCheck = typeof cap === 'number' && cap >= UPDATE_CAPABILITY && typeof b.call === 'function' && typeof b.on === 'function'
  const v = b.shellVersion
  return { inApp: true, canCheck, installed: typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(v) ? v : null }
}

export type AppNotice =
  | { kind: 'update'; versionName: string }
  | { kind: 'uptodate'; versionName: string }
  | { kind: 'get'; link: AndroidLink }

export interface NoticeInput {
  app: AppFacts
  /** What the app said about an update; null = not (yet) answered. */
  update: AppUpdateInfo | null
  /** The dashboard's build (androidLink of GET /api/android/latest); null = none. */
  latest: AndroidLink | null
  /** The browser's user agent says Android. */
  androidUa: boolean
  /** The notice key the person dismissed on Home (noticeKey), if any. */
  dismissed: string | null
}

export const isAndroidUa = (ua: string): boolean => /\bAndroid\b/i.test(ua)

/** What a dismissal is remembered by: the kind and the version, so a newer build asks again. */
export function noticeKey(n: AppNotice): string {
  return n.kind === 'get' ? `get:${n.link.versionName}` : `${n.kind}:${n.versionName}`
}

/** The notice for More (always, when there is one) and for Home (the same, if not dismissed; never "up to date"). */
export function appNotice(i: NoticeInput): { more: AppNotice | null; home: AppNotice | null } {
  let more: AppNotice | null = null
  if (i.app.inApp) {
    if (i.app.canCheck && i.update?.available && i.update.versionName) more = { kind: 'update', versionName: i.update.versionName }
    else if (i.app.canCheck && i.update && !i.update.available && i.app.installed) more = { kind: 'uptodate', versionName: i.app.installed }
    // An app that cannot say (older, or not asked yet): nothing to claim in the app, and the link would be for a browser.
    else if (!i.app.canCheck && i.latest) more = { kind: 'get', link: i.latest }
  } else if (i.latest) more = { kind: 'get', link: i.latest }
  const homeKind = more && (more.kind === 'update' || (more.kind === 'get' && !i.app.inApp && i.androidUa)) ? more : null
  const home = homeKind && noticeKey(homeKind) !== i.dismissed ? homeKind : null
  return { more, home }
}
