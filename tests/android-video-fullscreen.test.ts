// A WebView hides a video's full-screen button unless its WebChromeClient answers both custom-view
// callbacks. The Gradle build is not part of `bun test`, so this pins the wiring in the source.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dir, '..', 'apps/android/composeApp/src/androidMain/kotlin/com/seeyourai/app')

test('the app web view takes a page video full screen and lets it back out', () => {
  const view = readFileSync(join(dir, 'PlatformWebView.android.kt'), 'utf8')
  expect(view).toContain('override fun onShowCustomView(')
  expect(view).toContain('override fun onHideCustomView(')
  expect(view).toMatch(/BackHandler\(enabled = inFullscreen\)/)
  const full = readFileSync(join(dir, 'FullscreenVideo.kt'), 'utf8')
  expect(full).toContain('onCustomViewHidden()')
  expect(full).toContain('hide(WindowInsetsCompat.Type.systemBars())')
  expect(full).toContain('show(WindowInsetsCompat.Type.systemBars())')
})
