// The still of a bot's own avatar: one picture of its model, head and shoulders, made in this
// browser with the same renderer the Talk page uses (packages/buddy-sdk), and kept by the daemon
// beside the model (PUT /api/bot/<bot>/avatar-still, lib/bot/avatar.ts). Every page then draws
// it for the bot (BotPicture) instead of Eye-bot. Made once: right after a model is uploaded
// (PicturePicker), and the first time a page shows a model that has none (BotAvatar).
//
// One frame is drawn on a canvas of its own, off screen, and read in the same animation frame
// the renderer drew it in (WebGL clears its picture after that); then the renderer is gone.

import { api, ApiError } from '../api.ts'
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

/** One model, as fetched: a local address to draw it from, and which model it was (its ETag). */
export interface ModelSnapshot { url: string; version: string; release(): void }

/**
 * Fetch `bot`'s own model once and draw from that copy, so the picture kept is of the model named
 * with it (`?model=`); a model replaced while it was drawn is then refused by the daemon (409).
 */
export async function modelSnapshot(bot: string): Promise<ModelSnapshot> {
  const res = await fetch(ownAvatarUrl(bot), { cache: 'no-cache' })
  if (!res.ok) throw new Error(`the model could not be read (HTTP ${res.status})`)
  const version = (res.headers.get('etag') ?? '').replace(/^W\//, '').replace(/"/g, '')
  if (!version) throw new Error('the model came without its version')
  const url = URL.createObjectURL(await res.blob())
  return { url, version, release: () => URL.revokeObjectURL(url) }
}

// Why this page keeps no stills or loops, once it knows: a device that may not keep them (403, or a
// chat-only session) and, for the loop, a browser that cannot write WebP. Remembered for the tab's
// session, so a page that cannot keep one does not draw one again on every mount.
const NO_KEEP = 'seeyourai.avatar.no-keep'
const NO_WEBP = 'seeyourai.avatar.no-webp'
const remembered = (k: string) => { try { return sessionStorage.getItem(k) === '1' } catch { return false } }
const remember = (k: string) => { try { sessionStorage.setItem(k, '1') } catch { /* private mode: this page only */ } }
let scopeCheck: Promise<boolean> | null = null

/** May this device keep a still or a loop: not when it was refused before, nor from a chat-only session. */
export function mayKeep(): Promise<boolean> {
  if (remembered(NO_KEEP)) return Promise.resolve(false)
  scopeCheck ??= api.access().then(a => a.scope !== 'chat', () => true)
  return scopeCheck
}

/** Note a failed keep: a refusal for this device is remembered for the session. */
export function keepFailed(e: unknown): void {
  if (e instanceof ApiError && e.status === 403) remember(NO_KEEP)
}

let webp: Promise<boolean> | null = null
/** Can this browser write a WebP picture (Safari cannot): asked once with a 1x1 canvas, and remembered. */
export function canWriteWebp(): Promise<boolean> {
  if (remembered(NO_WEBP)) return Promise.resolve(false)
  webp ??= new Promise<boolean>(r => {
    const c = document.createElement('canvas')
    c.width = c.height = 1
    c.toBlob(b => r(b?.type === 'image/webp'), 'image/webp')
  }).then(ok => { if (!ok) remember(NO_WEBP); return ok }, () => false)
  return webp
}

/**
 * Run `make` for `bot` once at a time: a call while one runs gets that one's answer, unless it is
 * forced (a model just uploaded), and then it runs again after it, so the last one drawn is of the newest model.
 */
export function oncePerBot(making: Map<string, Promise<boolean>>, bot: string, force: boolean, make: () => Promise<boolean>): Promise<boolean> {
  const busy = making.get(bot)
  if (busy && !force) return busy
  const run: Promise<boolean> = (busy ? busy.catch(() => false) : Promise.resolve(false)).then(make).finally(() => {
    if (making.get(bot) === run) making.delete(bot)
  })
  making.set(bot, run)
  return run
}

const making = new Map<string, Promise<boolean>>()

/**
 * Make the still of `bot`'s own avatar and keep it, then read the list again so every picture of
 * the bot on this page redraws. `force`: even when the list already says it has one (a model just
 * uploaded), and after one already being made. False when it could not be made or kept (no access,
 * no WebGL, the model replaced meanwhile), and the pages go on drawing Eye-bot.
 */
export function ensureOwnStill(bot: string, o: { force?: boolean } = {}): Promise<boolean> {
  if (bot.includes('@')) return Promise.resolve(false)
  if (!o.force && botPictureOf(bot)?.still) return Promise.resolve(true)
  return oncePerBot(making, bot, !!o.force, async () => {
    let model: ModelSnapshot | null = null
    try {
      // The list may not be read yet on this page: the daemon says whether it has one.
      if (!o.force && (await fetch(ownStillPath(bot), { method: 'HEAD', cache: 'no-cache' })).ok) return true
      if (!(await mayKeep())) return false
      model = await modelSnapshot(bot)
      const still = await drawStill(model.url)
      await api.setAvatarStill(bot, still, model.version)
      await api.bots()
      return true
    } catch (e) {
      keepFailed(e)
      console.warn(`avatar: no still of ${bot}'s own model —`, e instanceof Error ? e.message : e)
      return false
    } finally {
      model?.release()
    }
  })
}
