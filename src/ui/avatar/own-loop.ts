// The idle loop of a bot's own avatar (lib/bot/avatar-loop.ts): a couple of seconds of its model at
// rest, breathing, swaying a little and blinking once, made in this browser with the renderer that
// makes its still (own-still.ts) and kept by the daemon beside the model (PUT /api/bot/<bot>/avatar-loop).
// The "working…" row plays it, and a picture under a pointer (BotPicture).
//
// The renderer runs on its own clock; the loop's pose is put on top of it every frame (onPose,
// loop-pose.ts), so frame i is always the same point of the loop. It is drawn through twice: the
// first time lets the hair and clothes settle, the second is kept, one frame every few renderer
// frames, each into its square of one strip, which is written as a still WebP. A browser that
// cannot write WebP keeps no loop, and its pages show the still.

import { api, ApiError } from '../api.ts'
import { botPictureOf } from '../bot-identity.ts'
import { parsePicture } from '../../lib/bot/picture.ts'
import { LOOP_FRAME_PX, LOOP_FRAMES, MAX_LOOP_BYTES } from '../../lib/bot/avatar-loop.ts'
import { loadRenderer } from './BotAvatar.tsx'
import { canWriteWebp, keepFailed, mayKeep, modelSnapshot, oncePerBot, stillCrop, type ModelSnapshot } from './own-still.ts'
import { loopPose } from './loop-pose.ts'

/** Renderer frames between two kept frames: about the loop's own pace at 60 frames a second, so hair moves as it would. */
const STEP = 5
/** How long a loop may take to draw before it is given up. */
const LOOP_TIMEOUT_MS = 30_000

const frame = () => new Promise<number>(r => requestAnimationFrame(r))

/** The loop of `url` (a .vrm), head and shoulders like its still, as one WebP strip of LOOP_FRAMES frames. */
export async function drawLoop(url: string, px = LOOP_FRAME_PX): Promise<Blob> {
  const three = await loadRenderer()
  // Drawn well over the frame size, so each square cut out of it is sharp on a screen at 1x too.
  const size = Math.round(px * 3.2)
  const box = document.createElement('div')
  box.setAttribute('aria-hidden', 'true')
  box.style.cssText = `position:fixed;left:-${size * 2}px;top:0;width:${size}px;height:${size}px;pointer-events:none`
  const canvas = document.createElement('canvas')
  canvas.style.cssText = `width:${size}px;height:${size}px;display:block`
  box.append(canvas)
  document.body.append(box)
  let buddy: Awaited<ReturnType<typeof three.createVrmBuddy>> | null = null
  let timer = 0
  try {
    const work = (async () => {
      const b = await three.createVrmBuddy(canvas, url, { frame: 'upper', random: () => 0.5 })
      buddy = b
      const spine = b.bone('spine'), chest = b.bone('chest'), head = b.bone('head')
      let t = 0
      b.onPose = () => {
        const p = loopPose(t)
        if (spine) { spine.rotation.x = p.spineX; spine.rotation.z = p.spineZ }
        if (chest) chest.rotation.x = p.chestX
        if (head) head.rotation.set(p.headX, p.headY, p.headZ)
        // Drawn every frame while the loop is taken.
        return true
      }
      const at = async (i: number) => {
        t = i / (LOOP_FRAMES * STEP)
        // Read on the renderer's next frame, before it poses.
        b.update({ blink: loopPose(t).blink })
        await frame()
      }
      // Settle at the start: the face eases into its resting look.
      for (let i = 0; i < 20; i++) await at(0)
      const k = canvas.width / size
      const c = stillCrop(size, b.joints().find(j => j.bone === 'head') ?? null)
      const strip = document.createElement('canvas')
      strip.width = px * LOOP_FRAMES; strip.height = px
      const g = strip.getContext('2d')
      if (!g) throw new Error('no 2D canvas here')
      g.imageSmoothingQuality = 'high'
      const total = LOOP_FRAMES * STEP
      for (let i = 0; i < total; i++) await at(i)
      for (let i = 0; i < total; i++) {
        await at(i)
        // This runs right after the renderer drew frame i, before the canvas is cleared.
        if (i % STEP === 0) g.drawImage(canvas, c.x * k, c.y * k, c.side * k, c.side * k, (i / STEP) * px, 0, px, px)
      }
      return strip
    })()
    const timeout = new Promise<never>((_, no) => { timer = window.setTimeout(() => no(new Error('drawing the loop took too long')), LOOP_TIMEOUT_MS) })
    const strip = await Promise.race([work, timeout])
    const blob = await new Promise<Blob | null>(r => strip.toBlob(r, 'image/webp', 0.82))
    if (!blob || blob.type !== 'image/webp') throw new Error('this browser cannot write a WebP picture')
    if (blob.size > MAX_LOOP_BYTES) throw new Error(`the loop came out at ${Math.round(blob.size / 1024)} KB, over ${MAX_LOOP_BYTES / 1024} KB`)
    return blob
  } finally {
    window.clearTimeout(timer)
    ;(buddy as { dispose(): void } | null)?.dispose()
    box.remove()
  }
}

const making = new Map<string, Promise<boolean>>()
/** Bots whose loop could not be drawn on this page (a model the renderer cannot take, too slow): not tried again. */
const failed = new Set<string>()

/**
 * Make the loop of `bot`'s own avatar and keep it, then read the list again so its pictures can play
 * it. Only for a bot whose avatar is its chosen picture and that has a still (else nothing would show
 * it); `force`: even when the list already says it has one (a model just uploaded), and after one
 * already being made. Not at all from a device that may not keep one or a browser that cannot write
 * WebP. False when it could not be made or kept, and the pages go on showing the still.
 */
export function ensureOwnLoop(bot: string, o: { force?: boolean } = {}): Promise<boolean> {
  if (bot.includes('@')) return Promise.resolve(false)
  const known = botPictureOf(bot)
  if (!o.force && (parsePicture(known?.picture)?.kind !== 'avatar' || !known?.still)) return Promise.resolve(false)
  if (!o.force && known?.loop) return Promise.resolve(true)
  if (!o.force && failed.has(bot)) return Promise.resolve(false)
  return oncePerBot(making, bot, !!o.force, async () => {
    let model: ModelSnapshot | null = null
    try {
      if (!(await canWriteWebp()) || !(await mayKeep())) return false
      model = await modelSnapshot(bot)
      const loop = await drawLoop(model.url)
      await api.setAvatarLoop(bot, loop, model.version)
      failed.delete(bot)
      await api.bots()
      return true
    } catch (e) {
      keepFailed(e)
      // A model replaced meanwhile is not this model's fault: the forced call after it draws the new one.
      if (!(e instanceof ApiError && e.status === 409)) failed.add(bot)
      console.warn(`avatar: no loop of ${bot}'s own model —`, e instanceof Error ? e.message : e)
      return false
    } finally {
      model?.release()
    }
  })
}
