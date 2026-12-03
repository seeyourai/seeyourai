// A headless Chrome driven over its debugging protocol, and the small set of
// steps the shot list uses. No dependency: Bun has a WebSocket.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { die, demoEnv, rememberPid, ROOT, RUN, sh, STUB, tmux, URL_BASE } from './env.ts'
import { leaks } from './check.ts'

// The redraw can still be running when a clip ends and its session is killed: a failure there is not fatal.
const quietTmux = (...args: string[]): Promise<string> => sh([join(STUB, 'tmux'), ...args], { quiet: true })

function findChrome(): string {
  const list = [process.env.CHROME ?? '']
  for (const c of [join(userInfo().homedir, 'Library/Caches/ms-playwright'), join(userInfo().homedir, '.cache/ms-playwright')]) {
    if (existsSync(c)) for (const d of readdirSync(c).filter(n => n.startsWith('chromium_headless_shell')).sort().reverse())
      for (const p of readdirSync(join(c, d))) list.push(join(c, d, p, 'chrome-headless-shell'))
  }
  list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', Bun.which('google-chrome') ?? '', Bun.which('chromium') ?? '')
  return list.find(p => p && existsSync(p)) ?? die('needs Chrome or Chromium (set CHROME=/path/to/it)')
}

const CURSOR = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 2l15 11-7 1.2 4 7.3-3 1.5-3.9-7.4L4 20z" fill="#fff" stroke="#111" stroke-width="1.4"/></svg>'
const FINGER = '<svg width="44" height="44" viewBox="0 0 44 44" style="margin:-22px 0 0 -22px"><circle cx="22" cy="22" r="18" fill="rgba(255,255,255,.3)" stroke="rgba(255,255,255,.75)" stroke-width="2"/></svg>'
// "text=Save" finds the smallest clickable element with that text; anything else is a CSS selector.
const FIND = `(sel => { if (!sel.startsWith('text=')) return document.querySelector(sel)
  const t = sel.slice(5); const all = [...document.querySelectorAll('button,a,summary,label,span,div,li')].filter(e => e.innerText && e.innerText.trim().startsWith(t) && e.getBoundingClientRect().width)
  return all.sort((a, b) => a.innerText.length - b.innerText.length || Number(b.matches('button,a')) - Number(a.matches('button,a')) || a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0] ?? null })`

const TERM_CSS = 'margin:0;background:#0c0e14;color:#d8dee9;font:16px/1.42 Menlo,DejaVu Sans Mono,monospace;padding:18px 22px;white-space:pre;height:100vh;box-sizing:border-box;overflow:hidden'
function ansi(s: string): string {
  const C = ['#4c566a', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#d8dee9']
  let open = false
  return s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!).replace(/\x1b\[([\d;]*)m/g, (_, p: string) => {
    let css = ''
    for (const n of p.split(';').map(Number)) {
      if (n === 1) css += 'font-weight:700;'
      else if (n === 2) css += 'opacity:.6;'
      else if (n >= 30 && n <= 37) css += `color:${C[n - 30]};`
      else if (n >= 90 && n <= 97) css += `color:${C[n - 90]};`
    }
    const r = (open ? '</span>' : '') + (css ? `<span style="${css}">` : '')
    open = !!css
    return r
  }) + (open ? '</span>' : '')
}

/** What a joined video says while the clip runs; seconds into the recording. */
export interface Note { at: number; text: string }
export type Driver = Awaited<ReturnType<typeof startDriver>>
export async function startDriver() {
  const prof = join(ROOT, 'chrome')
  rmSync(prof, { recursive: true, force: true }); mkdirSync(prof)
  const p = Bun.spawn([findChrome(), '--headless', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--use-mock-keychain', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--hide-scrollbars', '--mute-audio', '--use-fake-device-for-media-stream', '--force-color-profile=srgb', 'about:blank'], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', env: demoEnv() })
  rememberPid('chrome', p.pid)
  const portFile = join(prof, 'DevToolsActivePort')
  for (let i = 0; !existsSync(portFile); i++) { if (i > 100) die('Chrome did not start'); await Bun.sleep(100) }
  await Bun.sleep(300)
  const [port, path] = readFileSync(portFile, 'utf8').split('\n')
  const page = ((await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[]).find(x => x.type === 'page')!
  const connect = async (url: string) => {
    const ws = new WebSocket(url)
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no })
    let id = 0
    const pending = new Map<number, (v: any) => void>(), on: Record<string, (p: any) => void> = {}
    ws.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id) } else on[m.method]?.(m.params) }
    const send = (method: string, params: object = {}) => new Promise<any>(r => { const i = ++id; pending.set(i, m => r(m.result ?? {})); ws.send(JSON.stringify({ id: i, method, params })) })
    return { send, on }
  }
  const browser = await connect(`ws://127.0.0.1:${port}${path}`)
  const { send, on } = await connect(page.webSocketDebuggerUrl)
  await send('Page.enable'); await send('Runtime.enable')
  await browser.send('Browser.grantPermissions', { origin: URL_BASE, permissions: ['audioCapture'] })
  // Headless Chrome reports notifications as blocked; a normal browser has not been asked yet.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Notification, 'permission', { get: () => 'default' })` })

  const found = new Set<string>()
  let dir = '', frames: { t: number; f: string }[] = []
  let notes: Note[] = []
  let cx = 700, cy = 420, hand = CURSOR, shell: Timer | null = null
  on['Page.screencastFrame'] = f => {
    void send('Page.screencastFrameAck', { sessionId: f.sessionId })
    if (!dir) return
    const name = join(dir, `${String(frames.length).padStart(5, '0')}.jpg`)
    writeFileSync(name, Buffer.from(f.data, 'base64')); frames.push({ t: f.metadata.timestamp, f: name })
  }

  const d = {
    sleep: (ms: number) => Bun.sleep(ms),
    async eval(js: string): Promise<any> {
      const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw new Error(`${js.slice(0, 100)}: ${r.exceptionDetails.exception?.description}`)
      return r.result?.value
    },
    async size(w: number, h: number, scale = 1, phone = false) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: phone })
      await send('Emulation.setTouchEmulationEnabled', { enabled: phone })
      hand = phone ? FINGER : CURSOR
      cx = w * 0.62; cy = h * 0.62
    },
    /** Keep text on the page for the privacy check. */
    async read() {
      const t = await d.eval(`document.title + '\\n' + (document.body ? document.body.innerText : '') + '\\n' + [...document.querySelectorAll('input,textarea,select')].map(e => e.value + ' ' + (e.placeholder || '')).join('\\n')`)
      for (const l of leaks(String(t))) found.add(l)
    },
    problems: () => [...found],
    forget: () => found.clear(),
    blank: async () => { await send('Page.navigate', { url: 'about:blank' }); await Bun.sleep(200) },
    /** Open a dashboard page, with the browser's stored choices set first. */
    async go(path: string, wait = 1800, storage: Record<string, string> = {}) {
      if (shell) { clearInterval(shell); shell = null }
      await d.read()
      if (Object.keys(storage).length) {
        await send('Page.navigate', { url: `${URL_BASE}/healthz` }); await Bun.sleep(250)
        await d.eval(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(storage)})) localStorage.setItem(k, v) })()`)
      }
      await send('Page.navigate', { url: URL_BASE + path })
      await Bun.sleep(wait)
      if (dir) await d.cursor()
      await d.read()
    },
    async cursor() {
      await d.eval(`(() => { if (document.getElementById('demo-cursor')) return; const e = document.createElement('div'); e.id = 'demo-cursor'; e.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(${cx}px,${cy}px)'; e.innerHTML = ${JSON.stringify(hand)}; document.documentElement.appendChild(e) })()`)
    },
    async moveTo(x: number, y: number, ms = 550) {
      await d.cursor()
      const n = Math.round(ms / 25), x0 = cx, y0 = cy
      for (let i = 1; i <= n; i++) {
        const k = i / n, e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
        cx = x0 + (x - x0) * e; cy = y0 + (y - y0) * e
        await d.eval(`(() => { const c = document.getElementById('demo-cursor'); if (c) c.style.transform = 'translate(${cx}px,${cy}px)' })()`)
        if (i % 6 === 0 || i === n) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy })
        await Bun.sleep(18)
      }
    },
    async find(sel: string): Promise<{ x: number; y: number }> {
      for (let i = 0; i < 40; i++) {
        const r = await d.eval(`(() => { const e = ${FIND}(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 140), y: r.top + r.height / 2 } })()`)
        if (r) return r
        await Bun.sleep(150)
      }
      throw new Error(`nothing on the page matches ${sel}`)
    },
    /** Go to a page by clicking its tab. */
    async tab(label: string, wait = 1200) { await d.eval('scrollTo(0, 0)'); await d.click(`text=${label}`, 450); await Bun.sleep(wait); await d.read() },
    /** The pointer off what is to be read. */
    async away() { const [w, h] = await d.eval('[innerWidth, innerHeight]'); await d.moveTo(w * 0.93, h * 0.6, 350) },
    async point(sel: string, ms = 550) { const r = await d.find(sel); await d.moveTo(r.x, r.y, ms) },
    async press(sel: string, ms = 550) { const r = await d.find(sel); await d.moveTo(r.x, r.y, ms); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 }) },
    async release() { await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 }) },
    async click(sel: string, ms = 550) { await d.press(sel, ms); await d.release(); await Bun.sleep(120); await d.cursor() },
    /** Choose an option of the nth <select> whose options include `text` (a real change event). */
    async choose(sel: string, text: string) {
      await d.point(sel)
      await d.eval(`(() => { const s = ${FIND}(${JSON.stringify(sel)}); const o = [...s.options].find(o => o.text.startsWith(${JSON.stringify(text)})); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    },
    async type(text: string, ms = 36) { for (const c of text) { await send('Input.insertText', { text: c }); await Bun.sleep(ms) } },
    async enter() { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined }) },
    async scroll(y: number, ms = 900) { await d.eval(`new Promise(done => { const a = scrollY, t0 = performance.now(); const f = t => { const k = Math.min(1, (t - t0) / ${ms}), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; scrollTo(0, a + (${y} - a) * e); k < 1 ? requestAnimationFrame(f) : done() }; requestAnimationFrame(f) })`) },
    async waitFor(text: string, s = 15) {
      for (let i = 0; i < s * 5; i++) { if (await d.eval(`document.body.innerText.includes(${JSON.stringify(text)})`)) return; await Bun.sleep(200) }
      throw new Error(`"${text}" never appeared`)
    },
    async caption(text: string) {
      await d.eval(`(() => { let e = document.getElementById('demo-caption'); if (!e) { e = document.createElement('div'); e.id = 'demo-caption'; e.style.cssText = 'position:fixed;left:20px;bottom:20px;z-index:2147483646;background:rgba(10,12,18,.94);color:#fff;border:1px solid #4a5468;border-radius:12px;padding:11px 20px;font:600 20px -apple-system,Helvetica,Arial,sans-serif;pointer-events:none;white-space:nowrap;box-shadow:0 6px 24px rgba(0,0,0,.6)'; document.documentElement.appendChild(e) } e.textContent = ${JSON.stringify(text)}; e.style.display = ${JSON.stringify(text ? 'block' : 'none')} })()`)
    },

    /** A caption for the joined video only; the clip itself stays without. */
    note(text: string) { notes.push({ at: frames[0] ? Date.now() / 1000 - frames[0].t : 0, text }) },

    // ---- a real shell in the demo's tmux, drawn as a page
    async shell(cols = 90, rows = 25, cwd = ROOT) {
      await d.read()
      await sh([join(STUB, 'tmux'), 'kill-session', '-t', 'demo-shell'], { quiet: true })
      await sh([join(STUB, 'tmux'), 'new-session', '-d', '-s', 'demo-shell', '-x', String(cols), '-y', String(rows), '-c', cwd, '/bin/sh'], { env: demoEnv({ PS1: '$ ' }) })
      await Bun.sleep(400)
      await tmux('send-keys', '-t', 'demo-shell', "PS1='$ '; clear", 'Enter'); await Bun.sleep(400)
      await send('Page.navigate', { url: 'about:blank' }); await Bun.sleep(250)
      await d.eval(`document.title = 'shell'; document.body.style.cssText = ${JSON.stringify(TERM_CSS)}`)
      const draw = async () => {
        const [text, at] = await Promise.all([quietTmux('capture-pane', '-e', '-p', '-t', 'demo-shell'), quietTmux('display-message', '-p', '-t', 'demo-shell', '#{cursor_y}')]).catch(() => ['', ''])
        if (!text) return
        const lines = text.replace(/\n$/, '').split('\n').map(ansi), y = Number(at)
        if (lines[y] !== undefined) lines[y] += '<span style="background:#d8dee9">&nbsp;</span>'
        await d.eval(`document.body.innerHTML = ${JSON.stringify(lines.join('\n'))}`)
      }
      let busy = false
      await draw()
      shell = setInterval(() => { if (!busy) { busy = true; void draw().catch(() => {}).finally(() => { busy = false }) } }, 90)
    },
    async run(cmd: string, wait = 1200) {
      for (const c of cmd) { await tmux('send-keys', '-l', '-t', 'demo-shell', c); await Bun.sleep(12) }
      await Bun.sleep(250); await tmux('send-keys', '-t', 'demo-shell', 'Enter'); await Bun.sleep(wait); await d.read()
    },

    /** Answer a question a program in the shell has asked. */
    async answer(question: string, text: string, pause = 900) {
      for (let i = 0; ; i++) { if ((await tmux('capture-pane', '-p', '-t', 'demo-shell')).trimEnd().split('\n').slice(-3).join(' ').includes(question)) break; if (i > 150) throw new Error(`the shell never asked "${question}"`); await Bun.sleep(200) }
      await Bun.sleep(pause); await d.run(text, 200)
    },

    // ---- output
    async still(file: string) { await d.read(); const r = await send('Page.captureScreenshot', { format: 'webp', quality: 82 }); writeFileSync(file, Buffer.from(r.data, 'base64')) },
    async record(name: string) {
      dir = join(RUN, 'frames', name); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); frames = []; notes = []
      await send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 })
      await d.cursor().catch(() => {})
      if (shell) await d.eval(`document.getElementById('demo-cursor')?.remove()`)
    },
    /** Stop and write a constant-rate frame list; returns its path and length. */
    async stopRecording(fps = 20): Promise<{ list: string; seconds: number; notes: Note[] }> {
      await send('Page.stopScreencast'); await d.read()
      const out = dir, end = Date.now() / 1000, t0 = frames[0]!.t, n = Math.floor((end - t0) * fps)
      dir = ''
      let j = 0, list = ''
      for (let i = 0; i < n; i++) { while (j + 1 < frames.length && frames[j + 1]!.t <= t0 + i / fps) j++; list += `file '${frames[j]!.f}'\nduration ${1 / fps}\n` }
      writeFileSync(join(out, 'list.txt'), list)
      if (shell) { clearInterval(shell); shell = null }
      await sh([join(STUB, 'tmux'), 'kill-session', '-t', 'demo-shell'], { quiet: true })
      return { list: join(out, 'list.txt'), seconds: n / fps, notes }
    },
    /** A caption as a picture to lay over a video. */
    async captionPicture(text: string, file: string, w: number, h: number) {
      await d.size(w, h); await send('Page.navigate', { url: 'about:blank' }); await Bun.sleep(200)
      await d.caption(text)
      await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
      const r = await send('Page.captureScreenshot', { format: 'png' })
      await send('Emulation.setDefaultBackgroundColorOverride', {})
      writeFileSync(file, Buffer.from(r.data, 'base64'))
    },
    async close() { if (shell) clearInterval(shell); await browser.send('Browser.close').catch(() => {}); await Bun.sleep(400); p.kill(); rmSync(join(RUN, 'chrome.pid'), { force: true }) },
    /** Run something outside the picture, in the demo's environment. */
    cli: (...cmd: string[]) => sh(cmd),
  }
  return d
}
