// Makes the fleet-card and Talk-page pictures in docs/media from made-up data:
//
//   bun scripts/fleet-talk-media.ts            all of them
//   bun scripts/fleet-talk-media.ts fleet      some, by scene name
//
// The real dashboard (startDaemon) runs in a process of its own, on an example home in
// /tmp/example-fleet-talk with a clean environment: HOME, CLAUDE_CONFIG_DIR and SEEYOURAI_HOME are
// inside it, and the test sandbox is on. PATH is a folder holding stand-ins for the tools
// the fleet asks about the machine: `tmux` (each bot's pane and when its session started), `ps`
// (the processes under it, so its channels read connected), and `tailscale`, `hostname` and
// `ifconfig` (this host is `demo-host`). Each bot's last turn is an example transcript. No network call leaves the machine.
//
// Headless Chrome is driven over its DevTools protocol, with nothing to install: Chrome is
// SEEYOURAI_MEDIA_CHROME, else the system's. `demo-host` resolves to 127.0.0.1 in that Chrome
// only, so the Talk page is plain http on a name that is not loopback: no secure context, no
// microphone, as when the dashboard is opened by its tailnet address. Pictures are encoded with
// `cwebp -q 88`. The page is checked for anything that is not example data before saving.

import { spawn, type Subprocess } from 'bun'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'

const ROOT = '/tmp/example-fleet-talk'
const REPO = join(import.meta.dir, '..')
const OUT = join(REPO, 'docs', 'media')
const HOST = 'demo-host'
/** An example address in the tailnet range. The dashboard process sends what it fetches there to
 *  itself on 127.0.0.1, and refuses any other address off loopback. */
const TAILNET_IP = '100.64.0.1'

/** What a scene shows. */
interface Scene {
  file: string
  /** CSS px; the picture is twice that. */
  width: number
  height: number
  /** Path to open, on `demo-host` (Talk: no secure context) or 127.0.0.1. */
  path: string
  onDemoHost: boolean
  /** A JS expression, truthy once the page is ready for the picture. */
  ready: string
  /** Run before the picture. */
  act?: string
  /** CSS selector of the part to keep; the whole viewport when absent. */
  clip?: string
}

const SCENES: Record<string, Scene> = {
  // A bot whose last turn was before its launch (the model is the last run's), and a local-model
  // bot reached only on web.
  fleet: {
    file: 'fleet-cards-last-run.webp', width: 1100, height: 700, path: '/', onDemoHost: false,
    ready: `document.body.innerText.includes('last run') && document.querySelectorAll('.grid.cols3 .botname-host').length === 2`,
    clip: '.grid.cols3',
  },
  // /talk over plain http, on a phone with nothing remembered: it opens in Chat, with one line about the microphone.
  'talk-http': {
    file: 'talk-http-chat.webp', width: 390, height: 844, path: '/talk?bot=demobot', onDemoHost: true,
    ready: `!!document.querySelector('.talk-micnote') && !!document.querySelector('.talk-mini canvas, .talk-mini .psdk-orb')`,
  },
  // The same, with "How to turn it on" opened.
  'talk-howto': {
    file: 'talk-http-howto.webp', width: 390, height: 844, path: '/talk?bot=demobot', onDemoHost: true,
    ready: `!!document.querySelector('.talk-micnote') && !!document.querySelector('.talk-mini canvas, .talk-mini .psdk-orb')`,
    act: `document.querySelector('.talk-micnote').open = true`,
  },
}

// ---- the example machine and dashboard (runs as `bun scripts/fleet-talk-media.ts --serve`) ----

const MIN = 60_000
/** The case from the report: up 14h 16m, its last turn 15h 17m ago (before this launch). */
const DEMO_UP = (14 * 60 + 16) * MIN
const DEMO_TURN = (15 * 60 + 17) * MIN
const LOCAL_UP = 42 * MIN

function exampleMachine(now: number): void {
  const home = join(ROOT, '.seeyourai')
  const botsDir = join(home, 'bots')
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(botsDir, { recursive: true })
  const bin = join(ROOT, 'bin')
  mkdirSync(bin)
  const bot = (name: string, env: string[]) => {
    const dir = join(ROOT, 'bots', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${name}.env`), [`BOT_DIR=${dir}`, ...env].join('\n') + '\n')
    return dir
  }
  const demo = bot('demobot', ["BOT_CMD='claude --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail server:web'", 'TELEGRAM_BOT_TOKEN=123456789:AAHexampleExampleExampleExample00'])
  bot('localbot', ["BOT_CMD='claude'", 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=qwen3:8b'])

  // demobot's newest turn, in the transcript the fleet reads its model from.
  const projects = join(ROOT, '.claude', 'projects', demo.replace(/[/.]/g, '-'))
  mkdirSync(projects, { recursive: true })
  writeFileSync(join(projects, 'example.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date(now - DEMO_TURN).toISOString(), message: { model: 'claude-opus-5', role: 'assistant', content: [] } }) + '\n')

  const sh = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  const epoch = (ago: number) => Math.floor((now - ago) / 1000)
  // tmux: the pane of each bot, and when its session started. Anything else: no server.
  sh('tmux', `args="$*"
case "$args" in
  *=demobot:*pane_pid*) echo 1000 ;;
  *=localbot:*pane_pid*) echo 2000 ;;
  *=demobot:*session_created*) echo ${epoch(DEMO_UP)} ;;
  *=localbot:*session_created*) echo ${epoch(LOCAL_UP)} ;;
  *) exit 1 ;;
esac`)
  // ps: under each pane, claude and its channels.
  const at = 'Fri Dec  4 08:00:00 2026'
  const rows = [
    [1000, 1, '-zsh'], [1001, 1000, 'claude'],
    [1002, 1001, `bun ${ROOT}/.claude/plugins/cache/claude-plugins-official/telegram/0.0.0/server.ts`],
    [1003, 1001, 'seeyourai internal channel mail'], [1004, 1001, 'seeyourai internal channel web'],
    [2000, 1, '-zsh'], [2001, 2000, 'claude'], [2004, 2001, 'seeyourai internal channel web'],
  ].map(([pid, ppid, cmd]) => `${pid} ${ppid} ${pid} S ${at} ${cmd}`)
  sh('ps', `printf '%s\\n' ${rows.map(r => `'${r}'`).join(' ')}`)
  // tailscale, hostname, ifconfig: this host is demo-host, at an example tailnet address.
  const status = JSON.stringify({ Self: { HostName: HOST, DNSName: `${HOST}.example.`, TailscaleIPs: [TAILNET_IP], OS: 'macOS', Online: true }, Peer: {} })
  sh('tailscale', `case "$*" in *status*) printf '%s\\n' '${status}' ;; *) exit 1 ;; esac`)
  sh('hostname', `echo ${HOST}`)
  sh('ifconfig', `printf '\\tinet 127.0.0.1 netmask 0xff000000\\n\\tinet ${TAILNET_IP} netmask 0xffffffff\\n'`)
}

async function serve(port: number): Promise<void> {
  exampleMachine(Date.now())
  const realFetch = globalThis.fetch
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => {
    const url = new URL(typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)
    // This host's tailnet address is this dashboard: discovery finds itself there.
    if (url.hostname === TAILNET_IP && typeof u !== 'object') { url.hostname = '127.0.0.1'; return realFetch(url.href, o) }
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return Promise.reject(new Error(`example dashboard: no network (${url.host})`))
    return realFetch(u as Request, o)
  }) as typeof fetch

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
    hasSession: async () => true,
    version: 'example',
    startedOn: null,
    tlsAutoRenew: false,
    appApiPort: null,
    ownerName: null,
    voice,
    remotePeers: async () => [],
    remoteFetch: async () => new Response('not here', { status: 404 }),
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] },
    peerAccess: {},
    verifyHost: async () => null,
    botAdmin: {
      ready: { ...claude, capture: async () => '' },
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

/** Anything on the page that is not example data: a home path, this user, this machine's name. */
function privateBits(text: string): string[] {
  const user = process.env.USER ?? ''
  const host = hostname().split('.')[0] ?? ''
  const bits = [/\/Users\/[^/\s]+/, /\/home\/[^/\s]+/, /\b(?!127\.)\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, /\.ts\.net\b/]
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
    await s('Page.navigate', { url: `http://${sc.onDemoHost ? HOST : '127.0.0.1'}:${port}${sc.path}` })
    await until(`${name} to be ready`, () => evaluate(sc.ready))
    if (sc.onDemoHost && await evaluate('window.isSecureContext')) throw new Error(`${name}: expected a page with no secure context`)
    if (sc.act) await evaluate(sc.act)
    // The avatar draws a frame or two after its canvas appears.
    await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))))')
    const leaks = privateBits(await evaluate('document.body.innerText'))
    if (leaks.length) throw new Error(`${name}: not example data on the page: ${leaks.join(', ')}`)
    const clip = sc.clip
      ? await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sc.clip)}).getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height, scale: 1 } })()`)
      : { x: 0, y: 0, width: sc.width, height: sc.height, scale: 1 }
    const shot = await s('Page.captureScreenshot', { format: 'png', clip })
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
    SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: join(ROOT, '.seeyourai'), SEEYOURAI_DASHBOARD_HOSTS: HOST,
    TMUX_TMPDIR: join(ROOT, 'tmux'), TMPDIR: '/tmp', LANG: 'en_US.UTF-8', TZ: 'UTC',
  }
  // A fixed port, known before the dashboard starts: discovery must probe it and nothing else.
  // 4399 when free, so the address the how-to shows is the same on every run.
  const listen = (p: number) => Bun.serve({ hostname: '127.0.0.1', port: p, fetch: () => new Response() })
  let free: ReturnType<typeof listen>
  try { free = listen(4399) } catch { free = listen(0) }
  const port = String(free.port)
  free.stop(true)
  const child: Subprocess = spawn([process.execPath, import.meta.path, '--serve', port], { cwd: REPO, env, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  const profile = mkdtempSync('/tmp/example-fleet-talk-chrome-')
  const browser = spawn([chromePath(), '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--host-resolver-rules=MAP ${HOST} 127.0.0.1`,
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
