// Per-agent headless browser lifecycle, owned by the daemon.
//
// Launches `chrome-headless-shell` ONLY (never Google Chrome.app or Chrome for Testing.app,
// which trigger macOS permission prompts), bound to 127.0.0.1 on an ephemeral port, with a
// per-agent profile under `<seeyouraiHome>/data/<bot>/browser/`. Stops automatically after
// an idle period when no live-view viewer or CDP client is attached.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { openCdpGate, type CdpGate } from './cdp-gate.ts'
import { launchOnPipe } from './cdp-pipe.ts'
import { findFfmpeg } from './video-encoder.ts'
import { OWNER_USING_BROWSER } from './controls.ts'
import { hasAttachedCdpClient, type CdpConnector } from './cdp-screencast.ts'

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

function reserveProfile(root: string): { profileDir: string; release: () => void } {
  const profileDir = join(root, 'profile')
  const lease = join(root, 'active')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  // Reserve before spawning and release after exit. A daemon crash leaves the lease in place.
  // Use a fresh profile in that case. The orphan may still be using the original directory.
  try {
    mkdirSync(lease)
    return { profileDir, release: () => rmdirSync(lease) }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    const recoveryDir = mkdtempSync(join(root, 'recovery-'))
    return { profileDir: recoveryDir, release: () => rmSync(recoveryDir, { recursive: true, force: true }) }
  }
}

interface Entry {
  bot: string
  browser: SpawnedBrowser
  /** What the agent's tools connect to. Commands fail here while `hold.on` is set. */
  gate: CdpGate
  /** Shared with the gate so a connection that is already open sees the change at once. */
  hold: { on: boolean }
  lastActivityAt: number
  viewerCount: number
}

export interface AgentBrowserManagerOpts {
  seeyouraiHome: string
  idleMs?: number
  scheduleStopGrace?: StopGrace
  now?: () => number
  spawn?: (o: { bot: string; profileDir: string }) => Promise<SpawnedBrowser>
  connectCdp?: CdpConnector
  onStart?: (bot: string, wsEndpoint: string) => void
  onStop?: (bot: string) => void
  log?: (line: string) => void
}

/** The manager's own way to start a browser: the 2x compositor only where ffmpeg can turn it into video. */
export function defaultSpawn(
  deps: { hasFfmpeg?: () => boolean; launch?: typeof launchHeadlessShell } = {},
): (o: { bot: string; profileDir: string }) => Promise<SpawnedBrowser> {
  const hasFfmpeg = deps.hasFfmpeg ?? (() => findFfmpeg() !== null)
  const launch = deps.launch ?? launchHeadlessShell
  return ({ profileDir }) => launch({ profileDir, highDpi: hasFfmpeg() })
}

export type AgentBrowserManager = ReturnType<typeof createAgentBrowserManager>

export function createAgentBrowserManager(opts: AgentBrowserManagerOpts) {
  const now = opts.now ?? Date.now
  const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS
  const log = opts.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const spawn = opts.spawn ?? defaultSpawn()
  const running = new Map<string, Entry>()
  const inflight = new Map<string, Promise<{ wsEndpoint: string; running: true }>>()
  const stopping = new Map<string, Promise<boolean>>()

  const removeIfSame = (bot: string, entry: Entry) => {
    if (running.get(bot) !== entry) return
    running.delete(bot)
    entry.gate.close()
    opts.onStop?.(bot)
  }

  async function ensure(bot: string): Promise<{ wsEndpoint: string; running: true }> {
    const activeStop = stopping.get(bot)
    if (activeStop) {
      await activeStop
      return ensure(bot)
    }
    const existing = running.get(bot)
    if (existing) {
      if (existing.hold.on) throw new Error(OWNER_USING_BROWSER)
      existing.lastActivityAt = now()
      return { wsEndpoint: existing.gate.url, running: true }
    }
    const pending = inflight.get(bot)
    if (pending) return pending

    const p = (async () => {
      const { profileDir, release } = reserveProfile(browserProfileDir(opts.seeyouraiHome, bot))
      const releaseProfile = () => {
        try { release() } catch (err) { log(`daemon: BROWSER PROFILE ${bot}: ${err}`) }
      }
      const browser = await spawn({ bot, profileDir }).catch(err => {
        releaseProfile()
        throw err
      })
      const hold = { on: false }
      // The owner's screencast keeps `browser.wsEndpoint` (Chrome itself). Agents get the gate.
      let gate: CdpGate
      try {
        gate = openCdpGate({ upstream: browser.wsEndpoint, blocked: () => hold.on })
      } catch (err) {
        releaseProfile()
        await terminateBrowser(browser, opts.scheduleStopGrace ?? scheduleStopGrace)
        throw err
      }
      const entry: Entry = { bot, browser, gate, hold, lastActivityAt: now(), viewerCount: 0 }
      running.set(bot, entry)
      void browser.exited.then(() => {
        releaseProfile()
        if (running.get(bot) === entry) {
          log(`daemon: BROWSER EXITED ${bot}`)
          removeIfSame(bot, entry)
        }
      })
      log(`daemon: BROWSER STARTED ${bot} (${gate.url})`)
      opts.onStart?.(bot, browser.wsEndpoint)
      return { wsEndpoint: gate.url, running: true as const }
    })().finally(() => {
      inflight.delete(bot)
    })

    inflight.set(bot, p)
    return p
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
    return running.get(bot)?.hold.on === true
  }

  function setOwnerControlled(bot: string, on: boolean): void {
    const e = running.get(bot)
    if (!e) return
    e.hold.on = on
    if (on) {
      e.lastActivityAt = now()
      // Debugger state the agent set (breakpoints, pause on exceptions) would freeze the owner's page.
      e.gate.dropAgents()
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

  async function sweepIdle(): Promise<string[]> {
    const stopped: string[] = []
    const isIdle = (entry: Entry) => entry.viewerCount === 0 && !entry.hold.on && now() - entry.lastActivityAt >= idleMs
    for (const [bot, e] of [...running.entries()]) {
      if (!isIdle(e)) continue
      const attached = await hasAttachedCdpClient(e.browser.wsEndpoint, opts.connectCdp)
      // While probing, a viewer or endpoint request may have arrived, or the browser may have changed.
      if (running.get(bot) !== e || !isIdle(e)) continue
      if (attached) {
        e.lastActivityAt = now()
      } else if (await stop(bot)) {
        stopped.push(bot)
      }
    }
    return stopped
  }

  async function stopAll(): Promise<void> {
    const bots = new Set([...running.keys(), ...inflight.keys(), ...stopping.keys()])
    await Promise.all([...bots].map(bot => stop(bot)))
  }

  function list(): string[] {
    return [...running.keys()]
  }

  return { ensure, get, touch, setViewerCount, isOwnerControlled, setOwnerControlled, stop, sweepIdle, stopAll, list }
}
