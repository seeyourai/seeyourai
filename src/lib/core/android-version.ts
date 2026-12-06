// The Android app's version, from the release it ships in. A release tag `vYYYY.M.N[-beta.K]`
// (release-version.ts) gives the app:
//
//   versionName  the release, as it is: 2026.12.17, 2026.12.18-beta.2
//   versionCode  (YYYY-2000)*1_000_000 + M*10_000 + N*100 + (K for a beta, else 99)
//                2026.12.17 -> 26121799, 2026.12.18-beta.2 -> 26121802, 2027.1.1 -> 27010199
//
// Android installs an update only over a lower versionCode, so the code must grow with every
// release: a later month or year is always higher (N*100 + 99 stays under 10_000), a beta sits
// above the release before it and below its own final release (K < 99), and 2099.12.99 is
// 99_129_999, far under Android's limit (2_100_000_000) and Int's. A release past N = 99, or a
// beta past K = 98, would break that order: it has no versionCode here (null), and the release
// workflow then refuses to build the app rather than ship one that sorts wrong.
//
// A build without the version properties keeps the Gradle file's small defaults (versionCode 6),
// so a local build can never outrank a release.
//
// ONE implementation, used by everything: the release workflow and local builds get the Gradle
// properties from scripts/android-version.ts, and `seeyourai update` writes the offered build's
// latest.json from the same function (commands/update-app.ts).

import { RELEASE_TAG } from './release-version.ts'

/** The release asset that holds the app (the R8-shrunk release build, signed with apps/android/debug.keystore). */
export const ANDROID_APK_ASSET = 'seeyourai-android.apk'

/** The versionCode of the app built for release `version` (no "v"); null = not a release, or one past the scheme's room. */
export function androidVersionCode(version: string): number | null {
  const m = RELEASE_TAG.exec(`v${version}`)
  if (!m) return null
  const year = Number(m[1]), month = Number(m[2]), n = Number(m[3])
  const beta = m[4] ? Number(m[4].slice('-beta.'.length)) : null
  if (n > 99 || (beta !== null && beta > 98)) return null
  return (year - 2000) * 1_000_000 + month * 10_000 + n * 100 + (beta ?? 99)
}

/** The Gradle properties for a build of release `version`: what the release workflow passes. Throws for a version with no versionCode. */
export function androidGradleProps(version: string): string[] {
  const code = androidVersionCode(version)
  if (code === null) throw new Error(`${version} is not a release the Android app can be versioned from (vYYYY.M.N with N up to 99, a beta up to beta.98)`)
  return [`-PappVersionName=${version}`, `-PappVersionCode=${code}`]
}
