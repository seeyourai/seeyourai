// What this page tells the server about its own version, once per load (POST /api/devices/app-version):
// inside the Android app, the app's own version (window.seeyourai.shellVersion); in a browser, the
// dashboard build it was served by. Pure, so the tests compile it. The server decides whether to keep it.

import { APP_VERSION_RE, type AppReport } from '../lib/access/app-version-shape.ts'
import { readAppFacts } from './app-notice.ts'

/** The report to send, or null when there is nothing safe to say (an app that gives no version, a build that is unknown). */
export function pageReport(w: object, dashboardVersion: string | null | undefined, approvedDevice: boolean | undefined): AppReport | null {
  if (!approvedDevice) return null
  const app = readAppFacts(w)
  if (app.inApp) return app.installed ? { version: app.installed, kind: 'android-app' } : null
  return dashboardVersion && APP_VERSION_RE.test(dashboardVersion) ? { version: dashboardVersion, kind: 'web' } : null
}

/** The version of the computer that served this page, from the computers list. */
export const selfVersion = (peers: { self: boolean; version: string }[]): string | null => peers.find(p => p.self)?.version ?? null

/** The app version a device reported, in words; a quiet "version unknown" when it never said (or an older computer does not send it). */
export function appLine(s: { appVersion?: string | null; appKind?: string | null }): string {
  if (!s.appVersion) return 'version unknown'
  return `${s.appKind === 'android-app' ? 'Android app' : 'Web'} ${s.appVersion}`
}
