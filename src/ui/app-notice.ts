// The quiet "get the app / update the app" notice (Home's slim row, More's line). Which one shows is
// decided here, from facts the page gathers (components/AppNotice.tsx); pure, so the tests compile it.
//
//   in the Android app, a newer build on offer  ->  "App update available · <version>" (the app, not
//                                                   the page, installs it: see below)
//   in the app, up to date                      ->  nothing on Home; More: "Android app <version> · up to date"
//   in an Android browser, a build on offer     ->  "Get the Android app" (Home: dismissible; More: always)
//   anything else                               ->  nothing on Home; More keeps its link when a build exists
//
// The bridge (apps/android Bridge.kt, capability `update`) lets the page ASK whether an update exists
// (`app.checkUpdate`, the `app.update` event). At `update` 1 it cannot start the install: the app shows
// its own "Update available" prompt, so the row says the app will offer it. At `update` 2 the page may
// send `app.install {}` and the row has an Update button (installView / installOutcome below).
// Only a dashboard's own answer (GET /api/android/latest) is a link to the APK.

import { type AndroidLink } from './android-app.ts'

/** The least `capabilities.update` that has `app.checkUpdate` and the `app.update` event. */
export const UPDATE_CAPABILITY = 1
/** The least `capabilities.update` that has `app.install`. */
export const INSTALL_CAPABILITY = 2

/** What the app says about a newer build. */
export interface AppUpdateInfo { available: boolean; versionName?: string }

/** The app, as far as this page can tell. */
export interface AppFacts {
  /** `window.seeyourai` is there (this page is in the app). */
  inApp: boolean
  /** The app has `app.checkUpdate` / `app.update`. */
  canCheck: boolean
  /** The app has `app.install` (update >= 2): the row may carry an Update button. */
  canInstall: boolean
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
  if (!b || typeof b !== 'object') return { inApp: false, canCheck: false, canInstall: false, installed: null }
  const cap = b.capabilities?.update
  const canCheck = typeof cap === 'number' && cap >= UPDATE_CAPABILITY && typeof b.call === 'function' && typeof b.on === 'function'
  const canInstall = canCheck && (cap as number) >= INSTALL_CAPABILITY
  const v = b.shellVersion
  return { inApp: true, canCheck, canInstall, installed: typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(v) ? v : null }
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

/** Where the Update button is: not tapped, waiting for the app, handed to the app's dialog, or told something. */
export type InstallPhase = 'idle' | 'starting' | 'started' | 'busy' | 'failed'

/** What a reply (or a rejection's `.code`) from `app.install` means for the row. `hide` = nothing to install any more (re-check with app.checkUpdate). */
export function installOutcome(reply: unknown, error?: unknown): { phase: InstallPhase; hide: boolean } {
  if (error === undefined) {
    const started = !!reply && typeof reply === 'object' && (reply as { started?: unknown }).started === true
    return started ? { phase: 'started', hide: false } : { phase: 'failed', hide: false }
  }
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'busy') return { phase: 'busy', hide: false }
  if (code === 'no-update') return { phase: 'idle', hide: true }
  return { phase: 'failed', hide: false }
}

/** What an `app.install` event from the app means for the row; null when malformed. */
export function readInstallEvent(data: unknown): { phase: InstallPhase; message: string | null } | null {
  const d = data as { state?: unknown; message?: unknown } | null | undefined
  if (!d || typeof d !== 'object' || typeof d.state !== 'string') return null
  const raw = typeof d.message === 'string' ? d.message.trim() : ''
  const msg = raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : null
  switch (d.state) {
    case 'idle': return { phase: 'idle', message: null }
    case 'downloading':
    case 'installing': return { phase: 'started', message: null }
    case 'busy': return { phase: 'busy', message: null }
    case 'failed': return { phase: 'failed', message: msg }
    default: return null
  }
}

/** What the update row shows: the button (and whether it can be tapped) or none, plus the muted second line under "App update available". */
export function installView(canInstall: boolean, phase: InstallPhase, versionName: string, message?: string | null): { button: string | null; disabled: boolean; line: string } {
  if (!canInstall) return { button: null, disabled: false, line: `${versionName} · the app will offer to install it` }
  switch (phase) {
    case 'starting': return { button: 'Starting…', disabled: true, line: versionName }
    case 'started': return { button: null, disabled: true, line: 'Installing… follow the prompt' }
    case 'busy': return { button: null, disabled: true, line: 'Already downloading' }
    case 'failed': return { button: 'Update', disabled: false, line: message || 'Could not start the update. Try again.' }
    default: return { button: 'Update', disabled: false, line: versionName }
  }
}

/** The lasting row beside the release info: what it says and which action it has. Pure; the page supplies the facts. */
export interface AppRowView {
  installed: string | null
  latest: string | null
  /** `install` = start the in-app install, `link` = the APK link, `offered` = the app will offer it itself, `none` = up to date / nothing to do. */
  action: 'install' | 'link' | 'offered' | 'none'
  label: string | null
}

/** What the lasting "Android app" row shows; null when there is nothing to say (a browser, no build on offer). */
export function appRow(i: { app: AppFacts; update: AppUpdateInfo | null; latest: AndroidLink | null }): AppRowView | null {
  const { app, update } = i
  if (!app.inApp) {
    return i.latest ? { installed: null, latest: i.latest.versionName, action: 'link', label: 'Get the Android app' } : null
  }
  if (!app.canCheck) {
    // An older app that cannot say: show what the dashboard has, with the APK link.
    return i.latest ? { installed: app.installed, latest: i.latest.versionName, action: 'link', label: 'Get the Android app' } : null
  }
  if (update?.available && update.versionName) {
    return { installed: app.installed, latest: update.versionName, action: app.canInstall ? 'install' : 'offered', label: app.canInstall ? 'Update the app' : null }
  }
  if (update && !update.available) return { installed: app.installed, latest: app.installed, action: 'none', label: null }
  // Not answered yet: fall back to comparing with the dashboard's build.
  const latest = i.latest?.versionName ?? null
  if (app.installed && latest && app.installed !== latest) return { installed: app.installed, latest, action: app.canInstall ? 'install' : 'offered', label: app.canInstall ? 'Update the app' : null }
  return { installed: app.installed, latest: latest ?? app.installed, action: 'none', label: null }
}
