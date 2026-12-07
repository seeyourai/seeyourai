// The "Get the Android app" link on Notifications: shown only when this dashboard offers a build
// (GET /api/android/latest, commands/android-routes.ts), with its version. Pure, so the tests
// compile it; anything that is not a well-formed answer means no link.

export const ANDROID_LATEST_URL = '/api/android/latest'
export const ANDROID_APK_URL = '/api/android/apk'

export interface AndroidLink {
  href: string
  /** The file name the browser saves it as. */
  download: string
  label: string
  versionName: string
}

/** The link for a GET /api/android/latest answer; null when there is no build (404, an error, nonsense). */
export function androidLink(latest: unknown): AndroidLink | null {
  const l = latest as { versionCode?: unknown; versionName?: unknown } | null | undefined
  if (!l || typeof l !== 'object') return null
  if (typeof l.versionCode !== 'number' || typeof l.versionName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(l.versionName)) return null
  return { href: ANDROID_APK_URL, download: `seeyourai-${l.versionName}.apk`, label: 'Get the Android app', versionName: l.versionName }
}
