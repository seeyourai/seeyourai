// More's "Get the Android app" link (ui/android-app.ts): only when the dashboard offers a build.

import { describe, expect, test } from 'bun:test'
import { androidLink } from '../src/ui/android-app.ts'

describe('androidLink', () => {
  test('a build on offer: the link, its version and download name', () => {
    expect(androidLink({ versionCode: 7, versionName: '0.4.0', sha256: 'a'.repeat(64), size: 1, file: 'x.apk' })).toEqual({
      href: '/api/android/apk', download: 'seeyourai-0.4.0.apk', label: 'Get the Android app', versionName: '0.4.0',
    })
  })
  test('no build (404 answers null), an error body, or nonsense: no link', () => {
    for (const x of [null, undefined, {}, { error: 'no Android build is offered here' }, { versionCode: '7', versionName: '0.4.0' }, { versionCode: 7, versionName: '"><x' }, 'x']) {
      expect(androidLink(x)).toBeNull()
    }
  })
})
