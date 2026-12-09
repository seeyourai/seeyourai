// Per-agent headless browser lifecycle, owned by the daemon.
//
// Launches `chrome-headless-shell` ONLY (never Google Chrome.app or Chrome for Testing.app,
// which trigger macOS permission prompts), bound to 127.0.0.1 on an ephemeral port, with a
// per-agent profile under `<seeyouraiHome>/data/<bot>/browser/`. Stops automatically after
// an idle period when no live-view viewer or CDP client is attached.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { hasAttachedCdpClient, type CdpConnector } from './cdp-screencast.ts'

export const DEFAULT_IDLE_MS = 10 * 60 * 1000
const DEFAULT_STOP_GRACE_MS = 2_000

const SHELL_NAMES = new Set(['chrome-headless-shell', 'chrome-headless-shell.exe'])

const CACHE_SUBPATHS = [
  'chrome-headless-shell-mac-arm64/chrome-headless-shell',
  'chrome-headless-shell-mac-x64/chrome-headless-shell',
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

export interface SpawnedBrowser {
  wsEndpoint: string
  pid?: number
  exited: Promise<number>
  kill: (signal?: NodeJS.Signals) => void
}

const DEVTOOLS_RE = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/\S+)/

/** Spawn `chrome-headless-shell` on 127.0.0.1 with an ephemeral debugging port and wait for its CDP WS URL. */
export async function launchHeadlessShell(opts: {
  binary?: string
  profileDir: string
  timeoutMs?: number
  env?: Record<string, string | undefined>
}): Promise<SpawnedBrowser> {
  const binary = opts.binary ?? findHeadlessShell(opts.env)
  const timeoutMs = opts.timeoutMs ?? 10_000
  mkdirSync(opts.profileDir, { recursive: true })

  const proc = Bun.spawn(
    [
      binary,
      '--headless',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      `--user-data-dir=${opts.profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--hide-scrollbars',
    ],
    {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'pipe',
    },
  )

  const kill = (signal: NodeJS.Signals = 'SIGTERM') => {
    try { proc.kill(signal) } catch { /* already exited */ }
  }

  const wsEndpoint = await new Promise<string>((resolve, reject) => {
    let settled = false
    let buf = ''
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error(`chrome-headless-shell did not report a DevTools endpoint within ${timeoutMs}ms`))
    }, timeoutMs)

    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err instanceof Error ? err : new Error(String(err)))
    }

    void proc.exited.then(code => {
      fail(new Error(`chrome-headless-shell exited early with code ${code}${buf ? `: ${buf.slice(-300)}` : ''}`))
    })

    const reader = proc.stderr.getReader()
    const dec = new TextDecoder()
    const pump = async () => {
      try {
        while (!settled) {
          const { value, done } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          const m = DEVTOOLS_RE.exec(buf)
          if (m) {
            settled = true
            clearTimeout(timer)
            void reader.cancel().catch(() => {})
            resolve(m[1]!)
            return
          }
          if (buf.length > 32_768) buf = buf.slice(-16_384)
        }
      } catch (err) {
        fail(err)
      }
    }
    void pump()
  }).catch(async err => {
    await terminateBrowser({ exited: proc.exited, kill }, scheduleStopGrace)
    throw err
  })

  return { wsEndpoint, pid: proc.pid, exited: proc.exited, kill }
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

export type AgentBrowserManager = ReturnType<typeof createAgentBrowserManager>

export function createAgentBrowserManager(opts: AgentBrowserManagerOpts) {
  const now = opts.now ?? Date.now
  const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS
  const log = opts.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const spawn =
    opts.spawn ??
    (({ profileDir }: { bot: string; profileDir: string }) => launchHeadlessShell({ profileDir }))
  const running = new Map<string, Entry>()
  const inflight = new Map<string, Promise<{ wsEndpoint: string; running: true }>>()
  const stopping = new Map<string, Promise<boolean>>()

  const removeIfSame = (bot: string, entry: Entry) => {
    if (running.get(bot) !== entry) return
    running.delete(bot)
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
      existing.lastActivityAt = now()
      return { wsEndpoint: existing.browser.wsEndpoint, running: true }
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
      const entry: Entry = { bot, browser, lastActivityAt: now(), viewerCount: 0 }
      running.set(bot, entry)
      void browser.exited.then(() => {
        releaseProfile()
        if (running.get(bot) === entry) {
          log(`daemon: BROWSER EXITED ${bot}`)
          removeIfSame(bot, entry)
        }
      })
      log(`daemon: BROWSER STARTED ${bot} (${browser.wsEndpoint})`)
      opts.onStart?.(bot, browser.wsEndpoint)
      return { wsEndpoint: browser.wsEndpoint, running: true as const }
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
    const isIdle = (entry: Entry) => entry.viewerCount === 0 && now() - entry.lastActivityAt >= idleMs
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

  return { ensure, get, touch, setViewerCount, stop, sweepIdle, stopAll, list }
}
