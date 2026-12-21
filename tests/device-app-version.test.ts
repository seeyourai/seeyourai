// What an approved device says it runs (access/device-app-version): validation, own record only, refusals, the row.
import { describe, expect, setSystemTime, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { applyAppReport, parseAppReport, APP_REPORT_REFRESH_MS } from '../src/access/device-app-version.ts'
import { appLine, pageReport, selfVersion } from '../src/ui/app-version-report.ts'
import type { AuthState } from '../src/access/auth-store.ts'
import { listSessions } from '../src/access/device-requests.ts'

const ACCESS_VIEW = '../src/ui/views/' + 'AccessView.tsx'
const { DeviceRow } = (await import(ACCESS_VIEW)) as { DeviceRow: (p: Record<string, unknown>) => unknown }

const T = Date.UTC(2026, 11, 2, 14, 53)
const state = (): AuthState => ({
  sessions: {
    kA: { kind: 'device', deviceId: 'dev_a', createdAt: T, expiresAt: T + 1e9, label: 'A' },
    kB: { kind: 'device', deviceId: 'dev_b', createdAt: T, expiresAt: T + 1e9, label: 'B' },
    kLogin: { kind: 'login', createdAt: T, expiresAt: T + 1e9, label: 'pin' },
    kOld: { kind: 'device', deviceId: 'dev_a', createdAt: T - 2e9, expiresAt: T - 1e9, label: 'old' },
    kGone: { kind: 'device', deviceId: 'dev_removed', createdAt: T, expiresAt: T + 1e9, label: 'gone' },
  },
  devices: {
    dev_a: { id: 'dev_a', name: 'Pixel phone', device: 'Chrome on Android', createdAt: T },
    dev_b: { id: 'dev_b', name: 'demo-mac', device: 'Safari on macOS', createdAt: T },
  },
} as unknown as AuthState)

describe('parseAppReport', () => {
  test('accepts a short safe version and a known kind', () => {
    expect(parseAppReport({ version: '2026.12.58', kind: 'web' })).toEqual({ version: '2026.12.58', kind: 'web' })
    expect(parseAppReport({ version: '0.4.1-beta+7', kind: 'android-app' })?.kind).toBe('android-app')
  })
  test('refuses anything else', () => {
    for (const bad of [null, [], 'x', {}, { version: '1.0', kind: 'ios' }, { version: '', kind: 'web' }, { version: ' 1.0', kind: 'web' }, { version: '1.0\n', kind: 'web' }, { version: '<b>1</b>', kind: 'web' }, { version: 'a'.repeat(65), kind: 'web' }, { version: 12, kind: 'web' }, { version: '1.0' }]) {
      expect(parseAppReport(bad)).toBeNull()
    }
  })
})

describe('applyAppReport', () => {
  const r = { version: '2026.12.58', kind: 'web' as const }
  test('writes only the caller\'s own device record', () => {
    const out = applyAppReport(state(), 'kA', r, T + 5)
    expect(out.result.kind).toBe('saved')
    expect(out.state.devices.dev_a).toMatchObject({ appVersion: '2026.12.58', appKind: 'web', seenAt: T + 5 })
    expect(out.state.devices.dev_b?.appVersion).toBeUndefined()
  })
  test('refuses a login session, an unknown key, none, an expired one, and a removed device', () => {
    for (const key of ['kLogin', 'nope', undefined, 'kOld', 'kGone', '__proto__']) {
      const s = state()
      const out = applyAppReport(s, key, r, T + 5)
      expect(out.result.kind).toBe('refused')
      expect(out.state).toBe(s)
    }
  })
  test('the same value again soon writes nothing; after the refresh time it does; a new value always does', () => {
    const first = applyAppReport(state(), 'kA', r, T).state
    expect(applyAppReport(first, 'kA', r, T + 1000).result.kind).toBe('unchanged')
    expect(applyAppReport(first, 'kA', r, T + APP_REPORT_REFRESH_MS + 1).result.kind).toBe('saved')
    expect(applyAppReport(first, 'kA', { ...r, version: '2026.12.59' }, T + 1000).result.kind).toBe('saved')
  })
})

describe('what the page reports', () => {
  test('in the app: the app\'s own version; in a browser: the dashboard\'s', () => {
    expect(pageReport({ seeyourai: { shellVersion: '0.9.2' } }, '2026.12.58', true)).toEqual({ version: '0.9.2', kind: 'android-app' })
    expect(pageReport({ seeyourai: {} }, '2026.12.58', true)).toBeNull()
    expect(pageReport({}, '2026.12.58', true)).toEqual({ version: '2026.12.58', kind: 'web' })
    expect(pageReport({}, null, true)).toBeNull()
    expect(selfVersion([{ self: false, version: '1' }, { self: true, version: '2' }])).toBe('2')
  })

  test('auth state enables reporting only for a live approved device', async () => {
    const { mkdtemp } = await import('./tmp.ts')
    const { rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { loadAuth, saveAuth } = await import('../src/access/auth-store.ts')
    const { digest } = await import('../src/lib/core/secrets.ts')
    const { authRoutes } = await import('../src/access/auth-routes.ts')
    const { SESSION_COOKIE } = await import('../src/access/cookie.ts')
    const dir = await mkdtemp(join(tmpdir(), 'sya-appver-'))
    setSystemTime(new Date(T))
    try {
      const fixture = state()
      const sessions = Object.fromEntries(await Promise.all(Object.entries(fixture.sessions).map(async ([token, rec]) => [await digest(token), rec])))
      await saveAuth(dir, { ...(await loadAuth(dir)), ...fixture, sessions })
      const url = new URL('http://localhost/auth/state')
      for (const [token, authenticated, approvedDevice] of [
        [null, false, false], ['kLogin', true, false], ['kA', true, true], ['kOld', false, false], ['kGone', true, false],
      ] as const) {
        const req = new Request(url.href, { headers: token ? { cookie: `${SESSION_COOKIE}=${token}` } : {} })
        const res = await authRoutes(req, url, {}, { authDirPath: dir, origin: url.origin })
        const s = await res!.json() as { approvedDevice?: boolean }
        expect(s).toMatchObject({ authenticated, approvedDevice })
        expect(pageReport({}, '2026.12.58', s.approvedDevice)).toEqual(approvedDevice ? { version: '2026.12.58', kind: 'web' } : null)
      }
    } finally {
      setSystemTime()
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('the Devices list row', () => {
  const info = (extra: object) => ({ id: 'h', kind: 'device' as const, label: 'x', createdAt: T, expiresAt: T + 1e9, ip: null, hostname: null, device: 'Chrome on Android', lastSeenAt: null, deviceId: 'dev_k3j7q2m4xw5zr6tb2nvy7hcpda', name: 'Pixel phone', ...extra })
  test('shows the reported version, and a quiet "version unknown" without one', () => {
    expect(appLine({ appVersion: '0.9.2', appKind: 'android-app' })).toBe('Android app 0.9.2')
    expect(appLine({ appVersion: '2026.12.58', appKind: 'web' })).toBe('Web 2026.12.58')
    const html = (s: object) => renderToStaticMarkup(createElement(DeviceRow as never, { s: info(s), mine: false, busy: false, onRevoke() {}, onRenamed() {} }))
    expect(html({ appVersion: '0.9.2', appKind: 'android-app' })).toContain('Android app 0.9.2')
    expect(html({})).toContain('version unknown')
  })
  test('the session list carries the fields, null when never said', () => {
    const s = applyAppReport(state(), 'kA', { version: '1.2.3', kind: 'web' }, T).state
    const rows = listSessions(s, undefined, T + 1)
    expect(rows.find(x => x.deviceId === 'dev_a')).toMatchObject({ appVersion: '1.2.3', appKind: 'web', appSeenAt: T })
    expect(rows.find(x => x.deviceId === 'dev_b')).toMatchObject({ appVersion: null, appKind: null, appSeenAt: null })
  })
})

describe('POST /api/devices/app-version', () => {
  const run = async (sessionKey: string | undefined, body: unknown) => {
    const { mkdtemp } = await import('./tmp.ts')
    const { rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { saveAuth, loadAuth } = await import('../src/access/auth-store.ts')
    const { deviceRoutes } = await import('../src/access/device-routes.ts')
    const dir = await mkdtemp(join(tmpdir(), 'sya-appver-'))
    try {
      await saveAuth(dir, { ...(await loadAuth(dir)), ...state() })
      const req = new Request('http://localhost/api/devices/app-version', { method: 'POST', headers: { 'content-type': 'application/json', host: 'localhost' }, body: JSON.stringify(body) })
      const res = await deviceRoutes(req, new URL(req.url), { sessionKey }, { authDirPath: dir, now: () => T } as never)
      return { status: res?.status, devices: (await loadAuth(dir)).devices }
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
  test('an approved device updates its own record only', async () => {
    const r = await run('kA', { version: '1.2.3', kind: 'web' })
    expect(r.status).toBe(200)
    expect(r.devices.dev_a?.appVersion).toBe('1.2.3')
    expect(r.devices.dev_b?.appVersion).toBeUndefined()
  })
  test('no session, a login session, and a bad body are refused', async () => {
    expect((await run(undefined, { version: '1', kind: 'web' })).status).toBe(403)
    expect((await run('kLogin', { version: '1', kind: 'web' })).status).toBe(403)
    expect((await run('kA', { version: '<x>', kind: 'web' })).status).toBe(400)
  })
})
