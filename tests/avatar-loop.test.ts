// The idle loop of a bot's own avatar (lib/bot/avatar-loop.ts, lib/bot/avatar.ts ownLoop/saveLoop,
// commands/avatar-routes.ts /api/bot/<bot>/avatar-loop): checked by its bytes and size, kept beside
// the model, served only while the avatar is the chosen picture, listed with the bot, and played by
// BotPicture only where a page asks and never with reduced motion; a bot with a still and no loop shows
// the still. Example bots in a throwaway home.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { avatarRoutes } from '../src/commands/avatar-routes.ts'
import { gatherBriefs } from '../src/commands/fleet.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { scopeAllows } from '../src/lib/access/scope-policy.ts'
import { AVATAR_ASIDE, AVATAR_FILE, customAvatar, LOOP_FILE, modelVersion, ownLoop, STILL_FILES } from '../src/lib/bot/avatar.ts'
import { LOOP_FRAMES, loopProblem, MAX_LOOP_BYTES, webpInfo } from '../src/lib/bot/avatar-loop.ts'
import { decidePicture, loopPlays, ownLoopUrl } from '../src/ui/bot-picture.ts'
import { loopPose } from '../src/ui/avatar/loop-pose.ts'
import { mkdtempSync } from './tmp'

const ui = (f: string) => import(`../src/ui/${f}`)
const { BotPicture, PictureFace } = (await ui('components/BotPicture.tsx')) as {
  BotPicture: (p: { bot: string; size?: string; animate?: boolean }) => ReactElement
  PictureFace: (p: { look: ReturnType<typeof decidePicture>; size: string; bot: string; loop?: string | null }) => ReactElement
}
const { Avatar } = (await ui('components/ui/avatar.tsx')) as { Avatar: (p: { children: ReactElement }) => ReactElement }
const { registerPictures } = (await ui('bot-identity.ts')) as {
  registerPictures: (b: { bot: string; picture?: string; avatarStill?: string; avatarLoop?: string }[]) => void
}

/** A glTF binary header and filler: all a model is checked for. */
function glb(size = 64): Uint8Array {
  const b = new Uint8Array(size)
  const v = new DataView(b.buffer)
  b.set(new TextEncoder().encode('glTF'), 0)
  v.setUint32(4, 2, true)
  v.setUint32(8, size, true)
  return b
}

const ascii = (b: Uint8Array, at: number, s: string) => b.set(new TextEncoder().encode(s), at)
const riff = (size: number, chunk: string) => {
  const b = new Uint8Array(size).fill(7)
  ascii(b, 0, 'RIFF')
  new DataView(b.buffer).setUint32(4, size - 8, true)
  ascii(b, 8, 'WEBP')
  ascii(b, 12, chunk)
  return b
}
/** An extended WebP (what a browser writes for a picture with transparency): its canvas size, and the animation flag. */
function vp8x(w: number, h: number, o: { animated?: boolean; size?: number } = {}): Uint8Array {
  const b = riff(o.size ?? 400, 'VP8X')
  b[20] = 0x10 | (o.animated ? 0x02 : 0)
  b[21] = b[22] = b[23] = 0
  for (const [at, v] of [[24, w - 1], [27, h - 1]] as const) { b[at] = v & 0xff; b[at + 1] = (v >> 8) & 0xff; b[at + 2] = (v >> 16) & 0xff }
  return b
}
/** A simple lossy WebP: the frame tag, the start code, 14-bit width and height. */
function vp8(w: number, h: number): Uint8Array {
  const b = riff(400, 'VP8 ')
  b.set([0x9d, 0x01, 0x2a], 23)
  b[26] = w & 0xff; b[27] = w >> 8
  b[28] = h & 0xff; b[29] = h >> 8
  return b
}
/** A lossless WebP: the signature, then width-1 and height-1 in 14 bits each. */
function vp8l(w: number, h: number): Uint8Array {
  const b = riff(400, 'VP8L')
  b[20] = 0x2f
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14)
  b[21] = bits & 0xff; b[22] = (bits >>> 8) & 0xff; b[23] = (bits >>> 16) & 0xff; b[24] = (bits >>> 24) & 0xff
  return b
}
const strip = (px = 128, size = 400) => vp8x(px * LOOP_FRAMES, px, { size })
const png = () => {
  const b = new Uint8Array(400).fill(5)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0)
  return b
}

describe('what a loop is', () => {
  test('a WebP, lossy, lossless or extended, read for its size', () => {
    expect(webpInfo(vp8x(3072, 128))).toEqual({ width: 3072, height: 128, animated: false })
    expect(webpInfo(vp8(3072, 128))).toEqual({ width: 3072, height: 128, animated: false })
    expect(webpInfo(vp8l(3072, 128))).toEqual({ width: 3072, height: 128, animated: false })
    expect(webpInfo(vp8x(128, 128, { animated: true }))?.animated).toBe(true)
    expect(webpInfo(png())).toBeNull()
    expect(webpInfo(vp8x(3072, 128).subarray(0, 20))).toBeNull()
  })

  test(`a still strip of ${LOOP_FRAMES} square frames, 48 to 256 px high`, () => {
    for (const ok of [strip(128), strip(48), strip(256), vp8(128 * LOOP_FRAMES, 128), vp8l(64 * LOOP_FRAMES, 64)]) expect(loopProblem(ok)).toBeNull()
    expect(loopProblem(png())).toMatch(/WebP/)
    expect(loopProblem(vp8x(128 * LOOP_FRAMES, 128, { animated: true }))).toMatch(/not an animated/)
    expect(loopProblem(vp8x(128 * (LOOP_FRAMES - 1), 128))).toMatch(/square frames/)
    expect(loopProblem(vp8x(128, 128))).toMatch(/square frames/)
    expect(loopProblem(strip(32))).toMatch(/48 to 256/)
    expect(loopProblem(strip(300))).toMatch(/48 to 256/)
  })
})

let root: string
let bh: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-loop-')))
  bh = join(root, '.seeyourai')
  mkdirSync(join(bh, 'bots'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** An example bot with its own model; `picture`: its BOT_PICTURE. */
const declare = (name: string, picture = 'avatar', model = true) => {
  const dir = join(root, 'brains', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), '# x\n')
  writeFileSync(join(bh, 'bots', `${name}.env`), `BOT_DIR=${dir}\n${picture ? `BOT_PICTURE=${picture}\n` : ''}`)
  if (model) writeFileSync(join(dir, AVATAR_FILE), glb())
  return dir
}
const o = () => ({ botsDir: join(bh, 'bots'), seeyouraiHome: bh })
const FULL: RouteCtx = { access: 'full', via: 'session', signIn: true }
const call = async (bot: string, init: RequestInit = {}, ctx: RouteCtx = FULL, query = '') => {
  const url = new URL(`http://127.0.0.1/api/bot/${bot}/avatar-loop${query}`)
  return (await avatarRoutes(new Request(url.href, init), url, ctx, o()))!
}
/** The version of the model on disk now, as a page that drew from it says it (?model=). */
const modelOf = async (bot: string) => { const m = await customAvatar(join(root, 'brains', bot)); return m ? modelVersion(m) : 'none' }
const put = async (bot: string, body: Uint8Array | ReadableStream<Uint8Array>, ctx: RouteCtx = FULL, headers: Record<string, string> = {}, model?: string) =>
  call(bot, { method: 'PUT', body, headers: { 'content-type': 'image/webp', ...headers } }, ctx, model === '' ? '' : `?model=${model ?? (await modelOf(bot))}`)

describe('PUT and GET /api/bot/<bot>/avatar-loop', () => {
  test('kept beside the model, served as a WebP while the avatar is chosen, asked again with a 304', async () => {
    const dir = declare('helperbot')
    expect((await call('helperbot')).status).toBe(404)
    const loop = strip()
    const r = await put('helperbot', loop)
    expect(r.status).toBe(200)
    const body = (await r.json()) as { ok: boolean; version: string; size: number }
    expect(body).toMatchObject({ ok: true, size: loop.byteLength })
    expect(body.version).toMatch(/^[a-z0-9-]+$/)
    expect(Buffer.compare(readFileSync(join(dir, LOOP_FILE)), loop)).toBe(0)
    const got = await call('helperbot')
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/webp')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.compare(new Uint8Array(await got.arrayBuffer()), loop)).toBe(0)
    expect((await call('helperbot', { headers: { 'if-none-match': got.headers.get('etag')! } })).status).toBe(304)
    expect((await call('helperbot', { method: 'HEAD' })).status).toBe(200)
  })

  test('served only once the avatar is the chosen picture', async () => {
    const dir = declare('helperbot', '')
    expect((await put('helperbot', strip())).status).toBe(200)
    expect(existsSync(join(dir, LOOP_FILE))).toBe(true)
    for (const picture of ['', 'emoji:🦊:amber', 'image']) {
      writeFileSync(join(bh, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\n${picture ? `BOT_PICTURE=${picture}\n` : ''}`)
      expect([picture, (await call('helperbot')).status]).toEqual([picture, 404])
    }
    writeFileSync(join(bh, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_PICTURE=avatar\n`)
    expect((await call('helperbot')).status).toBe(200)
  })

  test('refused: not a WebP strip, animated, the wrong shape, or over the size cap', async () => {
    const dir = declare('helperbot')
    for (const [what, bytes] of [['png', png()], ['animated', vp8x(128 * LOOP_FRAMES, 128, { animated: true })], ['shape', vp8x(128, 128)], ['model', glb()]] as const) {
      expect([what, (await put('helperbot', bytes)).status]).toEqual([what, 400])
    }
    // Too big: by what it says it is, and as it arrives (no length said).
    expect((await put('helperbot', strip(128, 400), FULL, { 'content-length': String(MAX_LOOP_BYTES + 1) })).status).toBe(413)
    const big = strip(128, MAX_LOOP_BYTES + 1)
    const stream = new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < big.byteLength; i += 64 * 1024) c.enqueue(big.subarray(i, i + 64 * 1024)); c.close() } })
    expect((await put('helperbot', stream)).status).toBe(413)
    expect(readdirSync(dir).sort()).toEqual(['AGENTS.md', AVATAR_FILE])
  })

  test('refused for a bot with no model of its own, and from a device without full access', async () => {
    const plain = declare('gardenbot', 'avatar', false)
    expect((await put('gardenbot', strip())).status).toBe(409)
    expect(existsSync(join(plain, LOOP_FILE))).toBe(false)
    const dir = declare('helperbot')
    for (const access of ['login', 'host'] as const) expect([access, (await put('helperbot', strip(), { access })).status]).toEqual([access, 403])
    expect(existsSync(join(dir, LOOP_FILE))).toBe(false)
  })

  test('a chat-only device may read it, not keep one; a Full device may; a bot on another computer, a bad name, another method', async () => {
    expect(scopeAllows('chat', 'GET', '/api/bot/helperbot/avatar-loop')).toBe(true)
    expect(scopeAllows('chat', 'PUT', '/api/bot/helperbot/avatar-loop')).toBe(false)
    for (const scope of ['full', 'no-terminal'] as const) for (const f of ['avatar-loop', 'avatar-still']) expect([scope, f, scopeAllows(scope, 'PUT', `/api/bot/helperbot/${f}`)]).toEqual([scope, f, true])
    declare('helperbot')
    expect((await call('helperbot@demo-host')).status).toBe(400)
    for (const name of ['.hidden', '..%2f..']) expect([name, (await call(name)).status]).toEqual([name, 400])
    expect((await call('nobot')).status).toBe(404)
    expect((await call('helperbot', { method: 'POST', body: strip() })).status).toBe(405)
  })
})

describe('a picture of a model that has since been replaced', () => {
  const putStill = async (bot: string, model: string | null) => {
    const url = new URL(`http://127.0.0.1/api/bot/${bot}/avatar-still${model === null ? '' : `?model=${model}`}`)
    return (await avatarRoutes(new Request(url.href, { method: 'PUT', body: strip() }), url, FULL, o()))!
  }
  const upload = async (bot: string, size: number) => {
    const url = new URL(`http://127.0.0.1/api/bot/${bot}/avatar`)
    return (await avatarRoutes(new Request(url.href, { method: 'POST', body: glb(size) }), url, FULL, o()))!
  }

  test("the model's ETag is the version a page sends back", async () => {
    declare('helperbot')
    const url = new URL('http://127.0.0.1/api/bot/helperbot/avatar')
    const r = (await avatarRoutes(new Request(url.href), url, FULL, o()))!
    expect(r.headers.get('etag')).toBe(`"${await modelOf('helperbot')}"`)
  })

  test('a loop or still drawn from the old model is refused (409) once a new one is uploaded, and nothing is kept', async () => {
    const dir = declare('helperbot')
    const drawnFrom = await modelOf('helperbot')
    expect((await upload('helperbot', 128)).status).toBe(200)
    expect(await modelOf('helperbot')).not.toBe(drawnFrom)
    expect((await put('helperbot', strip(), FULL, {}, drawnFrom)).status).toBe(409)
    expect((await putStill('helperbot', drawnFrom)).status).toBe(409)
    expect(readdirSync(dir).sort()).toEqual(['AGENTS.md', AVATAR_FILE])
    // The one drawn from the new model is kept.
    expect((await put('helperbot', strip())).status).toBe(200)
    expect((await putStill('helperbot', await modelOf('helperbot'))).status).toBe(200)
  })

  test('one that does not say which model it drew is refused (400)', async () => {
    const dir = declare('helperbot')
    expect((await put('helperbot', strip(), FULL, {}, '')).status).toBe(400)
    expect((await putStill('helperbot', null)).status).toBe(400)
    expect(readdirSync(dir).sort()).toEqual(['AGENTS.md', AVATAR_FILE])
  })

  test('a page makes one at a time per agent; a forced one runs after the one in flight, never joins it', async () => {
    const { oncePerBot } = (await ui('avatar/own-still.ts')) as { oncePerBot: (m: Map<string, Promise<boolean>>, bot: string, force: boolean, make: () => Promise<boolean>) => Promise<boolean> }
    const making = new Map<string, Promise<boolean>>()
    const order: string[] = []
    let finishOld!: () => void
    const old = oncePerBot(making, 'helperbot', false, () => new Promise<boolean>(r => { order.push('old starts'); finishOld = () => { order.push('old ends'); r(true) } }))
    const joined = oncePerBot(making, 'helperbot', false, async () => { order.push('never'); return true })
    expect(joined).toBe(old)
    const forced = oncePerBot(making, 'helperbot', true, async () => { order.push('new model'); return true })
    expect(forced).not.toBe(old)
    await Promise.resolve()
    expect(order).toEqual(['old starts'])
    finishOld()
    expect(await forced).toBe(true)
    expect(order).toEqual(['old starts', 'old ends', 'new model'])
    expect(making.size).toBe(0)
  })
})

describe('when it counts', () => {
  test('only while newer than the model; a new model drops it; "Use default" moves it aside', async () => {
    const dir = declare('helperbot')
    expect((await put('helperbot', strip())).status).toBe(200)
    const later = new Date(Date.now() + 60_000)
    utimesSync(join(dir, AVATAR_FILE), later, later)
    expect(await ownLoop(dir)).toBeNull()
    expect((await call('helperbot')).status).toBe(404)
    const earlier = new Date(Date.now() - 60_000)
    utimesSync(join(dir, AVATAR_FILE), earlier, earlier)

    expect((await put('helperbot', strip())).status).toBe(200)
    const model = new URL('http://127.0.0.1/api/bot/helperbot/avatar')
    expect((await avatarRoutes(new Request(model.href, { method: 'POST', body: glb(128) }), model, FULL, o()))!.status).toBe(200)
    expect(existsSync(join(dir, LOOP_FILE))).toBe(false)

    const loop = strip()
    expect((await put('helperbot', loop)).status).toBe(200)
    const reset = new URL('http://127.0.0.1/api/bot/helperbot/avatar/reset')
    expect((await avatarRoutes(new Request(reset.href, { method: 'POST' }), reset, FULL, o()))!.status).toBe(200)
    expect(readdirSync(dir).sort()).toEqual(['AGENTS.md', AVATAR_ASIDE, `${LOOP_FILE}.bak`].sort())
    expect(Buffer.compare(readFileSync(join(dir, `${LOOP_FILE}.bak`)), loop)).toBe(0)
  })

  test('the list carries its version only with a still and the avatar chosen', async () => {
    const dir = declare('helperbot')
    const other = declare('gardenbot', 'emoji:🦊:amber')
    const opts = { claudeProjectsDir: join(root, 'projects'), seeyouraiHome: bh, hasSession: async () => false }
    expect((await put('helperbot', strip())).status).toBe(200)
    expect((await put('gardenbot', strip())).status).toBe(200)
    // No still yet: nothing to show it over, so no loop either.
    expect((await gatherBriefs(opts)).bots.every(b => !('avatarLoop' in b))).toBe(true)
    for (const d of [dir, other]) writeFileSync(join(d, STILL_FILES['image/webp']), strip())
    const bots = (await gatherBriefs(opts)).bots
    const helper = bots.find(b => b.bot === 'helperbot')!
    expect(helper.avatarLoop).toBe((await ownLoop(dir))!.version)
    expect('avatarLoop' in bots.find(b => b.bot === 'gardenbot')!).toBe(false)
  })
})

describe('on the page', () => {
  test('the look has a loop only with a still, and never for a bot on another computer', () => {
    expect(decidePicture({ bot: 'helperbot', picture: 'avatar', still: 's1', loop: 'l1' })).toMatchObject({ own: expect.any(String), loop: ownLoopUrl('helperbot', 'l1') })
    expect('loop' in decidePicture({ bot: 'helperbot', picture: 'avatar', still: null, loop: 'l1' })).toBe(false)
    expect('loop' in decidePicture({ bot: 'helperbot@demo-host', picture: 'avatar', still: 's1', loop: 'l1' })).toBe(false)
    expect('loop' in decidePicture({ bot: 'helperbot', picture: 'emoji:🦊:amber', still: 's1', loop: 'l1' })).toBe(false)
  })

  test('it plays only where asked, and never with reduced motion; without one, the still', () => {
    const look = decidePicture({ bot: 'helperbot', picture: 'avatar', still: 's1', loop: 'l1' })
    expect(loopPlays({ look, play: true, reducedMotion: false })).toBe(ownLoopUrl('helperbot', 'l1'))
    expect(loopPlays({ look, play: false, reducedMotion: false })).toBeNull()
    expect(loopPlays({ look, play: true, reducedMotion: true })).toBeNull()
    const older = decidePicture({ bot: 'helperbot', picture: 'avatar', still: 's1' })
    expect(loopPlays({ look: older, play: true, reducedMotion: false })).toBeNull()
  })

  test('an older agent with a still and no loop draws its still in the working row', () => {
    registerPictures([{ bot: 'oldbot', picture: 'avatar', avatarStill: 's1' }])
    const h = renderToStaticMarkup(createElement(BotPicture, { bot: 'oldbot', size: 'sm', animate: true }))
    expect(h).toContain('data-own="yes"')
    expect(h).not.toContain('data-has-loop')
    expect(h).not.toContain('data-loop')
  })

  test('a bot with a loop: the still until the strip has loaded, then the strip over it, hidden with reduced motion', () => {
    registerPictures([{ bot: 'helperbot', picture: 'avatar', avatarStill: 's1', avatarLoop: 'l1' }])
    const first = renderToStaticMarkup(createElement(BotPicture, { bot: 'helperbot', size: 'sm', animate: true }))
    expect(first).toContain('data-has-loop="yes"')
    expect(first).not.toContain('data-loop')
    const look = decidePicture({ bot: 'helperbot', picture: 'avatar', still: 's1', loop: 'l1' })
    const playing = renderToStaticMarkup(createElement(Avatar, null, createElement(PictureFace, { look, size: 'sm', bot: 'helperbot', loop: ownLoopUrl('helperbot', 'l1') })))
    expect(playing).toContain('data-loop=""')
    expect(playing).toContain('motion-reduce:hidden')
    expect(playing).toContain(`--frames:${LOOP_FRAMES}`)
    expect(playing).toContain('avatar-loop?v=l1')
    const css = readFileSync(join(import.meta.dir, '..', 'src', 'ui', 'styles.css'), 'utf8')
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.avatar-loop \{ animation: none; \} \}/)
  })
})

describe('the movement', () => {
  const frames = Array.from({ length: LOOP_FRAMES }, (_, i) => loopPose(i / LOOP_FRAMES))
  const step = (a: ReturnType<typeof loopPose>, b: ReturnType<typeof loopPose>) =>
    Math.max(...(['spineX', 'spineZ', 'chestX', 'headX', 'headY', 'headZ'] as const).map(k => Math.abs(a[k] - b[k])))

  test('seamless: the last frame leads into the first no further than any two neighbours', () => {
    const steps = frames.map((f, i) => step(f, frames[(i + 1) % LOOP_FRAMES]!))
    expect(steps.at(-1)!).toBeLessThanOrEqual(Math.max(...steps.slice(0, -1)) + 1e-9)
    expect(step(loopPose(0), loopPose(1))).toBeLessThan(1e-12)
    expect(Math.max(...steps)).toBeGreaterThan(0)
  })

  test('one blink, in the middle, never across the seam; the angles stay small', () => {
    const shut = frames.map((f, i) => (f.blink > 0 ? i : -1)).filter(i => i >= 0)
    expect(shut.length).toBeGreaterThanOrEqual(2)
    expect(shut.at(-1)! - shut[0]!).toBe(shut.length - 1)
    expect(frames[0]!.blink).toBe(0)
    expect(frames.at(-1)!.blink).toBe(0)
    expect(Math.max(...frames.map(f => f.blink))).toBe(1)
    for (const f of frames) for (const k of ['spineX', 'spineZ', 'chestX', 'headX', 'headY', 'headZ'] as const) expect(Math.abs(f[k])).toBeLessThan(0.1)
  })
})
