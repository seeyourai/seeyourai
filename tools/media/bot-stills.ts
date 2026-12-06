// bun tools/media/bot-stills.ts: makes src/ui/assets/eyebot-stills.webp, the small picture of a bot that
// chose its avatar (BotPicture). The sheet is Eye-bot's head, turned round the colour wheel in STILL_FRAMES
// steps (src/ui/bot-picture.ts), side by side, each STILL_PX square on a clear background. The page picks the
// step nearest the colour the Talk page's 3D Eye-bot of that bot has. Nothing is drawn live on a page.
//
// It runs the real renderer (the dashboard's /buddy.js) and the real model (/api/avatar/eyebot.vrm) on the
// example machine's dashboard, in headless Chrome with software WebGL, so the picture is the same on any
// machine. The file is replaced only if it looks different (the same test `bun run media` uses).

import { existsSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { compareRgba, decodeWebp, describe, dwebp } from './lib/compare.ts'
import { cwebp, encodeWebp } from './lib/encode.ts'
import { launch, openPage } from './lib/browser.ts'
import { startStage } from './lib/stage.ts'
import { STILL_FRAMES, STILL_PX, stillHueShift } from '../../src/ui/bot-picture.ts'

const OUT = join(resolve(import.meta.dir, '../..'), 'src/ui/assets/eyebot-stills.webp')
cwebp()
dwebp()

const stage = await startStage('settings')
const browser = await launch()
try {
  const page = await openPage(browser, { width: STILL_PX * 2, height: STILL_PX * 2, scale: 1 })
  await page.goto(`${stage.url}/healthz`)
  const shifts = Array.from({ length: STILL_FRAMES }, (_, i) => stillHueShift(i))
  const frames: string[] = []
  for (const shift of shifts) {
    // One buddy at a time, so there is only ever one WebGL context.
    const dataUrl = await page.evaluate(async ([px, hueShift]) => {
      document.body.innerHTML = ''
      document.body.style.cssText = 'margin:0;background:transparent'
      const canvas = document.createElement('canvas')
      canvas.style.cssText = `width:${px * 3}px;height:${px * 3}px;display:block`
      document.body.append(canvas)
      const url: string = '/buddy.js' // through a variable: it is the dashboard's, not a module of this repo
      const three = (await import(/* @vite-ignore */ url)) as typeof import('../../packages/buddy-sdk/src/three.ts')
      const buddy = await three.createVrmBuddy(canvas, '/api/avatar/eyebot.vrm', { hueShift, frame: 'upper' })
      // A few frames drawn, then the pixels read in the same frame the renderer drew them.
      for (let i = 0; i < 12; i++) await new Promise(r => requestAnimationFrame(r))
      return await new Promise<string>(resolve => requestAnimationFrame(() => {
        // Eye-bot's head and antenna: the figure is drawn whole, small, so cut the head out of a canvas three times the size.
        const copy = document.createElement('canvas')
        copy.width = px; copy.height = px
        const k = canvas.width / (px * 3), side = 196 * k
        copy.getContext('2d')!.drawImage(canvas, 192 * k - side / 2, 166 * k - side / 2, side, side, 0, 0, px, px)
        buddy.dispose()
        resolve(copy.toDataURL('image/png'))
      }))
    }, [STILL_PX, shift] as const)
    frames.push(dataUrl)
  }
  const sheet = await page.evaluate(async ([urls, px]) => {
    const out = document.createElement('canvas')
    out.width = urls.length * px; out.height = px
    const g = out.getContext('2d')!
    for (const [i, u] of urls.entries()) {
      const img = new Image()
      await new Promise(r => { img.onload = r; img.src = u })
      g.drawImage(img, i * px, 0, px, px)
    }
    return out.toDataURL('image/png')
  }, [frames, STILL_PX] as const)
  const png = Uint8Array.from(atob(sheet.split(',')[1]!), c => c.charCodeAt(0))
  const webp = encodeWebp(png)
  let said = 'new'
  if (existsSync(OUT)) {
    const v = compareRgba(decodeWebp(OUT), decodeWebp(webp))
    said = v.same ? 'unchanged' : describe(v)
    if (v.same) console.log(`${OUT}: ${said}`)
  }
  if (said !== 'unchanged') {
    writeFileSync(`${OUT}.part`, webp)
    renameSync(`${OUT}.part`, OUT)
    console.log(`${OUT}: ${said} (${webp.length} bytes)`)
  }
} finally {
  await browser.close()
  await stage.stop()
}
