// bun tools/capacity/media.ts
//
// Makes docs/media/capacity.webp (desktop) and docs/media/capacity-phone.webp (390 px) again, from
// made-up data: the example machine in stage.ts, served by the real dashboard in a child process
// with a clean environment and its clock fixed, shot by headless Chrome, encoded by cwebp -q 88.
//
// Needs Chrome or Chromium (SEEYOURAI_MEDIA_CHROME to pick one) and cwebp (`brew install webp`).
// It touches nothing outside a temp folder and docs/media, and makes no network call.

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { hostname, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { freePort, NOW, stageEnv, stagePaths, startStageDaemon, writeExampleFleet } from './stage.ts'

const REPO = join(import.meta.dir, '..', '..')

const SHOTS = [
  { file: 'capacity.webp', width: 1280, phone: false, path: '/capacity?window=today' },
  { file: 'capacity-phone.webp', width: 390, phone: true, path: '/capacity?window=today' },
]

// ---- the child: the dashboard on the stage, with Date pinned to NOW ----
if (process.argv[2] === '--serve') {
  const root = process.argv[3]!
  const port = Number(process.argv[4])
  const Real = Date
  class Pinned extends Real {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(NOW)
      else super(...(a as [string | number]))
    }
    static override now(): number {
      return NOW
    }
  }
  globalThis.Date = Pinned as DateConstructor
  const p = stagePaths(root)
  await startStageDaemon(p, writeExampleFleet(p, NOW), port)
  console.log('READY')
  await new Promise(() => {}) // until killed
}

function chrome(): string {
  const given = process.env.SEEYOURAI_MEDIA_CHROME
  const found = [
    given ?? '',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map(n => Bun.which(n) ?? ''),
  ].find(c => c && existsSync(c))
  if (!found) throw new Error('no Chrome or Chromium found: set SEEYOURAI_MEDIA_CHROME')
  return found
}

/**
 * Headless Chrome over the DevTools protocol: a real 390 px viewport (a headless window will not
 * go below about 500 px), and a shot taken once the page shows `ready` and has stopped
 * changing, never after a fixed time. The shot is the whole page.
 */
async function openChrome(bin: string, profile: string) {
  const proc = Bun.spawn([bin, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--force-dark-mode', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdout: 'ignore', stderr: 'pipe' })
  // Chrome prints its DevTools address on stderr when it is listening.
  const reader = proc.stderr.getReader()
  let err = ''
  let wsUrl = ''
  while (!wsUrl) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`chrome did not start: ${err.slice(0, 400)}`)
    err += new TextDecoder().decode(value)
    wsUrl = /DevTools listening on (ws:\/\/\S+)/.exec(err)?.[1] ?? ''
  }
  const ws = new WebSocket(wsUrl)
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad })
  let next = 0
  const waiting = new Map<number, { ok: (v: any) => void; bad: (e: Error) => void }>()
  const events = new Map<string, () => void>()
  ws.onmessage = e => {
    const m = JSON.parse(String(e.data))
    if (m.method) events.get(m.method)?.()
    const w = m.id !== undefined ? waiting.get(m.id) : undefined
    if (!w) return
    waiting.delete(m.id)
    if (m.error) w.bad(new Error(m.error.message))
    else w.ok(m.result)
  }
  const send = (method: string, params: object = {}, sessionId?: string): Promise<any> =>
    new Promise((ok, bad) => {
      const id = ++next
      waiting.set(id, { ok, bad })
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  return {
    async shoot(url: string, width: number, phone: boolean, ready: string): Promise<Uint8Array> {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
      const on = (m: string, p: object = {}) => send(m, p, sessionId)
      const metrics = (height: number) => on('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone })
      await metrics(900)
      await on('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await on('Page.enable')
      const loaded = new Promise<void>(ok => events.set('Page.loadEventFired', ok))
      await on('Page.navigate', { url })
      await loaded
      // Ready = the text is on the page and nothing in it changed for 700 ms (the page's own clock;
      // timers, as a page in the background gets no animation frames).
      const settled = await on('Runtime.evaluate', {
        awaitPromise: true, returnByValue: true,
        expression: `new Promise(done => {
          let last = performance.now()
          new MutationObserver(() => { last = performance.now() }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
          const start = performance.now()
          const tick = () => {
            const t = performance.now()
            if (document.body && document.body.textContent.includes(${JSON.stringify(ready)}) && t - last > 700) done(true)
            else if (t - start > 20000) done(false)
            else setTimeout(tick, 50)
          }
          tick()
        })`,
      })
      if (!settled.result?.value) throw new Error(`${url} never showed "${ready}" and settled`)
      const { cssContentSize } = await on('Page.getLayoutMetrics')
      await metrics(Math.ceil(cssContentSize.height))
      const { data } = await on('Page.captureScreenshot', { format: 'png' })
      await send('Target.closeTarget', { targetId })
      return Buffer.from(data, 'base64')
    },
    close() {
      ws.close()
      proc.kill()
    },
  }
}

const cwebp = Bun.which('cwebp')
if (!cwebp) throw new Error('cwebp is not on PATH: `brew install webp` or `apt install webp`')
const browser = chrome()

const root = mkdtempSync(join(tmpdir(), 'syai-capacity-media-'))
const p = stagePaths(root)
const port = freePort()
const child = Bun.spawn([process.execPath, import.meta.path, '--serve', root, String(port)], {
  cwd: root, env: stageEnv(p, { SEEYOURAI_TLS_PORT: String(freePort()) }), stdout: 'pipe', stderr: 'pipe',
})
try {
  const base = `http://127.0.0.1:${port}`
  // Wait for the child's READY line, not for a time.
  const reader = child.stdout.getReader()
  let out = ''
  while (!out.includes('READY')) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`the example dashboard did not start:\n${await new Response(child.stderr).text()}`)
    out += new TextDecoder().decode(value)
  }

  // Nothing private on the page: no temp path, no name of this machine or its user.
  const body = await (await fetch(`${base}/api/capacity?window=today`)).text()
  const bad = [root, hostname(), userInfo().username].filter(s => s && body.includes(s))
  if (bad.length) throw new Error(`the capacity answer shows private data: ${bad.join(', ')}`)

  const cdp = await openChrome(browser, join(root, 'chrome'))
  try {
    for (const s of SHOTS) {
      const png = await cdp.shoot(base + s.path, s.width, s.phone, 'Sessions')
      const tmp = join(root, s.file.replace('.webp', '.png'))
      await Bun.write(tmp, png)
      const out = join(REPO, 'docs', 'media', s.file)
      const w = Bun.spawnSync([cwebp, '-quiet', '-q', '88', '-metadata', 'none', tmp, '-o', out], { stderr: 'pipe' })
      if (w.exitCode !== 0) throw new Error(`cwebp failed: ${w.stderr.toString()}`)
      console.log(`docs/media/${s.file}  ${s.width}px wide`)
    }
  } finally {
    cdp.close()
  }
} finally {
  child.kill()
  await child.exited
  rmSync(root, { recursive: true, force: true })
}
