// Phone location sharing, opt-in (lib/location/location, commands/location-routes): off by
// default, and then nothing of it exists; on, the companion app's own request is accepted
// as the app sends it today, on both listeners, with and without sign-in.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon } from '../src/commands/daemon.ts'
import { authRequire } from '../src/commands/auth.ts'
import { historyQuery, LOCATION_MAP_HTML } from '../src/commands/location-routes.ts'
import { createGate } from '../src/lib/access/gate.ts'
import { historyWindow, locationSettings, toFix, tokenMatches, type HistoryQuery } from '../src/lib/location/location.ts'
import { DEVICE, get, post, signIn, withDaemon } from './fixtures/live-daemon.ts'

const TOKEN = 'loc-secret'
const ON = `SEEYOURAI_LOCATION=on\nLOCATION_TOKEN=${TOKEN}\n`

/**
 * Exactly what the Android companion app POSTs (its queue drain): `token` in the body AND
 * the `x-location-token` header, `name` left out when the owner never set one, a random
 * per-install `deviceId`, battery as a 0-100 integer or null, and `source` saying what
 * triggered it. Content-Type application/json, no Origin, to <host>:4301/api/location.
 */
const appBody = (over: Record<string, unknown> = {}) => ({
  token: TOKEN,
  name: undefined as string | undefined,
  deviceId: '18c9d2f4a10-3f2a9b7c-1d4e',
  lat: 40.7128,
  lng: -74.006,
  accuracy: 12.5,
  ts: 1764700000000,
  battery: 81,
  source: 'interval',
  device: 'Example Phone 7',
  ...over,
})
const appHeaders = (token = TOKEN) => ({ 'content-type': 'application/json', ...(token ? { 'x-location-token': token } : {}) })
const appPost = (url: string, body: Record<string, unknown> = appBody(), token = TOKEN) =>
  get(url, { method: 'POST', headers: appHeaders(token), body: JSON.stringify(body) })

const homes: string[] = []
afterEach(async () => { for (const h of homes.splice(0)) await rm(h, { recursive: true, force: true }) })
const tempHome = async () => { const h = await mkdtemp(join(tmpdir(), 'syai-loc-')); homes.push(h); return h }

describe('settings', () => {
  test('off with no config, with a token alone, and with anything but an on word', async () => {
    const home = await tempHome()
    expect(await locationSettings(home)).toEqual({ on: false, token: '' })
    for (const [cfg, on] of [
      [`LOCATION_TOKEN=${TOKEN}\n`, false], ['SEEYOURAI_LOCATION=off\n', false], ['SEEYOURAI_LOCATION=\n', false], ['# SEEYOURAI_LOCATION=on\n', false],
      ['SEEYOURAI_LOCATION=on\n', true], ['SEEYOURAI_LOCATION=ON\n', true], ['SEEYOURAI_LOCATION=1\n', true], ["SEEYOURAI_LOCATION='yes'\n", true],
    ] as const) {
      await writeFile(join(home, 'config'), cfg)
      expect([cfg, (await locationSettings(home)).on]).toEqual([cfg, on])
    }
  })

  test('the token compares whole, and an empty one matches nothing', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true)
    for (const bad of ['', TOKEN.slice(0, -1), TOKEN + 'x', TOKEN.toUpperCase(), null, undefined]) expect([bad, tokenMatches(bad, TOKEN)]).toEqual([bad, false])
    expect(tokenMatches('', '')).toBe(false)
    expect(tokenMatches('anything', '')).toBe(false)
  })
})

describe('what is stored', () => {
  test("the app's body becomes the same record as before, and nothing it does not know is kept", () => {
    const fix = toFix(JSON.parse(JSON.stringify(appBody())), 1764700005000)
    expect(fix).toEqual({
      lat: 40.7128, lng: -74.006, accuracy: 12.5, ts: 1764700000000, battery: 81, source: 'interval',
      device: 'Example Phone 7', name: null, deviceId: '18c9d2f4a10-3f2a9b7c-1d4e', receivedAt: 1764700005000,
    })
    expect(Object.keys(fix)).not.toContain('token')
    // A first-run phone: no battery, no accuracy, a name set.
    expect(toFix({ lat: 1, lng: 2, accuracy: null, battery: null, ts: 5, name: 'owner' }, 9)).toMatchObject({ accuracy: null, battery: null, name: 'owner', device: 'unknown', deviceId: null })
    for (const bad of [null, [], 'x', {}, { lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: 'a', lng: 1 }, { lng: 1 }]) expect([bad, 'error' in toFix(bad)]).toEqual([bad, true])
  })
})

describe('history', () => {
  const H = 3_600_000
  const D = 24 * H
  const q = (over: Partial<HistoryQuery> = {}): HistoryQuery => ({ since: null, until: null, limit: null, sample: 'none', max: null, ...over })
  const f = (ts: number, over: Record<string, unknown> = {}) => ({ lat: 1, lng: 2, ts, deviceId: 'a', receivedAt: 0, ...over })

  test('in the order the fixes were taken, not the order they arrived: an offline backfill lands in its place', () => {
    // Arrival order: two live fixes, then the queue a phone sent when it came back online.
    const log = [f(1000), f(5000), f(2000, { deviceId: 'b' }), f(3000), f(4000), f(3000, { tag: 'second at 3000' })]
    const got = historyWindow(log, q()).fixes
    expect(got.map(x => x.ts)).toEqual([1000, 2000, 3000, 3000, 4000, 5000])
    // Same ts: arrival order kept.
    expect(got[3]).toMatchObject({ tag: 'second at 3000' })
    // limit = the newest N by when they were taken.
    expect(historyWindow(log, q({ limit: 2 })).fixes.map(x => x.ts)).toEqual([4000, 5000])
  })

  test('since and until are a window on ts, both ends included', () => {
    const log = [f(10 * D), f(1 * D), f(5 * D), f(3 * D), f(7 * D)]
    expect(historyWindow(log, q({ since: 3 * D })).fixes.map(x => (x.ts as number) / D)).toEqual([3, 5, 7, 10])
    expect(historyWindow(log, q({ until: 5 * D })).fixes.map(x => (x.ts as number) / D)).toEqual([1, 3, 5])
    expect(historyWindow(log, q({ since: 3 * D, until: 7 * D }))).toMatchObject({ count: 3, total: 3, thinned: false })
    expect(historyWindow(log, q({ since: 11 * D })).fixes).toEqual([])
  })

  test('sampled: per device and UTC hour or day, the most accurate fix, the earliest on a tie, and always the newest', () => {
    const day = 20000 * D // a UTC midnight
    const log = [
      f(day + 1 * H, { accuracy: 50 }), f(day + 2 * H, { accuracy: 8 }), f(day + 3 * H, { accuracy: 8 }), f(day + 4 * H, { accuracy: null }),
      f(day + D + 1 * H, { accuracy: null }), f(day + D + 2 * H, { accuracy: 30 }), f(day + D + 5 * H, { accuracy: 90 }),
      // Another phone the same day, with worse fixes than the first: it keeps its own.
      f(day + 2 * H, { deviceId: 'b', accuracy: 200 }), f(day + 6 * H, { deviceId: 'b', accuracy: 100 }),
    ]
    const byDay = historyWindow(log, q({ sample: 'day' }))
    expect(byDay).toMatchObject({ sample: 'day', total: 9 })
    expect(byDay.fixes.map(x => [x.deviceId, (x.ts as number - day) / H])).toEqual([
      ['a', 2], // day 1: accuracy 8 at 02:00 beats 8 at 03:00 (earliest), 50 and none
      ['b', 6], // b's best (and its newest)
      ['a', 26], // day 2: 30 beats none and 90 ...
      ['a', 29], // ... and the device's newest fix is kept as well
    ])
    // By hour every fix here is its own bucket.
    expect(historyWindow(log, q({ sample: 'hour' })).count).toBe(9)
    expect(historyWindow([f(day, { accuracy: 9 }), f(day + 60_000, { accuracy: 3 }), f(day + H - 1, { accuracy: 5 })], q({ sample: 'hour' })).fixes.map(x => x.accuracy)).toEqual([3, 5])
    expect(historyWindow(log, q()).count).toBe(9)
  })

  test('thinned to about max: each device keeps its first and newest fix and its share of the rest', () => {
    const log = [...Array.from({ length: 12000 }, (_, i) => f(i * 1000)), ...Array.from({ length: 600 }, (_, i) => f(i * 20_000 + 7, { deviceId: 'b' }))]
    const r = historyWindow(log, q({ max: 1000 }))
    expect(r.thinned).toBe(true)
    expect(r.total).toBe(12600)
    expect(r.count).toBeLessThanOrEqual(1000)
    expect(r.count).toBeGreaterThan(900)
    for (const id of ['a', 'b']) {
      const mine = r.fixes.filter(x => x.deviceId === id)
      const all = log.filter(x => x.deviceId === id).sort((x, y) => x.ts - y.ts)
      expect([id, mine[0]!.ts, mine.at(-1)!.ts]).toEqual([id, all[0]!.ts, all.at(-1)!.ts])
    }
    const order = r.fixes.map(x => x.ts as number)
    expect(order).toEqual([...order].sort((x, y) => x - y))
  })

  test('the query from the URL: a time as epoch ms or a date, and the old default of the newest 1000', () => {
    const p = (s: string) => historyQuery(new URLSearchParams(s))
    expect(p('')).toEqual({ since: null, until: null, limit: 1000, sample: 'none', max: null })
    expect(p('since=1000&until=2000')).toEqual({ since: 1000, until: 2000, limit: null, sample: 'none', max: null })
    expect(p('since=2026-01-02T00:00:00Z&sample=day&max=500')).toEqual({ since: Date.parse('2026-01-02T00:00:00Z'), until: null, limit: null, sample: 'day', max: 500 })
    expect(p('limit=5')).toMatchObject({ limit: 5 })
    for (const bad of ['since=soon', 'until=x', 'sample=week', 'limit=0', 'limit=1.5', 'max=1']) expect([bad, 'error' in p(bad)]).toEqual([bad, true])
  })

  test("the map page's script compiles and offers 24h, 7d, 30d and All", () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(LOCATION_MAP_HTML)![1]!
    expect(() => new Function(script)).not.toThrow()
    for (const s of ['"24h"', '"7d"', '"30d"', '"All"', '"sample":"hour"']) expect(LOCATION_MAP_HTML).toContain(s)
    // All is one fix an hour, not a day (too sparse).
    expect(LOCATION_MAP_HTML).not.toContain('"sample":"day"')
    // No fixes yet: a message and a pointer to the docs, not an empty map.
    expect(LOCATION_MAP_HTML).toContain('No location yet')
    expect(LOCATION_MAP_HTML).toContain('LOCATION')
    // A new range zooms out to every point in it, not to the newest fix.
    expect(script).toContain('map.fitBounds(L.latLngBounds(pts)')
    expect(script).not.toMatch(/setView\(\s*\[\s*newest|setView\(\s*last/)
  })
})

describe('the gate', () => {
  async function gateFor(cfg: string | null, signInOn: boolean) {
    const home = await tempHome()
    if (cfg !== null) await writeFile(join(home, 'config'), cfg)
    const authDirPath = join(home, 'auth')
    await mkdir(authDirPath, { recursive: true })
    if (signInOn) await writeFile(join(authDirPath, 'auth.json'), JSON.stringify({ enforce: true, pinHash: 'x' }))
    const gate = createGate({
      authDirPath,
      peerAccess: { trustLoopback: true },
      loginOnly: { cidrs: [] },
      verifyHost: async () => ({ kind: 'unknown' }),
      tokenOf: () => undefined,
      location: () => locationSettings(home),
      logRefusal: () => {},
      log: () => {},
    })
    return async (path: string, init: RequestInit = {}) => {
      const req = new Request(`http://homebot.example.ts.net:4301${path}`, init)
      const r = await gate(req, new URL(req.url), '100.64.0.9')
      return 'response' in r ? r.response.status : `${r.access}/${r.via}`
    }
  }
  const P = (headers: Record<string, string> = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' })

  test('off: a location token opens nothing, header or query', async () => {
    for (const cfg of [null, `LOCATION_TOKEN=${TOKEN}\n`, `SEEYOURAI_LOCATION=off\nLOCATION_TOKEN=${TOKEN}\n`]) {
      const call = await gateFor(cfg, true)
      const other = await call('/api/nope', P({ 'x-location-token': TOKEN }))
      expect(other).toBe(401)
      for (const path of ['/api/location', `/api/location?token=${TOKEN}`]) expect([cfg, path, await call(path, P({ 'x-location-token': TOKEN }))]).toEqual([cfg, path, other])
    }
  })

  test('on, with sign-in required: only a POST to /api/location with the token in a header or ?token=', async () => {
    const call = await gateFor(ON, true)
    expect(await call('/api/location', P({ 'x-location-token': TOKEN }))).toBe('host/token')
    expect(await call(`/api/location?token=${TOKEN}`, P())).toBe('host/token')
    for (const [path, init] of [
      ['/api/location', P()], // in the body only: the gate reads no bodies
      ['/api/location', P({ 'x-location-token': TOKEN.slice(0, -1) })],
      ['/api/location', { headers: { 'x-location-token': TOKEN } }], // reading
      ['/api/location/history', P({ 'x-location-token': TOKEN })],
      ['/api/location/', P({ 'x-location-token': TOKEN })],
      ['/api/fleet', P({ 'x-location-token': TOKEN })],
      ['/location', { headers: { 'x-location-token': TOKEN } }],
    ] as const) expect([path, init.headers, await call(path, init)]).toEqual([path, init.headers, 401])
    // On with no token set: a phone has no way in.
    const none = await gateFor('SEEYOURAI_LOCATION=on\n', true)
    expect(await none('/api/location', P({ 'x-location-token': '' }))).toBe(401)
  })
})

describe('off by default, on a real daemon', () => {
  test('every location path answers like an unknown one, a token opens nothing, nothing is written, and the nav has no entry', async () => {
    for (const cfg of [null, `LOCATION_TOKEN=${TOKEN}\n`, `SEEYOURAI_LOCATION=off\nLOCATION_TOKEN=${TOKEN}\n`]) {
      // A home from before: a stored fix and a token, left alone.
      const home = await tempHome()
      await mkdir(join(home, 'location'), { recursive: true })
      await writeFile(join(home, 'location', 'latest.json'), '{"lat":1,"lng":2}')
      if (cfg) await writeFile(join(home, 'config'), cfg)
      const s = await startDaemon({ port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, appApiPort: null, tlsAutoRenew: false, hasSession: async () => false, version: 'test' })
      try {
        const at = async (p: string, init?: RequestInit) => { const r = await fetch(`http://127.0.0.1:${s.port}${p}`, init); return [r.status, await r.text()] }
        const unknown = await at('/api/nope')
        expect(unknown[0]).toBe(404)
        const postIt = () => ({ method: 'POST', headers: appHeaders(), body: JSON.stringify(appBody()) })
        expect(await at('/api/nope', postIt())).toEqual(unknown)
        for (const p of ['/api/location', '/api/location?deviceId=d', '/api/location/history', '/api/location/history?since=0&sample=day', '/api/location/devices', `/api/location?token=${TOKEN}`]) {
          expect([cfg, p, ...(await at(p))]).toEqual([cfg, p, ...unknown])
          expect([cfg, p, ...(await at(p, postIt()))]).toEqual([cfg, p, ...unknown])
        }
        expect(await readdir(join(home, 'location'))).toEqual(['latest.json'])
        const page = (await at('/location'))[1] as string
        expect(page).toContain('id="root"')
        expect(page).not.toContain('leaflet')
        expect(page).not.toContain('seeyourai-location')
      } finally {
        s.stop()
      }
    }
  })
})

describe('on, the companion app as it is', () => {
  test('sign-in required: its POST to the HTTPS listener is let in on the header and stored as sent; nothing else is', async () => {
    await withDaemon({ mode: 'on', ...DEVICE }, async h => {
      await writeFile(join(h.home, 'config'), ON)
      for (const base of [h.https, h.http]) expect([base, (await appPost(`${base}/api/location`)).status]).toEqual([base, 200])
      const latest = JSON.parse(await readFile(join(h.home, 'location', 'latest.json'), 'utf8'))
      expect(latest).toMatchObject({ lat: 40.7128, lng: -74.006, accuracy: 12.5, ts: 1764700000000, battery: 81, source: 'interval', device: 'Example Phone 7', name: null, deviceId: '18c9d2f4a10-3f2a9b7c-1d4e' })
      expect(latest).not.toHaveProperty('token')
      expect((await readFile(join(h.home, 'location', 'history.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(2)
      // An app with no token configured sends no header: refused, as is a wrong token.
      expect((await appPost(`${h.https}/api/location`, appBody(), '')).status).toBe(401)
      expect((await appPost(`${h.https}/api/location`, appBody({ token: 'nope' }), 'nope')).status).toBe(401)
      // The token reads nothing.
      for (const p of ['/api/location', '/api/location/history', '/api/location/devices', '/location']) {
        expect([p, (await get(h.https + p, { headers: { 'x-location-token': TOKEN } })).status]).toEqual([p, 401])
      }
      // Signed in, the owner reads it all.
      const c = await signIn(h.http)
      const hist = await (await get(`${h.http}/api/location/history?since=0`, { headers: c })).json() as { count: number }
      expect(hist.count).toBe(2)
      const devices = await (await get(`${h.http}/api/location/devices`, { headers: c })).json() as { devices: { deviceId: string; count: number }[] }
      expect(devices.devices).toEqual([expect.objectContaining({ deviceId: '18c9d2f4a10-3f2a9b7c-1d4e', count: 2 })])
      const map = await get(`${h.http}/location`, { headers: c })
      expect([map.status, await map.text()]).toEqual([200, expect.stringContaining('leaflet')])
      expect(await (await get(`${h.http}/fleet`, { headers: c })).text()).toContain('<meta name="seeyourai-location" content="on">')
      // Turned off again: the same request gets what any other does, and nothing more is written.
      await writeFile(join(h.home, 'config'), `LOCATION_TOKEN=${TOKEN}\n`)
      expect((await appPost(`${h.https}/api/location`)).status).toBe(401)
      expect((await get(`${h.http}/api/location/history`, { headers: c })).status).toBe(404)
      expect((await readFile(join(h.home, 'location', 'history.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(2)
      // auth require names it while it is on.
      await writeFile(join(h.home, 'config'), ON)
      expect(await authRequire('on', { seeyouraiHome: h.home, risks: async () => [] })).toContain('Phone location sharing is on')
    })
  }, 30_000)

  test('no sign-in: a set token is still required (header, query or body); without one, the network decides', async () => {
    await withDaemon({ ...DEVICE }, async h => {
      await writeFile(join(h.home, 'config'), ON)
      const url = `${h.https}/api/location`
      expect((await post(url, { lat: 1, lng: 2 })).status).toBe(401)
      expect((await post(url, { lat: 1, lng: 2, token: TOKEN })).status).toBe(200)
      expect((await post(`${url}?token=${TOKEN}`, { lat: 1, lng: 2 })).status).toBe(200)
      expect((await appPost(url)).status).toBe(200)
      expect((await appPost(url, appBody({ lat: 200 }))).status).toBe(400)
      expect((await get(url, { method: 'POST', headers: appHeaders(), body: 'not json' })).status).toBe(400)
      expect((await get(url, { method: 'POST', headers: appHeaders(), body: JSON.stringify({ lat: 1, lng: 2, pad: 'x'.repeat(20_000) }) })).status).toBe(413)
      await writeFile(join(h.home, 'config'), 'SEEYOURAI_LOCATION=on\n')
      expect((await post(url, { lat: 3, lng: 4, ts: 10 })).status).toBe(200)
      // Newest by when it was taken, per device.
      expect((await post(url, { lat: 5, lng: 6, ts: 5, deviceId: 'd2' })).status).toBe(200)
      expect((await post(url, { lat: 7, lng: 8, ts: 20, deviceId: 'd2' })).status).toBe(200)
      expect((await post(url, { lat: 9, lng: 9, ts: 1, deviceId: 'd2' })).status).toBe(200)
      expect(await (await get(`${h.http}/api/location?deviceId=d2`)).json()).toMatchObject({ lat: 7, ts: 20 })
      // With no filter too: the newest by ts over every phone, not the last to arrive (lat 9, ts 1).
      const all = await (await get(`${h.http}/api/location/history?since=0`)).json() as { fixes: { ts: number }[] }
      expect(await (await get(`${h.http}/api/location`)).json()).toEqual(all.fixes.at(-1)!)
      expect(await (await get(`${h.http}/api/location`)).json()).not.toMatchObject({ lat: 9 })
      const roster = await (await get(`${h.http}/api/location/devices`)).json() as { devices: Record<string, unknown>[] }
      expect(roster.devices.find(d => d.deviceId === 'd2')).toEqual({ deviceId: 'd2', name: null, device: 'unknown', count: 3, lastTs: 20 })
      expect((await get(`${h.http}/api/location?deviceId=none`)).status).toBe(404)
      expect((await get(`${h.http}/api/location/history?sample=week`)).status).toBe(400)
      expect((await get(`${h.http}/api/location/nope`)).status).toBe(404)
      expect((await post(`${h.http}/api/location/nope`, {})).status).toBe(404)
      expect((await post(`${h.http}/api/location/history`, {})).status).toBe(405)
    })
  }, 30_000)
})
