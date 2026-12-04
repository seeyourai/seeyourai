// Makes the Telegram pictures in docs/media from made-up data:
//
//   bun scripts/telegram-media.ts            all of them
//   bun scripts/telegram-media.ts pairing    some, by scene name
//
// Each scene starts the real dashboard (startDaemon) in a process of its own, on an example home
// in /tmp/example-telegram with a clean environment: HOME, CLAUDE_CONFIG_DIR and SEEYOURAI_HOME
// are inside it, PATH is an empty folder, and the test sandbox is on. What the Telegram section
// would ask the machine (which plugins are installed, is the bot's channel up, Telegram's getMe)
// is answered by the scene. No other network call leaves the machine.
//
// Headless Chrome is driven over its DevTools protocol, with nothing to install: Chrome is
// SEEYOURAI_MEDIA_CHROME, else the system's. Each picture is the Telegram section only, encoded
// with `cwebp -q 88`. The page is checked for anything that is not example data before saving.

import { spawn, type Subprocess } from 'bun'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '/tmp/example-telegram'
const REPO = join(import.meta.dir, '..')
const OUT = join(REPO, 'docs', 'media')
const BOT = 'pip'
const TOKEN = '123456789:AAHexampleExampleExampleExample00'
const ME = '123456789'
const FRIEND = '555000111'

/** What a scene says about the machine and the bot. */
interface Scene {
  file: string
  /** CSS px; the picture is twice that. */
  width: number
  plugin: 'installed' | 'missing'
  token: boolean
  on: boolean
  connected: boolean
  allow: string[]
  pending: { code: string; senderId: string; agoMs: number }[]
  chatId?: string
  /** Another bot with the same token: the section warns. */
  twin?: boolean
  /** Text the scene waits for before the picture. */
  waitFor: string
}

const SCENES: Record<string, Scene> = {
  start: { file: 'telegram-form-new.webp', width: 640, plugin: 'missing', token: false, on: false, connected: false, allow: [], pending: [], waitFor: 'not installed on this machine' },
  pairing: { file: 'telegram-pairing.webp', width: 640, plugin: 'installed', token: true, on: true, connected: true, allow: [], pending: [{ code: 'a1b2c3', senderId: ME, agoMs: 2 * 60_000 }], waitFor: 'Waiting to pair' },
  done: { file: 'telegram-form.webp', width: 640, plugin: 'installed', token: true, on: true, connected: true, allow: [ME, FRIEND], pending: [], chatId: ME, twin: true, waitFor: 'Telegram is set up' },
  phone: { file: 'telegram-form-phone.webp', width: 390, plugin: 'installed', token: true, on: true, connected: true, allow: [], pending: [{ code: 'a1b2c3', senderId: ME, agoMs: 2 * 60_000 }], waitFor: 'Waiting to pair' },
}

// ---- the example dashboard (runs as `bun scripts/telegram-media.ts --serve <scene>`) ----

async function serve(name: string): Promise<void> {
  const sc = SCENES[name]!
  const home = join(ROOT, '.seeyourai')
  const botsDir = join(home, 'bots')
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(botsDir, { recursive: true })
  mkdirSync(join(ROOT, 'bin'))
  mkdirSync(join(ROOT, 'bots', BOT), { recursive: true })
  const cmd = `claude --dangerously-skip-permissions${sc.on ? ' --channels plugin:telegram@claude-plugins-official' : ''}`
  const env = [`BOT_DIR=${join(ROOT, 'bots', BOT)}`, `BOT_CMD='${cmd}'`, ...(sc.token ? [`TELEGRAM_BOT_TOKEN=${TOKEN}`] : []), ...(sc.chatId ? [`TELEGRAM_CHAT_ID=${sc.chatId}`] : [])]
  writeFileSync(join(botsDir, `${BOT}.env`), env.join('\n') + '\n')
  if (sc.twin) {
    mkdirSync(join(ROOT, 'bots', 'pip-old'))
    writeFileSync(join(botsDir, 'pip-old.env'), `BOT_DIR=${join(ROOT, 'bots', 'pip-old')}\nBOT_CMD=claude\nTELEGRAM_BOT_TOKEN=${TOKEN}\n`)
  }
  const tg = join(home, 'channels', BOT, 'telegram')
  mkdirSync(tg, { recursive: true })
  const now = Date.now()
  writeFileSync(join(tg, 'access.json'), JSON.stringify({
    dmPolicy: 'pairing', allowFrom: sc.allow, groups: {},
    pending: Object.fromEntries(sc.pending.map(p => [p.code, { senderId: p.senderId, chatId: p.senderId, createdAt: now - p.agoMs, expiresAt: now - p.agoMs + 3600_000, replies: 1 }])),
  }, null, 2))
  // What the fleet's own channel chips read, so they agree with the section.
  mkdirSync(join(ROOT, '.claude', 'plugins'), { recursive: true })
  if (sc.plugin === 'installed') writeFileSync(join(ROOT, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'telegram@claude-plugins-official': [{ scope: 'user', version: '0.0.0' }] } }))

  const realFetch = globalThis.fetch
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => {
    const url = new URL(typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return Promise.reject(new Error(`example dashboard: no network (${url.host})`))
    return realFetch(u as Request, o)
  }) as typeof fetch

  const { startDaemon } = await import('../src/commands/daemon.ts')
  const claude = { which: () => '/usr/local/bin/claude', path: async () => null }
  let plugin: 'installed' | 'missing' = sc.plugin
  const server = await startDaemon({
    port: 0,
    hostname: '127.0.0.1',
    botsDir,
    seeyouraiHome: home,
    harnessDir: REPO,
    hasSession: async (s: string) => s.endsWith(BOT),
    version: 'example',
    startedOn: null,
    tlsAutoRenew: false,
    appApiPort: null,
    ownerName: null,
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
      telegramFetch: async () => new Response(JSON.stringify({ ok: true, result: { username: 'example_pip_bot' } })),
      telegram: {
        plugins: async () => () => plugin,
        observe: async () => (sc.connected ? { running: true, health: 'connected', detail: 'telegram channel up' } : { running: false, health: 'not-connected', detail: 'bot not running' }),
        claude: async () => '/usr/local/bin/claude',
        run: async () => { plugin = 'installed'; return { code: 0, stdout: '', stderr: '' } },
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
async function until<T>(what: string, f: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(100)
  }
}

/** Anything on the page that is not example data: a home path, this user, this host. */
function privateBits(text: string): string[] {
  const user = process.env.USER ?? ''
  const bits = [/\/Users\/[^/\s]+/, /\/home\/[^/\s]+/, /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, /\.ts\.net\b/]
  const out = bits.flatMap(r => text.match(r) ?? [])
  if (user && text.includes(user)) out.push(user)
  return out
}

async function shoot(name: string, chrome: { cdp: Cdp }): Promise<string> {
  const sc = SCENES[name]!
  const child: Subprocess = spawn([process.execPath, import.meta.path, '--serve', name], {
    cwd: REPO,
    env: { HOME: ROOT, PATH: join(ROOT, 'bin'), CLAUDE_CONFIG_DIR: join(ROOT, '.claude'), SEEYOURAI_HOME: join(ROOT, '.seeyourai'), SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: join(ROOT, '.seeyourai'), TMPDIR: '/tmp', LANG: 'en_US.UTF-8', TZ: 'UTC' },
    stdin: 'ignore', stdout: 'pipe', stderr: 'inherit',
  })
  try {
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
    let buf = ''
    const port = await until('the example dashboard', async () => {
      const { value, done } = await reader.read()
      if (done) throw new Error('the example dashboard exited')
      buf += new TextDecoder().decode(value)
      return /READY (\d+)/.exec(buf)?.[1]
    })
    const { cdp } = chrome
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    const s = (m: string, p: object = {}) => cdp.send(m, p, sessionId)
    const mobile = sc.width < 500
    await s('Emulation.setDeviceMetricsOverride', { width: sc.width, height: 1200, deviceScaleFactor: 2, mobile })
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
    await s('Page.navigate', { url: `http://127.0.0.1:${port}/bot/${BOT}` })
    const evaluate = async (expr: string) => (await s('Runtime.evaluate', { expression: expr, returnByValue: true })).result.value
    await until(`"${sc.waitFor}"`, () => evaluate(`(() => { const el = document.querySelector('[data-section="telegram"]'); return !!el && el.innerText.includes(${JSON.stringify(sc.waitFor)}) && !el.innerText.includes('Testing…') })()`))
    // The saved token's test answers just after the first paint.
    if (sc.token) await until('the token test', () => evaluate(`document.querySelector('[data-section="telegram"]').innerText.includes('@example_pip_bot')`))
    const text: string = await evaluate(`document.querySelector('[data-section="telegram"]').innerText`)
    const leaks = privateBits(text)
    if (leaks.length) throw new Error(`${name}: not example data on the page: ${leaks.join(', ')}`)
    const box = await evaluate(`(() => { const el = document.querySelector('[data-section="telegram"]'); el.scrollIntoView(); const r = el.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height } })()`)
    await s('Emulation.setDeviceMetricsOverride', { width: sc.width, height: Math.ceil(box.y + box.height + 40), deviceScaleFactor: 2, mobile })
    const pad = 8
    const shot = await s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + pad * 2, height: box.height + pad * 2, scale: 1 } })
    await cdp.send('Target.closeTarget', { targetId })
    const png = join(ROOT + '-shots', `${name}.png`)
    writeFileSync(png, Buffer.from(shot.data, 'base64'))
    const webp = join(OUT, sc.file)
    const enc = Bun.spawnSync(['cwebp', '-quiet', '-q', '88', png, '-o', webp])
    if (enc.exitCode !== 0) throw new Error(`cwebp failed: ${enc.stderr.toString()}`)
    return webp
  } finally {
    child.kill()
    await child.exited
  }
}

async function main(): Promise<void> {
  const names = process.argv.slice(2)
  for (const n of names) if (!SCENES[n]) throw new Error(`no scene "${n}": ${Object.keys(SCENES).join(', ')}`)
  mkdirSync(ROOT + '-shots', { recursive: true })
  const profile = mkdtempSync('/tmp/example-telegram-chrome-')
  const browser = spawn([chromePath(), '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdout: 'ignore', stderr: 'ignore' })
  try {
    const active = join(profile, 'DevToolsActivePort')
    const [port, path] = await until('Chrome', async () => existsSync(active) && readFileSync(active, 'utf8').trim().split('\n').length >= 2 && readFileSync(active, 'utf8').trim().split('\n'))
    const cdp = await Cdp.open(`ws://127.0.0.1:${port}${path}`)
    for (const n of names.length ? names : Object.keys(SCENES)) console.log(`${n}: ${await shoot(n, { cdp })}`)
    cdp.close()
  } finally {
    browser.kill()
    await browser.exited
    rmSync(profile, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--serve') await serve(process.argv[3]!)
else await main()
