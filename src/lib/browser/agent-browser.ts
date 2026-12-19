// Per-agent headless browser lifecycle, owned by the daemon.
//
// Launches `chrome-headless-shell` ONLY (never Google Chrome.app or Chrome for Testing.app,
// which trigger macOS permission prompts), bound to 127.0.0.1 on an ephemeral port, with a
// per-agent profile under `<seeyouraiHome>/data/<bot>/browser/`. Stops automatically after
// an idle period when no live-view viewer or CDP client is attached.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { processStart } from '../system/process-start.ts'
import { openCdpGate, type CdpGate } from './cdp-gate.ts'
import { launchOnPipe } from './cdp-pipe.ts'
import { findFfmpeg } from './video-encoder.ts'
import { BROWSER_NOT_RUNNING, checkNavigateUrl, OWNER_USING_BROWSER } from './controls.ts'
import { hasAttachedCdpClient, type CdpConnector } from './cdp-screencast.ts'
import { cdpProfileOps, type ProfileOps } from './profile-cdp.ts'
import {
  type BrowserCookie, CHROME_LOCK_FILES, chromeLockHolder, cookieDomainsOnDisk, cookieOnSite, cookieSitesChanged, originOf, sitesToClear, FINISH_SIGN_IN_FIRST, SIGN_IN_NOT_SAVED, loadSessionCookies, loadSites,
  dropProfileBefore, keepProfileBefore, ProfileInUseError, recordSignIn, removeSite, restoreProfileBefore, saveSessionCookies, saveSites, scrubForSignIn, sessionCookiesToKeep, SIGN_IN_IDLE_MS,
  siteOf, siteStatuses, touchSite, type CookieCheck, type SiteStatus,
} from './signed-in.ts'

export const DEFAULT_IDLE_MS = 10 * 60 * 1000
const DEFAULT_STOP_GRACE_MS = 2_000

const SHELL_NAMES = new Set(['chrome-headless-shell', 'chrome-headless-shell.exe'])

const CACHE_SUBPATHS = [
  'chrome-headless-shell-mac-arm64/chrome-headless-shell',
  'chrome-headless-shell-mac-x64/chrome-headless-shell',
  'chrome-headless-shell-linux64/chrome-headless-shell',
  'chrome-headless-shell-linux/chrome-headless-shell',
  'chrome-linux64/chrome-headless-shell',
  'chrome-linux/chrome-headless-shell',
]

/**
 * Locate `chrome-headless-shell` on this machine.
 * Never returns `/Applications/Google Chrome.app` or `Google Chrome for Testing.app`.
 */
export function findHeadlessShell(env: Record<string, string | undefined> = process.env): string {
  const given = env.SEEYOURAI_BROWSER_BIN
  if (given) {
    if (!existsSync(given)) throw new Error(`SEEYOURAI_BROWSER_BIN=${given}: no such file`)
    return given
  }
  const onPath = Bun.which('chrome-headless-shell')
  if (onPath && existsSync(onPath)) return onPath

  const caches = [
    env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), 'Library/Caches/ms-playwright'),
    join(homedir(), '.cache/ms-playwright'),
  ]
  for (const cache of caches) {
    if (!cache || !existsSync(cache)) continue
    const dirs = readdirSync(cache)
      .filter(d => /^chromium_headless_shell-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const d of dirs) {
      for (const sub of CACHE_SUBPATHS) {
        const p = join(cache, d, sub)
        if (existsSync(p) && SHELL_NAMES.has(basename(p))) return p
      }
    }
  }
  throw new Error(
    'no chrome-headless-shell found: run `bunx playwright-core install chromium-headless-shell` (or set SEEYOURAI_BROWSER_BIN)',
  )
}

/** Per-agent browser profile directory under `<home>/data/<bot>/browser`. */
export function browserProfileDir(seeyouraiHome: string, bot: string): string {
  return join(seeyouraiHome, 'data', bot, 'browser')
}

/** The browser's own pixel ratio: the most a viewer gets (the screencast fit caps a viewer's ratio at 2). */
export const COMPOSITOR_SCALE = 2

export interface SpawnedBrowser {
  wsEndpoint: string
  pid?: number
  exited: Promise<number>
  kill: (signal?: NodeJS.Signals) => void
}

/** The browser's command line. The 2x compositor is only for a host that can play the owner's video. */
export function headlessShellArgs(o: { profileDir: string; highDpi?: boolean }): string[] {
  return [
    '--headless',
    '--mute-audio',
    '--remote-debugging-pipe',
    `--user-data-dir=${o.profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--hide-scrollbars',
    // No extensions, ever: one would run in every page, the owner's sign-in included.
    '--disable-extensions',
    // The compositor runs at 2x, so a screencast frame comes out at device pixels (the owner's view is
    // sharp while moving). Without this, Chrome sends CSS-pixel frames whatever the emulated ratio.
    // The agent's screenshots are brought back to CSS size by the gate (see cdp-gate.ts), and the
    // screencast pins the attached page back to ratio 1 when it lets go (see PAGE_DEFAULT_METRICS).
    ...(o.highDpi ? [`--force-device-scale-factor=${COMPOSITOR_SCALE}`] : []),
  ]
}

/** Spawn `chrome-headless-shell` with a debugging pipe (no TCP port) and a loopback CDP socket. */
export async function launchHeadlessShell(opts: {
  /** Run the compositor at 2x so the owner's live video is sharp. Only wanted when video is in use (ffmpeg exists). */
  highDpi?: boolean
  binary?: string
  profileDir: string
  timeoutMs?: number
  env?: Record<string, string | undefined>
}): Promise<SpawnedBrowser> {
  const binary = opts.binary ?? findHeadlessShell(opts.env)
  const timeoutMs = opts.timeoutMs ?? 10_000
  mkdirSync(opts.profileDir, { recursive: true })
  // No --remote-debugging-port: Chrome's own port would let an already-connected agent
  // keep driving the page while the owner has control. The pipe has no such port.
  return launchOnPipe({
    binary,
    timeoutMs,
    args: headlessShellArgs({ profileDir: opts.profileDir, highDpi: opts.highDpi }),
  })
}

type StopGrace = (expire: () => void) => () => void

const scheduleStopGrace: StopGrace = expire => {
  const timer = setTimeout(expire, DEFAULT_STOP_GRACE_MS)
  return () => clearTimeout(timer)
}

async function terminateBrowser(browser: Pick<SpawnedBrowser, 'kill' | 'exited'>, schedule: StopGrace): Promise<void> {
  browser.kill('SIGTERM')
  let cancel = () => {}
  const grace = new Promise<false>(resolve => { cancel = schedule(() => resolve(false)) })
  try {
    if (!(await Promise.race([browser.exited.then(() => true), grace]))) {
      browser.kill('SIGKILL')
      await browser.exited
    }
  } finally {
    cancel()
  }
}

/** Is that process still there? EPERM means it is, and belongs to someone else. */
export function processAlive(pid: number): boolean {
  if (!(pid > 0)) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export interface ProfileLeaseDeps {
  isAlive?: (pid: number) => boolean
  /** When that process started (seconds), so a number reused after a restart is not taken for the browser. Null: unknown. */
  startedAt?: (pid: number) => number | null
  hostname?: () => string
  log?: (line: string) => void
}

export interface ProfileLease {
  profileDir: string
  /** Note the browser's process, so a daemon that comes after a crash can tell whether it is gone. */
  setPid: (pid: number | undefined) => void
  release: () => void
}

const LEASE_PID = 'pid'
/** The daemon that took the reservation: covers the moment before its browser's process is known. */
const LEASE_OWNER = 'owner'

/**
 * Reserve the agent's one profile before a browser starts on it; release after the browser exits. A daemon crash
 * leaves the reservation behind. Then the profile is taken back when the browser that held it is truly gone (the
 * process noted in the reservation, and the one Chrome's own SingletonLock names, have both exited). When one is
 * still running, or Chrome's lock names another computer, this throws ProfileInUseError: never a silent empty
 * profile, which would lose every sign-in.
 */
export function reserveProfile(root: string, deps: ProfileLeaseDeps = {}): ProfileLease {
  const alive = deps.isAlive ?? processAlive
  const startedAt = deps.startedAt ?? processStart
  /** `<pid> <start time>`: the same number started at another time is another process. */
  const stamp = (pid: number) => { const at = startedAt(pid); return at === null ? String(pid) : `${pid} ${at}` }
  const noted = (file: string): { pid: number; alive: boolean } | null => {
    let text: string
    try { text = readFileSync(join(lease, file), 'utf8').trim() } catch { return null }
    const [p, at] = text.split(/\s+/)
    const pid = Number(p)
    if (!(pid > 0)) return null
    const now = at === undefined || !alive(pid) ? null : startedAt(pid)
    // Not sure: taken as still there, so two browsers never share a profile.
    return { pid, alive: alive(pid) && (now === null || Math.abs(now - Number(at)) <= 5) }
  }
  const host = deps.hostname ?? hostname
  const profileDir = join(root, 'profile')
  const lease = join(root, 'active')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const take = (): ProfileLease => {
    mkdirSync(lease)
    try { writeFileSync(join(lease, LEASE_OWNER), stamp(process.pid)) } catch { /* the browser's pid is noted next */ }
    return {
      profileDir,
      setPid: pid => { if (pid) writeFileSync(join(lease, LEASE_PID), stamp(pid)) },
      release: () => rmSync(lease, { recursive: true, force: true }),
    }
  }
  try {
    return take()
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
  }
  const held = noted(LEASE_PID)
  if (held?.alive) throw new ProfileInUseError(held.pid)
  if (!held) {
    // No browser noted yet: another daemon may be starting one right now.
    const owner = noted(LEASE_OWNER)
    if (owner && owner.pid !== process.pid && owner.alive) throw new ProfileInUseError(null)
  }
  const lock = chromeLockHolder(profileDir)
  if (lock && lock.host !== host()) throw new ProfileInUseError(null)
  if (lock && alive(lock.pid)) throw new ProfileInUseError(lock.pid)
  for (const f of CHROME_LOCK_FILES) rmSync(join(profileDir, f), { force: true })
  rmSync(lease, { recursive: true, force: true })
  deps.log?.(`daemon: BROWSER PROFILE ${basename(dirname(root))}: the browser that held it is gone; taking the profile back`)
  return take()
}

/** What a browser is started for. Only `agent` opens the agent's gate. */
export type BrowserMode = 'agent' | 'sign-in' | 'private'

interface Entry {
  bot: string
  mode: BrowserMode
  browser: SpawnedBrowser
  /** What the agent's tools connect to. Commands fail here while `hold.on` is set. None outside `agent` mode. */
  gate: CdpGate | null
  /** Shared with the gate so a connection that is already open sees the change at once. */
  hold: { on: boolean }
  lastActivityAt: number
  viewerCount: number
  /** A sign-in not (yet) ended with Done: nothing of it is kept, its session cookies included. */
  discard: boolean
}

interface SignIn {
  site: string
  startedAt: number
  lastInputAt: number
  /** The cookies before the owner's page opened, to see at Done which sites changed theirs. In memory only. */
  before?: BrowserCookie[]
  /** Being ended: a second Done or Cancel does nothing. */
  ending?: boolean
}

export type SignInEnd = 'done' | 'cancel' | 'idle' | 'stopped'

export interface AgentBrowserManagerOpts {
  seeyouraiHome: string
  idleMs?: number
  signInIdleMs?: number
  scheduleStopGrace?: StopGrace
  now?: () => number
  spawn?: (o: { bot: string; profileDir: string; mode: BrowserMode }) => Promise<SpawnedBrowser>
  connectCdp?: CdpConnector
  /** Opens the agent's gate in front of a browser. Tests pass a fake. */
  openGate?: typeof openCdpGate
  /** Cookies, the sign-in page and sign out, over the browser's own socket. Tests pass a fake. */
  profileOps?: ProfileOps
  /** Cookie domains in a stopped profile. Default: Chrome's cookie database, read only. */
  cookieDomainsOnDisk?: (profileDir: string) => string[] | null
  isAlive?: (pid: number) => boolean
  hostname?: () => string
  onStart?: (bot: string, wsEndpoint: string) => void
  onStop?: (bot: string) => void
  /** Sign-in mode ended. `site` only: never the address or anything from the page. */
  onSignInEnd?: (bot: string, site: string, how: SignInEnd) => void
  log?: (line: string) => void
}

/** The manager's own way to start a browser: the 2x compositor only where ffmpeg can turn it into video. */
export function defaultSpawn(
  deps: { hasFfmpeg?: () => boolean; launch?: typeof launchHeadlessShell } = {},
): (o: { bot: string; profileDir: string; mode?: BrowserMode }) => Promise<SpawnedBrowser> {
  const hasFfmpeg = deps.hasFfmpeg ?? (() => findFfmpeg() !== null)
  const launch = deps.launch ?? launchHeadlessShell
  return ({ profileDir }) => launch({ profileDir, highDpi: hasFfmpeg() })
}

export type AgentBrowserManager = ReturnType<typeof createAgentBrowserManager>

/** A question to a browser the daemon owns gives up after this, so a stuck page never holds up a stop. */
const OPS_TIMEOUT_MS = 3_000

export function createAgentBrowserManager(opts: AgentBrowserManagerOpts) {
  const now = opts.now ?? Date.now
  const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS
  const signInIdleMs = opts.signInIdleMs ?? SIGN_IN_IDLE_MS
  const log = opts.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const spawn = opts.spawn ?? defaultSpawn()
  const openGate = opts.openGate ?? openCdpGate
  const ops = opts.profileOps ?? cdpProfileOps(opts.connectCdp)
  const onDisk = opts.cookieDomainsOnDisk ?? cookieDomainsOnDisk
  const leaseDeps: ProfileLeaseDeps = { log, ...(opts.isAlive ? { isAlive: opts.isAlive } : {}), ...(opts.hostname ? { hostname: opts.hostname } : {}) }
  const running = new Map<string, Entry>()
  const inflight = new Map<string, Promise<{ wsEndpoint: string; running: true }>>()
  const stopping = new Map<string, Promise<boolean>>()
  /** Sign-in mode, from the owner's request until Done, Cancel, idle or the browser stopping. */
  const signIns = new Map<string, SignIn>()
  /** Sign out or Forget everything is working on the profile: the agent waits. */
  const maintenance = new Set<string>()
  /** The last trouble starting a browser, for the owner (the profile still held by an earlier browser). */
  const problems = new Map<string, string>()
  const rootOf = (bot: string) => browserProfileDir(opts.seeyouraiHome, bot)

  const within = <T>(p: Promise<T>, ms = OPS_TIMEOUT_MS): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([
      p,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('the browser did not answer in time')), ms)
        ;(timer as { unref?: () => void }).unref?.()
      }),
    ]).finally(() => clearTimeout(timer))
  }

  const removeIfSame = (bot: string, entry: Entry) => {
    if (running.get(bot) !== entry) return
    running.delete(bot)
    entry.gate?.close()
    opts.onStop?.(bot)
    // The sign-in browser went away without Done or Cancel (stopped by the owner, or it crashed): the agent gets its browser back.
    if (entry.mode === 'sign-in') {
      const s = signIns.get(bot)
      if (s) {
        signIns.delete(bot)
        log(`daemon: BROWSER SIGN-IN ${bot} ended (browser stopped)`)
        opts.onSignInEnd?.(bot, s.site, 'stopped')
      }
    }
  }

  /** Keep the signed-in sites' session cookies on disk, so a restart does not end those sign-ins. Best effort. */
  const keepSessionCookies = async (bot: string, entry: Entry) => {
    const sites = loadSites(rootOf(bot))
    if (!sites.length) return
    try {
      const cookies = await within(ops.readCookies(entry.browser.wsEndpoint))
      saveSessionCookies(rootOf(bot), sessionCookiesToKeep(cookies, sites))
    } catch (err) {
      log(`daemon: BROWSER COOKIES ${bot}: could not read the session cookies to keep: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const putBackSessionCookies = async (bot: string, wsEndpoint: string) => {
    const kept = loadSessionCookies(rootOf(bot))
    if (!kept.length) return
    try {
      await within(ops.putCookies(wsEndpoint, kept))
    } catch (err) {
      log(`daemon: BROWSER COOKIES ${bot}: could not put back ${kept.length} session cookie(s): ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const noteVisit = (bot: string, host: string) => {
    const root = rootOf(bot)
    const next = touchSite(loadSites(root), host, new Date(now()))
    if (next) {
      try { saveSites(root, next) } catch { /* the next visit tries again */ }
    }
  }

  /** Start a browser on the agent's profile. `agent` opens the gate; the others keep the agent out entirely. */
  function start(bot: string, mode: BrowserMode, signInUrl?: string): Promise<{ wsEndpoint: string; running: true }> {
    const p = (async () => {
      let lease: ProfileLease
      try {
        lease = reserveProfile(rootOf(bot), leaseDeps)
        problems.delete(bot)
      } catch (err) {
        if (err instanceof ProfileInUseError) {
          problems.set(bot, err.message)
          log(`daemon: BROWSER PROFILE ${bot}: ${err.message}`)
        }
        throw err
      }
      const releaseProfile = () => {
        try { lease.release() } catch (err) { log(`daemon: BROWSER PROFILE ${bot}: ${err}`) }
      }
      // Everything the agent could have left to run in a page is removed before the owner types a password.
      // A sign-in that never got to Done (cancelled, or the daemon crashed in it) is undone before anything starts.
      try {
        restoreProfileBefore(rootOf(bot))
        if (mode === 'sign-in') {
          scrubForSignIn(lease.profileDir)
          keepProfileBefore(rootOf(bot))
        }
      } catch (err) {
        releaseProfile()
        throw err
      }
      const browser = await spawn({ bot, profileDir: lease.profileDir, mode }).catch(err => {
        releaseProfile()
        throw err
      })
      try { lease.setPid(browser.pid) } catch { /* the reservation still stands */ }
      const hold = { on: mode !== 'agent' }
      await putBackSessionCookies(bot, browser.wsEndpoint)
      if (mode === 'sign-in' && signInUrl) {
        const s = signIns.get(bot)
        if (s) {
          const before = await within(ops.readCookies(browser.wsEndpoint)).catch(() => undefined)
          if (before) s.before = before
        }
        // The address is the owner's: it is not logged, and errors name only the step.
        await within(ops.openPage(browser.wsEndpoint, signInUrl), 10_000).catch(() => log(`daemon: BROWSER SIGN-IN ${bot}: could not open the sign-in page; the owner can type the address`))
      }
      // The owner's screencast keeps `browser.wsEndpoint` (Chrome itself). Agents get the gate.
      let gate: CdpGate | null = null
      if (mode === 'agent') {
        try {
          gate = openGate({ upstream: browser.wsEndpoint, blocked: () => hold.on, onVisit: host => noteVisit(bot, host) })
        } catch (err) {
          releaseProfile()
          await terminateBrowser(browser, opts.scheduleStopGrace ?? scheduleStopGrace)
          throw err
        }
      }
      const entry: Entry = { bot, mode, browser, gate, hold, lastActivityAt: now(), viewerCount: 0, discard: mode === 'sign-in' }
      running.set(bot, entry)
      void browser.exited.then(() => {
        // Not ended with Done: the profile goes back while it is still reserved. If this fails, the next start does it.
        if (entry.discard) {
          try { restoreProfileBefore(rootOf(bot)) } catch (err) { log(`daemon: BROWSER PROFILE ${bot}: could not undo the sign-in yet: ${err}`) }
        }
        releaseProfile()
        if (running.get(bot) === entry) {
          log(`daemon: BROWSER EXITED ${bot}`)
          removeIfSame(bot, entry)
        }
      })
      log(`daemon: BROWSER STARTED ${bot}${gate ? ` (${gate.url})` : mode === 'sign-in' ? ' for the owner to sign in (the agent is kept out)' : ' for the owner only'}`)
      opts.onStart?.(bot, browser.wsEndpoint)
      return { wsEndpoint: gate?.url ?? '', running: true as const }
    })().finally(() => {
      inflight.delete(bot)
    })
    inflight.set(bot, p)
    return p
  }

  async function ensure(bot: string): Promise<{ wsEndpoint: string; running: true }> {
    if (signIns.has(bot) || maintenance.has(bot)) throw new Error(OWNER_USING_BROWSER)
    const activeStop = stopping.get(bot)
    if (activeStop) {
      await activeStop
      return ensure(bot)
    }
    const existing = running.get(bot)
    if (existing) {
      if (existing.hold.on || existing.mode !== 'agent') throw new Error(OWNER_USING_BROWSER)
      existing.lastActivityAt = now()
      return { wsEndpoint: existing.gate!.url, running: true }
    }
    const pending = inflight.get(bot)
    if (pending) return pending
    return start(bot, 'agent')
  }

  function get(bot: string): { wsEndpoint: string; running: true } | null {
    const e = running.get(bot)
    return e ? { wsEndpoint: e.browser.wsEndpoint, running: true } : null
  }

  function touch(bot: string): void {
    const e = running.get(bot)
    if (e) e.lastActivityAt = now()
  }

  function setViewerCount(bot: string, count: number): void {
    const e = running.get(bot)
    if (!e) return
    e.viewerCount = Math.max(0, count)
    e.lastActivityAt = now()
  }

  function isOwnerControlled(bot: string): boolean {
    return signIns.has(bot) || maintenance.has(bot) || running.get(bot)?.hold.on === true
  }

  /** The browser running now is not the agent's (the owner's sign-in, or the daemon's own): nothing of it may reach the agent. */
  function isPrivate(bot: string): boolean {
    const e = running.get(bot)
    return signIns.has(bot) || maintenance.has(bot) || (e !== undefined && e.mode !== 'agent')
  }

  function setOwnerControlled(bot: string, on: boolean): void {
    const e = running.get(bot)
    if (!e) return
    // A browser started for the owner alone stays the owner's until sign-in mode ends.
    if (!on && e.mode !== 'agent') return
    e.hold.on = on
    if (on) {
      e.lastActivityAt = now()
      // Debugger state the agent set (breakpoints, pause on exceptions) would freeze the owner's page.
      e.gate?.dropAgents()
    }
  }

  async function stop(bot: string): Promise<boolean> {
    const activeStop = stopping.get(bot)
    if (activeStop) return activeStop
    const starting = inflight.get(bot)
    if (!starting && !running.has(bot)) return false
    const p = (async () => {
      if (starting) await starting.catch(() => {})
      const e = running.get(bot)
      if (!e) return false
      // The agent is out from here on, also while the cookies are read. With no sign-ins there is nothing to wait for.
      e.hold.on = true
      e.gate?.dropAgents()
      if (!e.discard && loadSites(rootOf(bot)).length) await keepSessionCookies(bot, e)
      removeIfSame(bot, e)
      await terminateBrowser(e.browser, opts.scheduleStopGrace ?? scheduleStopGrace)
      log(`daemon: BROWSER STOPPED ${bot}`)
      return true
    })().finally(() => {
      stopping.delete(bot)
    })
    stopping.set(bot, p)
    return p
  }

  /**
   * Sign-in mode. The agent's browser is closed, which ends every page, worker, script, binding and connection the
   * agent had in it; what the profile keeps that could run code is removed (SIGN_IN_SCRUB); a browser with no gate
   * opens the address for the owner. The agent's tools are refused until it ends. Returns the site.
   */
  async function beginSignIn(bot: string, rawUrl: string): Promise<{ ok: true; site: string } | { ok: false; error: string }> {
    const checked = checkNavigateUrl(rawUrl)
    if (!checked.ok) return checked
    const site = siteOf(checked.url)
    if (!site) return { ok: false, error: 'Enter an http or https address.' }
    if (signIns.has(bot)) return { ok: false, error: `Already signing in to ${signIns.get(bot)!.site}. Press Done or Cancel first.` }
    if (maintenance.has(bot)) return { ok: false, error: 'The browser is busy signing a site out. Try again in a moment.' }
    // Set first: from here on the agent's tools are refused, before its browser is even closed.
    signIns.set(bot, { site, startedAt: now(), lastInputAt: now() })
    try {
      await stop(bot)
      await start(bot, 'sign-in', checked.url)
    } catch (err) {
      signIns.delete(bot)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    log(`daemon: BROWSER SIGN-IN ${bot} started for ${site}`)
    return { ok: true, site }
  }

  /** The owner did something in sign-in mode: its idle clock starts again. */
  function touchSignIn(bot: string): void {
    const s = signIns.get(bot)
    if (s) s.lastInputAt = now()
  }

  function signingIn(bot: string): { site: string; startedAt: number } | null {
    const s = signIns.get(bot)
    return s ? { site: s.site, startedAt: s.startedAt } : null
  }

  /**
   * End sign-in mode. Done records the site (after which its session cookies are kept), then the owner's browser is
   * closed either way, so no page of the sign-in is left for the agent to read. The agent's next request gets a fresh
   * browser on the same profile.
   */
  async function endSignIn(bot: string, how: Exclude<SignInEnd, 'stopped'>): Promise<{ site: string } | null> {
    const s = signIns.get(bot)
    if (!s || s.ending) return null
    s.ending = true
    if (how === 'done') {
      const root = rootOf(bot)
      const e = running.get(bot)
      let also: string[] = []
      let alsoUnknown = false
      let origins: string[] = []
      if (e) {
        const ws = e.browser.wsEndpoint
        const [after, urls] = await Promise.all([within(ops.readCookies(ws)).catch(() => null), within(ops.openedUrls(ws)).catch(() => [] as string[])])
        if (after && s.before) also = cookieSitesChanged(s.before, after)
        else alsoUnknown = true
        if (alsoUnknown) log(`daemon: BROWSER SIGN-IN ${bot}: could not check which other sites were signed in to`)
        origins = [...new Set(urls.flatMap(u => originOf(u) ?? []))]
      }
      // The browser stopped meanwhile: that ended the sign-in, and nothing of it is kept.
      if (signIns.get(bot) !== s) return null
      // The list first: a crash after it shows a site with no sign-in, never a sign-in that is not listed.
      const listed = loadSites(root)
      try {
        saveSites(root, recordSignIn(listed, s.site, new Date(now()), { also, origins, alsoUnknown }))
        dropProfileBefore(root)
      } catch (err) {
        try { saveSites(root, listed) } catch { /* it was not written either */ }
        s.ending = false
        log(`daemon: BROWSER SIGN-IN ${bot}: Done could not be saved: ${err instanceof Error ? err.message : String(err)}`)
        throw new Error(SIGN_IN_NOT_SAVED)
      }
      if (e) e.discard = false
    }
    // Cleared before the stop, so the stop is not taken for a crash.
    signIns.delete(bot)
    await stop(bot)
    log(`daemon: BROWSER SIGN-IN ${bot} ended (${how === 'done' ? `signed in to ${s.site}` : how})`)
    opts.onSignInEnd?.(bot, s.site, how)
    return { site: s.site }
  }

  /** Run `fn` on a browser only the daemon is on (the agent waits), then close it. */
  async function privately<T>(bot: string, fn: (wsEndpoint: string) => Promise<T>): Promise<T> {
    if (signIns.has(bot)) throw new Error(FINISH_SIGN_IN_FIRST)
    if (maintenance.has(bot)) throw new Error('The browser is busy with the last change. Try again in a moment.')
    maintenance.add(bot)
    try {
      await stop(bot)
      await start(bot, 'private')
      const e = running.get(bot)
      if (!e) throw new Error(BROWSER_NOT_RUNNING)
      try {
        return await fn(e.browser.wsEndpoint)
      } finally {
        await stop(bot)
      }
    } finally {
      maintenance.delete(bot)
    }
  }

  /** Sign out of one site: its cookies and storage go, then the cookies are read again to check. */
  async function signOut(bot: string, site: string): Promise<{ site: string; removed: number; left: number }> {
    const root = rootOf(bot)
    const list = loadSites(root)
    const clear = sitesToClear(list, site)
    const opened = list.find(s => s.site === site)?.origins ?? []
    const r = await privately(bot, async ws => {
      const sum = { removed: 0, left: 0 }
      for (const one of clear) {
        const x = await within(ops.signOut(ws, one, opened), 20_000)
        sum.removed += x.removed
        sum.left += x.left
      }
      return sum
    })
    saveSessionCookies(root, loadSessionCookies(root).filter(c => !clear.some(one => cookieOnSite(c.domain, one))))
    // Still holding cookies: it stays in the list, so the owner can see it and try again.
    if (r.left === 0) saveSites(root, removeSite(loadSites(root), site))
    log(`daemon: BROWSER SIGN-OUT ${bot} ${site}: ${r.removed} cookie(s) removed, ${r.left} left`)
    return { site, removed: r.removed, left: r.left }
  }

  /** Forget everything: the whole profile and its lists are removed, and checked to be gone. */
  async function forgetEverything(bot: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (signIns.has(bot)) return { ok: false, error: FINISH_SIGN_IN_FIRST }
    if (maintenance.has(bot)) return { ok: false, error: 'The browser is busy with the last change. Try again in a moment.' }
    maintenance.add(bot)
    try {
      await stop(bot)
      const root = rootOf(bot)
      // Taking the reservation proves no browser is on the profile (a crashed one included) before it is removed.
      let lease: ProfileLease
      try { lease = reserveProfile(root, leaseDeps) } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) } }
      lease.release()
      rmSync(root, { recursive: true, force: true })
      if (existsSync(root)) return { ok: false, error: 'Some of the profile could not be removed. Nothing is running on it; try again.' }
      problems.delete(bot)
      log(`daemon: BROWSER FORGOTTEN ${bot}: the profile, its sign-ins and its cookies are removed`)
      return { ok: true }
    } finally {
      maintenance.delete(bot)
    }
  }

  /** The owner's list: the sites signed in to here, and how many cookies each still has (never their values). */
  async function sites(bot: string): Promise<{ sites: SiteStatus[]; signingIn: string | null; problem: string | null }> {
    const root = rootOf(bot)
    const list = loadSites(root)
    const s = signIns.get(bot)
    const e = running.get(bot)
    let domains: string[] | null = null
    let checked: CookieCheck = 'unknown'
    if (list.length && !s && !maintenance.has(bot)) {
      if (e) {
        domains = await within(ops.readCookies(e.browser.wsEndpoint)).then(cs => cs.map(c => c.domain)).catch(() => null)
        checked = 'live'
      } else if (!inflight.has(bot)) {
        const disk = onDisk(join(root, 'profile'))
        // Session cookies are not in Chrome's database once it stops: they are in our own file until the next start.
        domains = disk ? [...disk, ...loadSessionCookies(root).map(c => c.domain)] : null
        checked = 'disk'
      }
    }
    return { sites: siteStatuses(list, domains, checked), signingIn: s?.site ?? null, problem: problems.get(bot) ?? null }
  }

  /** The names only: what the agent may know. */
  function siteNames(bot: string): string[] {
    return loadSites(rootOf(bot)).map(s => s.site)
  }

  async function sweepIdle(): Promise<string[]> {
    const stopped: string[] = []
    for (const [bot, s] of [...signIns.entries()]) {
      if (now() - s.lastInputAt >= signInIdleMs && (await endSignIn(bot, 'idle'))) stopped.push(bot)
    }
    const isIdle = (entry: Entry) => entry.viewerCount === 0 && !entry.hold.on && now() - entry.lastActivityAt >= idleMs
    for (const [bot, e] of [...running.entries()]) {
      if (!isIdle(e)) {
        // A browser in use keeps its session cookies on disk as it goes, so a crash loses at most a minute.
        if (e.mode === 'agent' && !e.hold.on) await keepSessionCookies(bot, e)
        continue
      }
      const attached = await hasAttachedCdpClient(e.browser.wsEndpoint, opts.connectCdp)
      // While probing, a viewer or endpoint request may have arrived, or the browser may have changed.
      if (running.get(bot) !== e || !isIdle(e)) continue
      if (attached) {
        e.lastActivityAt = now()
        await keepSessionCookies(bot, e)
      } else if (await stop(bot)) {
        stopped.push(bot)
      }
    }
    return stopped
  }

  async function stopAll(): Promise<void> {
    const bots = new Set([...running.keys(), ...inflight.keys(), ...stopping.keys()])
    signIns.clear()
    await Promise.all([...bots].map(bot => stop(bot)))
  }

  function list(): string[] {
    return [...running.keys()]
  }

  return {
    ensure, get, touch, setViewerCount, isOwnerControlled, isPrivate, setOwnerControlled, stop, sweepIdle, stopAll, list,
    beginSignIn, endSignIn, touchSignIn, signingIn, signOut, forgetEverything, sites, siteNames,
  }
}
