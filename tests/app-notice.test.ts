// The quiet app notice (ui/app-notice.ts): which line shows on Home and on Notifications.

import { describe, expect, test } from 'bun:test'
import { androidLink } from '../src/ui/android-app.ts'
import { appNotice, appRow, installOutcome, installView, isAndroidUa, noticeKey, readAppFacts, readInstallEvent, readUpdateInfo, type NoticeInput } from '../src/ui/app-notice.ts'

const latest = androidLink({ versionCode: 9, versionName: '2026.12.17' })
const inApp = { inApp: true, canCheck: true, canInstall: false, installed: '2026.12.16' }
const browser = { inApp: false, canCheck: false, canInstall: false, installed: null }
const base: NoticeInput = { app: browser, update: null, latest, androidUa: false, dismissed: null }

describe('appNotice', () => {
  test('in the app, an update on offer: the row on Home and on Notifications, with the new version', () => {
    const r = appNotice({ ...base, app: inApp, update: { available: true, versionName: '2026.12.17' } })
    expect(r.home).toEqual({ kind: 'update', versionName: '2026.12.17' })
    expect(r.more).toEqual(r.home)
  })
  test('in the app, up to date: nothing on Home, a quiet line with the installed version on Notifications', () => {
    const r = appNotice({ ...base, app: inApp, update: { available: false } })
    expect(r.home).toBeNull()
    expect(r.more).toEqual({ kind: 'uptodate', versionName: '2026.12.16' })
  })
  test('in the app, not answered yet or no version reported: never claims up to date', () => {
    expect(appNotice({ ...base, app: inApp, update: null }).more).toBeNull()
    expect(appNotice({ ...base, app: { ...inApp, installed: null }, update: { available: false } }).more).toBeNull()
  })
  test('in an older app (no update capability): nothing on Home, the plain link on Notifications', () => {
    const r = appNotice({ ...base, app: { inApp: true, canCheck: false, canInstall: false, installed: null }, androidUa: true })
    expect(r.home).toBeNull()
    expect(r.more?.kind).toBe('get')
  })
  test('an Android browser with a build: the get row on Home and More', () => {
    const r = appNotice({ ...base, androidUa: true })
    expect(r.home?.kind).toBe('get')
    expect(r.more?.kind).toBe('get')
  })
  test('desktop or iOS: nothing on Home, the link stays on Notifications; no build: nothing at all', () => {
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
    expect(readAppFacts({})).toEqual({ inApp: false, canCheck: false, canInstall: false, installed: null })
    expect(readAppFacts({ seeyourai: { shellVersion: '1.0', capabilities: { call: 4, update: 1 }, call() {}, on() {} } })).toEqual({ inApp: true, canCheck: true, canInstall: false, installed: '1.0' })
    expect(readAppFacts({ seeyourai: { shellVersion: '1.0', capabilities: { update: 2 }, call() {}, on() {} } })).toEqual({ inApp: true, canCheck: true, canInstall: true, installed: '1.0' })
    expect(readAppFacts({ seeyourai: { capabilities: { call: 4 }, call() {}, on() {} } })).toEqual({ inApp: true, canCheck: false, canInstall: false, installed: null })
  })
  test('Android user agents', () => {
    expect(isAndroidUa('Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile')).toBe(true)
    expect(isAndroidUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(false)
  })
})

describe('the Update button', () => {
  const V = '2026.12.17'
  test('capability 1 keeps the sentence (as the second line) and has no button', () => {
    for (const p of ['idle', 'starting', 'started', 'busy', 'failed'] as const) {
      expect(installView(false, p, V)).toEqual({ button: null, disabled: false, line: `${V} · the app will offer to install it` })
    }
  })
  test('capability 2: a button, then each phase', () => {
    expect(installView(true, 'idle', V)).toEqual({ button: 'Update', disabled: false, line: V })
    expect(installView(true, 'starting', V)).toEqual({ button: 'Starting…', disabled: true, line: V })
    expect(installView(true, 'started', V)).toEqual({ button: null, disabled: true, line: 'Installing… follow the prompt' })
    expect(installView(true, 'busy', V)).toEqual({ button: null, disabled: true, line: 'Already downloading' })
    const f = installView(true, 'failed', V)
    expect(f.button).toBe('Update')
    expect(f.disabled).toBe(false)
    expect(f.line).not.toBe(V)
    expect(installView(true, 'failed', V, 'Install permission was not granted')).toEqual({
      button: 'Update',
      disabled: false,
      line: 'Install permission was not granted',
    })
  })
  test('app.install events update or reset the row', () => {
    expect(readInstallEvent({ state: 'downloading' })).toEqual({ phase: 'started', message: null })
    expect(readInstallEvent({ state: 'installing' })).toEqual({ phase: 'started', message: null })
    expect(readInstallEvent({ state: 'idle' })).toEqual({ phase: 'idle', message: null })
    expect(readInstallEvent({ state: 'busy' })).toEqual({ phase: 'busy', message: null })
    expect(readInstallEvent({ state: 'failed', message: 'install permission was not granted' })).toEqual({
      phase: 'failed',
      message: 'Install permission was not granted',
    })
    expect(readInstallEvent({ state: 'failed' })).toEqual({ phase: 'failed', message: null })
    for (const x of [null, {}, { state: 'unknown' }, { state: 1 }]) expect(readInstallEvent(x)).toBeNull()
  })
  test('each reply of app.install', () => {
    expect(installOutcome({ started: true, versionName: '1', versionCode: 2 })).toEqual({ phase: 'started', hide: false })
    expect(installOutcome({})).toEqual({ phase: 'failed', hide: false })
    expect(installOutcome(undefined, { code: 'busy' })).toEqual({ phase: 'busy', hide: false })
    expect(installOutcome(undefined, { code: 'no-update' })).toEqual({ phase: 'idle', hide: true })
    expect(installOutcome(undefined, { code: 'unsupported' })).toEqual({ phase: 'failed', hide: false })
    expect(installOutcome(undefined, new Error('x'))).toEqual({ phase: 'failed', hide: false })
    expect(installOutcome(undefined, {})).toEqual({ phase: 'failed', hide: false })
  })
})

describe('appRow (the lasting row beside the release info)', () => {
  const canInst = { ...inApp, canInstall: true }
  test('in the app, an update on offer with install: Update the app, installed vs latest', () => {
    expect(appRow({ app: canInst, update: { available: true, versionName: '2026.12.17' }, latest })).toEqual({ installed: '2026.12.16', latest: '2026.12.17', action: 'install', label: 'Update the app' })
  })
  test('in the app without install: the app offers it itself, no button', () => {
    expect(appRow({ app: inApp, update: { available: true, versionName: '2026.12.17' }, latest })).toMatchObject({ action: 'offered', label: null })
  })
  test('installed == latest: up to date, no action', () => {
    expect(appRow({ app: canInst, update: { available: false }, latest })).toEqual({ installed: '2026.12.16', latest: '2026.12.16', action: 'none', label: null })
    expect(appRow({ app: canInst, update: null, latest: androidLink({ versionCode: 8, versionName: '2026.12.16' }) })?.action).toBe('none')
  })
  test('not answered yet, dashboard has a newer build: offers the update', () => {
    expect(appRow({ app: canInst, update: null, latest })?.action).toBe('install')
  })
  test('a normal browser: Get the Android app link; nothing without a build', () => {
    expect(appRow({ app: browser, update: null, latest })).toEqual({ installed: null, latest: '2026.12.17', action: 'link', label: 'Get the Android app' })
    expect(appRow({ app: browser, update: null, latest: null })).toBeNull()
  })
  test('an older app that cannot check: the link', () => {
    expect(appRow({ app: { ...inApp, canCheck: false }, update: null, latest })?.action).toBe('link')
  })
})
