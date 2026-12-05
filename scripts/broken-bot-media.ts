// Makes the pictures of the help banner on a broken bot's page (components/BotHelp.tsx) from
// made-up data: a bot that keeps crashing, one that is not signed in to Claude, one whose
// Telegram is not connected, one that is stopped, and a healthy one, which has no banner:
//
//   bun scripts/broken-bot-media.ts                    all of them, desktop and phone
//   bun scripts/broken-bot-media.ts crash-loop healthy some, by scene name
//   bun scripts/broken-bot-media.ts --out DIR          somewhere else
//
// Built like scripts/dashboard-chat-media.ts: the real dashboard (startDaemon) runs in a process
// of its own, on an example home in /tmp/example-broken-bot with a clean environment, and PATH
// holds stand-ins for `tmux` (each bot's pane and when its session started), `ps` (the processes
// under it, so its channels read connected or not), `tailscale`, `hostname` and `ifconfig` (this
// host is `demo-host`). What the banner reads is what the harness keeps, written here as
// examples: each bot's watchdog log (.watchdog/harness.log), the channel give-up latch, and its
// mail folders (failed/ and inbox/). The crash-looping bot's log carries what Claude Code left
// on its screen after the exit code, as the watchdog writes it once it can read its screen.
//
// The dashboard listens on 127.0.0.1:4398 only, and probes that same port for peers, so it can
// never reach a real dashboard (4300-4302) nor dashboard-chat-media's (4396). Headless Chrome is
// driven over its DevTools protocol: SEEYOURAI_MEDIA_CHROME, else the system's. Pictures are
// encoded with `cwebp -q 88`. The page is checked for anything that is not example data before
// saving.

import { spawn, type Subprocess } from 'bun'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { timestamp } from '../src/lib/core/log.ts'

const ROOT = '/tmp/example-broken-bot'
const REPO = join(import.meta.dir, '..')
const HOST = 'demo-host'
/** Example addresses in the tailnet range. This host's is this dashboard (over loopback). */
const TAILNET_IP = '100.64.0.1'
/** Fixed and not a real dashboard's: discovery probes it and nothing else. */
const PORT = 4398

const VIEWPORTS = {
  desktop: { width: 1280, height: 800, mobile: false },
  phone: { width: 390, height: 844, mobile: true },
} as const
type Viewport = keyof typeof VIEWPORTS

/** What a scene shows. Each is pictured on a desktop and on a phone: `<file>-desktop.webp`, `<file>-phone.webp`. */
interface Scene {
  file: string
  path: string
  /** What the device remembers (localStorage). */
  prefs?: Record<string, string>
  /** A JS expression, truthy once the page is ready for the picture. */
  ready: string
  /** Run before the picture (then `after` is waited for). */
  act?: string
  after?: string
}

/** The page has drawn its data. */
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

/** A bot page has drawn, with its help banner of that kind. */
const helps = (kind: string) => `${drawn} && !!document.querySelector('.bot-tab.on') && document.querySelector('[data-testid="bot-help"]')?.getAttribute('data-kind') === ${JSON.stringify(kind)}`

const SCENES: Record<string, Scene> = {
  'crash-loop': { file: 'broken-bot-crash-loop', path: '/bot/loopbot', ready: helps('crash-loop') },
  'not-signed-in': { file: 'broken-bot-not-signed-in', path: '/bot/signinbot', ready: helps('login') },
  'channel-down': { file: 'broken-bot-channel-down', path: '/bot/homebot', ready: helps('channel') },
  stopped: { file: 'broken-bot-stopped', path: '/bot/sleepbot', ready: helps('stopped') },
  // Fine: one line above the tabs, no banner.
  healthy: {
    file: 'broken-bot-healthy', path: '/bot/helperbot',
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-banner"] .tag') && !document.querySelector('[data-testid="bot-help"]') && document.body.innerText.includes('pick up the parcel')`,
  },
}

// ---- the example machine and dashboard (runs as `bun scripts/dashboard-chat-media.ts --serve`) ----

const MIN = 60_000
const HOUR = 60 * MIN

/** Claude Code at its input box. */
const READY = [
  '> What is on the list for this afternoon?',
  '',
  '⏺ Three things: water the tomatoes, reply to the plumber, and pick up the parcel.',
  '',
  '────────────────────────────────────────────',
  '❯ ',
  '────────────────────────────────────────────',
]
/** Signed out: Claude Code answers every message with the same line. */
const SIGNED_OUT = ['> Good morning', '', '  ⎿  Not logged in · Please run /login', '', '────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────']
/** Between two crashes: what the agent left, and no input box. */
const CRASHED = ['Error: Invalid settings file .claude/settings.json: Expected "," or "}" at line 4', '']

const TELEGRAM = 'plugin:telegram@claude-plugins-official'
const ALL = `claude --channels ${TELEGRAM} --dangerously-load-development-channels server:mail server:web`
interface BotSpec {
  name: string; pane: number; emoji: string; cmd: string; procs: ('telegram' | 'mail' | 'web')[]; token?: string
  screen: string[]
  /** Not running at all. */
  stopped?: boolean
  /** Its watchdog log: [minutes ago, line]. */
  log: [number, string][]
  /** Mail not delivered (failed/), and waiting (inbox/): minutes ago. */
  failed?: number[]
  waiting?: number[]
  /** The watchdog gave up restarting its channel, minutes ago. */
  gaveUp?: number
}
const launch = (ago: number): [number, string][] => [[ago, 'delivery: channels (BOT_DELIVERY=auto)'], [ago, `launching: ${ALL}  (cwd=/srv/bots/example)`]]
/** Each fast exit as runWatchdogLoop writes it, with the words on its screen. */
const crash = (ago: number, n: number): [number, string][] => [
  ...launch(ago + 0.05),
  [ago, `agent exited with code 1 — on its screen: Error: Invalid settings file .claude/settings.json: Expected "," or "}" at line 4`],
  [ago, `agent exited after 2.1s (fast exit #${n}) — backing off ${Math.min(2 * 2 ** (n - 1), 60)}s before relaunch`],
]
const BOTS: BotSpec[] = [
  { name: 'helperbot', pane: 1000, emoji: '🧭', cmd: ALL, procs: ['telegram', 'mail', 'web'], token: '123456789:AAHexampleExampleExampleExample00', screen: READY,
    log: [[9 * 60, "started session 'helperbot'"], ...launch(9 * 60), [9 * 60 - 0.1, 'delivery: channels work (Claude Code registered their messages)']] },
  { name: 'loopbot', pane: 2000, emoji: '🔁', cmd: 'claude --dangerously-load-development-channels server:mail server:web', procs: [], screen: CRASHED,
    log: [[9 * 60, "started session 'loopbot'"], ...launch(9 * 60), [47, 'agent exited with code 0'], ...[46, 45, 43, 39, 31, 15, 1].flatMap((ago, i) => crash(ago, i + 1))],
    failed: [30], waiting: [12, 4] },
  { name: 'signinbot', pane: 3000, emoji: '🔑', cmd: ALL, procs: ['mail', 'web'], token: '987654321:AAHexampleExampleExampleExample11', screen: SIGNED_OUT,
    log: [[9 * 60, "started session 'signinbot'"], ...launch(9 * 60)] },
  { name: 'homebot', pane: 4000, emoji: '🏠', cmd: ALL, procs: ['mail', 'web'], token: '555555555:AAHexampleExampleExampleExample22', screen: READY,
    log: [[9 * 60, "started session 'homebot'"], ...launch(9 * 60),
      [8 * 60 + 55, `channel check: telegram@claude-plugins-official never spawned (attempt 1) — letting the launch settle for 240s, THEN relaunching once.`], [8 * 60 + 51, 'agent exited with code 143'], ...launch(8 * 60 + 51),
      [8 * 60 + 50, `channel check: telegram@claude-plugins-official never spawned (attempt 2) — letting the launch settle for 300s, THEN relaunching once.`], [8 * 60 + 45, 'agent exited with code 143'], ...launch(8 * 60 + 45),
      [8 * 60 + 44, `channel check: telegram@claude-plugins-official never spawned (attempt 3) — letting the launch settle for 300s, THEN relaunching once.`], [8 * 60 + 39, 'agent exited with code 143'], ...launch(8 * 60 + 39),
      [8 * 60 + 38, `channel check: telegram@claude-plugins-official FAILED TO SPAWN — GIVING UP on channel restarts. The agent is LEFT RUNNING.`]],
    gaveUp: 8 * 60 + 38 },
  { name: 'sleepbot', pane: 5000, emoji: '😴', cmd: 'claude --dangerously-load-development-channels server:mail server:web', procs: [], screen: [], stopped: true,
    log: [[26 * 60, "started session 'sleepbot'"], ...launch(26 * 60), [3 * 60 + 12, 'agent exited with code 143'], [3 * 60 + 12, 'watchdog received SIGTERM/SIGINT, exiting']],
    waiting: [90, 20] },
]

function exampleMachine(now: number): void {
  const home = join(ROOT, '.seeyourai')
  const botsDir = join(home, 'bots')
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(botsDir, { recursive: true })
  const bin = join(ROOT, 'bin')
  mkdirSync(bin)
  const iso = (ago: number) => new Date(now - ago).toISOString()

  for (const b of BOTS) {
    const dir = join(ROOT, 'bots', b.name)
    for (const d of ['memory', 'schedules', '.watchdog']) mkdirSync(join(dir, d), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n\nAn example bot.\n`)
    writeFileSync(join(dir, 'memory', 'MEMORY.md'), `- [Reminders](reminders.md) — reminders go out 30 minutes before\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, `BOT_CMD='${b.cmd}'`, `BOT_EMOJI=${b.emoji}`, ...(b.token ? [`TELEGRAM_BOT_TOKEN=${b.token}`] : [])].join('\n') + '\n')
    // What the watchdog keeps: its log (local time, as it writes it), the channel latch, the mail folders.
    writeFileSync(join(dir, '.watchdog', 'harness.log'), b.log.map(([ago, line]) => `[${timestamp(new Date(now - ago * MIN))}] ${line}`).join('\n') + '\n')
    if (b.gaveUp !== undefined) writeFileSync(join(dir, '.watchdog', 'channel_giveup_alerted'), `${iso(b.gaveUp * MIN)}\n`)
    const mail = (sub: string, agos: number[] = []) => {
      const d = join(home, 'mail', b.name, sub)
      mkdirSync(d, { recursive: true })
      agos.forEach((ago, i) => writeFileSync(join(d, `${now - ago * MIN}-example${i}.json`), JSON.stringify({ from: 'helperbot', to: b.name, subject: 'Example', body: 'An example letter.', id: `example${i}`, ts: iso(ago * MIN) })))
    }
    mail('failed', b.failed)
    mail('inbox', b.waiting)
  }

  // helperbot's chat thread.
  const d = join(home, 'channels', 'helperbot', 'web', 'threads')
  mkdirSync(d, { recursive: true })
  const msgs: ['in' | 'out', string, number][] = [
    ['in', 'What is on the list for this afternoon?', 40 * MIN],
    ['out', 'Three things: water the tomatoes, reply to the plumber, and pick up the parcel before five.', 39 * MIN],
  ]
  writeFileSync(join(d, 'voice.jsonl'), msgs.map(([direction, text, ago], i) => JSON.stringify({ id: `voice-${i}`, direction, text, ts: iso(ago) })).join('\n') + '\n')

  const sh = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  const started = Math.floor((now - 9 * HOUR) / 1000)
  const running = BOTS.filter(b => !b.stopped)
  // tmux: each running bot's pane and when its session started. Anything else: no server.
  sh('tmux', `args="$*"
case "$args" in
${running.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo ${started} ;;`).join('\n')}
  *) exit 1 ;;
esac`)
  // ps: under each pane, claude and the channels that really run.
  const at = 'Fri Dec  4 08:00:00 2026'
  const proc = {
    telegram: `bun ${ROOT}/.claude/plugins/cache/claude-plugins-official/telegram/0.0.0/server.ts`,
    mail: 'seeyourai internal channel mail',
    web: 'seeyourai internal channel web',
  }
  const rows = running.flatMap(b => [
    [b.pane, 1, '-zsh'], ...(b.procs.length ? [[b.pane + 1, b.pane, 'claude']] : []),
    ...b.procs.map((c, i) => [b.pane + 2 + i, b.pane + 1, proc[c]]),
  ]).map(([pid, ppid, cmd]) => `${pid} ${ppid} ${pid} S ${at} ${cmd}`)
  sh('ps', `printf '%s\\n' ${rows.map(r => `'${r}'`).join(' ')}`)
  // tailscale, hostname, ifconfig: this host is demo-host, at an example tailnet address.
  const status = JSON.stringify({ Self: { HostName: HOST, DNSName: `${HOST}.example.`, TailscaleIPs: [TAILNET_IP], OS: 'macOS', Online: true }, Peer: {} })
  sh('tailscale', `case "$*" in *status*) printf '%s\\n' '${status}' ;; *) exit 1 ;; esac`)
  sh('hostname', `echo ${HOST}`)
  sh('ifconfig', `printf '\\tinet 127.0.0.1 netmask 0xff000000\\n\\tinet ${TAILNET_IP} netmask 0xffffffff\\n'`)
}

async function serve(port: number): Promise<void> {
  const now = Date.now()
  exampleMachine(now)
  const realFetch = globalThis.fetch
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => {
    const url = new URL(typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)
    // This host's tailnet address is this dashboard; nothing else leaves.
    if (url.hostname === TAILNET_IP && typeof u !== 'object') { url.hostname = '127.0.0.1'; return realFetch(url.href, o) }
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return Promise.reject(new Error(`example dashboard: no network (${url.host})`))
    return realFetch(u as Request, o)
  }) as typeof fetch
  // Pages that name this machine from os.hostname(): the example host.
  const os = await import('node:os')
  ;(os.default as { hostname: () => string }).hostname = () => HOST

  const { startDaemon } = await import('../src/commands/daemon.ts')
  const home = join(ROOT, '.seeyourai')
  const voice = {
    config: {},
    availability: () => ({ transcribe: { ok: true, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
    transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
  }
  const claude = { which: () => '/usr/local/bin/claude', path: async () => null }
  const server = await startDaemon({
    port,
    // Peer discovery probes this port, so it finds this example dashboard, never a real one.
    peerPort: port,
    hostname: '127.0.0.1',
    botsDir: join(home, 'bots'),
    seeyouraiHome: home,
    harnessDir: REPO,
    hasSession: async (s: string) => BOTS.some(b => b.name === s && !b.stopped),
    version: 'example',
    startedOn: null,
    tlsAutoRenew: false,
    appApiPort: null,
    ownerName: null,
    voice,
    remotePeers: async () => [],
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] },
    peerAccess: {},
    verifyHost: async () => null,
    botAdmin: {
      ready: { ...claude, capture: async (session: string) => (BOTS.find(b => b.name === session)?.screen ?? READY).join('\n') },
      lifecycle: { platform: 'darwin', uid: 501, ready: claude, env: {}, watchdogCommand: ['watchdog'], exec: async () => ({ code: 1, stdout: '', stderr: '' }), sleep: async () => {} },
      machine: { which: () => null, exec: async () => ({ code: 1, stdout: '', stderr: '' }), newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'none', tmuxPath: async () => null, env: {}, home: ROOT },
    },
  } as unknown as Parameters<typeof startDaemon>[0])
  console.log(`READY ${server.port}`)
}

// ---- Chrome over its DevTools protocol ----

class Cdp {
  private id = 0
  private waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>()
  private constructor(private ws: WebSocket) {
    ws.onmessage = e => {
      const m = JSON.parse(String(e.data))
      const w = m.id !== undefined ? this.waiting.get(m.id) : undefined
      if (!w) return
      this.waiting.delete(m.id)
      if (m.error) w.fail(new Error(m.error.message)); else w.ok(m.result)
    }
  }
  static open(url: string): Promise<Cdp> {
    const ws = new WebSocket(url)
    return new Promise((ok, fail) => { ws.onopen = () => ok(new Cdp(ws)); ws.onerror = () => fail(new Error(`cannot reach Chrome at ${url}`)) })
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    return new Promise((ok, fail) => this.waiting.set(id, { ok, fail }))
  }
  close() { this.ws.close() }
}

function chromePath(): string {
  const c = [process.env.SEEYOURAI_MEDIA_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  const hit = c.find(p => p && existsSync(p))
  if (!hit) throw new Error('no Chrome: set SEEYOURAI_MEDIA_CHROME')
  return hit
}

/** Until `f` is truthy, or `ms` passes. */
async function until<T>(what: string, f: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(100)
  }
}

/** Anything on the page that is not example data: a home path, this user, this machine's name, a real address. */
function privateBits(text: string): string[] {
  const user = process.env.USER ?? ''
  const host = hostname().split('.')[0] ?? ''
  const bits = [/\/Users\/[^/\s]+/, /\/home\/[^/\s]+/, /\b(?!127\.|100\.64\.0\.)\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, /\.ts\.net\b/]
  const out = bits.flatMap(r => text.match(r) ?? [])
  if (user && text.includes(user)) out.push(user)
  // As a word: a host named "mac" is not in "macOS".
  if (host && host !== HOST && new RegExp(`\\b${host.replace(/[^\w-]/g, '\\$&')}\\b`, 'i').test(text)) out.push(host)
  return out
}

async function shoot(name: string, vp: Viewport, cdp: Cdp, out: string): Promise<string> {
  const sc = SCENES[name]!
  const { width, height, mobile } = VIEWPORTS[vp]
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  const s = (m: string, p: object = {}) => cdp.send(m, p, sessionId)
  const evaluate = async (expr: string) => (await s('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value
  const label = `${name} (${vp})`
  try {
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile })
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
    // What the device remembers, before the page's own script runs.
    await s('Page.enable')
    await s('Page.addScriptToEvaluateOnNewDocument', { source: Object.entries(sc.prefs ?? {}).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';') })
    await s('Page.navigate', { url: `http://127.0.0.1:${PORT}${sc.path}` })
    await until(`${label} to be ready`, () => evaluate(sc.ready)).catch(async e => {
      throw new Error(`${e.message}; the page reads:\n${await evaluate('document.body.innerText')}`)
    })
    if (sc.act) await evaluate(sc.act)
    if (sc.after) await until(`${label} after its action`, () => evaluate(sc.after!))
    // Pictures and the avatar draw a frame or two after they appear.
    await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))))')
    const leaks = privateBits(`${await evaluate('document.title')}\n${await evaluate('document.body.innerText')}`)
    if (leaks.length) throw new Error(`${label}: not example data on the page: ${leaks.join(', ')}`)
    const shot = await s('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } })
    const png = join(`${ROOT}-shots`, `${sc.file}-${vp}.png`)
    writeFileSync(png, Buffer.from(shot.data, 'base64'))
    const webp = join(out, `${sc.file}-${vp}.webp`)
    const enc = Bun.spawnSync(['cwebp', '-quiet', '-q', '88', png, '-o', webp])
    if (enc.exitCode !== 0) throw new Error(`cwebp failed: ${enc.stderr.toString()}`)
    return webp
  } finally {
    await cdp.send('Target.closeTarget', { targetId })
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const at = args.indexOf('--out')
  const out = at >= 0 ? args.splice(at, 2)[1]! : join(REPO, 'docs', 'media')
  for (const n of args) if (!SCENES[n]) throw new Error(`no scene "${n}": ${Object.keys(SCENES).join(', ')}`)
  const names = args.length ? args : Object.keys(SCENES)
  mkdirSync(`${ROOT}-shots`, { recursive: true })
  mkdirSync(out, { recursive: true })
  if (await fetch(`http://127.0.0.1:${PORT}/healthz`).then(() => true, () => false)) throw new Error(`port ${PORT} is taken: stop what is on it`)
  const env = {
    HOME: ROOT, PATH: join(ROOT, 'bin'), CLAUDE_CONFIG_DIR: join(ROOT, '.claude'), SEEYOURAI_HOME: join(ROOT, '.seeyourai'),
    SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: join(ROOT, '.seeyourai'), SEEYOURAI_APP_PORT: 'off', SEEYOURAI_KOKORO: 'off',
    SEEYOURAI_TLS_PORT: String(PORT + 1), TMUX_TMPDIR: join(ROOT, 'tmux'), TMPDIR: '/tmp', LANG: 'en_US.UTF-8', TZ: 'UTC',
  }
  const child: Subprocess<'ignore', 'pipe', 'inherit'> = spawn([process.execPath, import.meta.path, '--serve', String(PORT)], { cwd: REPO, env, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  const profile = mkdtempSync('/tmp/example-broken-bot-chrome-')
  const browser = spawn([chromePath(), '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdout: 'ignore', stderr: 'ignore' })
  try {
    const reader = child.stdout.getReader()
    let buf = ''
    await until('the example dashboard', async () => {
      const { value, done } = await reader.read()
      if (done) throw new Error('the example dashboard exited')
      buf += new TextDecoder().decode(value)
      return /READY (\d+)/.exec(buf)?.[1] === String(PORT)
    })
    const active = join(profile, 'DevToolsActivePort')
    const [cport, path] = await until('Chrome', async () => existsSync(active) && readFileSync(active, 'utf8').trim().split('\n').length >= 2 && readFileSync(active, 'utf8').trim().split('\n'))
    const cdp = await Cdp.open(`ws://127.0.0.1:${cport}${path}`)
    for (const n of names) for (const vp of Object.keys(VIEWPORTS) as Viewport[]) console.log(`${n} ${vp}: ${await shoot(n, vp, cdp, out)}`)
    cdp.close()
  } finally {
    browser.kill()
    child.kill()
    await Promise.all([browser.exited, child.exited])
    rmSync(profile, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--serve') await serve(Number(process.argv[3]))
else await main()
