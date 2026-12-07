// The still of a bot's own avatar: one picture of its model, head and shoulders, made in this
// browser with the same renderer the Talk page uses (packages/buddy-sdk), and kept by the daemon
// beside the model (PUT /api/bot/<bot>/avatar-still, lib/bot/avatar.ts). Every page then draws
// it for the bot (BotPicture) instead of Eye-bot. Made once: right after a model is uploaded
// (PicturePicker), and the first time a page shows a model that has none (BotAvatar).
//
// One frame is drawn on a canvas of its own, off screen, and read in the same animation frame
// the renderer drew it in (WebGL clears its picture after that); then the renderer is gone.

import { api } from '../api.ts'
import { botPictureOf } from '../bot-identity.ts'
import { loadRenderer, ownAvatarUrl } from './BotAvatar.tsx'

/** The still's width and height, in pixels: sharp at the largest picture (64 px) on a 3x screen and still small. */
export const OWN_STILL_PX = 256
/** How long a still may take to draw before it is given up (a slow model, a hidden tab). */
const STILL_TIMEOUT_MS = 20_000

const frame = () => new Promise<number>(r => requestAnimationFrame(r))

/**
 * The head-and-shoulders square of a model drawn in a `size` px square canvas framed 'upper'
 * (packages/buddy-sdk three.ts): that framing shows the head (head bone to the top of the model,
 * `above`) as about a third of the height, as 1.95 `above` with a margin of 1.6, so `above` is the
 * canvas height / 3.12. The square is the head with a little room over it and the shoulders under
 * it, centred on the head; in CSS px. Without a head bone, the middle of the canvas.
 */
export function stillCrop(size: number, head: { x: number; y: number } | null): { x: number; y: number; side: number } {
  const above = size / 3.12
  const side = Math.min(size, above * 1.9)
  if (!head) return { x: (size - side) / 2, y: (size - side) / 2, side }
  const clamp = (v: number) => Math.max(0, Math.min(size - side, v))
  return { x: clamp(head.x - side / 2), y: clamp(head.y - above * 1.3), side }
}

/** One still of `url` (a .vrm), head and shoulders, in its own colours and at rest, as a WebP (a PNG from a browser that cannot write WebP). */
export async function drawStill(url: string, px = OWN_STILL_PX): Promise<Blob> {
  const three = await loadRenderer()
  // Drawn bigger than the still, so the square cut out of it is still sharp.
  const size = Math.round(px * 1.6)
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
      // Drawn every frame while the still is taken, not at the idle half rate.
      b.onPose = () => true
      for (let i = 0; i < 8; i++) await frame()
      // This frame's callback runs after the renderer's own, which has just drawn.
      await frame()
      const head = b.joints().find(j => j.bone === 'head') ?? null
      const c = stillCrop(size, head)
      const k = canvas.width / size
      const out = document.createElement('canvas')
      out.width = px; out.height = px
      const g = out.getContext('2d')
      if (!g) throw new Error('no 2D canvas here')
      g.imageSmoothingQuality = 'high'
      g.drawImage(canvas, c.x * k, c.y * k, c.side * k, c.side * k, 0, 0, px, px)
      return out
    })()
    const timeout = new Promise<never>((_, no) => { timer = window.setTimeout(() => no(new Error('drawing the still took too long')), STILL_TIMEOUT_MS) })
    const out = await Promise.race([work, timeout])
    const blob = (await toBlob(out, 'image/webp', 0.9)) ?? (await toBlob(out, 'image/png'))
    if (!blob) throw new Error('the still could not be written')
    return blob
  } finally {
    window.clearTimeout(timer)
    ;(buddy as { dispose(): void } | null)?.dispose()
    box.remove()
  }
}

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>(r => c.toBlob(b => r(b && (b.type === type ? b : null)), type, quality))

const ownStillPath = (bot: string) => `/api/bot/${encodeURIComponent(bot)}/avatar-still`

const making = new Map<string, Promise<boolean>>()

/**
 * Make the still of `bot`'s own avatar and keep it, then read the list again so every picture of
 * the bot on this page redraws. `force`: even when the list already says it has one (a model just
 * uploaded). Once per bot at a time; false when it could not be made or kept (no access, no
 * WebGL), and the pages go on drawing Eye-bot.
 */
export function ensureOwnStill(bot: string, o: { force?: boolean } = {}): Promise<boolean> {
  if (bot.includes('@')) return Promise.resolve(false)
  if (!o.force && botPictureOf(bot)?.still) return Promise.resolve(true)
  const busy = making.get(bot)
  if (busy) return busy
  const run = (async () => {
    try {
      // The list may not be read yet on this page: the daemon says whether it has one.
      if (!o.force && (await fetch(ownStillPath(bot), { method: 'HEAD', cache: 'no-cache' })).ok) return true
      const still = await drawStill(ownAvatarUrl(bot))
      await api.setAvatarStill(bot, still)
      await api.bots()
      return true
    } catch (e) {
      console.warn(`avatar: no still of ${bot}'s own model —`, e instanceof Error ? e.message : e)
      return false
    } finally {
      making.delete(bot)
    }
  })()
  making.set(bot, run)
  return run
}
