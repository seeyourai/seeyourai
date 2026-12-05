// Makes the Talk page pictures in docs/media from made-up data (Talk opens at once; Chat's
// "All channels"):
//
//   bun scripts/talk-open-media.ts                 all of them
//   bun scripts/talk-open-media.ts talk-open       some, by scene name
//
// The real dashboard (startDaemon) runs in a process of its own, on an example home in
// /tmp/example-talk-open with a clean environment: HOME, CLAUDE_CONFIG_DIR and SEEYOURAI_HOME are
// inside it, and the test sandbox is on. PATH is a folder holding stand-ins for the tools the
// dashboard asks about the machine: `tmux` (each running bot's pane and when its session started),
// `ps` (the processes under it, so its channels read connected), and `tailscale`, `hostname` and
// `ifconfig` (this host is `demo-host`). One example peer host, `demo-m1`, is "discovered"; its
// fleet is answered in-process. No network call leaves the machine. helperbot has a Claude Code
// transcript (in the example CLAUDE_CONFIG_DIR) holding Telegram, mail and schedule traffic.
//
// Discovery of other hosts is HELD until a scene needs it released (a line on the dashboard's
// stdin, no timers), so the picker can be pictured while the bot list is still coming, exactly
// as on a cold dashboard. A held scene must be ready within the server's idle timeout (10 s), after
// which the page's wait for the list ends in an error.
//
// The dashboard listens on 127.0.0.1:4397 only, and probes that same port for peers, so it can
// never reach a real dashboard (4300-4302). Headless Chrome is driven over its DevTools protocol:
// SEEYOURAI_MEDIA_CHROME, else the system's. Pictures are encoded with `cwebp -q 88`. The page is
// checked for anything that is not example data before saving.

import { spawn, type Subprocess } from 'bun'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { escapeCwd } from '../src/lib/claude/transcript.ts'

const ROOT = '/tmp/example-talk-open'
const REPO = join(import.meta.dir, '..')
const OUT = join(REPO, 'docs', 'media')
const HOST = 'demo-host'
const PEER = 'demo-m1'
/** Example addresses in the tailnet range. This host's is this dashboard (over loopback). */
const TAILNET_IP = '100.64.0.1'
const PEER_IP = '100.64.0.2'
/** Fixed and not a real dashboard's: discovery probes it and nothing else. */
const PORT = 4397
const BOT = 'helperbot'

/** What a scene shows. */
interface Scene {
  file: string
  /** CSS px; the picture is twice that. */
  width: number
  height: number
  path: string
  /** Talk or Chat, as remembered on the device. */
  mode: 'talk' | 'chat'
  /** Other things the device remembers (localStorage). */
  prefs?: Record<string, string>
  /** Discovery of other hosts: still running (the bot list has not come), or done. */
  discovery: 'held' | 'released'
  /** A JS expression, truthy once the page is ready for the picture. */
  ready: string
  /** Run before the picture (then `ready` is checked again). */
  act?: string
  after?: string
}

const SCENES: Record<string, Scene> = {
  // Opened with ?bot= while the bot list is still coming: the card and the thread are there at once;
  // the picker's dot is hollow until the list comes.
  'talk-open': {
    file: 'talk-open.webp', width: 390, height: 760, path: `/talk?bot=${BOT}`, mode: 'chat', discovery: 'held',
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-picker-btn .dot.unknown') && !!document.querySelector('.talk-mini canvas, .talk-mini .psdk-orb')`,
  },
  // The same, with the picker opened: it says the list is loading.
  'talk-loading': {
    file: 'talk-open-loading.webp', width: 390, height: 760, path: `/talk?bot=${BOT}`, mode: 'chat', discovery: 'held',
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-picker-btn .dot.unknown')`,
    act: `document.querySelector('.talk-picker-btn').click()`,
    after: `/Loading bots/.test(document.querySelector('.talk-picker-note')?.textContent ?? '')`,
  },
  // Once the list has come: every bot, the one on the other host too.
  'talk-picker': {
    file: 'talk-open-picker.webp', width: 390, height: 760, path: `/talk?bot=${BOT}`, mode: 'chat', discovery: 'released',
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-picker-btn .dot.ok')`,
    act: `document.querySelector('.talk-picker-btn').click()`,
    after: `/buildbot/.test(document.querySelector('.talk-picker-list')?.textContent ?? '')`,
  },
  // Chat with "All channels" on: Telegram, mail and schedules among the voice thread, read-only.
  'chat-all-channels': {
    file: 'chat-all-channels.webp', width: 390, height: 844, path: `/talk?bot=${BOT}`, mode: 'chat', discovery: 'released',
    prefs: { 'sya:talk-all-channels': '1' },
    ready: `document.body.innerText.includes('pick up the parcel') && document.querySelectorAll('.chat-other').length >= 6`,
  },
  // The same, scrolled up: a schedule and the Telegram before the thread began.
  'chat-all-channels-top': {
    file: 'chat-all-channels-top.webp', width: 390, height: 844, path: `/talk?bot=${BOT}`, mode: 'chat', discovery: 'released',
    prefs: { 'sya:talk-all-channels': '1' },
    ready: `document.body.innerText.includes('pick up the parcel') && document.querySelectorAll('.chat-other').length >= 6`,
    act: `document.querySelector('.chat-scroll').scrollTop = 0`,
    after: `document.querySelector('.chat-scroll').scrollTop === 0`,
  },
}

// ---- the example machine and dashboard (runs as `bun scripts/talk-open-media.ts --serve`) ----

const BOTS = [
  { name: 'helperbot', pane: 1000, running: true },
  { name: 'gardenbot', pane: 2000, running: true },
  { name: 'notesbot', pane: 0, running: false },
]

function exampleMachine(): void {
  const home = join(ROOT, '.seeyourai')
  const botsDir = join(home, 'bots')
  rmSync(ROOT, { recursive: true, force: true })
  mkdirSync(botsDir, { recursive: true })
  const bin = join(ROOT, 'bin')
  mkdirSync(bin)
  for (const b of BOTS) {
    const dir = join(ROOT, 'bots', b.name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${b.name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${b.name}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"].join('\n') + '\n')
  }
  // helperbot's voice thread.
  const threads = join(home, 'channels', BOT, 'web', 'threads')
  mkdirSync(threads, { recursive: true })
  const t0 = Date.parse('2026-12-04T15:00:00Z')
  const line = (id: string, direction: 'in' | 'out', text: string, min: number) => JSON.stringify({ id, direction, text, ts: new Date(t0 + min * 60_000).toISOString() })
  writeFileSync(join(threads, 'voice.jsonl'), [
    line('m1', 'in', 'What is on the list for this afternoon?', 0),
    line('m2', 'out', 'Three things: water the tomatoes, reply to the plumber, and pick up the parcel before five.', 1),
    line('m3', 'in', 'Remind me about the parcel at four.', 2),
    line('m4', 'out', 'Done. I will ping you at 4:00.', 2),
  ].join('\n') + '\n')
  // helperbot's transcript: what it did on its other channels around that thread.
  const projects = join(ROOT, '.claude', 'projects', escapeCwd(join(ROOT, 'bots', BOT)))
  mkdirSync(projects, { recursive: true })
  const when = (min: number) => new Date(t0 + min * 60_000).toISOString()
  const prompt = (content: string, min: number) =>
    JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { role: 'user', content }, timestamp: when(min) })
  const call = (id: string, name: string, input: object, min: number) =>
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'example', content: [{ type: 'tool_use', id, name, input }] }, timestamp: when(min) })
  writeFileSync(join(projects, 'example-session.jsonl'), [
    prompt(`<channel source="scheduler" schedule="plant-check" id="r1" attempt="1" ts="${when(-3)}">\n[scheduled-tick 2026-12-04 14:57, run r1] Time to run the "plant-check" schedule — its full instructions follow (also saved in schedules/plant-check.md). Execute them now.\n\nLook at the soil sensor and say if anything needs water.\n</channel>`, -3),
    call('tu1', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550001', text: 'The tomatoes are dry: 18% soil moisture.' }, -2),
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="41" user="alex" ts="${when(-1.5)}">\nThanks, I will water them after lunch.\n</channel>`, -1.5),
    prompt(`<channel source="mail" from="gardenbot" to="${BOT}" subject="Parcel locker code" id="m1" ts="${when(1.5)}" hops="1" conversation_id="c1">\n✉️  Parcel locker code\n\nThe locker code for the parcel is on the delivery note photo.\n</channel>`, 1.5),
    call('tu2', 'mcp__mail__send_mail', { to: 'gardenbot', subject: 'Re: Parcel locker code', body: 'Got it, thanks. I will add it to the 4:00 reminder.' }, 1.6),
    prompt(`<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="42" user="alex" image_path="/tmp/example/inbox/delivery-note.jpg" ts="${when(3)}">\nHere is the delivery note.\n</channel>`, 3),
    call('tu3', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550001', text: 'Saved. The locker code goes in your 4:00 reminder.' }, 3.2),
  ].join('\n') + '\n')

  const sh = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  const running = BOTS.filter(b => b.running)
  // tmux: the pane of each running bot, and when its session started. Anything else: no server.
  sh('tmux', `args="$*"
case "$args" in
${running.map(b => `  *=${b.name}:*pane_pid*) echo ${b.pane} ;;\n  *=${b.name}:*session_created*) echo 1764835200 ;;`).join('\n')}
  *) exit 1 ;;
esac`)
  // ps: under each pane, claude and its channels.
  const at = 'Fri Dec  4 08:00:00 2026'
  const rows = running.flatMap(b => [
    [b.pane, 1, '-zsh'], [b.pane + 1, b.pane, 'claude'],
    [b.pane + 2, b.pane + 1, 'seeyourai internal channel mail'], [b.pane + 3, b.pane + 1, 'seeyourai internal channel web'],
  ]).map(([pid, ppid, cmd]) => `${pid} ${ppid} ${pid} S ${at} ${cmd}`)
  sh('ps', `printf '%s\\n' ${rows.map(r => `'${r}'`).join(' ')}`)
  // tailscale, hostname, ifconfig: this host is demo-host, at an example tailnet address.
  const status = JSON.stringify({ Self: { HostName: HOST, DNSName: `${HOST}.example.`, TailscaleIPs: [TAILNET_IP], OS: 'macOS', Online: true }, Peer: {} })
  sh('tailscale', `case "$*" in *status*) printf '%s\\n' '${status}' ;; *) exit 1 ;; esac`)
  sh('hostname', `echo ${HOST}`)
  sh('ifconfig', `printf '\\tinet 127.0.0.1 netmask 0xff000000\\n\\tinet ${TAILNET_IP} netmask 0xffffffff\\n'`)
}

async function serve(port: number): Promise<void> {
  exampleMachine()
  const realFetch = globalThis.fetch
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => {
    const url = new URL(typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return Promise.reject(new Error(`example dashboard: no network (${url.host})`))
    return realFetch(u as Request, o)
  }) as typeof fetch

  // Discovery waits until the runner writes "release" to stdin.
  let release: () => void = () => {}
  const released = new Promise<void>(r => { release = r })
  void (async () => {
    const dec = new TextDecoder()
    for await (const chunk of Bun.stdin.stream()) if (dec.decode(chunk).includes('release')) release()
  })()
  const peer = { name: PEER, ip: PEER_IP, port, reachable: true, self: false, version: 'example', bots: [{ name: 'buildbot', status: 'RUNNING' }] }
  const remotePeers = async () => { await released; return [peer] }
  // demo-m1's own fleet (only ever asked here, in-process).
  const remoteFetch = async (u: string) => new URL(u).pathname === '/api/fleet'
    ? Response.json({ bots: [{ bot: 'buildbot', running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }] }] })
    : new Response('not here', { status: 404 })

  const { startDaemon } = await import('../src/commands/daemon.ts')
  const home = join(ROOT, '.seeyourai')
  const running = new Set(BOTS.filter(b => b.running).map(b => b.name))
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
    hasSession: async (s: string) => running.has(s),
    version: 'example',
    startedOn: null,
    tlsAutoRenew: false,
    appApiPort: null,
    ownerName: null,
    voice,
    remotePeers,
    remoteFetch,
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

/** Anything on the page that is not example data: a home path, this user, this machine's name, a real address. */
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

async function shoot(name: string, cdp: Cdp): Promise<string> {
  const sc = SCENES[name]!
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  const s = (m: string, p: object = {}) => cdp.send(m, p, sessionId)
  const evaluate = async (expr: string) => (await s('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value
  try {
    await s('Emulation.setDeviceMetricsOverride', { width: sc.width, height: sc.height, deviceScaleFactor: 2, mobile: true })
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
    // What the device remembers, before the page's own script runs.
    await s('Page.enable')
    const prefs = { 'sya:talk-mode': sc.mode, ...sc.prefs }
    await s('Page.addScriptToEvaluateOnNewDocument', { source: Object.entries(prefs).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`).join(';') })
    await s('Page.navigate', { url: `http://127.0.0.1:${PORT}${sc.path}` })
    await until(`${name} to be ready`, () => evaluate(sc.ready)).catch(async e => {
      throw new Error(`${e.message}; the page reads:\n${await evaluate('document.body.innerText')}`)
    })
    if (sc.act) await evaluate(sc.act)
    if (sc.after) await until(`${name} after its action`, () => evaluate(sc.after!))
    // The avatar draws a frame or two after its canvas appears.
    await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))))')
    const leaks = privateBits(await evaluate('document.body.innerText'))
    if (leaks.length) throw new Error(`${name}: not example data on the page: ${leaks.join(', ')}`)
    const shot = await s('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: sc.width, height: sc.height, scale: 1 } })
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
  // Held scenes first: once released, discovery stays released.
  const order = (names.length ? names : Object.keys(SCENES)).sort((a, b) => Number(SCENES[a]!.discovery === 'released') - Number(SCENES[b]!.discovery === 'released'))
  mkdirSync(`${ROOT}-shots`, { recursive: true })
  if (await fetch(`http://127.0.0.1:${PORT}/healthz`).then(() => true, () => false)) throw new Error(`port ${PORT} is taken: stop what is on it`)
  const env = {
    HOME: ROOT, PATH: join(ROOT, 'bin'), CLAUDE_CONFIG_DIR: join(ROOT, '.claude'), SEEYOURAI_HOME: join(ROOT, '.seeyourai'),
    SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: join(ROOT, '.seeyourai'), SEEYOURAI_APP_PORT: 'off', SEEYOURAI_KOKORO: 'off',
    SEEYOURAI_TLS_PORT: String(PORT + 1), TMUX_TMPDIR: join(ROOT, 'tmux'), TMPDIR: '/tmp', LANG: 'en_US.UTF-8', TZ: 'UTC',
  }
  const child: Subprocess<'pipe', 'pipe', 'inherit'> = spawn([process.execPath, import.meta.path, '--serve', String(PORT)], { cwd: REPO, env, stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' })
  const profile = mkdtempSync('/tmp/example-talk-open-chrome-')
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
    for (const n of order) {
      if (SCENES[n]!.discovery === 'released') { child.stdin.write('release\n'); child.stdin.flush() }
      console.log(`${n}: ${await shoot(n, cdp)}`)
    }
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
