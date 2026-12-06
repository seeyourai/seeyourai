// The Gradle properties that version the Android app as a release (src/lib/core/android-version.ts):
//
//   bun scripts/android-version.ts 2026.12.17
//   -PappVersionName=2026.12.17 -PappVersionCode=26121799
//
// The release workflow builds with them; use them for a local build that must match a release:
//   cd apps/android && ./gradlew :androidApp:assembleRelease $(bun ../../scripts/android-version.ts 2026.12.17)

import { androidGradleProps } from '../src/lib/core/android-version.ts'

const arg = (process.argv[2] ?? '').replace(/^v/, '')
if (!arg) {
  console.error('usage: bun scripts/android-version.ts <release, e.g. 2026.12.17>')
  process.exit(2)
}
try {
  console.log(androidGradleProps(arg).join(' '))
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e))
  process.exit(1)
}
