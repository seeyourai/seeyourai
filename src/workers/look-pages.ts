// The program behind the built-in check (`look`): serve what the job built, open each page in a headless browser, do the steps, and
// save a picture and a report. It runs INSIDE the check's sandbox (check-phase.ts), never in the worker: from source as a copy of this
// one file, in the binary as `seeyourai internal look-pages`. So it imports nothing but Node's own modules (types aside).
//
// The browser is driven over its debugging pipe (descriptors 3 and 4, one JSON message to a NUL): no port, no package.
// What the job wrote (look.ts) is data all the way: a file, then arguments of a function in the page. The one exception is `serve`
// when it is a command: that is the job's own command line, run as the repo's check is.
//
// Every wait has an end: a step its limit, a page its own, and all of it the check's.

import type { ChildProcess } from 'node:child_process'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join, sep } from 'node:path'
import type { Key, LookFile, LookPage, LookStep, Point } from './look.ts'

const HERE = '127.0.0.1'
/** How long a server the job starts may take before it answers. */
const SERVER_MS = 90_000
const BROWSER_MS = 30_000
/** Between a press and its release: a game that reads its input once a frame must see it. */
const PRESS_MS = 60
/** After a page has loaded, and before a picture. */
const SETTLE_MS = 300
/** The picture of the moment a step failed may come after the page's own limit. */
const LAST_PICTURE_MS = 20_000
/** After the check's time: for the last picture and closing a page, all together. It must stay under what look.ts keeps back (spareMs), or the worker ends the check before the report is written. */
export const AFTER_MS = 10_000
const LISTED = 8

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
const line = (v: unknown, max = 300): string => { const s = String(v).replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max)}…` : s }
const words = (e: unknown): string => line(e instanceof Error ? e.message : e)
const secs = (ms: number): string => `${Math.round(ms / 100) / 10}s`

/** `p`, or an error once `until` has passed: `what`, asked for then. */
function within<T>(p: Promise<T>, until: number, what: string | (() => string)): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(typeof what === 'string' ? what : what())), Math.max(0, until - Date.now())) })
  return Promise.race([p, late]).finally(() => clearTimeout(t))
}

// ------------------------------------------------------------------ what is looked at

/** Which file of `root` answers this path; null when there is none, or it leads out of the folder. `root` is a real path. */
export async function siteFile(root: string, path: string): Promise<string | null> {
  let rel: string
  try { rel = decodeURIComponent(path) } catch { return null }
  if (rel.includes('\0')) return null
  for (const name of rel.endsWith('/') ? [`${rel}index.html`] : [rel, `${rel}/index.html`, `${rel}.html`]) {
    const at = await realpath(join(root, name)).catch(() => null)
    if (at?.startsWith(root + sep) && (await stat(at)).isFile()) return at
  }
  return null
}

function serveFolder(root: string, port: number): { stop(): void } {
  const server = Bun.serve({
    hostname: HERE, port, idleTimeout: 0,
    async fetch(req) {
      const { pathname } = new URL(req.url)
      const file = await siteFile(root, pathname)
      if (file) return new Response(Bun.file(file), { headers: { 'cache-control': 'no-store' } })
      // Every browser asks for it; a site without one is not at fault.
      return pathname === '/favicon.ico' ? new Response(null, { status: 204 }) : new Response(`there is no file for ${pathname}`, { status: 404 })
    },
  })
  return { stop: () => { void server.stop(true) } }
}

/** The address something answers on, on this port of this computer; null when nothing does. */
async function answering(port: number): Promise<string | null> {
  for (const host of [HERE, '::1']) {
    const up = await new Promise<boolean>(res => {
      const c = connect({ host, port })
      const end = (ok: boolean) => { c.destroy(); res(ok) }
      c.once('connect', () => end(true)).once('error', () => end(false))
      c.setTimeout(2000, () => end(false))
    })
    if (up) return host === HERE ? HERE : `[${host}]`
  }
  return null
}

/** The parts that need a port; tests put stand-ins here where none may be opened. */
export interface LookParts { serveFolder: typeof serveFolder; answering: typeof answering; write: (text: string) => void }

/** Start what `serve` names, and wait until it answers. */
async function startSite(o: { serve: string; work: string; port: number; until: number; parts: LookParts }): Promise<{ base: string; stop(): void }> {
  const work = await realpath(o.work)
  const root = await realpath(join(work, o.serve)).catch(() => null)
  if (root && (root === work || root.startsWith(work + sep)) && (await stat(root)).isDirectory()) {
    const s = o.parts.serveFolder(root, o.port)
    return { base: `http://${HERE}:${o.port}`, stop: s.stop }
  }
  const child = spawn('/bin/sh', ['-c', o.serve], { cwd: work, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (t: string) => o.parts.write(t))
  let ended: string | null = null
  child.on('error', e => { ended = words(e) }).on('exit', (code, signal) => { ended = `exited ${code ?? signal}` })
  const until = Math.min(o.until, Date.now() + SERVER_MS)
  for (;;) {
    const host = await o.parts.answering(o.port)
    if (host) return { base: `http://${host}:${o.port}`, stop: () => { child.kill('SIGKILL') } }
    if (ended) throw new Error(`there is no folder ${JSON.stringify(o.serve)} in your working folder, so it was run as a command, and it ${ended} before it answered on port ${o.port}`)
    if (Date.now() > until) { child.kill('SIGKILL'); throw new Error(`the server did not answer on ${HERE}:${o.port} in time: it must listen on ${HERE} and the port in $PORT`) }
    await sleep(100)
  }
}

// ------------------------------------------------------------------ the browser

type Fields = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
interface Browser {
  send(method: string, params?: object, session?: string): Promise<Fields>
  /** Hear a session's events; returns how to stop. */
  on(session: string, hear: (method: string, params: Fields) => void): () => void
  close(): void
}

const SOFTWARE = '--enable-unsafe-swiftshader'
/**
 * How the browser draws 3D: the flags to try, best first. On a Mac one way: Metal where the check may use the graphics chip. Software
 * WebGL stays allowed beside it: a browser whose graphics process cannot start goes over to it by itself, and without this flag such a
 * page would have no WebGL at all. On Linux it does not go over by itself, so each way is tried (startBest): the card through
 * Mesa's OpenGL, through Vulkan (NVIDIA's own driver), then software, chosen by name: left to choose, it loses the page's canvas at the first picture.
 */
export function drawingWays(platform: string, gpu: boolean): string[][] {
  if (platform !== 'linux') return [[...(gpu ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : []), SOFTWARE]]
  const card = ['--enable-gpu', '--ignore-gpu-blocklist']
  return [...(gpu ? [['--use-angle=gl-egl', ...card], ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', ...card]] : []), ['--use-angle=swiftshader', SOFTWARE]]
}

/** Mesa's Vulkan for Intel graphics as old as Haswell (2013) calls itself incomplete, and drew real games wrong: black shapes, stray planes. */
const DRAWS_WRONG = /vulkan.*\b(IVB|BYT|HSW)\b/i

/** Is this what draws a graphics card, and right, and not a program that stands in for one, or nothing? */
export const drawsOnCard = (renderer: unknown): boolean => typeof renderer === 'string' && renderer !== '' && !DRAWS_WRONG.test(renderer) && !/swiftshader|llvmpipe|softpipe|lavapipe|swrast|software/i.test(renderer)

/** Start the browser the first way that really draws on the card; the last way is taken as it is. `say`: a line for the report. */
async function startBest(executable: string, last: number, ways: string[][], say: (text: string) => void): Promise<Browser> {
  for (const way of ways.slice(0, -1)) {
    let b: Browser | null = null
    try {
      b = await startBrowser(executable, last, way)
      const { gpu } = await within(b.send('SystemInfo.getInfo'), Math.min(last, Date.now() + BROWSER_MS), 'no word of its graphics')
      if (drawsOnCard(gpu?.auxAttributes?.glRenderer)) return b
    } catch { /* the next way */ }
    b?.close()
  }
  if (ways.length > 1) say('the browser could not draw on this computer\'s graphics card: 3D was drawn in software')
  return startBrowser(executable, last, ways.at(-1)!)
}

async function startBrowser(executable: string, last: number, drawing: string[]): Promise<Browser> {
  const profile = await mkdtemp(join(tmpdir(), 'look-'))
  const child: ChildProcess = spawn(executable, [
    '--headless', '--remote-debugging-pipe', '--no-sandbox', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-breakpad', '--disable-crash-reporter',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', '--use-mock-keychain',
    ...drawing, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
  const to = child.stdio[3] as NodeJS.WritableStream
  const from = child.stdio[4] as NodeJS.ReadableStream
  let stderr = ''
  child.stderr!.on('data', c => { stderr = (stderr + String(c)).slice(-600) })
  const asked = new Map<number, { yes(v: Fields): void; no(e: Error): void }>()
  const ears = new Map<string, (method: string, params: Fields) => void>()
  let gone: Error | null = null
  const end = (why: string) => {
    gone ??= new Error(why)
    for (const a of asked.values()) a.no(gone)
    asked.clear()
  }
  child.on('error', e => end(`the browser could not start: ${words(e)}`))
  child.on('exit', (code, signal) => end(`the browser ended by itself (${signal ?? `code ${code}`})${stderr.trim() ? `: ${line(stderr)}` : ''}`))
  to.on('error', () => {})
  from.on('error', () => {})
  let parts: Buffer[] = [] // a picture comes in many pieces: they are joined once, at its end
  from.on('data', (chunk: Buffer) => {
    for (let nul: number; (nul = chunk.indexOf(0)) >= 0; chunk = chunk.subarray(nul + 1)) {
      const text = Buffer.concat([...parts, chunk.subarray(0, nul)]).toString()
      parts = []
      let m: Fields
      try { m = JSON.parse(text) as Fields } catch { continue }
      if (typeof m.id !== 'number') { ears.get(m.sessionId)?.(m.method, m.params ?? {}); continue }
      const a = asked.get(m.id)
      asked.delete(m.id)
      if (m.error) a?.no(new Error(line(m.error.message)))
      else a?.yes(m.result ?? {})
    }
    if (chunk.length) parts.push(chunk)
  })
  let n = 0
  const b: Browser = {
    send: (method, params = {}, sessionId) => new Promise((yes, no) => {
      if (gone) return no(gone)
      const id = ++n
      asked.set(id, { yes, no })
      to.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`)
    }),
    on: (session, hear) => { ears.set(session, hear); return () => { ears.delete(session) } },
    close: () => { child.kill('SIGKILL') },
  }
  try {
    await within(b.send('Browser.getVersion'), Math.min(last, Date.now() + BROWSER_MS), `the browser did not answer within ${secs(BROWSER_MS)}`)
    return b
  } catch (e) {
    b.close()
    const full = basename(executable) !== 'chrome-headless-shell'
    throw new Error(`${words(e)}${full ? '. This computer has a full Chromium only, which cannot start in a check: chrome-headless-shell is needed' : ''}`)
  }
}

/**
 * Runs in the page. Finds `target`: the first element that shows and matches it as a selector; else the innermost one whose words or
 * label are exactly it, then the same without regard to capitals, then one that holds it. A capital first letter alone, or `text=`,
 * means words (`Menu` is not the <menu> element). Gives its middle, or what covers that; null when nothing shows yet.
 */
export const FIND = `(target, act) => {
  const shows = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }
  const flat = s => (s || '').replace(/\\s+/g, ' ').trim()
  const said = target.startsWith('text=')
  let el = null
  if (!said && !/^[A-Z][\\w-]*$/.test(target)) try { el = [...document.querySelectorAll(target)].find(shows) || null } catch {}
  if (!el && document.body) {
    const want = flat(said ? target.slice(5) : target), low = want.toLowerCase()
    const all = [...document.body.querySelectorAll('*')].filter(e => !['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(e.tagName))
    const names = e => [flat(e.textContent), flat(e.getAttribute('aria-label')), flat(e.getAttribute('placeholder')), e.tagName === 'INPUT' && /^(button|submit|reset)$/.test(e.type) ? flat(e.value) : '']
    for (const fits of [n => n === want, n => n.toLowerCase() === low, n => n.toLowerCase().includes(low)]) {
      const hits = all.filter(e => names(e).some(n => n && fits(n)) && shows(e))
      el = hits.find(e => !hits.some(o => o !== e && e.contains(o))) || null
      if (el) break
    }
  }
  if (!el) return null
  if (act === 'wait') return { x: 0, y: 0 }
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
  const top = document.elementFromPoint(x, y)
  const mine = top && (el.contains(top) || top.contains(el) || (top.closest('label') || {}).control === el)
  return mine ? { x, y } : { covered: top ? top.tagName.toLowerCase() + (top.id ? '#' + top.id : '') : 'the edge of the page' }
}`

/** In the page: what has the focus takes text; the caret goes to its end. */
const CARET = `() => {
  const e = document.activeElement
  if (!e || !(e.isContentEditable || e.tagName === 'INPUT' || e.tagName === 'TEXTAREA')) return false
  try { e.setSelectionRange(e.value.length, e.value.length) } catch {}
  return true
}`

/** In the page: its title, and what makes it wider than itself. */
const FACTS = `() => {
  const d = document.documentElement, w = d.clientWidth
  const wide = d.scrollWidth > w + 1
  const name = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\\s+/)[0] : '')
  const by = wide ? [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right + scrollX > w + 1).slice(0, 4).map(name) : []
  return { title: document.title, wide, width: w, full: d.scrollWidth, by }
}`

interface PageReport { ok: boolean; lines: string[] }

async function lookAt(b: Browser, page: LookPage, o: { base: string; files: string; until: number; last: number }): Promise<PageReport> {
  const started = Date.now()
  const until = Math.min(o.until, started + page.limit)
  /** So long from now, and never past the last moment of the check. */
  const soon = (ms: number) => Math.min(o.last, Date.now() + ms)
  const over = `the page's time was over (${secs(until - started)})`
  const errors: string[] = []
  const failed: string[] = []
  const notes: string[] = []
  const pictures: string[] = []
  const lines: string[] = []
  let why: string | null = null
  let context: string | undefined
  let quiet = () => {}
  /** The page is gone: nothing more is asked of it. */
  let crash: (e: Error) => void = () => {}
  const crashed = new Promise<never>((_, no) => { crash = no })
  crashed.catch(() => {})
  try {
    context = (await within(b.send('Target.createBrowserContext'), until, over)).browserContextId as string
    const { targetId } = await within(b.send('Target.createTarget', { url: 'about:blank', browserContextId: context }), until, over)
    const { sessionId } = await within(b.send('Target.attachToTarget', { targetId, flatten: true }), until, over)
    const send = (method: string, params?: object, end = until): Promise<Fields> => within(Promise.race([b.send(method, params, sessionId), crashed]), end, over)
    const run = async (fn: string, args: unknown[] = [], end?: number): Promise<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }, end)
      if (r.exceptionDetails) throw new Error(line(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
      return r.result?.value
    }
    const shot = async (file: string, end?: number) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' }, end)
      await writeFile(join(o.files, file), Buffer.from(data, 'base64'))
      pictures.push(file)
    }

    // What the page says and asks for, from its first moment.
    const asked = new Map<string, string>()
    let frame = ''
    let blank = ''
    let main: { loader: string; status: number } | null = null
    let loaded = () => {}
    const load = new Promise<void>(r => { loaded = r })
    quiet = b.on(sessionId, (method, p) => {
      if (method === 'Runtime.exceptionThrown') errors.push(line(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text))
      else if (method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'assert')) errors.push(line((p.args as Fields[]).map(a => a.value ?? a.description ?? a.type).join(' ')))
      else if (method === 'Log.entryAdded' && p.entry?.level === 'error' && p.entry.source !== 'network') errors.push(line(p.entry.text))
      else if (method === 'Network.requestWillBeSent') asked.set(p.requestId, line(`${p.request?.method} ${String(p.request?.url).replace(o.base, '')}`, 200))
      else if (method === 'Network.responseReceived') {
        const status = Number(p.response?.status)
        if (p.type === 'Document' && p.frameId === frame) main = { loader: p.loaderId, status }
        else if (status >= 400) failed.push(`${asked.get(p.requestId) ?? line(p.response?.url)}: ${status}`)
      } else if (method === 'Network.loadingFinished') asked.delete(p.requestId)
      else if (method === 'Network.loadingFailed') {
        if (!p.canceled) failed.push(`${asked.get(p.requestId) ?? 'a request'}: ${p.errorText}`)
        asked.delete(p.requestId)
      } else if (method === 'Page.lifecycleEvent') { if (p.name === 'load' && p.frameId === frame && p.loaderId !== blank) loaded() }
      else if (method === 'Page.javascriptDialogOpening') {
        notes.push(`it opened a dialog (${p.type}: ${line(p.message, 120)}), which was answered with OK`)
        b.send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
      } else if (method === 'Inspector.targetCrashed') crash(new Error('the page crashed'))
    })
    for (const d of ['Page', 'Runtime', 'Log', 'Network']) await send(`${d}.enable`)
    const tree = await send('Page.getFrameTree')
    frame = tree.frameTree.frame.id
    blank = tree.frameTree.frame.loaderId
    await send('Page.setLifecycleEventsEnabled', { enabled: true })
    await send('Emulation.setDeviceMetricsOverride', { width: page.width, height: page.height, deviceScaleFactor: 1, mobile: page.touch })
    if (page.touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    let seed: string | undefined
    if (Object.keys(page.storage).length) {
      const source = `(items => { if (self === top) try { for (const [k, v] of items) localStorage.setItem(k, v) } catch {} })(${JSON.stringify(Object.entries(page.storage))})`
      seed = (await send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier
    }

    /** What the page is doing now, for the report when it fails. */
    let now = 'opening it'
    try {
      const nav = await send('Page.navigate', { url: o.base + page.path })
      if (nav.errorText) throw new Error(nav.errorText)
      now = 'loading it'
      await within(Promise.race([load, crashed]), until, () => `${over} before the page had loaded${asked.size ? `; it still waited for ${[...asked.values()].slice(0, 3).join(', ')}` : ''}`)
      // Only the first load is seeded: what the page saves itself must last when it loads again.
      if (seed) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: seed })
      const status = (main as { status: number } | null)?.status ?? 0
      if (status >= 400) throw new Error(`the server answered ${status}`)
      await sleep(SETTLE_MS)
      for (const s of page.steps) {
        now = s.said
        await step(s, { send, run, shot, touch: page.touch, until, over })
      }
      now = 'its picture'
      if (!page.steps.some(s => s.do === 'shot')) { await sleep(SETTLE_MS); await shot(page.file) }
    } catch (e) {
      why = `failed at ${now}: ${words(e)}`
      // The moment it failed. There is always room for it: a page whose shots were all taken needs none.
      if (page.steps.filter(s => s.do === 'shot').length > pictures.length || !pictures.length) {
        await shot(page.file, soon(LAST_PICTURE_MS)).then(() => { why += ` (${page.file} shows that moment)` }, () => { why += ' (no picture could be taken)' })
      }
    }
    const f = await run(FACTS, [], Math.max(until, soon(5_000))).catch(() => null) as { title: string; wide: boolean; width: number; full: number; by: string[] } | null
    if (f) {
      lines.push(`title: ${line(f.title, 200) || '(none)'}`)
      if (f.wide) notes.push(`WIDER THAN THE PAGE: ${f.full} of ${f.width} pixels${f.by.length ? ` (${line(f.by.join(', '))})` : ''}`)
    }
  } catch (e) { why ??= `failed: ${words(e)}` } finally {
    quiet()
    if (context) await within(b.send('Target.disposeBrowserContext', { browserContextId: context }), soon(5_000), '').catch(() => {})
  }
  const list = (what: string, all: string[]) => {
    const each = [...new Set(all)]
    if (each.length) lines.push(`${what} (${all.length}):`, ...each.slice(0, LISTED).map(x => `  - ${x}`), ...(each.length > LISTED ? [`  - and ${each.length - LISTED} more`] : []))
  }
  list('console errors', errors)
  list('failed requests', failed)
  lines.push(...notes)
  const clean = [...(errors.length ? [] : ['no console errors']), ...(failed.length ? [] : ['no failed requests']), ...(notes.some(n => n.startsWith('WIDER')) ? [] : ['nothing wider than the page'])]
  if (!why) { if (clean.length) lines.push(clean.join(', ')) } else lines.push(why)
  lines.push(`pictures: ${pictures.join(', ') || 'none'}`)
  return { ok: !why, lines: [`${why ? 'FAILED' : 'ok'} ${page.path} (${page.width}x${page.height}${page.touch ? ', touch' : ''}, ${secs(Date.now() - started)})`, ...lines.map(l => `  ${l}`)] }
}

interface Doing {
  send(method: string, params?: object, end?: number): Promise<Fields>
  run(fn: string, args?: unknown[], end?: number): Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any
  shot(file: string): Promise<void>
  touch: boolean
  until: number
  over: string
}

/** Do one step, or throw why it could not be done. */
async function step(s: LookStep, d: Doing): Promise<void> {
  const rest = async (ms: number) => {
    if (Date.now() + ms > d.until) { await sleep(Math.max(0, d.until - Date.now())); throw new Error(d.over) }
    await sleep(ms)
  }
  /** A finger on a touch page (a page that listens for touches gets no mouse), a mouse elsewhere: down, moved, up. */
  const pointer = {
    down: ([x, y]: Point) => d.touch ? d.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      : d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }).then(() => d.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })),
    move: ([x, y]: Point) => d.touch ? d.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
      : d.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 }),
    up: ([x, y]: Point) => d.touch ? d.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      : d.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }),
  }
  const pressAt = async (at: Point, ms: number) => { await pointer.down(at); await rest(ms); await pointer.up(at) }
  const pressKey = async (k: Key, ms: number) => {
    const key = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk }
    await d.send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...key, ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) })
    await rest(ms)
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  }
  /** Ask the page until the target shows (and nothing covers it). A page that loads anew meanwhile is asked again. */
  const find = async (target: string, act: 'click' | 'wait', limit: number): Promise<Point> => {
    const end = Date.now() + limit
    // The last thing the page said: a busy page may not answer the last look in time, and what it said before still holds.
    let said = `the page was too busy to look for ${JSON.stringify(target)}`
    for (;;) {
      try {
        const got = await d.run(FIND, [target, act], Math.min(d.until, end)) as { x: number; y: number } | { covered: string } | null
        if (got && 'x' in got) return [got.x, got.y]
        said = !got ? `nothing that shows matches ${JSON.stringify(target)}` : `${JSON.stringify(target)} is covered by ${got.covered}`
      } catch (e) { if (words(e) !== d.over) said = words(e) }
      if (Date.now() >= d.until) throw new Error(`${said}; ${d.over}`)
      if (Date.now() >= end) throw new Error(`${said} after ${secs(limit)}`)
      await sleep(100)
    }
  }
  switch (s.do) {
    case 'sleep': return rest(s.ms)
    case 'wait': await find(s.target, 'wait', s.limit); return
    case 'click': return pressAt(await find(s.target, 'click', s.limit), PRESS_MS)
    case 'tap': return pressAt(s.at, PRESS_MS)
    case 'holdPoint': return pressAt(s.at, s.ms)
    case 'press': return pressKey(s.key, PRESS_MS)
    case 'holdKey': return pressKey(s.key, s.ms)
    case 'type':
      await pressAt(await find(s.target, 'click', s.limit), PRESS_MS)
      if (await d.run(CARET) !== true) throw new Error(`${JSON.stringify(s.target)} does not take text`)
      await d.send('Input.insertText', { text: s.text })
      return
    case 'drag': {
      await pointer.down(s.from)
      const moves = 12
      for (let i = 1; i <= moves; i++) {
        await rest(16)
        await pointer.move([s.from[0] + (s.to[0] - s.from[0]) * i / moves, s.from[1] + (s.to[1] - s.from[1]) * i / moves])
      }
      await rest(Math.max(16, s.hold))
      await pointer.up(s.to)
      return
    }
    case 'shot': await rest(SETTLE_MS); return d.shot(s.file)
  }
}

// ------------------------------------------------------------------ all of it

/** Look at every page of the request. True when each opened and did its steps. */
export async function lookPages(requestFile: string, o: { env: Record<string, string | undefined>; platform?: string; parts?: Partial<LookParts> }): Promise<boolean> {
  const parts: LookParts = { serveFolder, answering, write: t => { process.stdout.write(t) }, ...o.parts }
  const { look, work, ms } = JSON.parse(await readFile(requestFile, 'utf8')) as LookFile
  const until = Date.now() + ms
  const last = until + AFTER_MS
  const { PORT, CHECK_BROWSER, CHECK_FILES } = o.env
  if (!PORT || !CHECK_BROWSER || !CHECK_FILES) throw new Error('this runs in a check only: PORT, CHECK_BROWSER and CHECK_FILES are not all set')
  let site: Awaited<ReturnType<typeof startSite>> | null = null
  let browser: Browser | null = null
  const report: string[] = []
  let ways = drawingWays(o.platform ?? process.platform, o.env.CHECK_GPU === '1')
  let good = 0
  try {
    site = await startSite({ serve: look.serve, work, port: Number(PORT), until, parts })
    for (const page of look.pages) {
      if (Date.now() >= until) { report.push(`NOT LOOKED AT ${page.path}: the check's time was over`); continue }
      // A browser that ended with one page is started again for the next.
      browser ??= await startBest(CHECK_BROWSER, last, ways, t => { report.push(t); ways = ways.slice(-1) })
      const r = await lookAt(browser, page, { base: site.base, files: CHECK_FILES, until, last })
      if (r.ok) good++
      else if (!await within(browser.send('Browser.getVersion'), Math.min(last, Date.now() + 5_000), '').then(() => true, () => false)) { browser.close(); browser = null }
      report.push(...r.lines)
    }
  } catch (e) { report.push(`FAILED: ${words(e)}`) } finally {
    browser?.close()
    site?.stop()
  }
  // Last, after all a server printed, so the end of the output is the report.
  parts.write(`\n${report.join('\n')}\n${good} of ${look.pages.length} page${look.pages.length === 1 ? '' : 's'} opened and did every step\n`)
  return good === look.pages.length
}

/** The process a check runs. */
export async function runLookPages(requestFile: string): Promise<never> {
  let ok = false
  try { ok = await lookPages(requestFile, { env: process.env }) } catch (e) { process.stdout.write(`${words(e)}\n`) }
  await new Promise<void>(r => process.stdout.write('', () => r()))
  process.exit(ok ? 0 : 1)
}
