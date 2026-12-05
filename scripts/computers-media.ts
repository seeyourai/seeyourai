// Makes the pictures in docs/media of a computer that has gone offline, from made-up data:
//
//   bun scripts/computers-media.ts             all of them
//   bun scripts/computers-media.ts machines    some, by scene name
//
// Three computers: `demo-host` (this one), `demo-m1` (online) and `demo-linux`, seen 3h 5m ago
// and not answering now, and a fourth, `demo-lab`, hidden. Pictures: Home (the offline
// computer's group, "Offline · last seen 3h 5m ago", with its last-known bots greyed), the same
// on a phone, the Machines page's Computers list (2 / 3 online) with Forget this computer and
// Hide, and the same with its Hidden list open (demo-lab, with Unhide).
//
// The real dashboard (startDaemon) runs in a process of its own, on an example home in
// /tmp/example-computers with a clean environment: HOME, CLAUDE_CONFIG_DIR and SEEYOURAI_HOME are
// inside it, and the test sandbox is on. Discovery is a stub (`findComputers`) that answers with
// demo-host and demo-m1; demo-linux and the hidden demo-lab are in the example home's
// computers.json from earlier. PATH is
// a folder holding stand-ins for the tools the fleet asks about the machine: `tmux` (each bot's
// pane and when its session started), `ps` (the processes under it, so its channels read
// connected), and `tailscale`, `hostname` and `ifconfig` (this computer is `demo-host`). No
// network call leaves the machine.
//
// Headless Chrome is driven over its DevTools protocol, with nothing to install: Chrome is
// SEEYOURAI_MEDIA_CHROME, else the system's. Pictures are encoded with `cwebp -q 88`. The page is
// checked for anything that is not example data before saving.

import { spawn, type Subprocess } from 'bun'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'

const ROOT = '/tmp/example-computers'
const REPO = join(import.meta.dir, '..')
const OUT = process.env.SEEYOURAI_MEDIA_OUT || join(REPO, 'docs', 'media')
const HOST = 'demo-host'
/** Example addresses in the tailnet range; nothing is ever sent to them. */
const IP = { host: '100.64.0.1', m1: '100.64.0.2', linux: '100.64.0.3', lab: '100.64.0.4' }

/** What a scene shows. */
interface Scene {
  file: string
  /** CSS px; the picture is twice that. */
  width: number
  height: number
  path: string
  /** A JS expression, truthy once the page is ready for the picture. */
  ready: string
  /** Run before the picture. */
  act?: string
  /** CSS selector of the part to keep; the whole viewport when absent. */
  clip?: string
}

// innerText follows CSS text-transform, so tags read in capitals.
const OFFLINE_READY = `document.body.innerText.toLowerCase().includes('offline · last seen') && !!document.querySelector('[data-testid="host-demo-linux"]')`
const MACHINES_READY = `document.body.innerText.includes('Forget this computer') && document.body.innerText.toLowerCase().includes('2 / 3 online') && !!document.querySelector('[data-testid="hidden-computers"]')`
const SCENES: Record<string, Scene> = {
  fleet: { file: 'fleet-computer-offline.webp', width: 1100, height: 980, path: '/', ready: OFFLINE_READY },
  // The whole page, as it scrolls on a phone: the offline computer comes last.
  'fleet-phone': { file: 'fleet-computer-offline-phone.webp', width: 390, height: 1100, path: '/', ready: OFFLINE_READY, clip: '#root' },
  machines: {
    file: 'machines-computers.webp', width: 1100, height: 900, path: '/machines',
    ready: MACHINES_READY,
    clip: '[data-testid="computers"]',
  },
  'machines-hidden': {
    file: 'machines-computers-hidden.webp', width: 1100, height: 900, path: '/machines',
    ready: MACHINES_READY,
    act: `document.querySelector('[data-testid="hidden-computers"]').open = true`,
    clip: '[data-testid="computers"]',
  },
}

// ---- the example machine and dashboard (runs as `bun scripts/computers-media.ts --serve`) ----

const MIN = 60_000
// What each bot's pane shows: Claude Code waiting at its prompt, so both read as healthy.
const SCREEN = ['────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────']
const LINUX_SEEN = (3 * 60 + 5) * MIN

function exampleMachine(now: number): void {
  const home = join(ROOT, '.seeyourai')
  const botsDir = join(home, 'bots')
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(botsDir, { recursive: true })
  const bin = join(ROOT, 'bin')
  mkdirSync(bin)
  const bot = (name: string) => {
    const dir = join(ROOT, 'bots', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${name}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"].join('\n') + '\n')
  }
  bot('helperbot')
  bot('notesbot')

  // Seen before: demo-m1 a minute ago (it still answers), demo-linux 3h 5m ago (it does not),
  // and demo-lab, hidden two days ago.
  const seen = (ago: number) => new Date(now - ago).toISOString()
  writeFileSync(join(home, 'computers.json'), JSON.stringify({
    computers: [
      { name: 'demo-linux', hostname: 'demo-linux', ip: IP.linux, port: 4300, os: 'linux', version: '2026.12.1', lastSeen: seen(LINUX_SEEN),
        bots: [{ name: 'buildbot', status: 'RUNNING' }, { name: 'testbot', status: 'stopped' }] },
      { name: 'demo-m1', hostname: 'demo-m1', ip: IP.m1, port: 4300, os: 'macOS', version: '2026.12.1', lastSeen: seen(MIN),
        bots: [{ name: 'researchbot', status: 'RUNNING' }] },
      { name: 'demo-lab', hostname: 'demo-lab', ip: IP.lab, port: 4300, os: 'linux', version: '2026.12.1', lastSeen: seen(2 * 24 * 60 * MIN),
        bots: [{ name: 'labbot', status: 'RUNNING' }], hidden: true },
    ],
  }, null, 2))

  const sh = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  const epoch = (ago: number) => Math.floor((now - ago) / 1000)
  // tmux: the pane of each bot, and when its session started. Anything else: no server.
  sh('tmux', `args="$*"
case "$args" in
  *=helperbot:*pane_pid*) echo 1000 ;;
  *=notesbot:*pane_pid*) echo 2000 ;;
  *=helperbot:*session_created*) echo ${epoch(5 * 60 * MIN)} ;;
  *=notesbot:*session_created*) echo ${epoch(42 * MIN)} ;;
  *capture-pane*) printf '%s\\n' ${SCREEN.map(l => `'${l}'`).join(' ')} ;;
  *) exit 1 ;;
esac`)
  // ps: under each pane, claude and its channels.
  const at = 'Sat Dec  5 08:00:00 2026'
  const rows = [
    [1000, 1, '-zsh'], [1001, 1000, 'claude'], [1003, 1001, 'seeyourai internal channel mail'], [1004, 1001, 'seeyourai internal channel web'],
    [2000, 1, '-zsh'], [2001, 2000, 'claude'], [2003, 2001, 'seeyourai internal channel mail'], [2004, 2001, 'seeyourai internal channel web'],
  ].map(([pid, ppid, cmd]) => `${pid} ${ppid} ${pid} S ${at} ${cmd}`)
  sh('ps', `printf '%s\\n' ${rows.map(r => `'${r}'`).join(' ')}`)
  // tailscale, hostname, ifconfig: this computer is demo-host, at an example tailnet address.
  const status = JSON.stringify({ Self: { HostName: HOST, DNSName: `${HOST}.example.`, TailscaleIPs: [IP.host], OS: 'macOS', Online: true }, Peer: {} })
  sh('tailscale', `case "$*" in *status*) printf '%s\\n' '${status}' ;; *) exit 1 ;; esac`)
  sh('hostname', `echo ${HOST}`)
  sh('ifconfig', `printf '\\tinet 127.0.0.1 netmask 0xff000000\\n\\tinet ${IP.host} netmask 0xffffffff\\n'`)
}

async function serve(port: number): Promise<void> {
  exampleMachine(Date.now())
  const realFetch = globalThis.fetch
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => {
    const url = new URL(typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return Promise.reject(new Error(`example dashboard: no network (${url.host})`))
    return realFetch(u as Request, o)
  }) as typeof fetch

  const { startDaemon } = await import('../src/commands/daemon.ts')
  const home = join(ROOT, '.seeyourai')
  // Discovery, stubbed: this computer and demo-m1 answer; demo-linux does not.
  const findComputers = async () => [
    { name: HOST, hostname: HOST, ip: IP.host, os: 'macOS', port: 4300, online: true, reachable: true, self: true, version: 'example', rttMs: 1,
      bots: [{ name: 'helperbot', status: 'RUNNING' }, { name: 'notesbot', status: 'RUNNING' }] },
    { name: 'demo-m1', hostname: 'demo-m1', ip: IP.m1, os: 'macOS', port: 4300, online: true, reachable: true, version: '2026.12.1', rttMs: 9,
      bots: [{ name: 'researchbot', status: 'RUNNING' }] },
  ]
  const voice = {
    config: {},
    availability: () => ({ transcribe: { ok: true, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
    transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
  }
  const claude = { which: () => '/usr/local/bin/claude', path: async () => null }
  const server = await startDaemon({
    port,
    peerPort: port,
    hostname: '127.0.0.1',
    botsDir: join(home, 'bots'),
    seeyouraiHome: home,
    harnessDir: REPO,
    hasSession: async () => true,
    version: 'example',
    startedOn: null,
    tlsAutoRenew: false,
    appApiPort: null,
    ownerName: null,
    voice,
    findComputers,
    // The other computers' own fleet lists are not asked for: Home lists the offline one from
    // /api/peers (the computers seen before).
    remotePeers: async () => [],
    remoteFetch: async () => new Response('not here', { status: 404 }),
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] },
    peerAccess: {},
    verifyHost: async () => null,
    botAdmin: {
      ready: { ...claude, capture: async () => SCREEN.join('\n') },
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

/** Anything on the page that is not example data: a home path, this user, this machine's name, an address outside the example range. */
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

async function shoot(name: string, cdp: Cdp, port: string): Promise<string> {
  const sc = SCENES[name]!
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  const s = (m: string, p: object = {}) => cdp.send(m, p, sessionId)
  const evaluate = async (expr: string) => (await s('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value
  try {
    await s('Emulation.setDeviceMetricsOverride', { width: sc.width, height: sc.height, deviceScaleFactor: 2, mobile: sc.width < 500 })
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
    await s('Page.navigate', { url: `http://127.0.0.1:${port}${sc.path}` })
    await until(`${name} to be ready`, () => evaluate(sc.ready)).catch(async e => {
      throw new Error(`${e.message}; the page reads: ${String(await evaluate('document.body.innerText')).slice(0, 600)}`)
    })
    if (sc.act) await evaluate(sc.act)
    await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))))')
    // What the picture shows: the clipped part, or the page (the Machines page's other panels name this checkout).
    const leaks = privateBits(await evaluate(sc.clip ? `document.querySelector(${JSON.stringify(sc.clip)}).innerText` : 'document.body.innerText'))
    if (leaks.length) throw new Error(`${name}: not example data on the page: ${leaks.join(', ')}`)
    const clip = sc.clip
      ? await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sc.clip)}).getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height, scale: 1 } })()`)
      : { x: 0, y: 0, width: sc.width, height: sc.height, scale: 1 }
    const shot = await s('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: !!sc.clip })
    const png = join(`${ROOT}-shots`, `${name}.png`)
    writeFileSync(png, Buffer.from(shot.data, 'base64'))
    const webp = join(OUT, sc.file)
    const enc = Bun.spawnSync(['cwebp', '-quiet', '-q', '88', png, '-o', webp])
    if (enc.exitCode !== 0) throw new Error(`cwebp failed: ${enc.stderr.toString()}`)
    return webp
  } finally {
    await cdp.send('Target.closeTarget', { targetId })
  }
}

async function main(): Promise<void> {
  const names = process.argv.slice(2)
  for (const n of names) if (!SCENES[n]) throw new Error(`no scene "${n}": ${Object.keys(SCENES).join(', ')}`)
  mkdirSync(`${ROOT}-shots`, { recursive: true })
  const env = {
    HOME: ROOT, PATH: join(ROOT, 'bin'), CLAUDE_CONFIG_DIR: join(ROOT, '.claude'), SEEYOURAI_HOME: join(ROOT, '.seeyourai'),
    SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: join(ROOT, '.seeyourai'),
    TMUX_TMPDIR: join(ROOT, 'tmux'), TMPDIR: '/tmp', LANG: 'en_US.UTF-8', TZ: 'UTC',
  }
  const listen = (p: number) => Bun.serve({ hostname: '127.0.0.1', port: p, fetch: () => new Response() })
  const free = listen(0)
  const port = String(free.port)
  free.stop(true)
  const child: Subprocess = spawn([process.execPath, import.meta.path, '--serve', port], { cwd: REPO, env, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  const profile = mkdtempSync('/tmp/example-computers-chrome-')
  const browser = spawn([chromePath(), '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdout: 'ignore', stderr: 'ignore' })
  try {
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
    let buf = ''
    await until('the example dashboard', async () => {
      const { value, done } = await reader.read()
      if (done) throw new Error('the example dashboard exited')
      buf += new TextDecoder().decode(value)
      return /READY (\d+)/.exec(buf)?.[1] === port
    })
    const active = join(profile, 'DevToolsActivePort')
    const [cport, path] = await until('Chrome', async () => existsSync(active) && readFileSync(active, 'utf8').trim().split('\n').length >= 2 && readFileSync(active, 'utf8').trim().split('\n'))
    const cdp = await Cdp.open(`ws://127.0.0.1:${cport}${path}`)
    for (const n of names.length ? names : Object.keys(SCENES)) console.log(`${n}: ${await shoot(n, cdp, port)}`)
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
