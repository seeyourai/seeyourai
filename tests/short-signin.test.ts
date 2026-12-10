// Short sign-ins (lib/access/short-signin): a listed device is signed out after two
// hours however it signed in, and a missing or damaged list means SHORT for
// everyone, never long.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmod, mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  addShortSignIn, initShortSignIn, initShortSignInIfFresh, loadShortSignIn, checkShortSignIn,
  removeShortSignIn, saveShortSignIn, shortSignInFor, shortSignInPath,
} from '../src/lib/access/short-signin.ts'
import { authRoutes } from '../src/commands/auth-routes.ts'
import { createPollLimiter, deviceRoutes } from '../src/commands/device-routes.ts'
import { createDeviceRequestStore, deviceRequestsPath } from '../src/lib/access/device-requests.ts'
import { noneNotifier } from '../src/lib/access/device-notifier.ts'
import { authSetPassword, authShortSignIn, authStatus } from '../src/commands/auth.ts'
import { createEnrollment, loadAuth, saveAuth, updateAuth } from '../src/lib/access/auth-store.ts'
import { createThrottle } from '../src/lib/access/throttle.ts'
import { mkdtemp } from './tmp'

let home: string
let dir: string
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'syai-short-')); dir = join(home, 'auth'); await mkdir(dir, { recursive: true }) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const SHARED = '192.0.2.40'
const OTHER = '192.0.2.41'
const PW = 'correct horse battery'
const list = (text: string) => writeFile(shortSignInPath(dir), text)
const post = (path: string, body: unknown) =>
  new Request(`http://h${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** Every way in, as one number: how long the session minted for `ip` lasts. */
const ways = {
  password: async (ip: string, loginOnlyCidrs: string[] = []): Promise<number> => {
    await updateAuth(dir, s => ({ ...s, remoteSignIn: { password: true } }))
    const r = await authRoutes(post('/auth/password', { password: PW }), new URL('http://h/auth/password'), {}, { authDirPath: dir, origin: 'http://h', peerIp: ip, loginOnlyCidrs, throttle: createThrottle({ log: () => {} }) })
    return maxAge(r!)
  },
  passkey: async (ip: string, loginOnlyCidrs: string[] = []): Promise<number> => {
    // Registering a passkey signs the device in: the same mint every passkey login uses.
    const deps = { authDirPath: dir, origin: 'https://h.example.com', peerIp: ip, loginOnlyCidrs, throttle: createThrottle({ log: () => {} }) }
    const code = await createEnrollment(dir)
    const begin = await authRoutes(post('/auth/register/begin', { code }), new URL('http://h/auth/register/begin'), {}, deps)
    const { challenge } = (await begin!.json()) as { challenge: string }
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
    const spki = Buffer.from(await crypto.subtle.exportKey('spki', pair.publicKey)).toString('base64url')
    return maxAge((await authRoutes(post('/auth/register/finish', { id: `c${Math.random()}`, publicKey: spki, algorithm: -7, challenge, label: 'x', clientDataJSON: Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: 'https://h.example.com' })).toString('base64url') }), new URL('http://h/auth/register/finish'), {}, deps))!)
  },
  approval: async (askFrom: string, collectFrom = askFrom): Promise<number> => {
    await rm(deviceRequestsPath(dir), { force: true }) // its hourly limit is not what these are about
    const store = createDeviceRequestStore(dir)
    const deps = (ip: string) => ({
      authDirPath: dir, store, notifier: noneNotifier(), throttle: createThrottle({ log: () => {} }), peerIp: ip,
      secure: false, polls: createPollLimiter(), resolveHostname: async () => null, log: () => {},
    })
    const call = (path: string, body: unknown, ip: string) => deviceRoutes(post(path, body), new URL(`http://h${path}`), { access: 'login' }, deps(ip))
    const a = (await (await call('/api/devices/request', {}, askFrom))!.json()) as { id: string; secret: string }
    await store.decide(a.id, 'approved')
    return maxAge((await call('/api/devices/status', { id: a.id, secret: a.secret }, collectFrom))!)
  },
}
function maxAge(r: Response): number {
  const m = /Max-Age=(\d+)/.exec(r.headers.get('set-cookie') ?? '')
  if (!m) throw new Error(`no session: ${r.status}`)
  return Number(m[1])
}
const SHORT = 7200
const LONG = { password: 30 * 86400, passkey: 30 * 86400, approval: 90 * 86400 }

async function expectAll(ip: string, short: boolean) {
  for (const how of ['password', 'passkey', 'approval'] as const) {
    expect([how, ip, await ways[how](ip)]).toEqual([how, ip, short ? SHORT : LONG[how]])
  }
}

describe('at daemon start', () => {
  test('a list that exists is never overwritten, damaged or not', async () => {
    await saveShortSignIn(dir, [{ ip: SHARED, label: '' }])
    expect(await checkShortSignIn(dir)).toEqual({ kind: 'present', note: null })
    await list('{oops')
    expect((await checkShortSignIn(dir)).kind).toBe('corrupt')
    expect(await readFile(shortSignInPath(dir), 'utf8')).toBe('{oops')
  })
})

describe('fails to the shorter sign-in', () => {
  test('missing, damaged, unreadable, oversized, or with any bad entry: everyone is short', async () => {
    await authSetPassword(PW, { seeyouraiHome: home })
    expect(await loadShortSignIn(dir)).toEqual({ state: 'ok', devices: [] })
    await expectAll(OTHER, false)
    for (const text of ['', '{', 'null', '[]', '{}', '{"devices":{}}', '{"devices":"x"}', '{"devices":[null]}',
      `{"devices":[{"ip":"${SHARED}"},{"ip":"192.0.2.040"}]}`, '{"devices":[{"label":"x"}]}', `{"devices":[],"pad":"${'x'.repeat(300_000)}"}`]) {
      await list(text)
      expect([text.slice(0, 60), (await loadShortSignIn(dir)).state]).toEqual([text.slice(0, 60), 'corrupt'])
      expect([text.slice(0, 60), await shortSignInFor(dir, OTHER)]).toEqual([text.slice(0, 60), { label: '' }])
    }
    await expectAll(OTHER, true)
    // Unreadable (permissions) is not "missing".
    await list('{"devices":[]}')
    await chmod(shortSignInPath(dir), 0o000)
    if (process.getuid?.() !== 0) expect((await loadShortSignIn(dir)).state).toBe('corrupt')
    await chmod(shortSignInPath(dir), 0o600)
    await rm(shortSignInPath(dir))
    await expectAll(OTHER, true)
    expect((await checkShortSignIn(dir)).kind).toBe('missing') // sign-in exists here: not a fresh host
    await expectAll(OTHER, true)
  })

  test('only a host with no sign-in state at all starts with an empty list', async () => {
    expect((await checkShortSignIn(dir)).kind).toBe('fresh')
    expect(await loadShortSignIn(dir)).toEqual({ state: 'ok', devices: [] })
    await rm(shortSignInPath(dir))
    await saveAuth(dir, await loadAuth(dir)) // the CLI, before the daemon ever ran
    expect((await loadShortSignIn(dir)).state).toBe('ok')
    await rm(shortSignInPath(dir))
    await saveAuth(dir, await loadAuth(dir)) // not the first time: stays missing
    expect((await loadShortSignIn(dir)).state).toBe('missing')
    expect(await initShortSignInIfFresh(dir)).toBe(false)
  })
})

describe('who is short', () => {
  beforeEach(async () => {
    await authSetPassword(PW, { seeyouraiHome: home })
    await saveShortSignIn(dir, [{ ip: SHARED, label: 'Tablet' }])
  })

  test('a listed device, however it signed in; other devices keep the normal length', async () => {
    await expectAll(SHARED, true)
    await expectAll(`::ffff:${SHARED}`, true)
    await expectAll(OTHER, false)
    // Asked from one place, collected from the other: short either way.
    expect(await ways.approval(SHARED, OTHER)).toBe(SHORT)
    expect(await ways.approval(OTHER, SHARED)).toBe(SHORT)
    expect(await shortSignInFor(dir, SHARED)).toEqual({ label: 'Tablet' })
  })

  test('a password or passkey from a login-only network is short; a device the owner approved there is not, unless listed', async () => {
    const net = ['192.0.2.0/24']
    expect(await ways.password(OTHER, net)).toBe(SHORT)
    expect(await ways.passkey(OTHER, net)).toBe(SHORT)
    expect(await ways.approval(OTHER)).toBe(LONG.approval)
    expect(await ways.password('203.0.113.1', net)).toBe(LONG.password)
  })

  test('no address to look up: the restrictive answer when there is one', async () => {
    expect(await shortSignInFor(dir, null)).not.toBeNull()
    await saveShortSignIn(dir, [])
    expect(await shortSignInFor(dir, null)).toBeNull()
    expect(await shortSignInFor(dir, undefined, ['192.0.2.0/24'])).not.toBeNull()
  })

  test('/auth/state says so, and the stored session is really two hours', async () => {
    await ways.password(SHARED)
    const s = Object.values((await loadAuth(dir)).sessions)[0]!
    expect(s.expiresAt - s.createdAt).toBe(SHORT * 1000)
    expect(s.label).toContain('short sign-in')
    const r = await authRoutes(new Request('http://h/auth/state'), new URL('http://h/auth/state'), {}, { authDirPath: dir, origin: 'http://h', peerIp: SHARED })
    expect(((await r!.json()) as { shortSignIn: boolean }).shortSignIn).toBe(true)
  })
})

describe('editing the list', () => {
  test('add, relabel, remove, init; never over a list it cannot read', async () => {
    expect(await addShortSignIn(dir, SHARED, 'x')).toContain('no list yet')
    expect(await initShortSignIn(dir)).toBeNull()
    expect(await initShortSignIn(dir)).toContain('already')
    expect(await addShortSignIn(dir, 'nope', 'x')).toContain('IPv4')
    expect(await addShortSignIn(dir, SHARED, 'Ta\nblet')).toBeNull()
    expect(await addShortSignIn(dir, `::ffff:${SHARED}`, 'Tablet')).toBeNull()
    expect(await loadShortSignIn(dir)).toEqual({ state: 'ok', devices: [{ ip: SHARED, label: 'Tablet' }] })
    expect(await removeShortSignIn(dir, OTHER)).toContain('not on the list')
    expect(await removeShortSignIn(dir, SHARED)).toBeNull()
    await list('{oops')
    expect(await addShortSignIn(dir, SHARED, '')).toContain('damaged')
    expect(await removeShortSignIn(dir, SHARED)).toContain('damaged')
    expect(await initShortSignIn(dir)).toContain('already')
    expect(await readFile(shortSignInPath(dir), 'utf8')).toBe('{oops')
  })

  test('CLI and Access API', async () => {
    await authSetPassword(PW, { seeyouraiHome: home })
    expect(await authShortSignIn(['add', SHARED, 'Living', 'room'], { seeyouraiHome: home })).toContain(`${SHARED} "Living room"`)
    expect(await authStatus({ seeyouraiHome: home })).toContain(SHARED)
    expect(await authShortSignIn(['remove', SHARED], { seeyouraiHome: home })).toContain('no devices listed')
    expect(await authShortSignIn(['nonsense'], { seeyouraiHome: home })).toContain('usage')
    // The owner is a signed-in session (route-kit requireOwner); full access alone, as this machine has, is not.
    const api = (access: 'full' | 'login' | 'machine', path: string, body: unknown, type = 'application/json') =>
      deviceRoutes(new Request(`http://127.0.0.1:4300${path}`, { method: 'POST', headers: { 'content-type': type, host: '127.0.0.1:4300' }, body: JSON.stringify(body) }), new URL(`http://127.0.0.1:4300${path}`),
        access === 'full' ? { access, via: 'session' } : access === 'machine' ? { access: 'full', via: 'loopback' } : { access }, {
        authDirPath: dir, store: createDeviceRequestStore(dir), notifier: noneNotifier(), throttle: createThrottle({ log: () => {} }), peerIp: '127.0.0.1',
        secure: false, polls: createPollLimiter(), log: () => {},
      })
    const add = '/api/devices/short-signin/add'
    expect((await api('login', add, { ip: SHARED }))!.status).toBe(403)
    expect((await api('machine', add, { ip: SHARED, label: 'Tablet' }))!.status).toBe(403)
    expect((await api('full', add, { ip: SHARED }, 'text/plain'))!.status).toBe(415)
    expect((await api('full', add, { ip: 'x' }))!.status).toBe(400)
    expect((await api('full', add, { ip: SHARED, label: 'Tablet' }))!.status).toBe(200)
    expect((await api('full', '/api/devices/short-signin/nope', {}))!.status).toBe(404)
    expect(await loadShortSignIn(dir)).toEqual({ state: 'ok', devices: [{ ip: SHARED, label: 'Tablet' }] })
    await list('{')
    expect(await authStatus({ seeyouraiHome: home })).toContain('damaged')
  })
})

describe('edits at the same time', () => {
  const ips = (n: number) => Array.from({ length: n }, (_, i) => `192.0.2.${100 + i}`)
  const now = async () => {
    const l = await loadShortSignIn(dir)
    return l.state === 'ok' ? l.devices.map(d => d.ip).sort() : l.state
  }

  test('no add is lost to another add, or to a remove', async () => {
    for (let round = 0; round < 10; round++) {
      await saveShortSignIn(dir, [{ ip: SHARED, label: '' }])
      const out = await Promise.all([...ips(8).map(ip => addShortSignIn(dir, ip, '')), removeShortSignIn(dir, SHARED)])
      expect(out.every(x => x === null)).toBe(true)
      expect(await now()).toEqual(ips(8).sort())
    }
  })

  test('nor to an edit by another process', async () => {
    await saveShortSignIn(dir, [])
    const mod = join(import.meta.dir, '../src/lib/access/short-signin.ts')
    const run = (ip: string) => Bun.spawn(
      [process.execPath, '-e', `import { addShortSignIn } from ${JSON.stringify(mod)}; const e = await addShortSignIn(${JSON.stringify(dir)}, ${JSON.stringify(ip)}, ''); if (e) { console.error(e); process.exit(1) }`],
      { stdout: 'ignore', stderr: 'inherit' },
    ).exited
    expect(await Promise.all(ips(6).map(run))).toEqual([0, 0, 0, 0, 0, 0])
    expect(await now()).toEqual(ips(6).sort())
  }, 30_000)

  test('a lock left by a process that died does not block the list; a fresh one does, and says so', async () => {
    await saveShortSignIn(dir, [])
    const lock = `${shortSignInPath(dir)}.lock`
    await writeFile(lock, 'dead')
    const old = new Date(Date.now() - 60_000)
    await utimes(lock, old, old)
    expect(await addShortSignIn(dir, SHARED, '')).toBeNull()
    await writeFile(lock, 'alive')
    expect(await addShortSignIn(dir, OTHER, '')).toContain('try again')
    expect(await readFile(lock, 'utf8')).toBe('alive')
    expect(await now()).toEqual([SHARED])
  }, 15_000)

  test('a failed edit lets go, and leaves nothing behind', async () => {
    await saveShortSignIn(dir, [])
    expect(await addShortSignIn(dir, 'nonsense', '')).toBe('not an IPv4 address')
    expect(await addShortSignIn(dir, SHARED, '')).toBeNull()
    expect(await readdir(dir)).toEqual(['short-signin.json'])
  })
})
