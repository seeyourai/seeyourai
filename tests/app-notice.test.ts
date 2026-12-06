// The quiet app notice (ui/app-notice.ts): which line shows on Home and on More.

import { describe, expect, test } from 'bun:test'
import { androidLink } from '../src/ui/android-app.ts'
import { appNotice, isAndroidUa, noticeKey, readAppFacts, readUpdateInfo, type NoticeInput } from '../src/ui/app-notice.ts'

const latest = androidLink({ versionCode: 9, versionName: '2026.12.17' })
const inApp = { inApp: true, canCheck: true, installed: '2026.12.16' }
const browser = { inApp: false, canCheck: false, installed: null }
const base: NoticeInput = { app: browser, update: null, latest, androidUa: false, dismissed: null }

describe('appNotice', () => {
  test('in the app, an update on offer: the row on Home and on More, with the new version', () => {
    const r = appNotice({ ...base, app: inApp, update: { available: true, versionName: '2026.12.17' } })
    expect(r.home).toEqual({ kind: 'update', versionName: '2026.12.17' })
    expect(r.more).toEqual(r.home)
  })
  test('in the app, up to date: nothing on Home, a quiet line with the installed version on More', () => {
    const r = appNotice({ ...base, app: inApp, update: { available: false } })
    expect(r.home).toBeNull()
    expect(r.more).toEqual({ kind: 'uptodate', versionName: '2026.12.16' })
  })
  test('in the app, not answered yet or no version reported: never claims up to date', () => {
    expect(appNotice({ ...base, app: inApp, update: null }).more).toBeNull()
    expect(appNotice({ ...base, app: { ...inApp, installed: null }, update: { available: false } }).more).toBeNull()
  })
  test('in an older app (no update capability): nothing on Home, the plain link on More', () => {
    const r = appNotice({ ...base, app: { inApp: true, canCheck: false, installed: null }, androidUa: true })
    expect(r.home).toBeNull()
    expect(r.more?.kind).toBe('get')
  })
  test('an Android browser with a build: the get row on Home and More', () => {
    const r = appNotice({ ...base, androidUa: true })
    expect(r.home?.kind).toBe('get')
    expect(r.more?.kind).toBe('get')
  })
  test('desktop or iOS: nothing on Home, the link stays on More; no build: nothing at all', () => {
    expect(appNotice(base).home).toBeNull()
    expect(appNotice(base).more?.kind).toBe('get')
    expect(appNotice({ ...base, latest: null, androidUa: true })).toEqual({ home: null, more: null })
  })
  test('a dismissal hides Home only, and only for that version', () => {
    const get = appNotice({ ...base, androidUa: true }).home!
    const r = appNotice({ ...base, androidUa: true, dismissed: noticeKey(get) })
    expect(r.home).toBeNull()
    expect(r.more?.kind).toBe('get')
    // a newer build asks again
    const newer = androidLink({ versionCode: 10, versionName: '2026.12.18' })
    expect(appNotice({ ...base, androidUa: true, latest: newer, dismissed: noticeKey(get) }).home?.kind).toBe('get')
    const up = { ...base, app: inApp, update: { available: true, versionName: '2026.12.17' } }
    const key = noticeKey(appNotice(up).home!)
    expect(appNotice({ ...up, dismissed: key }).home).toBeNull()
    expect(appNotice({ ...up, update: { available: true, versionName: '2026.12.18' }, dismissed: key }).home?.kind).toBe('update')
  })
})

describe('readers', () => {
  test('app.update / app.checkUpdate answers', () => {
    expect(readUpdateInfo({ available: true, versionName: '1.2.3', versionCode: 5 })).toEqual({ available: true, versionName: '1.2.3' })
    expect(readUpdateInfo({ available: false })).toEqual({ available: false })
    for (const x of [null, 'x', {}, { available: true }, { available: true, versionName: '"><x' }]) expect(readUpdateInfo(x)).toBeNull()
  })
  test('window.seeyourai: in the app or not, with its version and the update capability', () => {
    expect(readAppFacts({})).toEqual({ inApp: false, canCheck: false, installed: null })
    expect(readAppFacts({ seeyourai: { shellVersion: '1.0', capabilities: { call: 4, update: 1 }, call() {}, on() {} } })).toEqual({ inApp: true, canCheck: true, installed: '1.0' })
    expect(readAppFacts({ seeyourai: { capabilities: { call: 4 }, call() {}, on() {} } })).toEqual({ inApp: true, canCheck: false, installed: null })
  })
  test('Android user agents', () => {
    expect(isAndroidUa('Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile')).toBe(true)
    expect(isAndroidUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(false)
  })
})
