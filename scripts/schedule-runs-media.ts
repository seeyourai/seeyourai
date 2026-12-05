// Makes the "Did they run?" pictures of the Schedule page in docs/media from made-up data:
//
//   bun scripts/schedule-runs-media.ts            all of them
//   bun scripts/schedule-runs-media.ts runs       some, by scene name
//
// The real dashboard (startDaemon) runs in a process of its own, on an example home in
// /tmp/example-schedule-runs with a clean environment: HOME, CLAUDE_CONFIG_DIR and SEEYOURAI_HOME
// are inside it, and the test sandbox is on. PATH is a folder holding stand-ins for the tools the
// dashboard asks about the machine (`tmux`, `ps`, `tailscale`, `hostname`, `ifconfig`; this host is
// `demo-host`). helperbot has four schedules and one example transcript: one ran this morning, one
// was sent and never answered, one got an error answer (logged out), and one never reached it.
// No network call leaves the machine.
//
// Headless Chrome is driven over its DevTools protocol, with nothing to install: Chrome is
// SEEYOURAI_MEDIA_CHROME, else the system's. Pictures are encoded with `cwebp -q 88`. The page is
// checked for anything that is not example data before saving.

import { spawn, type Subprocess } from 'bun'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { runsBetween } from '../src/lib/bot/cron.ts'
import { tickStamp } from '../src/lib/bot/schedule-file.ts'

const ROOT = '/tmp/example-schedule-runs'
const REPO = join(import.meta.dir, '..')
const OUT = join(REPO, 'docs', 'media')
const HOST = 'demo-host'
const TAILNET_IP = '100.64.0.1'

interface Scene {
  file: string
  /** CSS px; the picture is twice that. */
  width: number
  height: number
  path: string
  /** A JS expression, truthy once the page is ready for the picture. */
  ready: string
  /** CSS selector of the part to keep; the whole viewport when absent. */
  clip?: string
}

const READY = `document.querySelectorAll('.run-row').length === 4 && !!document.querySelector('.runs-summary')`
const SCENES: Record<string, Scene> = {
  runs: { file: 'schedule-runs.webp', width: 1100, height: 900, path: '/agenda', ready: READY, clip: '.card:has(.runs-summary)' },
  'runs-phone': { file: 'schedule-runs-phone.webp', width: 390, height: 844, path: '/agenda', ready: READY },
}

// ---- the example machine and dashboard (runs as `bun scripts/schedule-runs-media.ts --serve`) ----

const DAY = 86_400_000

/** A daily cron `hoursAgo` hours before `now`, on the minute `minute`. */
const daily = (now: number, hoursAgo: number, minute = 0) => `${minute} ${new Date(now - hoursAgo * 3600_000).getHours()} * * *`
/** Its latest slot before `now`. */
const lastSlot = (cron: string, now: number) => runsBetween(cron, new Date(now - DAY), new Date(now), 2000).at(-1)!.getTime()

function exampleMachine(now: number): void {
  const home = join(ROOT, '.seeyourai')
  const botsDir = join(home, 'bots')
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(botsDir, { recursive: true })
  const bin = join(ROOT, 'bin')
  mkdirSync(bin)
  const dir = join(ROOT, 'bots', 'helperbot')
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
  writeFileSync(join(botsDir, 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)

  const crons = {
    'morning-brief': daily(now, 4, 0),
    'inbox-digest': daily(now, 2, 30),
    'tidy-notes': daily(now, 1, 15),
    'nightly-backup': daily(now, 7, 0),
  }
  for (const [name, cron] of Object.entries(crons)) {
    const file = join(dir, 'schedules', `${name}.md`)
    writeFileSync(file, `---\ncron: "${cron}"\n---\nDo the ${name.replace('-', ' ')}.\n`)
    // Made a while ago (macOS moves the birth time back with it), so yesterday's slots count too.
    const ago = new Date(now - 40 * 3600_000)
    utimesSync(file, ago, ago)
  }

  const iso = (t: number) => new Date(t).toISOString()
  const header = (name: string, due: number) => `[scheduled-tick ${tickStamp(new Date(due))}] Time to run the "${name}" schedule — its full instructions follow (also saved in schedules/${name}.md). Execute them now.\n\nDo the ${name.replace('-', ' ')}.`
  const typed = (name: string, due: number) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: `\n\n<pasted_content id="1c97">\n${header(name, due)}\n</pasted_content>` }, timestamp: iso(due + 2000) })
  const says = (t: number, stop = 'end_turn') => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5', stop_reason: stop, content: [{ type: 'text', text: 'Done.' }] }, timestamp: iso(t) })
  const loggedOut = (t: number) => ({ type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, message: { role: 'assistant', model: '<synthetic>', stop_reason: 'stop_sequence', content: [{ type: 'text', text: 'Login expired · Please run /login' }] }, timestamp: iso(t) })

  const records: object[] = []
  // Yesterday every one ran; today: ran, no reply, error, and the backup never came.
  for (const [name, cron] of Object.entries(crons)) {
    const y = lastSlot(cron, now) - DAY
    records.push(typed(name, y), says(y + 60_000, 'tool_use'), says(y + 2000 + 98_000))
  }
  const brief = lastSlot(crons['morning-brief'], now)
  records.push(typed('morning-brief', brief), says(brief + 40_000, 'tool_use'), says(brief + 2000 + 134_000))
  const digest = lastSlot(crons['inbox-digest'], now)
  records.push(typed('inbox-digest', digest))
  const tidy = lastSlot(crons['tidy-notes'], now)
  records.push(typed('tidy-notes', tidy), loggedOut(tidy + 3000))
  records.sort((a, b) => String((a as { timestamp: string }).timestamp).localeCompare((b as { timestamp: string }).timestamp))

  const projects = join(ROOT, '.claude', 'projects', dir.replace(/[/.]/g, '-'))
  mkdirSync(projects, { recursive: true })
  writeFileSync(join(projects, 'example.jsonl'), records.map(r => JSON.stringify(r) + '\n').join(''))

  const sh = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  sh('tmux', 'exit 1')
  sh('ps', 'exit 0')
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
    if (url.hostname === TAILNET_IP && typeof u !== 'object') { url.hostname = '127.0.0.1'; return realFetch(url.href, o) }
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
    await until(`${name} to be ready`, () => evaluate(sc.ready))
    await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))))')
    const leaks = privateBits(await evaluate('document.body.innerText'))
    if (leaks.length) throw new Error(`${name}: not example data on the page: ${leaks.join(', ')}`)
    const clip = sc.clip
      ? await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sc.clip)}).getBoundingClientRect(); return { x: r.x + scrollX - 12, y: r.y + scrollY - 40, width: r.width + 24, height: r.height + 52, scale: 1 } })()`)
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
  // A free port, known before the dashboard starts: peer discovery probes it and nothing else.
  const free = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
  const port = String(free.port)
  free.stop(true)
  const child: Subprocess = spawn([process.execPath, import.meta.path, '--serve', port], { cwd: REPO, env, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  const profile = mkdtempSync('/tmp/example-schedule-runs-chrome-')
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
