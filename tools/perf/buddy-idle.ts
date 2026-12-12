// bun tools/perf/buddy-idle.ts [--call] [--three=<path to a three.ts>] [--screenshot=<png>]
//
// What the live 3D buddy costs a page that is just open: the renderer (packages/buddy-sdk/src/three.ts, or the file
// given) draws a built-in sample buddy in chrome-headless-shell (software WebGL, nothing off loopback). It reads the
// page's CPU (CDP TaskDuration) and WebGL draw calls over three windows: right after it appears, after it has been
// quiet for 25 s, and while it talks. Then it hides the page and counts again. Software WebGL draws only ~6-10 frames a second whatever the loop asks, so read frames rendered against the full-speed (talking) row, and the animation-frame callbacks for what the loop does itself. Everything drawn is made up.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const arg = (n: string) => process.argv.find(a => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const three = resolve(arg('three') ?? new URL('../../packages/buddy-sdk/src/three.ts', import.meta.url).pathname)
const shot = arg('screenshot')
const dir = mkdtempSync(join(tmpdir(), 'syai-buddy-idle-'))
try {
  const entry = join(dir, 'entry.ts')
  const model = new URL('../../examples/buddies/eyebot/make.ts', import.meta.url).pathname
  writeFileSync(entry, `import { createVrmBuddy } from ${JSON.stringify(three)}\nimport { makeEyebot } from ${JSON.stringify(model)}\n(window as any).start = async () => { const c = document.getElementById('c') as HTMLCanvasElement; const url = URL.createObjectURL(new Blob([await makeEyebot()], { type: 'model/gltf-binary' })); (window as any).buddy = await createVrmBuddy(c, url, { name: 'helperbot' }) }\n`)
  const built = await Bun.build({ entrypoints: [entry], target: 'browser', minify: false })
  if (!built.success) throw new Error(built.logs.join('\n'))
  const js = await built.outputs[0]!.text()
  const html = `<!doctype html><body style="margin:0"><canvas id="c" width="320" height="320" style="width:320px;height:320px"></canvas><script type="module" src="/b.js"></script>`
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: r => new URL(r.url).pathname === '/b.js' ? new Response(js, { headers: { 'content-type': 'text/javascript' } }) : new Response(html, { headers: { 'content-type': 'text/html' } }) })
  const { launch } = (await import(new URL('../media/lib/browser.ts', import.meta.url).href)) as { launch: () => Promise<import('playwright-core').Browser> }
  const browser = await launch()
  try {
    const page = await (await browser.newContext({ viewport: { width: 412, height: 600 } })).newPage()
    await page.addInitScript(`window.__draws = 0; window.__clears = 0; window.__raf = 0; const R = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = f => { window.__raf++; return R(f) }; for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) { const o = C.prototype.clear; C.prototype.clear = function (...a) { window.__clears++; return o.apply(this, a) } } for (const k of ['drawElements', 'drawArrays']) { for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) { const o = C.prototype[k]; C.prototype[k] = function (...a) { window.__draws++; return o.apply(this, a) } } }`)
    page.on('pageerror', e => console.log('page error:', e.message))
    await page.goto(`http://127.0.0.1:${server.port}/`)
    await page.evaluate('window.start()')
    if (process.argv.includes('--call')) await page.evaluate('window.buddy.inCall = true')
    const c = await page.context().newCDPSession(page)
    await c.send('Performance.enable')
    const cpu = async () => (await c.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration')!.value
    const draws = () => page.evaluate('[window.__draws, window.__clears, window.__raf]') as Promise<number[]>
    const window_ = async (label: string, secs: number) => {
      const [c0, d0] = [await cpu(), await draws()] as [number, number[]]
      await page.waitForTimeout(secs * 1000)
      const [c1, d1] = [await cpu(), await draws()] as [number, number[]]
      console.log(`${label.padEnd(28)} ${secs} s: CPU ${(c1 - c0).toFixed(2)} s (${((c1 - c0) / secs * 100).toFixed(1)}% of a core), frames rendered ${d1[1]! - d0[1]!} (${((d1[1]! - d0[1]!) / secs).toFixed(1)}/s), animation-frame callbacks ${d1[2]! - d0[2]!}, WebGL draw calls ${d1[0]! - d0[0]!}`)
    }
    await window_('just appeared', 10)
    await page.waitForTimeout(15_000)
    await window_('quiet for 25 s (idle)', 30)
    await page.evaluate("window.buddy.update({ phase: 'speaking', open: 0.6 })")
    await page.waitForTimeout(500)
    await window_('talking', 5)
    if (shot) await page.screenshot({ path: shot })
    await page.evaluate("window.buddy.update({ phase: 'idle', open: 0 })")
    await page.waitForTimeout(500)
    await page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))")
    await page.waitForTimeout(500)
    await window_('page hidden', 10)
    await page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange'))")
    await window_('page visible again', 3)
  } finally { await browser.close(); server.stop(true) }
} finally { rmSync(dir, { recursive: true, force: true }) }
