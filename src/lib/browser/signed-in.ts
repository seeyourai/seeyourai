// Sign-ins in an agent's own browser: which sites the owner signed in to, what the profile keeps
// for them, and the files that hold that next to the profile. No browser and no sockets here: the
// manager (agent-browser.ts) and the CDP side (profile-cdp.ts) call these, and so do the tests.
//
// Kept next to the profile, under <home>/data/<agent>/browser/:
//   sites.json            the sites the owner signed in to in sign-in mode: domain, when, last opened. No cookie values.
//   session-cookies.json  the session cookies of those sites, so a sign-in outlives a browser restart (mode 0600).
// Passwords are never seen or kept: the owner types them into the page, and the page sends them to the site.

import { constants, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { writeFileAtomicSync } from '../core/atomic-write.ts'

export const SITES_FILE = 'sites.json'
export const SESSION_COOKIES_FILE = 'session-cookies.json'

/** Sign-in mode ends by itself after this long with no input from the owner. */
export const SIGN_IN_IDLE_MS = 5 * 60 * 1000

/** What the agent's tools and the agent's status get while the owner signs in. */
export const OWNER_SIGNING_IN = 'the owner is signing in to a site in this browser'

/** Sent when the owner asks for sign-in on an agent that is launched locked down. */
export const LOCKED_DOWN_NO_SIGN_IN = 'This agent is locked down, so it cannot be signed in to websites.'

/** Done could not be written to disk: the sign-in page stays open, so nothing is half kept. */
export const SIGN_IN_NOT_SAVED = 'The sign-in could not be saved on this computer (is its disk full?). Press Done to try again, or Cancel to undo it.'

/** A locked-down agent whose browser still holds sign-ins from before it was locked down. */
export const LOCKED_DOWN_HAS_SIGN_INS = "This agent is locked down and its browser still holds sign-ins from before. The owner can press Forget everything in the Browser pane, then it may use the browser again."

/** Sign out and Forget everything wait for sign-in mode to end. */
export const FINISH_SIGN_IN_FIRST = 'Finish signing in first (Done or Cancel).'

/** The earlier browser still holds the profile: said to the owner and the agent, never a silent empty profile. */
export function profileInUseText(pid: number | null): string {
  return `This agent's browser profile is still held by an earlier browser${pid ? ` (process ${pid})` : ''}. `
    + 'Its sign-ins are kept and nothing was started. Try again once that browser has closed; restarting the computer closes it.'
}

export class ProfileInUseError extends Error {
  constructor(readonly pid: number | null) {
    super(profileInUseText(pid))
  }
}

// --- sites ---------------------------------------------------------------------

/** Second-level names under a two-letter country code that are not a site of their own (example.co.uk). */
const SHARED_SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'ne', 'or', 'go', 'gob', 'mil', 'nic', 'ltd', 'plc'])

/**
 * The site an address belongs to: its registrable domain, worked out without a public suffix list
 * (`accounts.example.com` → `example.com`, `www.example.co.uk` → `example.co.uk`). An IP address or a
 * single-label host is kept as it is. Null for anything but http and https.
 */
export function siteOf(raw: string): string | null {
  let url: URL
  try { url = new URL(raw.trim()) } catch { return null }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return siteOfHost(url.hostname)
}

export function siteOfHost(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '')
  if (!host) return null
  if (host.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host
  const labels = host.split('.').filter(Boolean)
  if (labels.length <= 2) return labels.join('.')
  const tld = labels[labels.length - 1]!
  const second = labels[labels.length - 2]!
  const take = tld.length === 2 && SHARED_SECOND_LEVEL.has(second) ? 3 : 2
  return labels.slice(-take).join('.')
}

/** A site name as the owner or a route gives it: a bare domain that siteOfHost would give back unchanged. */
export function checkSiteName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().toLowerCase()
  if (!s || s.length > 253 || !/^[a-z0-9.:-]+$/.test(s)) return null
  return siteOfHost(s) === s ? s : null
}

/** Does a cookie's domain (`.example.com`, `accounts.example.com`) belong to `site`? */
export function cookieOnSite(domain: string, site: string): boolean {
  const d = domain.toLowerCase().replace(/^\./, '')
  return d === site || d.endsWith(`.${site}`)
}

export interface SignedInSite {
  /** The registrable domain, e.g. example.com. */
  site: string
  /** ISO time the owner finished signing in (the latest time, when they signed in again). */
  addedAt: string
  /** ISO time the agent last opened a page on the site (from the addresses it asked its browser for). */
  lastUsedAt?: string
  /** Other sites that set or changed a cookie during the sign-in: a provider it went through (single sign-on), or a tracker. */
  also?: string[]
  /** Which other sites were signed in to could not be checked at Done. */
  alsoUnknown?: true
  /** Addresses (scheme, host, port) on these sites that the sign-in opened: their storage is cleared at sign out too. */
  origins?: string[]
}

const cleanList = (raw: unknown, ok: (s: string) => boolean): string[] =>
  Array.isArray(raw) ? [...new Set(raw.filter((s): s is string => typeof s === 'string' && ok(s)))].slice(0, 100) : []

/** An address's origin, for http and https only; null for anything else. */
export function originOf(raw: string): string | null {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null
  } catch { return null }
}

/** Sites whose cookies are new or changed since `before`. Compared in memory only; no value is kept. */
export function cookieSitesChanged(before: readonly BrowserCookie[], after: readonly BrowserCookie[]): string[] {
  const key = (c: BrowserCookie) => JSON.stringify([c.domain, c.path, c.name, c.partitionKey ?? null])
  const was = new Map(before.map(c => [key(c), c.value]))
  const out = new Set<string>()
  for (const c of after) {
    if (was.get(key(c)) === c.value) continue
    const site = siteOfHost(c.domain.replace(/^\./, ''))
    if (site) out.add(site)
  }
  return [...out].sort()
}

export function parseSites(raw: unknown): SignedInSite[] {
  const list = (raw as { sites?: unknown } | null)?.sites
  if (!Array.isArray(list)) return []
  const out: SignedInSite[] = []
  for (const e of list) {
    const site = checkSiteName((e as { site?: unknown })?.site)
    const addedAt = (e as { addedAt?: unknown }).addedAt
    if (!site || typeof addedAt !== 'string' || out.some(s => s.site === site)) continue
    const lastUsedAt = (e as { lastUsedAt?: unknown }).lastUsedAt
    const also = cleanList((e as { also?: unknown }).also, s => checkSiteName(s) === s && s !== site)
    const origins = cleanList((e as { origins?: unknown }).origins, s => originOf(s) === s)
    out.push({ site, addedAt, ...(typeof lastUsedAt === 'string' ? { lastUsedAt } : {}), ...(also.length ? { also } : {}), ...(origins.length ? { origins } : {}), ...((e as { alsoUnknown?: unknown }).alsoUnknown === true ? { alsoUnknown: true as const } : {}) })
  }
  return out
}

const readJson = (path: string): unknown => {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

/** `root` is the agent's browser folder (browserProfileDir). */
export function loadSites(root: string): SignedInSite[] {
  return parseSites(readJson(join(root, SITES_FILE)))
}

export function saveSites(root: string, sites: readonly SignedInSite[]): void {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(join(root, SITES_FILE), JSON.stringify({ sites }, null, 2) + '\n', { mode: 0o600 })
}

export function recordSignIn(sites: readonly SignedInSite[], site: string, at: Date, seen: { also?: readonly string[]; origins?: readonly string[]; alsoUnknown?: boolean } = {}): SignedInSite[] {
  const prev = sites.find(s => s.site === site)
  const also = [...new Set([...(prev?.also ?? []), ...(seen.also ?? [])])].filter(s => s !== site).sort()
  const origins = [...new Set([...(prev?.origins ?? []), ...(seen.origins ?? [])])].sort()
  const next: SignedInSite = {
    site, addedAt: at.toISOString(), ...(prev?.lastUsedAt ? { lastUsedAt: prev.lastUsedAt } : {}),
    ...(also.length ? { also } : {}), ...(origins.length ? { origins } : {}), ...(seen.alsoUnknown || prev?.alsoUnknown ? { alsoUnknown: true as const } : {}),
  }
  return [...sites.filter(s => s.site !== site), next].sort((a, b) => a.site.localeCompare(b.site))
}

/** What signing out of `site` clears: the site and the others its sign-in touched, but not one with its own row or that another row went through. */
export function sitesToClear(sites: readonly SignedInSite[], site: string): string[] {
  const kept = new Set(sites.filter(s => s.site !== site).flatMap(s => [s.site, ...(s.also ?? [])]))
  return [site, ...(sites.find(s => s.site === site)?.also ?? []).filter(s => !kept.has(s))]
}

export function removeSite(sites: readonly SignedInSite[], site: string): SignedInSite[] {
  return sites.filter(s => s.site !== site)
}

/** The agent opened `hostname`: the site it belongs to gets a new last-used time (null = nothing to write). At most once a minute. */
export function touchSite(sites: readonly SignedInSite[], hostname: string, at: Date): SignedInSite[] | null {
  const site = siteOfHost(hostname)
  const i = site ? sites.findIndex(s => s.site === site) : -1
  if (i < 0) return null
  const was = sites[i]!.lastUsedAt ? Date.parse(sites[i]!.lastUsedAt!) : 0
  if (at.getTime() - was < 60_000) return null
  const next = [...sites]
  next[i] = { ...sites[i]!, lastUsedAt: at.toISOString() }
  return next
}

// --- cookies kept for a restart ----------------------------------------------------

/** A cookie as CDP's Storage.getCookies gives it (the parts we read or hand back). */
export interface BrowserCookie {
  name: string
  value: string
  domain: string
  path: string
  expires?: number
  session?: boolean
  secure?: boolean
  httpOnly?: boolean
  sameSite?: string
  partitionKey?: unknown
}

/** Session cookies of the signed-in sites: what a restart would otherwise lose. */
export function sessionCookiesToKeep(cookies: readonly BrowserCookie[], sites: readonly SignedInSite[]): BrowserCookie[] {
  return cookies.filter(c => c.session === true && sites.some(s => cookieOnSite(c.domain, s.site)))
}

/** Back to what Storage.setCookies takes, still a session cookie (no expiry). */
export function cookieParam(c: BrowserCookie): Record<string, unknown> {
  return {
    name: c.name, value: c.value, domain: c.domain, path: c.path,
    ...(c.secure !== undefined ? { secure: c.secure } : {}),
    ...(c.httpOnly !== undefined ? { httpOnly: c.httpOnly } : {}),
    ...(c.sameSite ? { sameSite: c.sameSite } : {}),
  }
}

export function loadSessionCookies(root: string): BrowserCookie[] {
  const raw = readJson(join(root, SESSION_COOKIES_FILE)) as { cookies?: unknown } | null
  if (!Array.isArray(raw?.cookies)) return []
  return (raw.cookies as BrowserCookie[]).filter(c => c && typeof c.name === 'string' && typeof c.value === 'string' && typeof c.domain === 'string' && typeof c.path === 'string')
}

/** Writes only when it changed (true = written). An empty list removes the file. */
export function saveSessionCookies(root: string, cookies: readonly BrowserCookie[]): boolean {
  const path = join(root, SESSION_COOKIES_FILE)
  if (cookies.length === 0) {
    if (!existsSync(path)) return false
    rmSync(path, { force: true })
    return true
  }
  const text = JSON.stringify({ cookies }) + '\n'
  try { if (readFileSync(path, 'utf8') === text) return false } catch { /* not there yet */ }
  mkdirSync(root, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(path, text, { mode: 0o600 })
  return true
}

// --- what the owner reads ------------------------------------------------------------

/** How the cookie count was found: from the running browser, from the profile on disk, or not at all. */
export type CookieCheck = 'live' | 'disk' | 'unknown'

export interface SiteStatus extends SignedInSite {
  /** Cookies the profile holds for the site (never their values). Null when it could not be checked. */
  cookies: number | null
  checked: CookieCheck
  /** Plain words for the owner. Says what is known, never "signed in" as a fact. */
  state: string
}

/** The owner's words for a site. A site's cookies are a sign the sign-in is there; only the site knows if it still counts. */
export function siteState(cookies: number | null, checked: CookieCheck): string {
  if (cookies === null || checked === 'unknown') return 'Not checked just now'
  if (cookies === 0) return 'No cookies left: probably signed out'
  return `${cookies} cookie${cookies === 1 ? '' : 's'} kept: likely still signed in`
}

export function siteStatuses(sites: readonly SignedInSite[], cookieDomains: readonly string[] | null, checked: CookieCheck): SiteStatus[] {
  return sites.map(s => {
    const cookies = cookieDomains ? cookieDomains.filter(d => cookieOnSite(d, s.site)).length : null
    const how: CookieCheck = cookieDomains ? checked : 'unknown'
    return { ...s, cookies, checked: how, state: siteState(cookies, how) }
  })
}

/** The addresses to clear a site's storage for: the site, www, every host its cookies name, and those its sign-in opened. */
export function originsForSite(site: string, cookieDomains: readonly string[], opened: readonly string[] = []): string[] {
  const hosts = new Set([site, `www.${site}`])
  for (const d of cookieDomains) if (cookieOnSite(d, site)) hosts.add(d.toLowerCase().replace(/^\./, ''))
  const more = opened.filter(o => { try { return cookieOnSite(new URL(o).hostname, site) } catch { return false } })
  return [...new Set([...[...hosts].map(h => (h.includes(':') ? `[${h}]` : h)).flatMap(h => [`https://${h}`, `http://${h}`]), ...more])]
}

// --- the profile on disk -----------------------------------------------------------

/**
 * What is removed from the profile before sign-in mode starts: everything in it that can run code the agent
 * could have planted or poisoned. Service workers (and their Cache Storage) run for a site's pages, and an agent
 * that intercepted a request could have registered its own; the HTTP and code caches could hold a script the
 * agent served in place of the site's; extensions are never loaded, and any that exist are removed. Cookies and
 * site storage stay (that is what a sign-in is); see docs/BROWSER.md for what that leaves open.
 */
export const SIGN_IN_SCRUB = [
  'Default/Service Worker',
  'Default/Cache',
  'Default/Code Cache',
  'Default/GPUCache',
  'Default/DawnGraphiteCache',
  'Default/DawnWebGPUCache',
  'Default/Shared Dictionary',
  'Default/Extensions',
  'Default/Extension State',
  'Default/Extension Scripts',
  'Default/Extension Rules',
  'Default/Local Extension Settings',
  'Default/Sync Extension Settings',
  'Default/Managed Extension Settings',
  'GrShaderCache',
  'ShaderCache',
  'GraphiteDawnCache',
] as const

/** Remove SIGN_IN_SCRUB from a profile no browser is using. Returns what was there and is now gone. */
export function scrubForSignIn(profileDir: string): string[] {
  const gone: string[] = []
  for (const rel of SIGN_IN_SCRUB) {
    const p = join(profileDir, rel)
    if (!existsSync(p)) continue
    rmSync(p, { recursive: true, force: true })
    if (!existsSync(p)) gone.push(rel)
  }
  // Named storage buckets keep their own caches and workers: <profile>/Default/WebStorage/<id>/…/CacheStorage.
  const buckets = (dir: string, depth: number) => {
    let names: string[] = []
    try { names = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) } catch { return }
    for (const n of names) {
      const p = join(dir, n)
      if (n === 'CacheStorage' || n === 'Service Worker' || n === 'ScriptCache') {
        rmSync(p, { recursive: true, force: true })
        if (!existsSync(p)) gone.push(p.slice(profileDir.length + 1))
      } else if (depth > 0) buckets(p, depth - 1)
    }
  }
  buckets(join(profileDir, 'Default', 'WebStorage'), 3)
  return gone
}

/** The profile as it was before sign-in mode, kept until the owner presses Done. */
export const BEFORE_SIGN_IN = 'profile-before-sign-in'

/**
 * Copy the profile aside (a copy-on-write clone where the disk can), so a sign-in that does not end with Done leaves
 * nothing behind. Written under another name first: a half copy is never taken for a whole one.
 */
export function keepProfileBefore(root: string): void {
  const profile = join(root, 'profile')
  const kept = join(root, BEFORE_SIGN_IN)
  const part = `${kept}.part`
  rmSync(part, { recursive: true, force: true })
  if (existsSync(profile)) cpSync(profile, part, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE })
  else mkdirSync(part, { recursive: true, mode: 0o700 })
  renameSync(part, kept)
}

/** Put the profile back as it was before a sign-in that did not end with Done. Only while no browser is on it. True = it did. */
export function restoreProfileBefore(root: string): boolean {
  const kept = join(root, BEFORE_SIGN_IN)
  rmSync(`${kept}.part`, { recursive: true, force: true })
  if (!existsSync(kept)) return false
  rmSync(join(root, 'profile'), { recursive: true, force: true })
  renameSync(kept, join(root, 'profile'))
  return true
}

/** Done: the profile with the sign-in is the one to keep. */
export function dropProfileBefore(root: string): void {
  const kept = join(root, BEFORE_SIGN_IN)
  if (!existsSync(kept)) return
  // Renamed first: a crash while it is being removed must never leave half a copy to be put back.
  rmSync(`${kept}.part`, { recursive: true, force: true })
  renameSync(kept, `${kept}.part`)
  rmSync(`${kept}.part`, { recursive: true, force: true })
}

/** Chrome's own lock on a profile: `SingletonLock` links to `<host>-<pid>`. Null when there is none, or it is not that shape. */
export function chromeLockHolder(profileDir: string): { host: string; pid: number } | null {
  let target: string
  try { target = readlinkSync(join(profileDir, 'SingletonLock')) } catch { return null }
  const m = /^(.*)-(\d+)$/.exec(target)
  if (!m) return null
  return { host: m[1]!, pid: Number(m[2]) }
}

/**
 * The domains of the cookies a stopped browser left in its profile (Chrome's `Default/Cookies` database), read
 * only. Never the values. Null when there is no database or it cannot be read (then the owner is told "not checked").
 */
export function cookieDomainsOnDisk(profileDir: string): string[] | null {
  const path = join(profileDir, 'Default', 'Cookies')
  if (!existsSync(path)) return []
  let db: Database | null = null
  try {
    db = new Database(path, { readonly: true })
    return (db.query('SELECT host_key FROM cookies').all() as { host_key: string }[]).map(r => r.host_key)
  } catch {
    return null
  } finally {
    try { db?.close() } catch { /* closed */ }
  }
}

/** Chrome's lock files, removed once the browser that made them is known to be gone. */
export const CHROME_LOCK_FILES = ['SingletonLock', 'SingletonSocket', 'SingletonCookie'] as const

/** What the agent is told when the owner presses Done: the site's name and how to use it. Nothing from the page. */
export function signedInMessage(site: string): string {
  return `[browser: I signed you in to ${site} in your browser. Use it as usual (seeyourai browser endpoint); seeyourai browser sites lists where you are signed in.]`
}
