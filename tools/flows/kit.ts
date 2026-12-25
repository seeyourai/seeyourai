// The owner-flow tests' kit: a brand-new seeyourai home, the real dashboard started in this
// process on a free port, and a headless browser to drive it the way the owner does.
//
// Nothing real is touched. The home is a temp folder; HOME-relative things (launchd, tmux, the
// OS service) are stand-ins handed to the daemon; the ports are ephemeral (0) or from tests'
// own range; the browser is chrome-headless-shell (found by browser/agent-browser.ts), never Chrome.app.
// Time: nothing sleeps. A sign-in "5 minutes ago" is made by moving the session's stamp back in
// the auth file (ageSessions), which is what the daemon reads on the next request.
//
// Run: `bun run flows` from the repository root (its bunfig preload keeps a run off the real home).

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { startDaemon, type DaemonOpts, type DaemonServer } from '../../src/commands/daemon.ts'
import { hashPassword, loadAuth, saveAuth, updateAuth } from '../../src/access/auth-store.ts'
import { settleAccessProfile } from '../../src/access/access-profile.ts'
import { provisionSelfSigned } from '../../src/access/tls-cert.ts'
import { chromium } from 'playwright-core'
import { findHeadlessShell } from '../../src/browser/agent-browser.ts'
import { mkdtemp } from '../../tests/tmp.ts'
import { tlsTestPort } from '../../tests/fixtures/tls-port.ts'

export const REPO = join(import.meta.dir, '../..')
/** The made-up PIN the example owner chose. */
export const PIN = '482913'
/** The phone's address as the dashboard sees it (a documentation address; the browser says it in a header, as a proxy would). */
export const PHONE_ADDRESS = '192.0.2.10'
export const PHONE_UA = 'Mozilla/5.0 (Linux; Android 15; Example Phone) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'

const CLAUDE = { which: () => '/usr/local/bin/claude', path: async () => null }
const NO = async () => ({ code: 1, stdout: '', stderr: '' })
const voice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0, close: async () => {},
} as unknown as NonNullable<DaemonOpts['voice']>

export interface Install {
  root: string
  home: string
  authDir: string
  /** The dashboard, as the owner types it on the computer itself. */
  local: () => string
  /** The same dashboard, as a phone on the network reaches it (a name that is not this computer's own). */
  remote: () => string
  /** The same, over https (a self-signed certificate, which the test browsers accept). */
  secure: () => string
  /** The agents that have a running tmux session (a stand-in for tmux). */
  sessions: Set<string>
  /** What the stand-in service manager and tmux were asked to do. */
  calls: string[]
  /** What the stand-in for GitHub says of every repo a Claude cloud account is given, and what it was asked. */
  github: { private: boolean; protected: boolean; asked: string[] }
  /** Stop the dashboard: the computer restarts. Nothing of the agents survives, as with tmux after a reboot. */
  stop: () => Promise<void>
  /** Start the dashboard again over the same home. */
  start: () => Promise<void>
}

/** A new install: a locked home with one agent declared, and the dashboard up. `https`: with a certificate, so an https address answers too. */
export async function newInstall(o: { https?: boolean } = {}): Promise<Install> {
  const root = await mkdtemp(join(tmpdir(), 'sya-flow-'))
  const home = join(root, '.seeyourai')
  const bots = join(home, 'bots')
  const agentDir = join(root, 'helperbot')
  // First, before anything is written to the home: this is what `seeyourai` does on a new install (src/cli.ts).
  await settleAccessProfile(home, 'locked')
  mkdirSync(bots, { recursive: true })
  mkdirSync(agentDir, { recursive: true })
  writeFileSync(join(agentDir, 'AGENTS.md'), '# helperbot\nAn example agent.\n')
  writeFileSync(join(bots, 'helperbot.env'), `BOT_DIR=${agentDir}\n`)
  if (o.https) await provisionSelfSigned({ tlsDir: join(home, 'tls'), lanIps: [], hostname: 'demo-host' })
  const sessions = new Set<string>()
  const calls: string[] = []
  const github: Install['github'] = { private: true, protected: true, asked: [] }
  // A sandboxed check says which ports may be used.
  const [webPort = 0, httpsPort] = (process.env.CHECK_PORTS ?? '').split(' ').filter(Boolean).map(Number)
  const tlsPort = httpsPort ?? tlsTestPort()
  let server: DaemonServer | undefined
  let port = webPort
  const start = async () => {
    process.env.SEEYOURAI_TLS_PORT = String(tlsPort)
    // The made-up name a phone reaches this computer by.
    process.env.SEEYOURAI_DASHBOARD_HOSTS = 'demo-host'
    server = await startDaemon({
      port, hostname: '127.0.0.1', botsDir: bots, seeyouraiHome: home, harnessDir: REPO, version: 'flow-test', startedOn: null,
      // A new install, which is what `seeyourai daemon` settles on first: every browser signs in, Terminal is off.
      freshInstallProfile: 'locked',
      hasSession: async (s: string) => sessions.has(s),
      tlsAutoRenew: false, appApiPort: null, ownerName: null, voice, peerAccess: {}, remotePeers: async () => [], findComputers: async () => [],
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      loginOnly: { cidrs: [], invalid: [] }, verifyHost: async () => null,
      workerPort: null, workerService: false, localRunner: false, cloudRunner: false, boardWatch: false,
      cloud: {
        githubToken: async () => null,
        fetch: async (url: string) => { github.asked.push(url); return Response.json(url.includes('/branches/') ? { protected: github.protected } : { private: github.private, default_branch: 'main' }) },
      },
      botAdmin: {
        ready: { ...CLAUDE, capture: async () => '❯ ', channels: async () => [] },
        lifecycle: {
          platform: 'darwin', uid: 501, serviceDir: join(root, 'services'), ready: CLAUDE, env: {}, watchdogCommand: ['watchdog'],
          exec: async (cmd: string[]) => { calls.push(cmd.join(' ')); return cmd[1] === 'print' ? { code: 113, stdout: '', stderr: '' } : { code: 0, stdout: '', stderr: '' } },
          killSession: async (s: string) => sessions.delete(s),
          sessionHome: async () => null,
          newSession: async (s: string) => { calls.push(`tmux new-session ${s}`); if (sessions.has(s)) return false; sessions.add(s); return true },
          currentSession: async () => null, tmuxAvailable: () => true, sleep: async () => {},
        },
        machine: { which: () => null, exec: NO, newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'none', tmuxPath: async () => null, unitPath: () => join(root, 'none'), env: {}, home: root },
      },
    } as unknown as DaemonOpts)
    port = server.port
  }
  await start()
  return {
    root, home, authDir: join(home, 'auth'), sessions, calls, github,
    local: () => `http://localhost:${port}`,
    remote: () => `http://demo-host:${port}`,
    secure: () => `https://demo-host:${tlsPort}`,
    stop: async () => { server?.stop(); server = undefined; sessions.clear() },
    start,
  }
}

/** The owner has chosen a PIN, as `seeyourai auth pin` does (and sign-in is required, which a new Locked install has). */
export async function setPin(home: string, pin = PIN): Promise<void> {
  const dir = join(home, 'auth')
  await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: await hashPassword(pin) })
}

/**
 * Make every sign-in on this install older by `ms`: the 5-minute proof window (FRESH_PROOF_MS)
 * runs out without waiting for it. The daemon reads the stamp from the auth file on each request.
 */
export async function ageSessions(home: string, ms: number): Promise<void> {
  await updateAuth(join(home, 'auth'), s => ({
    ...s,
    sessions: Object.fromEntries(Object.entries(s.sessions).map(([k, v]) => [k, { ...v, createdAt: v.createdAt - ms }])),
  }))
}

// ---- the browser ----

// chrome-headless-shell only (the finder never returns Chrome.app). The made-up name of this computer, for a phone, resolves to loopback in this browser only.
const HOSTS = ['--mute-audio', '--host-resolver-rules=MAP demo-host 127.0.0.1']
let shared: Promise<Browser> | undefined
/** One headless browser for the whole run. */
export const browser = (): Promise<Browser> => (shared ??= chromium.launch({ executablePath: process.env.CHECK_BROWSER || findHeadlessShell(), headless: true, args: HOSTS }))
export async function closeBrowser(): Promise<void> { if (shared) { await (await shared).close(); shared = undefined } }

export interface Seat {
  ctx: BrowserContext
  page: Page
}

/**
 * A person's browser: its own cookies, as a second device. `phone`: a phone's size, touch and user agent.
 * `onPage` keeps every page for the failure picture.
 */
export async function seat(o: { phone?: boolean; keep: Page[] }): Promise<Seat> {
  const b = await browser()
  const ctx = await b.newContext({
    viewport: o.phone ? { width: 390, height: 780 } : { width: 1280, height: 800 },
    isMobile: !!o.phone, hasTouch: !!o.phone, ...(o.phone ? { userAgent: PHONE_UA } : {}),
    ignoreHTTPSErrors: true, ...(o.phone ? { extraHTTPHeaders: { 'x-forwarded-for': PHONE_ADDRESS } } : {}), timezoneId: 'UTC', locale: 'en-US', colorScheme: 'dark',
  })
  const page = await ctx.newPage()
  o.keep.push(page)
  return { ctx, page }
}

/** The text of the page, for a message that says where it stopped. */
export const textOf = (page: Page): Promise<string> => page.evaluate<string>("document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 700)")

/**
 * Wait until `read()` says `want`, asking again straight away each time (no fixed wait): for a
 * thing another process does (the dashboard starting an agent) that the page does not announce.
 */
export async function until<T>(read: () => T | Promise<T>, want: T, ms = 15_000): Promise<void> {
  const end = performance.now() + ms
  let last = await read()
  while (last !== want && performance.now() < end) { await Bun.sleep(20); last = await read() }
  if (last !== want) throw new Error(`still ${String(last)} after ${ms} ms, wanted ${String(want)}`)
}

/** Takes a picture of each page into `root`, named for the flow. */
export async function shootAll(root: string, name: string, pages: Page[]): Promise<string[]> {
  const out: string[] = []
  for (const [i, p] of pages.entries()) {
    if (p.isClosed()) continue
    const file = join(root, `FAILED-${name.replace(/[^a-z0-9]+/gi, '-')}-${i}.png`)
    await p.screenshot({ path: file, fullPage: false }).then(() => out.push(file), () => {})
  }
  return out.filter(existsSync)
}
