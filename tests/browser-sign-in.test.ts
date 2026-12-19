// Sign-in mode, the signed-in list, sign out, Forget everything, and keeping the profile through a crash.
// No real browser and no port: the manager gets a fake spawn, a fake gate and fake CDP operations.

import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { browserProfileDir, createAgentBrowserManager, reserveProfile, type BrowserMode, type SpawnedBrowser } from '../src/lib/browser/agent-browser.ts'
import { OWNER_USING_BROWSER } from '../src/lib/browser/controls.ts'
import type { ProfileOps } from '../src/lib/browser/profile-cdp.ts'
import { cdpCaller, signOutSite } from '../src/lib/browser/profile-cdp.ts'
import type { CdpTransport } from '../src/lib/browser/cdp-screencast.ts'
import { visitedHost } from '../src/lib/browser/cdp-gate.ts'
import { createBrowserHub, NOTES_OFF_SIGNING_IN, type BrowserViewer } from '../src/commands/browser-ws.ts'
import { browserRoutes } from '../src/commands/browser-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import type { ScreencastSession } from '../src/lib/browser/cdp-screencast.ts'
import {
  BEFORE_SIGN_IN, restoreProfileBefore, sitesToClear, checkSiteName, cookieDomainsOnDisk, cookieOnSite, FINISH_SIGN_IN_FIRST, loadSessionCookies, loadSites, originsForSite, ProfileInUseError,
  recordSignIn, saveSites, scrubForSignIn, SESSION_COOKIES_FILE, sessionCookiesToKeep, SIGN_IN_SCRUB, siteOf, siteState, signedInMessage,
  touchSite, type BrowserCookie,
} from '../src/lib/browser/signed-in.ts'

const temps: string[] = []
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seeyourai-signin-test-'))
  temps.push(dir)
  return dir
}
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
})

const cookie = (domain: string, name: string, session = false): BrowserCookie => ({ name, value: `v-${name}`, domain, path: '/', session, secure: true, httpOnly: true })

describe('sites', () => {
  test('siteOf gives the registrable domain, and only for http and https', () => {
    expect(siteOf('https://accounts.example.com/signin?next=/x')).toBe('example.com')
    expect(siteOf('https://www.example.co.uk/')).toBe('example.co.uk')
    expect(siteOf('http://example.org')).toBe('example.org')
    expect(siteOf('http://127.0.0.1:8080/')).toBe('127.0.0.1')
    expect(siteOf('http://localhost:3000/')).toBe('localhost')
    expect(siteOf('file:///etc/passwd')).toBeNull()
    expect(siteOf('javascript:alert(1)')).toBeNull()
    expect(siteOf('not a url')).toBeNull()
  })

  test('checkSiteName takes a bare site only', () => {
    expect(checkSiteName('example.com')).toBe('example.com')
    expect(checkSiteName(' Example.COM ')).toBe('example.com')
    expect(checkSiteName('accounts.example.com')).toBeNull()
    expect(checkSiteName('example.com/path')).toBeNull()
    expect(checkSiteName('../x')).toBeNull()
    expect(checkSiteName(7)).toBeNull()
  })

  test('cookies belong to a site by domain, never by a lookalike', () => {
    expect(cookieOnSite('.example.com', 'example.com')).toBe(true)
    expect(cookieOnSite('accounts.example.com', 'example.com')).toBe(true)
    expect(cookieOnSite('notexample.com', 'example.com')).toBe(false)
    expect(cookieOnSite('example.com.evil.test', 'example.com')).toBe(false)
  })

  test('the wording never states a sign-in as a fact', () => {
    expect(siteState(3, 'live')).toBe('3 cookies kept: likely still signed in')
    expect(siteState(1, 'disk')).toBe('1 cookie kept: likely still signed in')
    expect(siteState(0, 'disk')).toMatch(/^No cookies left/)
    expect(siteState(null, 'unknown')).toBe('Not checked just now')
    for (const s of [siteState(3, 'live'), siteState(0, 'live'), siteState(null, 'unknown')]) expect(s).not.toMatch(/^Signed in/)
  })

  test('the last-opened time moves at most once a minute, and only for a listed site', () => {
    const t0 = new Date('2026-01-02T03:04:05Z')
    const sites = recordSignIn([], 'example.com', t0)
    expect(touchSite(sites, 'other.test', t0)).toBeNull()
    const once = touchSite(sites, 'mail.example.com', t0)!
    expect(once[0]!.lastUsedAt).toBe(t0.toISOString())
    expect(touchSite(once, 'example.com', new Date(t0.getTime() + 30_000))).toBeNull()
    expect(touchSite(once, 'example.com', new Date(t0.getTime() + 61_000))).not.toBeNull()
  })

  test('only session cookies of signed-in sites are kept for a restart', () => {
    const sites = recordSignIn([], 'example.com', new Date())
    const kept = sessionCookiesToKeep([cookie('.example.com', 'sid', true), cookie('.example.com', 'remember'), cookie('.other.test', 'x', true)], sites)
    expect(kept.map(c => c.name)).toEqual(['sid'])
  })

  test('storage is cleared for the site, www and every host its cookies name', () => {
    expect(originsForSite('example.com', ['.example.com', 'accounts.example.com', '.other.test'])).toEqual([
      'https://example.com', 'http://example.com', 'https://www.example.com', 'http://www.example.com', 'https://accounts.example.com', 'http://accounts.example.com',
    ])
  })

  test('the agent is told the site, and no address', () => {
    const msg = signedInMessage('example.com')
    expect(msg).toContain('example.com')
    expect(msg).not.toMatch(/https?:/)
  })

  test('the gate reports the host of an address the agent opens', () => {
    expect(visitedHost('https://mail.example.com/inbox?x=1')).toBe('mail.example.com')
    expect(visitedHost('chrome://settings')).toBeNull()
    expect(visitedHost(undefined)).toBeNull()
  })
})

describe('the profile on disk', () => {
  test('sign-in scrub removes code caches, service workers and extensions, and keeps cookies and storage', () => {
    const p = makeTemp()
    for (const rel of SIGN_IN_SCRUB) mkdirSync(join(p, rel), { recursive: true })
    writeFileSync(join(p, 'Default/Service Worker/x'), 'planted')
    mkdirSync(join(p, 'Default/Local Storage'), { recursive: true })
    writeFileSync(join(p, 'Default/Cookies'), 'db')
    const gone = scrubForSignIn(p)
    expect(gone.length).toBe(SIGN_IN_SCRUB.length)
    for (const rel of SIGN_IN_SCRUB) expect(existsSync(join(p, rel))).toBe(false)
    expect(existsSync(join(p, 'Default/Cookies'))).toBe(true)
    expect(existsSync(join(p, 'Default/Local Storage'))).toBe(true)
  })

  test("cookie domains are read from Chrome's database without the values", () => {
    const p = makeTemp()
    mkdirSync(join(p, 'Default'), { recursive: true })
    const db = new Database(join(p, 'Default', 'Cookies'))
    db.run('CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB)')
    db.run("INSERT INTO cookies VALUES ('.example.com', 'sid', 'secret', x'00'), ('other.test', 'a', 'b', x'00')")
    db.close()
    expect(cookieDomainsOnDisk(p)).toEqual(['.example.com', 'other.test'])
    expect(cookieDomainsOnDisk(join(p, 'missing'))).toEqual([])
    writeFileSync(join(p, 'Default', 'Cookies'), 'not a database')
    expect(cookieDomainsOnDisk(p)).toBeNull()
  })
})

describe('reserveProfile after a crash', () => {
  const root = () => join(makeTemp(), 'data', 'helperbot', 'browser')

  test('takes the real profile back when the browser that held it is gone', () => {
    const r = root()
    const first = reserveProfile(r)
    first.setPid(4242)
    mkdirSync(first.profileDir, { recursive: true })
    symlinkSync('demo-host-4242', join(first.profileDir, 'SingletonLock'))
    const logs: string[] = []
    const again = reserveProfile(r, { isAlive: () => false, hostname: () => 'demo-host', log: l => logs.push(l) })
    expect(again.profileDir).toBe(join(r, 'profile'))
    expect(existsSync(join(first.profileDir, 'SingletonLock'))).toBe(false)
    expect(logs.join('\n')).toContain('taking the profile back')
    again.release()
    expect(existsSync(join(r, 'active'))).toBe(false)
  })

  test('refuses, saying so, while the noted browser is still running', () => {
    const r = root()
    reserveProfile(r).setPid(4242)
    expect(() => reserveProfile(r, { isAlive: pid => pid === 4242 })).toThrow(ProfileInUseError)
    expect(() => reserveProfile(r, { isAlive: pid => pid === 4242 })).toThrow(/still held by an earlier browser \(process 4242\)/)
  })

  test("refuses while Chrome's own lock names a live process, or another computer", () => {
    const r = root()
    const first = reserveProfile(r)
    mkdirSync(first.profileDir, { recursive: true })
    symlinkSync('demo-host-777', join(first.profileDir, 'SingletonLock'))
    expect(() => reserveProfile(r, { isAlive: pid => pid === 777, hostname: () => 'demo-host' })).toThrow(/process 777/)
    expect(() => reserveProfile(r, { isAlive: () => false, hostname: () => 'demo-mac' })).toThrow(ProfileInUseError)
  })

  test('a reservation left with no browser noted (a crash before it started) is taken back', () => {
    const r = root()
    reserveProfile(r)
    writeFileSync(join(r, 'active', 'owner'), '31337')
    expect(reserveProfile(r, { isAlive: () => false }).profileDir).toBe(join(r, 'profile'))
  })

  test('another daemon still starting its browser keeps the reservation', () => {
    const r = root()
    reserveProfile(r)
    writeFileSync(join(r, 'active', 'owner'), '31337')
    expect(() => reserveProfile(r, { isAlive: pid => pid === 31337 })).toThrow(ProfileInUseError)
  })
})

/** A manager with no real browser, gate or socket. */
function declareBot(home: string, extra = '') {
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(home, 'bot-repos', 'helperbot'), { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${join(home, 'bot-repos', 'helperbot')}\nBOT_CMD=echo\n${extra}`)
}

interface HubHooks {
  onStart?: (bot: string, ws: string) => void
  onStop?: (bot: string) => void
  onSignInEnd?: (bot: string, site: string, how: string) => void
}

function harness(o: { cookies?: BrowserCookie[]; restricted?: boolean; isAlive?: (pid: number) => boolean; hooks?: HubHooks } = {}) {
  const home = makeTemp()
  declareBot(home, o.restricted ? 'PROVISIONED_PROFILE=locked\n' : '')
  let clock = 1_000_000
  const spawned: { mode: BrowserMode; profileDir: string; killed: boolean; pid: number }[] = []
  const calls: string[] = []
  let jar: BrowserCookie[] = [...(o.cookies ?? [])]
  let opened: string[] = []
  const ends: string[] = []
  const logs: string[] = []
  const gates: { closed: boolean; dropped: number }[] = []
  const ops: ProfileOps = {
    readCookies: async () => { calls.push('read'); return jar },
    putCookies: async (_ws, cs) => { calls.push(`put ${cs.map(c => c.name).join(',')}`); jar = [...jar.filter(j => !cs.some(c => c.name === j.name)), ...cs] },
    openPage: async (_ws, url) => { calls.push(`open ${url}`) },
    openedUrls: async () => opened,
    signOut: async (_ws, site) => {
      const mine = jar.filter(c => cookieOnSite(c.domain, site))
      jar = jar.filter(c => !cookieOnSite(c.domain, site))
      calls.push(`signout ${site}`)
      return { removed: mine.length, left: 0, origins: 4 }
    },
  }
  const mgr = createAgentBrowserManager({
    seeyouraiHome: home,
    now: () => clock,
    log: l => logs.push(l),
    isAlive: o.isAlive ?? (() => false),
    spawn: async ({ profileDir, mode }) => {
      let resolveExit!: (c: number) => void
      const rec = { mode, profileDir, killed: false, pid: 5000 + spawned.length }
      spawned.push(rec)
      const b: SpawnedBrowser = {
        wsEndpoint: `ws://127.0.0.1:1/devtools/browser/internal-${spawned.length}`,
        pid: rec.pid,
        exited: new Promise<number>(r => { resolveExit = r }),
        kill: () => { rec.killed = true; resolveExit(0) },
      }
      return b
    },
    openGate: () => {
      const g = { closed: false, dropped: 0 }
      gates.push(g)
      return { url: `ws://127.0.0.1:2/devtools/browser/gate-${gates.length}`, close: () => { g.closed = true }, dropAgents: () => { g.dropped++ } }
    },
    profileOps: ops,
    cookieDomainsOnDisk: () => jar.filter(c => !c.session).map(c => c.domain),
    onSignInEnd: (bot, site, how) => { ends.push(`${site} ${how}`); o.hooks?.onSignInEnd?.(bot, site, how) },
    onStart: (bot, ws) => o.hooks?.onStart?.(bot, ws),
    onStop: bot => o.hooks?.onStop?.(bot),
    scheduleStopGrace: () => () => {},
  })
  return { home, mgr, spawned, calls, ends, logs, gates, root: browserProfileDir(home, 'helperbot'), tick: (ms: number) => { clock += ms }, jar: () => jar, setOpened: (u: string[]) => { opened = u }, setJar: (j: BrowserCookie[]) => { jar = j } }
}

describe('sign-in mode', () => {
  test("closes the agent's browser, scrubs, and opens the address in a browser with no gate; the agent is refused throughout", async () => {
    const h = harness()
    await h.mgr.ensure('helperbot')
    expect(h.spawned[0]!.mode).toBe('agent')
    mkdirSync(join(h.root, 'profile', 'Default', 'Service Worker'), { recursive: true })

    const begun = await h.mgr.beginSignIn('helperbot', 'https://accounts.example.com/signin?continue=x')
    expect(begun).toEqual({ ok: true, site: 'example.com' })
    expect(h.spawned[0]!.killed).toBe(true)
    expect(h.gates[0]!.closed).toBe(true)
    expect(h.spawned[1]!.mode).toBe('sign-in')
    expect(h.gates).toHaveLength(1) // no gate for the sign-in browser
    expect(existsSync(join(h.root, 'profile', 'Default', 'Service Worker'))).toBe(false)
    expect(h.calls).toContain('open https://accounts.example.com/signin?continue=x')
    expect(h.mgr.signingIn('helperbot')?.site).toBe('example.com')
    expect(h.mgr.isOwnerControlled('helperbot')).toBe(true)
    await expect(h.mgr.ensure('helperbot')).rejects.toThrow(OWNER_USING_BROWSER)
    // The hub letting go of the window does not let the agent back in.
    h.mgr.setOwnerControlled('helperbot', false)
    await expect(h.mgr.ensure('helperbot')).rejects.toThrow(OWNER_USING_BROWSER)
    // No address with its query string in any log line.
    expect(h.logs.join('\n')).not.toContain('continue=x')
    expect(h.logs.join('\n')).not.toContain('accounts.example.com')
    await h.mgr.stopAll()
  })

  test('refuses other schemes, and a second sign-in at once', async () => {
    const h = harness()
    expect(await h.mgr.beginSignIn('helperbot', 'file:///etc/hosts')).toMatchObject({ ok: false })
    expect(await h.mgr.beginSignIn('helperbot', 'https://example.com/')).toMatchObject({ ok: true })
    expect(await h.mgr.beginSignIn('helperbot', 'https://other.test/')).toMatchObject({ ok: false, error: expect.stringContaining('Already signing in to example.com') })
    await h.mgr.stopAll()
  })

  test('Done records the site, keeps its session cookies, closes the sign-in pages, and the agent gets a fresh browser', async () => {
    const h = harness()
    await h.mgr.beginSignIn('helperbot', 'https://example.com/login')
    h.setJar([cookie('.example.com', 'sid', true), cookie('.example.com', 'remember'), cookie('.other.test', 'track', true)])
    expect(await h.mgr.endSignIn('helperbot', 'done')).toEqual({ site: 'example.com' })
    expect(h.ends).toEqual(['example.com done'])
    expect(h.spawned[0]!.killed).toBe(true)
    expect(loadSites(h.root).map(s => s.site)).toEqual(['example.com'])
    expect(loadSessionCookies(h.root).map(c => c.name)).toEqual(['sid'])
    expect(statSync(join(h.root, SESSION_COOKIES_FILE)).mode & 0o777).toBe(0o600)
    expect(h.mgr.siteNames('helperbot')).toEqual(['example.com'])

    // A browser restart drops session cookies; the next start puts them back.
    h.setJar([cookie('.example.com', 'remember')])
    const again = await h.mgr.ensure('helperbot')
    expect(again.wsEndpoint).toContain('gate-')
    expect(h.calls).toContain('put sid')
    expect(h.jar().map(c => c.name).sort()).toEqual(['remember', 'sid'])
    await h.mgr.stopAll()
  })

  test.each(['cancel', 'stopped', 'daemon crash'] as const)('a sign-in that ends by %s leaves nothing: the profile and its session cookies are as they were', async how => {
    const h = harness()
    saveSites(h.root, recordSignIn([], 'example.com', new Date()))
    const cookies = join(h.root, 'profile', 'Default', 'Cookies')
    mkdirSync(join(h.root, 'profile', 'Default'), { recursive: true })
    writeFileSync(cookies, 'before')
    await h.mgr.beginSignIn('helperbot', 'https://example.com/login')
    writeFileSync(cookies, 'signed in')
    h.setJar([cookie('.example.com', 'sid', true)])
    if (how === 'cancel') await h.mgr.endSignIn('helperbot', 'cancel')
    else if (how === 'stopped') await h.mgr.stop('helperbot')
    if (how === 'daemon crash') {
      // Another daemon finds the reservation, with its browser gone.
      const next = createAgentBrowserManager({
        seeyouraiHome: h.home, log: () => {}, isAlive: () => false,
        spawn: async () => ({ wsEndpoint: 'ws://127.0.0.1:1/x', pid: 9, exited: new Promise<number>(() => {}), kill: () => {} }),
        openGate: () => ({ url: 'ws://127.0.0.1:2/x', close: () => {}, dropAgents: () => {} }),
        profileOps: { readCookies: async () => [], putCookies: async () => {}, openPage: async () => {}, openedUrls: async () => [], signOut: async () => ({ removed: 0, left: 0, origins: 0 }) },
      })
      await next.ensure('helperbot')
    } else await h.mgr.ensure('helperbot')
    expect(readFileSync(cookies, 'utf8')).toBe('before')
    expect(loadSessionCookies(h.root)).toEqual([])
    expect(existsSync(join(h.root, BEFORE_SIGN_IN))).toBe(false)
  })

  test('Done keeps the profile with the sign-in, and drops the copy from before', async () => {
    const h = harness()
    await h.mgr.beginSignIn('helperbot', 'https://example.com/login')
    mkdirSync(join(h.root, 'profile', 'Default'), { recursive: true })
    writeFileSync(join(h.root, 'profile', 'Default', 'Cookies'), 'signed in')
    await h.mgr.endSignIn('helperbot', 'done')
    expect(existsSync(join(h.root, BEFORE_SIGN_IN))).toBe(false)
    await h.mgr.ensure('helperbot')
    expect(readFileSync(join(h.root, 'profile', 'Default', 'Cookies'), 'utf8')).toBe('signed in')
    await h.mgr.stopAll()
  })

  test('Done lists the other sites a sign-in went through, and sign out clears them and the addresses it opened', async () => {
    const h = harness({ cookies: [cookie('.old.test', 'was-there')] })
    await h.mgr.beginSignIn('helperbot', 'https://example.com/login')
    h.setJar([cookie('.old.test', 'was-there'), cookie('.example.com', 'sid'), cookie('login.provider.test', 'sso')])
    h.setOpened(['https://example.com/login?code=x', 'https://app.example.com:8443/in', 'about:blank'])
    await h.mgr.endSignIn('helperbot', 'done')
    expect(loadSites(h.root)[0]).toMatchObject({ site: 'example.com', also: ['provider.test'], origins: ['https://app.example.com:8443', 'https://example.com'] })
    expect(readFileSync(join(h.root, 'sites.json'), 'utf8')).not.toContain('code=x')
    const r = await h.mgr.signOut('helperbot', 'example.com')
    expect(r.left).toBe(0)
    expect(h.jar().map(c => c.name)).toEqual(['was-there'])
    expect(loadSites(h.root)).toEqual([])
  })

  test('sign out leaves a provider another row went through', () => {
    const at = new Date()
    const two = recordSignIn(recordSignIn([], 'example.com', at, { also: ['provider.test', 'tracker.test'] }), 'other.test', at, { also: ['provider.test'] })
    expect(sitesToClear(two, 'example.com')).toEqual(['example.com', 'tracker.test'])
  })

  test('while Done is still closing the page, the browser stays private to the owner', async () => {
    const h = harness()
    await h.mgr.beginSignIn('helperbot', 'https://example.com/login')
    const done = h.mgr.endSignIn('helperbot', 'done')
    expect(await h.mgr.endSignIn('helperbot', 'cancel')).toBeNull() // a second press does nothing
    let turns = 0
    for (; turns < 200 && h.mgr.get('helperbot'); turns++) {
      expect(h.mgr.isPrivate('helperbot')).toBe(true)
      await Promise.resolve()
    }
    expect(turns).toBeGreaterThan(0)
    await done
    expect(h.mgr.isPrivate('helperbot')).toBe(false)
    await h.mgr.stopAll()
  })

  test('Done that cannot be saved says so, stays open, and can be tried again or cancelled', async () => {
    const h = harness()
    await h.mgr.beginSignIn('helperbot', 'https://example.com/login')
    const list = join(h.root, 'sites.json')
    mkdirSync(join(list, 'in-the-way'), { recursive: true }) // a folder there: the write fails
    await expect(h.mgr.endSignIn('helperbot', 'done')).rejects.toThrow('could not be saved')
    expect(h.mgr.signingIn('helperbot')?.site).toBe('example.com')
    expect(existsSync(join(h.root, BEFORE_SIGN_IN))).toBe(true) // still undoable
    rmSync(list, { recursive: true })
    expect(await h.mgr.endSignIn('helperbot', 'done')).toEqual({ site: 'example.com' })
    expect(h.mgr.siteNames('helperbot')).toEqual(['example.com'])
    await h.mgr.stopAll()
  })

  test('other sites that could not be checked are said to be unknown, not none', () => {
    const at = new Date()
    const root = makeTemp()
    saveSites(root, recordSignIn([], 'example.com', at, { alsoUnknown: true }))
    expect(loadSites(root)[0]).toMatchObject({ alsoUnknown: true })
  })

  test('half a removed copy is never put back over the profile', () => {
    const root = makeTemp()
    mkdirSync(join(root, 'profile'), { recursive: true })
    writeFileSync(join(root, 'profile', 'Cookies'), 'good')
    mkdirSync(join(root, `${BEFORE_SIGN_IN}.part`)) // what a crash in the middle of Done leaves
    expect(restoreProfileBefore(root)).toBe(false)
    expect(readFileSync(join(root, 'profile', 'Cookies'), 'utf8')).toBe('good')
  })

  test('a process number reused after a restart does not hold the profile; the same process does', () => {
    const root = makeTemp()
    let started = 1000
    const deps = { isAlive: () => true, startedAt: () => started }
    reserveProfile(root, deps).setPid(4321)
    expect(() => reserveProfile(root, deps)).toThrow(ProfileInUseError)
    started = 9000
    expect(() => reserveProfile(root, deps)).not.toThrow()
  })

  test('Cancel records nothing', async () => {
    const h = harness()
    await h.mgr.beginSignIn('helperbot', 'https://example.com/login')
    await h.mgr.endSignIn('helperbot', 'cancel')
    expect(loadSites(h.root)).toEqual([])
    expect(h.ends).toEqual(['example.com cancel'])
    await h.mgr.ensure('helperbot')
    await h.mgr.stopAll()
  })

  test('ends by itself after five minutes with no input, and input keeps it going', async () => {
    const h = harness()
    await h.mgr.beginSignIn('helperbot', 'https://example.com/login')
    h.tick(4 * 60_000)
    h.mgr.touchSignIn('helperbot')
    h.tick(4 * 60_000)
    await h.mgr.sweepIdle()
    expect(h.mgr.signingIn('helperbot')).not.toBeNull()
    h.tick(60_000 + 1)
    await h.mgr.sweepIdle()
    expect(h.mgr.signingIn('helperbot')).toBeNull()
    expect(h.ends).toEqual(['example.com idle'])
    expect(h.mgr.get('helperbot')).toBeNull()
    expect(loadSites(h.root)).toEqual([])
    await h.mgr.ensure('helperbot')
    await h.mgr.stopAll()
  })

  test('the owner stopping the sign-in browser ends sign-in, so the agent is not locked out', async () => {
    const h = harness()
    await h.mgr.beginSignIn('helperbot', 'https://example.com/login')
    await h.mgr.stop('helperbot')
    expect(h.mgr.signingIn('helperbot')).toBeNull()
    expect(h.ends).toEqual(['example.com stopped'])
    await h.mgr.ensure('helperbot')
    await h.mgr.stopAll()
  })

  test('a profile still held by a running earlier browser is said, not replaced with an empty one', async () => {
    const h = harness({ isAlive: pid => pid === 999 })
    mkdirSync(join(h.root, 'active'), { recursive: true })
    writeFileSync(join(h.root, 'active', 'pid'), '999')
    await expect(h.mgr.ensure('helperbot')).rejects.toThrow(/still held by an earlier browser \(process 999\)/)
    expect(h.spawned).toHaveLength(0)
    expect((await h.mgr.sites('helperbot')).problem).toMatch(/process 999/)
    const r = await h.mgr.beginSignIn('helperbot', 'https://example.com/')
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('process 999') })
    expect(h.mgr.signingIn('helperbot')).toBeNull()
  })
})

describe('signed-in list, sign out, forget', () => {
  test('the list counts cookies per site (live, or from disk when stopped) and never carries a value', async () => {
    const h = harness({ cookies: [cookie('.example.com', 'remember'), cookie('accounts.example.com', 'id')] })
    saveSites(h.root, recordSignIn([], 'example.com', new Date('2026-01-02T00:00:00Z')))
    const stopped = await h.mgr.sites('helperbot')
    expect(stopped.sites).toEqual([expect.objectContaining({ site: 'example.com', cookies: 2, checked: 'disk', state: '2 cookies kept: likely still signed in' })])
    await h.mgr.ensure('helperbot')
    const live = await h.mgr.sites('helperbot')
    expect(live.sites[0]).toMatchObject({ cookies: 2, checked: 'live' })
    expect(JSON.stringify(live)).not.toContain('v-remember')
    await h.mgr.stopAll()
  })

  test('sign out runs on a browser only the daemon is on, removes the site, and reports what is left', async () => {
    const h = harness({ cookies: [cookie('.example.com', 'remember'), cookie('.other.test', 'keep')] })
    saveSites(h.root, recordSignIn(recordSignIn([], 'example.com', new Date()), 'other.test', new Date()))
    await h.mgr.ensure('helperbot')
    const r = await h.mgr.signOut('helperbot', 'example.com')
    expect(r).toEqual({ site: 'example.com', removed: 1, left: 0 })
    expect(h.spawned.map(s => s.mode)).toEqual(['agent', 'private'])
    expect(h.spawned.every(s => s.killed)).toBe(true)
    expect(h.gates).toHaveLength(1)
    expect(loadSites(h.root).map(s => s.site)).toEqual(['other.test'])
    expect(h.jar().map(c => c.name)).toEqual(['keep'])
    await h.mgr.ensure('helperbot')
    await h.mgr.stopAll()
  })

  test('sign out and forget wait for sign-in mode to end', async () => {
    const h = harness()
    await h.mgr.beginSignIn('helperbot', 'https://example.com/')
    await expect(h.mgr.signOut('helperbot', 'example.com')).rejects.toThrow(FINISH_SIGN_IN_FIRST)
    expect(await h.mgr.forgetEverything('helperbot')).toEqual({ ok: false, error: FINISH_SIGN_IN_FIRST })
    await h.mgr.stopAll()
  })

  test('Forget everything removes the profile and its lists, checked after', async () => {
    const h = harness()
    await h.mgr.beginSignIn('helperbot', 'https://example.com/')
    h.setJar([cookie('.example.com', 'sid', true)])
    await h.mgr.endSignIn('helperbot', 'done')
    await h.mgr.ensure('helperbot')
    mkdirSync(join(h.root, 'profile', 'Default'), { recursive: true })
    expect(await h.mgr.forgetEverything('helperbot')).toEqual({ ok: true })
    expect(existsSync(h.root)).toBe(false)
    expect(h.mgr.siteNames('helperbot')).toEqual([])
    expect(h.mgr.get('helperbot')).toBeNull()
  })

  test('Forget everything refuses while an earlier browser still holds the profile', async () => {
    const h = harness({ isAlive: pid => pid === 999 })
    mkdirSync(join(h.root, 'active'), { recursive: true })
    writeFileSync(join(h.root, 'active', 'pid'), '999')
    const r = await h.mgr.forgetEverything('helperbot')
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('process 999') })
    expect(existsSync(h.root)).toBe(true)
  })

  test('the minute sweep keeps session cookies of a browser in use on disk', async () => {
    const h = harness()
    saveSites(h.root, recordSignIn([], 'example.com', new Date()))
    await h.mgr.ensure('helperbot')
    h.setJar([cookie('.example.com', 'sid', true)])
    await h.mgr.sweepIdle()
    expect(loadSessionCookies(h.root).map(c => c.name)).toEqual(['sid'])
    expect(readFileSync(join(h.root, SESSION_COOKIES_FILE), 'utf8')).toContain('v-sid')
    await h.mgr.stopAll()
  })
})

describe('signOutSite over CDP', () => {
  // As Chrome answers: page data is cleared on a page's session only; on the browser's own it says "Internal error".
  function fakeChrome(refuse = false) {
    let jar: BrowserCookie[] = [cookie('.example.com', 'a'), cookie('accounts.example.com', 'b'), cookie('.other.test', 'c')]
    const sent: { method: string; params: Record<string, unknown>; sessionId?: string }[] = []
    let onMsg: (d: string) => void = () => {}
    const t: CdpTransport = {
      send: raw => {
        const m = JSON.parse(raw) as { id: number; method: string; params: Record<string, unknown>; sessionId?: string }
        sent.push(m)
        let result: unknown = {}
        if (m.method === 'Storage.getCookies') result = { cookies: jar }
        if (m.method === 'Target.getTargets') result = { targetInfos: [{ targetId: 'T1', type: 'page', title: '', url: 'about:blank' }] }
        if (m.method === 'Target.attachToTarget') result = { sessionId: 'S1' }
        if (m.method === 'Network.deleteCookies') jar = jar.filter(c => !(c.name === m.params.name && c.domain === m.params.domain))
        const error = m.method === 'Storage.clearDataForOrigin' && (refuse || m.sessionId !== 'S1') ? { message: 'Internal error' } : undefined
        queueMicrotask(() => onMsg(JSON.stringify(error ? { id: m.id, error } : { id: m.id, result })))
      },
      onMessage: cb => { onMsg = cb },
      onClose: () => {},
      close: () => {},
    }
    return { t, sent, jar: () => jar }
  }

  test("deletes each of the site's cookies on a page session, clears its storage and the addresses it opened, and reads again", async () => {
    const { t, sent, jar } = fakeChrome()
    const r = await signOutSite(cdpCaller(t), 'example.com', ['https://app.example.com:8443', 'https://other.test'])
    expect(r).toEqual({ removed: 2, left: 0, origins: 7 })
    expect(jar().map(c => c.name)).toEqual(['c'])
    expect(sent.filter(m => m.method === 'Network.deleteCookies').every(m => m.sessionId === 'S1')).toBe(true)
    expect(sent.filter(m => m.method === 'Storage.clearDataForOrigin').map(m => m.params.origin)).toContain('https://accounts.example.com')
  })

  test('page data that could not be cleared is an error the owner sees, never a quiet success', async () => {
    const { t } = fakeChrome(true)
    await expect(signOutSite(cdpCaller(t), 'example.com')).rejects.toThrow('page data could not be cleared')
  })
})

/** The live view hub on the fake manager, with a fake screencast. */
function hubHarness(o: { restricted?: boolean; admitted?: () => boolean } = {}) {
  const hooks: HubHooks = {}
  const h = harness({ ...o, hooks })
  const told: string[] = []
  const errors: string[] = []
  const navigations: string[] = []
  const session: ScreencastSession = {
    meta: () => ({ url: 'https://accounts.example.com/signin?token=abc', title: 'Sign in' }),
    resize: async () => {},
    navigate: async url => { navigations.push(url); return { ok: true, url } },
    back: async () => ({ ok: true }), forward: async () => ({ ok: true }), reload: async () => ({ ok: true }),
    mouse: async () => ({ ok: true }), key: async () => ({ ok: true }), insertText: async () => ({ ok: true }),
    editableFocused: async () => false,
    evaluate: async () => ({ url: 'https://accounts.example.com/x', tag: 'input' }),
    close: () => {},
  }
  let hub!: ReturnType<typeof createBrowserHub>
  hub = createBrowserHub({
    manager: h.mgr,
    now: () => 0,
    schedule: () => ({}),
    cancelSchedule: () => {},
    startScreencast: async so => { so.onMeta(session.meta()); return session },
    canSignIn: async () => (o.restricted ? 'locked down' : null),
    signedIn: async (_bot, site, thread) => { told.push(`${thread}: ${site}`) },
    notes: { pins: async () => [], add: async () => ({ ok: false, error: 'should not be asked' }), drop: async () => {} },
    log: () => {},
  })
  hooks.onStart = (bot, ws) => hub.onBrowserStart(bot, ws)
  hooks.onStop = bot => hub.onBrowserStop(bot)
  hooks.onSignInEnd = (bot, site, how) => hub.onSignInEnd(bot, site, how)
  const viewer = () => {
    const sent: string[] = []
    const v: BrowserViewer = { data: { kind: 'browser', bot: 'helperbot', who: 'session', ip: '127.0.0.1', admitted: async () => (o.admitted ? o.admitted() : true) }, send: x => sent.push(x) }
    return { v, sent }
  }
  const msgs = (sent: string[]) => sent.map(x => JSON.parse(x) as Record<string, unknown>)
  return { ...h, hub, told, errors, navigations, viewer, msgs }
}

describe('sign-in over the live view socket', () => {
  test('the window that asks gets the page; every window sees which site; the agent status shows no address', async () => {
    const h = hubHarness()
    const { v, sent } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'signin', url: 'https://accounts.example.com/signin' }))
    expect(h.mgr.signingIn('helperbot')?.site).toBe('example.com')
    const states = h.msgs(sent).filter(m => m.t === 'state')
    expect(states.at(-1)).toMatchObject({ controlling: true, signingIn: 'example.com' })
    const agentView = h.hub.status('helperbot', { forAgent: true })
    expect(agentView.url).toBe('')
    expect(agentView.title).toBe('')
    expect(agentView.ownerControlled).toBe(true)
    await h.mgr.stopAll()
  })

  test('notes are refused while signing in (a note would tell the agent about the page)', async () => {
    const h = hubHarness()
    const { v, sent } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'signin', url: 'https://example.com/login' }))
    await h.hub.message(v, JSON.stringify({ t: 'note', x: 1, y: 1, displayWidth: 10, displayHeight: 10, text: 'hi', thread: 'main' }))
    expect(h.msgs(sent).filter(m => m.t === 'error').map(m => m.error)).toContain(NOTES_OFF_SIGNING_IN)
    await h.mgr.stopAll()
  })

  test('Done tells the agent the site in the open thread, and nothing more; Cancel tells it nothing', async () => {
    const h = hubHarness()
    const { v, sent } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'signin', url: 'https://example.com/login?x=1' }))
    await h.hub.message(v, JSON.stringify({ t: 'signin-done', thread: 'main' }))
    expect(h.told).toEqual(['main: example.com'])
    expect(h.mgr.signingIn('helperbot')).toBeNull()
    expect(h.mgr.get('helperbot')).toBeNull()
    expect(h.mgr.siteNames('helperbot')).toEqual(['example.com'])
    expect(h.msgs(sent).at(-1)).toMatchObject({ t: 'state', running: false })

    await h.hub.message(v, JSON.stringify({ t: 'signin', url: 'https://other.test/' }))
    await h.hub.message(v, JSON.stringify({ t: 'signin-cancel' }))
    expect(h.told).toEqual(['main: example.com'])
    expect(h.mgr.siteNames('helperbot')).toEqual(['example.com'])
  })

  test('an agent launched locked down is never signed in', async () => {
    const h = hubHarness({ restricted: true })
    const { v, sent } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'signin', url: 'https://example.com/' }))
    expect(h.mgr.signingIn('helperbot')).toBeNull()
    expect(h.spawned).toHaveLength(0)
    expect(h.msgs(sent).at(-1)).toMatchObject({ t: 'error', error: 'locked down' })
  })

  test('a session that is no longer the owner cannot start sign-in', async () => {
    const h = hubHarness({ admitted: () => false })
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'signin', url: 'https://example.com/' }))
    expect(h.mgr.signingIn('helperbot')).toBeNull()
    expect(h.spawned).toHaveLength(0)
  })

  test('starting sign-in asks the owner check afresh, not from the short cache', async () => {
    let owner = true
    const h = hubHarness({ admitted: () => owner })
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'size', width: 390, height: 700, scale: 2 }))
    owner = false
    await h.hub.message(v, JSON.stringify({ t: 'signin', url: 'https://example.com/' }))
    expect(h.mgr.signingIn('helperbot')).toBeNull()
    expect(h.spawned).toHaveLength(0)
  })

  test('the one-minute control limit does not hand a sign-in back', async () => {
    const h = hubHarness()
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'signin', url: 'https://example.com/' }))
    h.tick(10 * 60_000)
    expect(h.hub.sweepControl()).toEqual([])
    expect(h.mgr.signingIn('helperbot')).not.toBeNull()
    await h.mgr.stopAll()
  })
})

describe('routes: who may read and change sign-ins', () => {
  const OWNER: RouteCtx = { peerIp: '192.0.2.10', access: 'full', via: 'session', scope: 'owner' }
  const MEMBER: RouteCtx = { peerIp: '192.0.2.11', access: 'full', via: 'session', scope: 'member', person: { id: 'per_x', agents: ['helperbot'] } as unknown as RouteCtx['person'] }
  const LIMITED: RouteCtx = { peerIp: '192.0.2.12', access: 'chat' as RouteCtx['access'], via: 'session', scope: 'chat' as RouteCtx['scope'] }
  const LOOPBACK: RouteCtx = { peerIp: '127.0.0.1', access: 'full', via: 'loopback' }

  const call = async (h: ReturnType<typeof harness>, method: string, path: string, ctx: RouteCtx, body?: unknown) => {
    const url = new URL(`http://127.0.0.1${path}`)
    const res = await browserRoutes(
      new Request(url.href, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) }),
      url, ctx, { seeyouraiHome: h.home, browserManager: h.mgr },
    )
    return { status: res?.status ?? 0, body: (await res?.json().catch(() => null)) as Record<string, unknown> | null }
  }

  test('the owner list: the owner reads it; a member, a limited device and this machine (an agent) do not', async () => {
    const h = harness({ cookies: [cookie('.example.com', 'remember')] })
    saveSites(h.root, recordSignIn([], 'example.com', new Date()))
    const owner = await call(h, 'GET', '/api/bot/helperbot/browser/sites', OWNER)
    expect(owner.status).toBe(200)
    expect(owner.body).toMatchObject({ lockedDown: false, sites: [expect.objectContaining({ site: 'example.com', cookies: 1 })] })
    expect(JSON.stringify(owner.body)).not.toContain('v-remember')
    for (const ctx of [MEMBER, LIMITED, LOOPBACK]) expect((await call(h, 'GET', '/api/bot/helperbot/browser/sites', ctx)).status).toBe(403)
  })

  test('the agent reads names only, from this machine; never when locked down; never from a session', async () => {
    const h = harness()
    saveSites(h.root, recordSignIn([], 'example.com', new Date()))
    const agent = await call(h, 'POST', '/api/bot/helperbot/browser/sites', LOOPBACK)
    expect(agent.status).toBe(200)
    expect(agent.body).toEqual({ bot: 'helperbot', sites: ['example.com'], signingIn: false })
    for (const ctx of [OWNER, MEMBER, LIMITED]) expect((await call(h, 'POST', '/api/bot/helperbot/browser/sites', ctx)).status).toBe(403)
    const locked = harness({ restricted: true })
    saveSites(locked.root, recordSignIn([], 'example.com', new Date()))
    const refused = await call(locked, 'POST', '/api/bot/helperbot/browser/sites', LOOPBACK)
    expect(refused.status).toBe(403)
    expect(refused.body).toMatchObject({ reason: 'locked-down' })
  })

  test('sign out and forget: the owner only, checked after', async () => {
    const h = harness({ cookies: [cookie('.example.com', 'remember')] })
    saveSites(h.root, recordSignIn([], 'example.com', new Date()))
    for (const ctx of [MEMBER, LIMITED, LOOPBACK]) {
      expect((await call(h, 'POST', '/api/bot/helperbot/browser/signout', ctx, { site: 'example.com' })).status).toBe(403)
      expect((await call(h, 'POST', '/api/bot/helperbot/browser/forget', ctx)).status).toBe(403)
    }
    expect(h.mgr.siteNames('helperbot')).toEqual(['example.com'])
    expect((await call(h, 'POST', '/api/bot/helperbot/browser/signout', OWNER, { site: 'https://example.com/' })).status).toBe(400)
    const out = await call(h, 'POST', '/api/bot/helperbot/browser/signout', OWNER, { site: 'example.com' })
    expect(out).toMatchObject({ status: 200, body: { site: 'example.com', removed: 1, left: 0, checked: true } })
    expect(h.mgr.siteNames('helperbot')).toEqual([])
    const gone = await call(h, 'POST', '/api/bot/helperbot/browser/forget', OWNER)
    expect(gone).toMatchObject({ status: 200, body: { forgotten: true } })
    expect(existsSync(h.root)).toBe(false)
  })

  test("the agent's status shows no address while the owner signs in", async () => {
    const h = hubHarness()
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'signin', url: 'https://accounts.example.com/signin' }))
    const url = new URL('http://127.0.0.1/api/bot/helperbot/browser/status')
    const res = await browserRoutes(new Request(url.href, { method: 'POST' }), url, LOOPBACK, { seeyouraiHome: h.home, browserManager: h.mgr, browserHub: h.hub })
    const body = await res!.json() as Record<string, unknown>
    expect(body.url).toBe('')
    expect(body.title).toBe('')
    expect(JSON.stringify(body)).not.toContain('token=abc')
    const ep = new URL('http://127.0.0.1/api/bot/helperbot/browser/endpoint')
    expect((await browserRoutes(new Request(ep.href, { method: 'POST' }), ep, LOOPBACK, { seeyouraiHome: h.home, browserManager: h.mgr, browserHub: h.hub }))?.status).toBe(409)
    await h.mgr.stopAll()
  })
})
