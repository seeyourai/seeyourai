// Makes the New bot page pictures in docs/media from made-up data:
//
//   bun scripts/new-bot-media.ts                   all of them
//   bun scripts/new-bot-media.ts signed-out        some, by scene name
//   bun scripts/new-bot-media.ts --out DIR         somewhere else than docs/media
//
// The real dashboard (startDaemon) runs in a process of its own, on an example home in
// /tmp/example-new-bot with a clean environment: HOME, CLAUDE_CONFIG_DIR and SEEYOURAI_HOME are
// inside it, and the test sandbox is on. Nothing on this machine is asked about it: the
// "This machine" checks get stand-ins, and whether Claude is signed in is what the scene says
// (a stand-in `claude auth status`), so no real sign-in is read or shown. No bot is made: the
// pictures are of the filled-in form, before the button.
//
// Headless Chrome is driven over its DevTools protocol, with nothing to install: Chrome is
// SEEYOURAI_MEDIA_CHROME, else the system's. Pictures are encoded with `cwebp -q 88`. The page
// is checked for anything that is not example data before saving.

import { spawn, type Subprocess } from 'bun'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = '/tmp/example-new-bot'
const REPO = join(import.meta.dir, '..')
const HOST = 'demo-host'

/** What a scene shows. */
interface Scene {
  file: string
  /** Is this machine signed in to Claude? */
  signedIn: boolean
  /** CSS px; the picture is twice that. */
  width: number
  height: number
  path: string
  /** A JS expression, truthy once the page is ready for `act`. */
  ready: string
  /** Run before the picture. */
  act?: string
  /** A JS expression, truthy once what `act` did is on the page. */
  done?: string
}

/** Fills in the form as a person would: React sees each change. */
const FILL = `(() => {
  const type = (id, v) => {
    const el = document.getElementById(id)
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  type('nb-name', 'helperbot')
  type('nb-purpose', 'Keeps the notes in this folder tidy and answers questions about them.')
  const consent = document.querySelector('[data-testid=consent] input')
  if (!consent.checked) consent.click()
})()`
const FORM_READY = `!!document.getElementById('nb-name') && !!document.querySelector('[data-testid=machine]') && document.querySelector('[data-testid=machine]').innerText.includes('Logged in to Claude')`
const button = () => `[...document.querySelectorAll('button.btn.big')].map(b => b.innerText).join(' ')`

const SCENES: Record<string, Scene> = {
  // Not signed in: it is made but not started, and the page says why and how to sign in.
  'signed-out': {
    file: 'new-bot-not-signed-in.webp', signedIn: false, width: 900, height: 1500, path: '/new',
    ready: FORM_READY, act: FILL,
    done: `document.querySelector('[data-testid=will]').innerText.includes('helperbot') && /Create/.test(${button()}) && !document.querySelector('button.btn.big').disabled`,
  },
  // Signed in: as it always was.
  'signed-in': {
    file: 'new-bot-signed-in.webp', signedIn: true, width: 900, height: 1500, path: '/new',
    ready: FORM_READY, act: FILL,
    done: `document.querySelector('[data-testid=will]').innerText.includes('helperbot') && /Create/.test(${button()}) && !document.querySelector('button.btn.big').disabled`,
  },
}

// ---- the example machine and dashboard (runs as `bun scripts/new-bot-media.ts --serve PORT signed-in|signed-out`) ----

function exampleMachine(): void {
  const home = join(ROOT, '.seeyourai')
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(home, '.watchdog'), { recursive: true })
  writeFileSync(join(home, '.watchdog', 'last_tick'), '')
  writeFileSync(join(ROOT, 'unit.plist'), '')
  mkdirSync(join(ROOT, 'bin'))
}

async function serve(port: number, signedIn: boolean): Promise<void> {
  exampleMachine()
  const realFetch = globalThis.fetch
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => {
    const url = new URL(typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return Promise.reject(new Error(`example dashboard: no network (${url.host})`))
    return realFetch(u as Request, o)
  }) as typeof fetch

  const { startDaemon } = await import('../src/commands/daemon.ts')
  const home = join(ROOT, '.seeyourai')
  const voice = {
    config: {},
    availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
    transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
  }
  const claude = { which: () => '/usr/local/bin/claude', path: async () => null }
  // Stand-ins for what "This machine" asks: each program is there, at a version that passes, and
  // `claude auth status` says what the scene says.
  const versions: Record<string, string> = { claude: '2.1.400 (Claude Code)', tmux: 'tmux 3.6a', bun: '1.4.5', git: 'git version 2.50.0' }
  const exec = async (cmd: string[]) => {
    const bin = cmd[0]!.split('/').pop()!
    if (bin === 'claude' && cmd[1] === 'auth') return { code: 0, stdout: JSON.stringify({ loggedIn: signedIn }), stderr: '' }
    return { code: 0, stdout: versions[bin] ?? `${bin} 1.0`, stderr: '' }
  }
  const server = await startDaemon({
    port,
    peerPort: port,
    hostname: '127.0.0.1',
    botsDir: join(home, 'bots'),
    seeyouraiHome: home,
    harnessDir: REPO,
    hasSession: async () => false,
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
      hostName: () => HOST,
      ready: { ...claude, capture: async () => '' },
      lifecycle: { platform: 'darwin', uid: 501, ready: claude, env: {}, watchdogCommand: ['watchdog'], exec: async () => ({ code: 1, stdout: '', stderr: '' }), sleep: async () => {} },
      create: { ready: claude, channelDeps: async () => null },
      machine: {
        platform: 'darwin', which: (bin: string) => `/usr/local/bin/${bin}`, exec, newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'ours',
        tmuxPath: async () => null, unitPath: () => join(ROOT, 'unit.plist'), unitDir: join(ROOT, 'units'), exists: () => true, env: { PATH: '/usr/local/bin' }, home: ROOT, binary: null,
      },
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

async function shoot(name: string, cdp: Cdp, port: string, out: string): Promise<string> {
  const sc = SCENES[name]!
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  const s = (m: string, p: object = {}) => cdp.send(m, p, sessionId)
  const evaluate = async (expr: string) => (await s('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value
  try {
    await s('Emulation.setDeviceMetricsOverride', { width: sc.width, height: sc.height, deviceScaleFactor: 2, mobile: false })
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
    await s('Page.navigate', { url: `http://127.0.0.1:${port}${sc.path}` })
    await until(`${name} to be ready`, () => evaluate(sc.ready))
    if (sc.act) await evaluate(sc.act)
    if (sc.done) await until(`${name} to show it`, () => evaluate(sc.done!))
    // The plan is asked for as it is typed; let the last answer land.
    await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 600))))')
    const leaks = privateBits(await evaluate('document.body.innerText'))
    if (leaks.length) throw new Error(`${name}: not example data on the page: ${leaks.join(', ')}`)
    const height = Math.min(await evaluate('document.documentElement.scrollHeight'), sc.height)
    const shot = await s('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: sc.width, height, scale: 1 } })
    const png = join(`${ROOT}-shots`, `${name}.png`)
    writeFileSync(png, Buffer.from(shot.data, 'base64'))
    const webp = join(out, sc.file)
    const enc = Bun.spawnSync(['cwebp', '-quiet', '-q', '88', png, '-o', webp])
    if (enc.exitCode !== 0) throw new Error(`cwebp failed: ${enc.stderr.toString()}`)
    return webp
  } finally {
    await cdp.send('Target.closeTarget', { targetId })
  }
}

/** One example dashboard, signed in or not, until `use` is done with it. */
async function dashboard<T>(signedIn: boolean, use: (port: string) => Promise<T>): Promise<T> {
  const env = {
    HOME: ROOT, PATH: join(ROOT, 'bin'), CLAUDE_CONFIG_DIR: join(ROOT, '.claude'), SEEYOURAI_HOME: join(ROOT, '.seeyourai'),
    SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: join(ROOT, '.seeyourai'), SEEYOURAI_DASHBOARD_HOSTS: HOST,
    TMUX_TMPDIR: join(ROOT, 'tmux'), TMPDIR: '/tmp', LANG: 'en_US.UTF-8', TZ: 'UTC',
  }
  const listen = (p: number) => Bun.serve({ hostname: '127.0.0.1', port: p, fetch: () => new Response() })
  const free = listen(0)
  const port = String(free.port)
  free.stop(true)
  const child: Subprocess = spawn([process.execPath, import.meta.path, '--serve', port, signedIn ? 'signed-in' : 'signed-out'], { cwd: REPO, env, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  try {
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
    let buf = ''
    await until('the example dashboard', async () => {
      const { value, done } = await reader.read()
      if (done) throw new Error('the example dashboard exited')
      buf += new TextDecoder().decode(value)
      return /READY (\d+)/.exec(buf)?.[1] === port
    })
    return await use(port)
  } finally {
    child.kill()
    await child.exited
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const at = args.indexOf('--out')
  const out = at >= 0 ? resolve(args[at + 1] ?? '.') : join(REPO, 'docs', 'media')
  const names = args.filter((_, i) => i !== at && i !== at + 1)
  for (const n of names) if (!SCENES[n]) throw new Error(`no scene "${n}": ${Object.keys(SCENES).join(', ')}`)
  mkdirSync(`${ROOT}-shots`, { recursive: true })
  mkdirSync(out, { recursive: true })
  const profile = mkdtempSync('/tmp/example-new-bot-chrome-')
  const browser = spawn([chromePath(), '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdout: 'ignore', stderr: 'ignore' })
  try {
    const active = join(profile, 'DevToolsActivePort')
    const [cport, path] = await until('Chrome', async () => existsSync(active) && readFileSync(active, 'utf8').trim().split('\n').length >= 2 && readFileSync(active, 'utf8').trim().split('\n'))
    const cdp = await Cdp.open(`ws://127.0.0.1:${cport}${path}`)
    const todo = names.length ? names : Object.keys(SCENES)
    // Signed in or not is the dashboard's to know: one dashboard for each.
    for (const signedIn of [false, true]) {
      const here = todo.filter(n => SCENES[n]!.signedIn === signedIn)
      if (here.length) await dashboard(signedIn, async port => { for (const n of here) console.log(`${n}: ${await shoot(n, cdp, port, out)}`) })
    }
    cdp.close()
  } finally {
    browser.kill()
    await browser.exited
    rmSync(profile, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--serve') await serve(Number(process.argv[3]), process.argv[4] === 'signed-in')
else await main()
