import { AI_TOOLS, type AiSetup } from '../../../src/ai-setup/types.ts'
// What every example machine needs, for stages/*.ts: the fence that keeps the dashboard's
// process off the network, stand-in programs on its PATH, and startDaemon with everything that
// would reach the real machine answered here. Runs only in the stage's own process
// (lib/stage-server.ts), whose HOME, PATH and SEEYOURAI_HOME are all inside the stage's folder.

import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { exampleInsights, warmed } from './example-machine.ts'

export const REPO = resolve(import.meta.dir, '../../..')
export const MIN = 60_000
export const HOUR = 60 * MIN

/** What the stage's serve() is handed. */
export interface StageCtx {
  /** The stage's folder: HOME of its process. */
  root: string
  port: number
  /** The fixed moment of every picture (lib/clock.ts). */
  now: number
  host: string
  arg?: string
}

/** The made-up host's tailnet address: discovery finds this dashboard there, over loopback. */
export const TAILNET_IP = '100.64.0.1'

const realFetch = globalThis.fetch

/**
 * Nothing leaves this machine. The host's own tailnet address is this dashboard (over loopback);
 * `answer` may answer an address itself (another computer's dashboard, Telegram's getMe); every
 * other address off loopback is refused. Called again, it replaces the last fence.
 */
export function fence(answer?: (url: URL) => Response | Promise<Response> | undefined): void {
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => {
    const url = new URL(typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)
    const own = answer?.(url)
    if (own) return Promise.resolve(own)
    if (url.hostname === TAILNET_IP) url.hostname = '127.0.0.1'
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return Promise.reject(new Error(`example dashboard: no network (${url.host})`))
    return realFetch(typeof u === 'object' && 'url' in u ? new Request(url.href, u) : url, o)
  }) as typeof fetch
}

/** The real fetch, for a stage that asks its own dashboard something once it is up. */
export const loopbackFetch = (path: string, port: number) => realFetch(`http://127.0.0.1:${port}${path}`)

/** A folder of stand-in programs (the stage's PATH), with `sh` to write one. */
export function standIns(root: string) {
  const bin = join(root, 'bin')
  mkdirSync(bin, { recursive: true })
  const sh = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return { bin, sh, link: (name: string, to: string) => symlinkSync(to, join(bin, name)) }
}

/** `tailscale status`, `hostname` and `ifconfig` of a made-up host at an example tailnet address. */
export function hostStandIns(sh: (name: string, body: string) => void, host: string, peers: Record<string, unknown> = {}, ip = TAILNET_IP): void {
  const status = JSON.stringify({ Self: { HostName: host, DNSName: `${host}.example.`, TailscaleIPs: [ip], OS: 'macOS', Online: true }, Peer: peers })
  sh('tailscale', `case "$*" in *status*) printf '%s\\n' '${status}' ;; *) exit 1 ;; esac`)
  sh('hostname', `echo ${host}`)
  sh('ifconfig', `printf '\\tinet 127.0.0.1 netmask 0xff000000\\n\\tinet ${ip} netmask 0xffffffff\\n'`)
}

/** A process start time as `ps -o lstart` prints it: `Wed Dec  2 07:53:00 2026`. */
export function lstart(t: number): string {
  const d = new Date(t)
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]
  return `${day} ${mon} ${String(d.getUTCDate()).padStart(2, ' ')} ${d.toISOString().slice(11, 19)} ${d.getUTCFullYear()}`
}

/** `ps` in the shape proc.ts reads (pid ppid pgid stat lstart command), from [pid, ppid, command] rows. */
export function psStandIn(sh: (name: string, body: string) => void, rows: (readonly [number, number, string])[], started: number): void {
  const at = lstart(started)
  const lines = rows.map(([pid, ppid, cmd]) => `${pid} ${ppid} ${pid} S ${at} ${cmd}`)
  sh('ps', lines.length ? `printf '%s\\n' ${lines.map(r => `'${r}'`).join(' ')}` : 'exit 0')
}

const voice = (transcribe: boolean) => ({
  config: {},
  availability: () => ({ transcribe: { ok: transcribe, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }),
  speak: async () => new Uint8Array(),
  render: async () => ({ audio: new Uint8Array(), engine: 'none' }),
  pending: 0,
  close: async () => {},
})

const CLAUDE = { which: () => '/usr/local/bin/claude', path: async () => null }
const NO = async () => ({ code: 1, stdout: '', stderr: '' })

/** A machine that answers "no" to everything: nothing is installed, nothing runs. */
export const noMachine = (root: string) => ({
  which: () => null, exec: NO, newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'none', tmuxPath: async () => null, env: {}, home: root,
})

export interface ExampleOpts {
  ctx: StageCtx
  hasSession: (session: string) => boolean
  /** What a bot's screen shows (tmux capture-pane). */
  capture?: (session: string) => string
  remotePeers?: () => Promise<unknown[]>
  remoteFetch?: (url: string) => Promise<Response>
  /** What the machine checks are answered with; noMachine() when absent. */
  machine?: object
  /** Whether speech to text reads as set up. Default yes. */
  transcribe?: boolean
  /** Merged into botAdmin. */
  botAdmin?: Record<string, unknown>
  /** Merged into startDaemon's options. */
  extra?: Record<string, unknown>
  home?: string
  botsDir?: string
  harnessDir?: string
  /** The version this computer says it runs. Default '2026.12.99'. */
  version?: string
}

/** The real dashboard (startDaemon) on the example machine, on 127.0.0.1 only. */
export async function startExample(o: ExampleOpts): Promise<void> {
  const { startDaemon } = await import('../../../src/commands/daemon.ts')
  const { root, port } = o.ctx
  const home = o.home ?? join(root, '.seeyourai')
  const botsDir = o.botsDir ?? join(home, 'bots')
  // Discovery is off under the test sandbox; what it would find on the example tailnet is this
  // computer, with its bots.
  const findComputers = async () => [{
    name: o.ctx.host, hostname: o.ctx.host, ip: TAILNET_IP, os: 'macOS', port, online: true, reachable: true, self: true, version: o.version ?? '2026.12.99', rttMs: 1,
    bots: await Promise.all(readdirSync(botsDir).filter(f => f.endsWith('.env')).sort().map(async f => {
      const name = f.slice(0, -4)
      return { name, status: (await o.hasSession(name)) ? 'RUNNING' : 'stopped' }
    })),
  }]
  await startDaemon({
    port,
    // Peer discovery probes this port, so it finds this example dashboard, never a real one.
    peerPort: port,
    hostname: '127.0.0.1',
    botsDir,
    findComputers,
    readAiSetup: async (): Promise<AiSetup> => ({
      computer: o.ctx.host,
      readAt: new Date(o.ctx.now).toISOString(),
      tools: AI_TOOLS.map(id => ({ id, installed: null, signedIn: 'unknown', usage: null, models: [] })),
    }),
    seeyouraiHome: home,
    harnessDir: o.harnessDir ?? REPO,
    hasSession: async (s: string) => o.hasSession(s),
    version: o.version ?? '2026.12.99',
    startedOn: null,
    tlsAutoRenew: false,
    appApiPort: null,
    ownerName: null,
    voice: voice(o.transcribe ?? true),
    remotePeers: o.remotePeers ?? (async () => []),
    remoteFetch: o.remoteFetch ?? (async () => new Response('not here', { status: 404 })),
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] },
    peerAccess: {},
    verifyHost: async () => null,
    botAdmin: {
      ready: { ...CLAUDE, capture: async (s: string) => o.capture?.(s) ?? '' },
      lifecycle: { platform: 'darwin', uid: 501, ready: CLAUDE, env: {}, watchdogCommand: ['watchdog'], exec: NO, sleep: async () => {} },
      machine: o.machine ?? noMachine(root),
      ...o.botAdmin,
    },
    // The example machine has no real install to check: its update check answers "up to date".
    harnessUpdate: { plan: async (dir: string) => ({ kind: 'plan', plan: { dir, branch: 'main', target: 'origin/main', oldSha: 'a'.repeat(40), newSha: 'a'.repeat(40), commits: [], ahead: 0, behind: 0, upToDate: true, depsChanged: false, move: { kind: 'ff', branch: 'main' } } }) },
    // Invented disk, specs and uptime for every stage; a stage's own `insights` in extra wins.
    insights: await warmed(exampleInsights(o.ctx.host, o.ctx.now)),
    // This machine's own CPU and memory are never in a picture; a stage that shows them gives its own.
    readMachine: false,
    ...o.extra,
  } as unknown as Parameters<typeof startDaemon>[0])
}
