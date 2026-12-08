// The Android app's newest build on the dashboard (commands/android-routes.ts): latest.json read
// and checked, the APK streamed with its length and download name, nothing outside the android
// folder, and only for a signed-in device. Against a throwaway home, through the web router.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ANDROID_APK_PATH, ANDROID_LATEST_PATH, androidRoutes, MAX_APK_BYTES, readAndroidBuild } from '../src/commands/android-routes.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { mkdtempSync } from './tmp'

let home = ''
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'syai-android-')) })
afterEach(() => rmSync(home, { recursive: true, force: true }))

const apk = new Uint8Array(4096).map((_, i) => i % 251)
const sha = createHash('sha256').update(apk).digest('hex')
const good = { versionCode: 7, versionName: '0.4.0', sha256: sha, size: apk.length, file: 'app-0.4.0.apk' }

function offer(latest: unknown, o: { file?: string; bytes?: Uint8Array } = {}) {
  const dir = join(home, 'android')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, o.file ?? 'app-0.4.0.apk'), o.bytes ?? apk)
  writeFileSync(join(dir, 'latest.json'), typeof latest === 'string' ? latest : JSON.stringify(latest))
}
const call = (path: string, ctx: RouteCtx = { access: 'full' }, method = 'GET') =>
  androidRoutes(new Request(`http://127.0.0.1${path}`, { method }), new URL(`http://127.0.0.1${path}`), ctx, { seeyouraiHome: home })

describe('readAndroidBuild', () => {
  test('takes exactly the five fields', () => {
    expect(readAndroidBuild({ ...good, extra: 'ignored' })).toEqual(good)
  })
  test('refuses every malformed field', () => {
    const bad: Array<Record<string, unknown>> = [
      { versionCode: 0 }, { versionCode: 1.5 }, { versionCode: '7' },
      { versionName: '' }, { versionName: '0.4.0"; x' }, { versionName: 'a b' }, { versionName: 7 },
      { sha256: sha.toUpperCase() }, { sha256: 'abc' },
      { size: 0 }, { size: MAX_APK_BYTES + 1 }, { size: '4096' },
      { file: '../app.apk' }, { file: 'sub/app.apk' }, { file: '/etc/passwd' }, { file: 'app.zip' }, { file: '.hidden.apk' }, { file: 'a..apk' },
    ]
    for (const b of bad) expect(readAndroidBuild({ ...good, ...b })).toHaveProperty('problem')
    for (const b of [null, [], 'x', 3]) expect(readAndroidBuild(b)).toHaveProperty('problem')
  })
})

describe('the routes', () => {
  test('nothing offered: 404 for both, and other paths are not ours', async () => {
    expect((await call(ANDROID_LATEST_PATH))!.status).toBe(404)
    expect((await call(ANDROID_APK_PATH))!.status).toBe(404)
    expect(await call('/api/android/other')).toBeNull()
  })

  test('latest says what is on offer, never cached', async () => {
    offer(good)
    const r = (await call(ANDROID_LATEST_PATH))!
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(await r.json()).toEqual(good)
  })

  test('the APK streams with its type, length and download name', async () => {
    offer(good)
    const r = (await call(ANDROID_APK_PATH))!
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/vnd.android.package-archive')
    expect(r.headers.get('content-length')).toBe(String(apk.length))
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="seeyourai-0.4.0.apk"')
    expect(createHash('sha256').update(new Uint8Array(await r.arrayBuffer())).digest('hex')).toBe(sha)
    const head = (await call(ANDROID_APK_PATH, { access: 'full' }, 'HEAD'))!
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(apk.length))
    expect((await call(ANDROID_APK_PATH, { access: 'full' }, 'POST'))!.status).toBe(405)
  })

  test('a versionName with a + (a test build): served, its file name stored without the +', async () => {
    const pr = { ...good, versionName: '0.4.1+pr12', file: 'seeyourai-0.4.1-pr12.apk' }
    offer(pr, { file: pr.file })
    const latest = (await call(ANDROID_LATEST_PATH))!
    expect(latest.status).toBe(200)
    expect(await latest.json()).toEqual(pr)
    const r = (await call(ANDROID_APK_PATH))!
    expect(r.status).toBe(200)
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="seeyourai-0.4.1+pr12.apk"')
  })

  test('a broken offer is an error, not a download', async () => {
    offer('{not json')
    expect((await call(ANDROID_LATEST_PATH))!.status).toBe(500)
    offer({ ...good, file: '../latest.json' })
    expect((await call(ANDROID_APK_PATH))!.status).toBe(500)
    offer({ ...good, size: apk.length + 1 }) // the file is not what the JSON says
    expect((await call(ANDROID_APK_PATH))!.status).toBe(500)
    offer({ ...good, file: 'missing.apk' })
    expect((await call(ANDROID_LATEST_PATH))!.status).toBe(500)
  })

  test('a link out of the folder is refused, even with a plain name', async () => {
    const outside = join(home, 'secret.apk')
    writeFileSync(outside, apk)
    offer({ ...good, file: 'linked.apk' }, { file: 'decoy.apk' })
    symlinkSync(outside, join(home, 'android', 'linked.apk'))
    const r = (await call(ANDROID_APK_PATH))!
    expect(r.status).toBe(500)
    expect(await r.text()).toContain('not a file')
  })

  test('only a signed-in device: the sign-in surface and another host are refused', async () => {
    offer(good)
    for (const access of ['login', 'host'] as const) {
      expect((await call(ANDROID_LATEST_PATH, { access }))!.status).toBe(403)
      expect((await call(ANDROID_APK_PATH, { access }))!.status).toBe(403)
    }
  })

  test('the dashboard router serves them', async () => {
    mkdirSync(join(home, 'bots'))
    offer(good)
    const route = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [] })
    const r = (await route(new Request(`http://127.0.0.1${ANDROID_LATEST_PATH}`), { access: 'full' }))!
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual(good)
    const refused = (await route(new Request(`http://127.0.0.1${ANDROID_APK_PATH}`), { access: 'login' }))!
    expect(refused.status).toBe(403)
  })
})
