// The buddy, on the docs' own demo page (lib/docs-server.ts): the skeleton, Eye-bot and Box Pup (the four-legged
// test creature, walking), with the clock paused so every pose is the same on every run.

import type { Page } from 'playwright-core'
import type { Scene, SceneEnv } from '../scene-kit.ts'

/** The live buddy, loaded and run for `ms` of its own (paused) time. */
async function buddy(env: SceneEnv, model: string | null, height = 900): Promise<Page> {
  const page = await env.page({ url: `${env.url}/media/buddy.html${model ? `?model=${model}` : ''}`, width: 736, height, clock: 'paused' })
  // The model is built from primitives in the page, which needs no time of its own: wait for it with the clock stopped.
  await page.locator('.bd-status').waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {
    throw new Error('the buddy did not load')
  })
  // No blink half way through a picture.
  await page.getByRole('button', { name: 'eyes open' }).click()
  await page.evaluate(() => scrollTo(0, 0))
  return page
}
const run = (page: Page, ms: number) => page.clock.runFor(ms)
const stage = (page: Page) => page.locator('.bd-stage').screenshot({ type: 'png' })
const joints = (page: Page) =>
  page.evaluate(() => Object.fromEntries((window as unknown as { buddyDemo: { buddy: { joints(): { bone: string; x: number; y: number }[] } } }).buddyDemo.buddy.joints().map(j => [j.bone, [j.x, j.y] as const])))

/** Box Pup, whole body, walking on the spot: the clock run to `ms` into the walk. Phone, or a wide desktop stage. */
async function pup(env: SceneEnv, ms: number, size: [number, number] = [390, 844]): Promise<Page> {
  const page = await env.page({ url: `${env.url}/media/buddy.html?model=boxpup`, width: size[0], height: size[1], phone: size[0] < 500, clock: 'paused' })
  await page.locator('.bd-status').waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {
    throw new Error('Box Pup did not load')
  })
  await page.getByRole('button', { name: 'eyes open' }).click()
  await page.getByRole('button', { name: 'Full body' }).click()
  // Turned as far as the demo turns (1.2 rad), so the four legs show: face-on, a quadruped hides its own back.
  await page.getByLabel('Turn').fill('1.2')
  await page.evaluate(() => scrollTo(0, 0))
  await run(page, ms)
  return page
}

async function bones(page: Page) {
  await page.getByLabel('Show bone names').check()
  await run(page, 500)
}

const FEELINGS = ['Happy', 'Grumpy', 'Sad', 'Calm', 'Surprised', 'Wink', 'Laughing', 'Sleepy']

export const scenes: Scene[] = [
  {
    name: 'buddy-demo-page', file: 'buddy-demo-page.webp', about: 'The buddy demo: the skeleton, and the controls under it', stage: 'docs',
    async shoot(env) {
      const page = await buddy(env, null)
      await run(page, 1500)
      const st = (await page.locator('.bd-stage').boundingBox())!
      const bar = (await page.locator('.bd-bar').boundingBox())!
      return await page.screenshot({ type: 'png', clip: { x: st.x, y: st.y, width: st.width, height: bar.y + bar.height - st.y + 8 } })
    },
  },
  {
    name: 'buddy-skeleton-bones', file: 'buddy-skeleton-bones.webp', about: 'The skeleton with its bone names, the neck under the pointer', stage: 'docs',
    async shoot(env) {
      const page = await buddy(env, null)
      await page.getByRole('button', { name: 'Full body' }).click()
      await bones(page)
      const box = (await page.locator('canvas.bd-canvas').boundingBox())!
      const [x, y] = (await joints(page)).neck!
      await page.mouse.move(box.x + x, box.y + y)
      await run(page, 1500)
      return await stage(page)
    },
  },
  {
    name: 'buddy-eyebot-bones', file: 'buddy-eyebot-bones.webp', about: 'Eye-bot, named Ada, with its bone names', stage: 'docs',
    async shoot(env) {
      const page = await buddy(env, 'eyebot')
      await page.getByRole('button', { name: 'Full body' }).click()
      await page.getByLabel('Name', { exact: true }).fill('Ada')
      await bones(page)
      await page.mouse.move(0, 0)
      await run(page, 1500)
      return await stage(page)
    },
  },
  {
    name: 'buddy-eyebot-reach', file: 'buddy-eyebot-reach.webp', about: 'Eye-bot with a hand pulled up: the arm bends to reach', stage: 'docs',
    async shoot(env) {
      const page = await buddy(env, 'eyebot')
      await page.getByRole('button', { name: 'Full body' }).click()
      await run(page, 1200)
      const box = (await page.locator('canvas.bd-canvas').boundingBox())!
      const j = await joints(page)
      const [hx, hy] = j.leftHand ?? j.rightHand!
      await page.mouse.move(box.x + hx, box.y + hy)
      await page.mouse.down()
      for (let i = 1; i <= 12; i++) {
        await page.mouse.move(box.x + hx + (70 * i) / 12, box.y + hy - (150 * i) / 12)
        await run(page, 32)
      }
      await run(page, 300)
      const png = await stage(page)
      await page.mouse.up()
      return png
    },
  },
  {
    name: 'buddy-feelings', file: 'buddy-feelings.webp', about: 'The skeleton\'s eight feelings, side by side', stage: 'docs',
    async shoot(env) {
      const page = await buddy(env, null)
      await page.getByLabel('Intensity').fill('1')
      // Each face is cut from a picture of the whole stage, around the head, and shrunk to 180 x 170.
      const faces: { png: string; x: number; y: number }[] = []
      for (const f of FEELINGS) {
        await page.getByRole('button', { name: f, exact: true }).click()
        await run(page, 900)
        const [x, y] = (await joints(page)).head!
        faces.push({ png: Buffer.from(await stage(page)).toString('base64'), x, y })
      }
      // The sheet: four across, a label under each face.
      await page.setViewportSize({ width: 720, height: 380 })
      await page.setContent('<body style="margin:0;background:#000;display:flex;flex-wrap:wrap;width:720px"></body>')
      await page.evaluate(async ([faces, names]) => {
        for (const [i, f] of faces.entries()) {
          const img = new Image()
          img.src = `data:image/png;base64,${f.png}`
          await img.decode()
          const c = document.createElement('canvas')
          c.width = 180
          c.height = 170
          // The head's joint is where it sits on the neck: the face is above it.
          const h = 205, w = (h * 180) / 170
          c.getContext('2d')!.drawImage(img, f.x - w / 2, f.y - 185, w, h, 0, 0, 180, 170)
          const fig = document.createElement('figure')
          fig.style.cssText = 'margin:0;width:180px;color:#fff;font:12px/20px Helvetica,Arial,sans-serif'
          const cap = document.createElement('figcaption')
          cap.textContent = names[i]!
          c.style.display = 'block'
          fig.append(c, cap)
          document.body.append(fig)
        }
      }, [faces, FEELINGS] as const)
      await run(page, 200)
      return await page.screenshot({ type: 'png' })
    },
  },
  {
    name: 'buddy-boxpup-walk-phone', file: 'buddy-boxpup-walk-phone.webp', about: 'Box Pup, the four-legged test creature, walking in the demo on a phone', stage: 'docs',
    async shoot(env) {
      const page = await pup(env, 2000)
      return await page.screenshot({ type: 'png' })
    },
  },
  {
    name: 'buddy-boxpup-walk', file: 'buddy-boxpup-walk.webp', about: 'Box Pup\'s walk, side-on: six frames across one step cycle, the line under the paws is the ground', stage: 'docs',
    async shoot(env) {
      const DRAG = 200 // px of drag from 1.2 rad to side-on
      const page = await pup(env, 1500, [1000, 800])
      // The rest of the way to side-on: drag the camera round, from empty stage at the top left.
      const box = (await page.locator('.bd-stage').boundingBox())!
      await page.mouse.move(box.x + 400, box.y + 40) // right to left swings the camera round to the dog's side
      await page.mouse.down()
      for (let i = 1; i <= 10; i++) { await page.mouse.move(box.x + 400 - i * DRAG / 10, box.y + 40); await run(page, 16) }
      await page.mouse.up()
      // Back off, so the whole dog and the ground under it fit in the stage.
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 100); await run(page, 50) }
      await run(page, 500)
      const frames: string[] = []
      for (let i = 0; i < 6; i++) {
        frames.push(Buffer.from(await page.locator('.bd-stage').screenshot({ type: 'png' })).toString('base64'))
        await run(page, 625 / 6) // one cycle is 625 ms (1.6 a second)
      }
      // One crop for all six, around the dog in every frame (nose to tail), never scaled; the ground drawn at the lowest paw.
      await page.setViewportSize({ width: 1600, height: 600 })
      await page.setContent('<body style="margin:0;background:#000"></body>')
      await page.evaluate(async (frames) => {
        const imgs = await Promise.all(frames.map(async (f) => { const im = new Image(); im.src = `data:image/png;base64,${f}`; await im.decode(); return im }))
        const W = imgs[0]!.naturalWidth, H = imgs[0]!.naturalHeight
        // The dog: tan (bright) or its grey paws (r, g, b about equal, brighter than the stage). The stage is darker and purple-tinted.
        const dog = (d: Uint8ClampedArray, k: number) => {
          const r = d[k]!, g = d[k + 1]!, b = d[k + 2]!, sum = r + g + b
          return sum > 200 || (sum > 100 && Math.max(r, g, b) - Math.min(r, g, b) < 10)
        }
        let x0 = W, y0 = H, x1 = 0, y1 = 0
        for (const im of imgs) {
          const c = document.createElement('canvas'); c.width = W; c.height = H
          const g = c.getContext('2d')!; g.drawImage(im, 0, 0)
          const d = g.getImageData(0, 0, W, H).data
          for (let y = 8; y < H - 8; y += 2) for (let x = 8; x < W - 8; x += 2) if (dog(d, (y * W + x) * 4)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
        }
        const m = 24, cx = Math.max(0, x0 - m - Math.round((x1 - x0) * 0.06)), // a little more room ahead of the nose
          cy = Math.max(0, y0 - m), cw = Math.min(W, x1 + m) - cx, ch = Math.min(H, y1 + m + 8) - cy
        const out = document.createElement('canvas'); out.width = cw * 3; out.height = ch * 2
        const g = out.getContext('2d')!
        imgs.forEach((im, i) => {
          const ox = (i % 3) * cw, oy = Math.floor(i / 3) * ch
          g.drawImage(im, cx, cy, cw, ch, ox, oy, cw, ch)
          g.fillStyle = '#b8ada0'; g.fillRect(ox + 6, oy + (y1 - cy) + 1, cw - 12, 3)
          g.fillStyle = '#fff'; g.font = '22px Helvetica, Arial, sans-serif'; g.fillText(`${i + 1}`, ox + 12, oy + 30)
        })
        out.style.cssText = `display:block;width:${out.width / 2}px`
        document.body.append(out)
      }, frames)
      await run(page, 200)
      return await page.locator('canvas').screenshot({ type: 'png', scale: 'device' } as never)
    },
  },
]
