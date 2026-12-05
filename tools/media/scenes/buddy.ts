// The buddy, on the docs' own demo page (lib/docs-server.ts): the skeleton and Eye-bot, with the
// clock paused so every pose is the same on every run.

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
]
