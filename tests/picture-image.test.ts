// An uploaded still as an agent's picture (lib/bot/picture-image.ts, POST /api/bot/<bot>/picture-image,
// and GET /api/bot/<bot>/avatar-still when BOT_PICTURE is image). The type is the bytes. Example
// bots in a throwaway home.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { avatarRoutes } from '../src/commands/avatar-routes.ts'
import { gatherBriefs } from '../src/commands/fleet.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { scopeAllows } from '../src/lib/access/scope-policy.ts'
import { AVATAR_ASIDE, AVATAR_FILE, customAvatar, modelVersion, STILL_FILES } from '../src/lib/bot/avatar.ts'
import { MAX_PICTURE_IMAGE_BYTES } from '../src/lib/bot/picture.ts'
import { imageProblem, imageType, PICTURE_IMAGE_FILES, pictureImage, savePictureImage } from '../src/lib/bot/picture-image.ts'
import { mkdtempSync } from './tmp'

function webp(size = 200, flags?: number): Uint8Array {
  const b = new Uint8Array(size).fill(3)
  b.set(new TextEncoder().encode('RIFF'), 0)
  new DataView(b.buffer).setUint32(4, size - 8, true)
  if (flags === undefined) {
    b.set(new TextEncoder().encode('WEBPVP8 '), 8)
    return b
  }
  b.set(new TextEncoder().encode('WEBPVP8X'), 8)
  new DataView(b.buffer).setUint32(16, 10, true)
  b[20] = flags
  return b
}
function png(size = 200): Uint8Array {
  const b = new Uint8Array(size).fill(5)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0)
  return b
}
function glb(size = 32): Uint8Array {
  const b = new Uint8Array(size)
  const v = new DataView(b.buffer)
  b.set(new TextEncoder().encode('glTF'), 0)
  v.setUint32(4, 2, true)
  v.setUint32(8, size, true)
  return b
}
function jpeg(size = 64): Uint8Array {
  const b = new Uint8Array(size).fill(4)
  b[0] = 0xff
  b[1] = 0xd8
  b[2] = 0xff
  return b
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  new DataView(out.buffer).setUint32(0, data.length, false)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  return out
}
function apng(): Uint8Array {
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const parts = [sig, chunk('IHDR', new Uint8Array(13)), chunk('acTL', new Uint8Array(8)), chunk('IDAT', new Uint8Array(4))]
  const b = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { b.set(p, at); at += p.length }
  return b
}
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>'
const htmlPage = '<!DOCTYPE html><html><body>not a picture</body></html>'

let root: string
let bh: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-pimg-')))
  bh = join(root, '.seeyourai')
  mkdirSync(join(bh, 'bots'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const declare = (name: string, env = '') => {
  const dir = join(root, 'brains', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'CLAUDE.md'), '# x\n')
  writeFileSync(join(bh, 'bots', `${name}.env`), `BOT_DIR=${dir}\n${env}`)
  return dir
}
const o = () => ({ botsDir: join(bh, 'bots'), seeyouraiHome: bh })
const FULL: RouteCtx = { access: 'full', via: 'session', signIn: true }
const CHAT: RouteCtx = { ...FULL, scope: 'chat' }
const call = async (bot: string, action: 'picture-image' | 'picture-image?stored=1' | 'avatar-still' | 'picture' | 'avatar/reset', init: RequestInit = {}, ctx: RouteCtx = FULL) => {
  const url = new URL(`http://127.0.0.1/api/bot/${bot}/${action}`)
  return (await avatarRoutes(new Request(url.href, init), url, ctx, o()))!
}
const postImage = (bot: string, body: Uint8Array | string, headers: Record<string, string> = {}, ctx: RouteCtx = FULL) =>
  call(bot, 'picture-image', { method: 'POST', body, headers }, ctx)

describe('what counts as a still picture', () => {
  test('a JPG, PNG or WebP by its bytes, whatever it was called', () => {
    expect(imageType(png())).toBe('image/png')
    expect(imageType(jpeg())).toBe('image/jpeg')
    expect(imageType(webp())).toBe('image/webp')
    expect(imageType(webp(80, 0))).toBe('image/webp')
    expect(imageProblem(png())).toBeNull()
    expect(imageProblem(jpeg())).toBeNull()
    expect(imageProblem(webp())).toBeNull()
    expect(imageProblem(webp(80, 0))).toBeNull()
  })
  test('SVG, a web page, a GIF and an animation are refused', () => {
    for (const bad of [svg, `<?xml version="1.0"?>\n${svg}`, htmlPage, '<html><body>no</body></html>', '<script>alert(1)</script>']) {
      expect(imageProblem(new TextEncoder().encode(bad))).not.toBeNull()
    }
    expect(imageProblem(new TextEncoder().encode(svg))).toContain('SVG')
    expect(imageProblem(new TextEncoder().encode(htmlPage))).toContain('web page')
    expect(imageProblem(new TextEncoder().encode('GIF89a............'))).toContain('animated')
    expect(imageProblem(new TextEncoder().encode('GIF87a............'))).toContain('animated')
    expect(imageProblem(webp(80, 0x02))).toContain('animated')
    expect(imageProblem(apng())).toContain('animated')
    expect(imageType(new TextEncoder().encode(svg))).toBeNull()
  })
})

describe('keeping one: POST /api/bot/<bot>/picture-image', () => {
  test('a PNG sent as a JPEG is stored and served as a PNG', async () => {
    const dir = declare('helperbot')
    const pic = png(180)
    const r = await postImage('helperbot', pic, { 'content-type': 'image/jpeg' })
    expect(r.status).toBe(200)
    const body = (await r.json()) as { ok: boolean; version: string; type: string; size: number }
    expect(body).toMatchObject({ ok: true, type: 'image/png', size: pic.length })
    expect(body.version).toMatch(/^[a-z0-9-]{1,40}$/)
    expect(readFileSync(join(dir, 'agent-picture.png'))).toEqual(Buffer.from(pic))
    expect(existsSync(join(dir, 'picture.png'))).toBe(false)
    expect(existsSync(join(dir, PICTURE_IMAGE_FILES['image/jpeg']))).toBe(false)
    expect((await call('helperbot', 'picture', { method: 'POST', body: JSON.stringify({ kind: 'image' }) })).status).toBe(200)
    const got = await call('helperbot', 'picture-image')
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/png')
    expect(got.headers.get('cache-control')).toBe('no-cache')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(got.headers.get('etag')).toBe(`"image-${body.version}"`)
    expect(Buffer.compare(new Uint8Array(await got.arrayBuffer()), pic)).toBe(0)
    expect((await call('helperbot', 'picture-image', { headers: { 'if-none-match': got.headers.get('etag')! } })).status).toBe(304)
    expect((await call('helperbot', 'picture-image', { method: 'HEAD' })).status).toBe(200)
  })

  test('a new file is a new address: the old etag does not keep the old bytes', async () => {
    declare('helperbot', 'BOT_PICTURE=image\n')
    expect((await postImage('helperbot', png(120))).status).toBe(200)
    const first = await call('helperbot', 'picture-image')
    const etag = first.headers.get('etag')
    const next = png(160)
    expect((await postImage('helperbot', next)).status).toBe(200)
    const again = await call('helperbot', 'picture-image', { headers: { 'if-none-match': etag! } })
    expect(again.status).toBe(200)
    expect(again.headers.get('etag')).not.toBe(etag)
    expect(Buffer.compare(new Uint8Array(await again.arrayBuffer()), next)).toBe(0)
  })

  test('a JPEG and a still WebP are kept, and a new one replaces the old name', async () => {
    const dir = declare('helperbot', 'BOT_PICTURE=image\n')
    expect((await postImage('helperbot', jpeg())).status).toBe(200)
    expect((await call('helperbot', 'picture-image')).headers.get('content-type')).toBe('image/jpeg')
    expect((await postImage('helperbot', webp())).status).toBe(200)
    expect(existsSync(join(dir, PICTURE_IMAGE_FILES['image/jpeg']))).toBe(false)
    expect((await call('helperbot', 'picture-image')).headers.get('content-type')).toBe('image/webp')
    expect((await postImage('helperbot', webp(80, 0))).status).toBe(200)
  })

  test('SVG or HTML named as a PNG is refused, and the picture already there stays', async () => {
    const dir = declare('helperbot')
    const old = webp(140)
    expect((await postImage('helperbot', old)).status).toBe(200)
    for (const body of [svg, htmlPage, '<html><head></head></html>', 'GIF89a............']) {
      const r = await postImage('helperbot', body, { 'content-type': 'image/png' })
      expect(r.status).toBe(400)
    }
    expect((await postImage('helperbot', webp(80, 0x02), { 'content-type': 'image/webp' })).status).toBe(400)
    expect((await postImage('helperbot', apng(), { 'content-type': 'image/png' })).status).toBe(400)
    expect(Buffer.compare(readFileSync(join(dir, PICTURE_IMAGE_FILES['image/webp'])), old)).toBe(0)
    expect(readdirSync(dir).filter(n => n.startsWith('agent-picture.'))).toEqual([PICTURE_IMAGE_FILES['image/webp']])
  })

  test('a file that only looks like a picture, left in the folder, is not served', async () => {
    const dir = declare('helperbot', 'BOT_PICTURE=image\n')
    writeFileSync(join(dir, PICTURE_IMAGE_FILES['image/png']), svg)
    expect(await pictureImage(dir)).toBeNull()
    expect((await call('helperbot', 'picture-image')).status).toBe(404)
    expect((await call('helperbot', 'avatar-still')).status).toBe(404)
  })

  test('over the cap: a declared length is refused before the body is read, and a long body writes nothing', async () => {
    const dir = declare('helperbot')
    let reads = 0
    const body = { getReader() { reads++; throw new Error('read') } } as unknown as ReadableStream<Uint8Array>
    await expect(savePictureImage(dir, body, MAX_PICTURE_IMAGE_BYTES + 1)).rejects.toMatchObject({ status: 413 })
    expect(reads).toBe(0)
    expect(readdirSync(dir)).toEqual(['CLAUDE.md'])
    expect((await postImage('helperbot', jpeg(MAX_PICTURE_IMAGE_BYTES + 1))).status).toBe(413)
    expect(readdirSync(dir)).toEqual(['CLAUDE.md'])
  })

  test('only from a device with full access; an unknown bot is 404', async () => {
    const dir = declare('helperbot')
    for (const access of ['login', 'host'] as const) {
      expect([access, (await postImage('helperbot', png(), {}, { access })).status]).toEqual([access, 403])
    }
    expect(readdirSync(dir)).toEqual(['CLAUDE.md'])
    expect((await call('gardenbot', 'picture-image', { method: 'POST', body: png() })).status).toBe(404)
  })
})

describe('showing it', () => {
  test('when the kind is image, avatar-still is the picture, and the list names its version', async () => {
    const dir = declare('helperbot', 'BOT_PICTURE=avatar\n')
    declare('gardenbot')
    writeFileSync(join(dir, AVATAR_FILE), glb())
    const still = webp(150)
    const stillUrl = new URL(`http://127.0.0.1/api/bot/helperbot/avatar-still?model=${modelVersion((await customAvatar(dir))!)}`)
    expect((await avatarRoutes(new Request(stillUrl.href, { method: 'PUT', body: still }), stillUrl, FULL, o()))!.status).toBe(200)
    const pic = png(220)
    expect((await postImage('helperbot', pic)).status).toBe(200)
    const asAvatar = await call('helperbot', 'avatar-still')
    expect(asAvatar.headers.get('content-type')).toBe('image/webp')
    expect(Buffer.compare(new Uint8Array(await asAvatar.arrayBuffer()), still)).toBe(0)
    expect((await call('helperbot', 'picture', { method: 'POST', body: JSON.stringify({ kind: 'image' }) })).status).toBe(200)
    expect(readFileSync(join(bh, 'bots', 'helperbot.env'), 'utf8')).toMatch(/^BOT_PICTURE='?image'?$/m)
    const shown = await call('helperbot', 'avatar-still')
    expect(shown.headers.get('content-type')).toBe('image/png')
    expect(shown.headers.get('etag')).toMatch(/^"still-/)
    expect(Buffer.compare(new Uint8Array(await shown.arrayBuffer()), pic)).toBe(0)
    expect((await call('helperbot', 'avatar-still', { headers: { 'if-none-match': shown.headers.get('etag')! } })).status).toBe(304)
    const opts = { claudeProjectsDir: join(root, 'projects'), seeyouraiHome: bh, hasSession: async () => false }
    const version = (await pictureImage(dir))!.version
    const bots = (await gatherBriefs(opts)).bots
    expect(bots.find(b => b.bot === 'helperbot')).toMatchObject({ picture: 'image', avatarStill: version })
    expect('avatarStill' in bots.find(b => b.bot === 'gardenbot')!).toBe(false)
  })

  test('removing the model leaves the picture file', async () => {
    const dir = declare('helperbot', 'BOT_PICTURE=image\n')
    writeFileSync(join(dir, AVATAR_FILE), glb())
    const pic = png()
    expect((await postImage('helperbot', pic)).status).toBe(200)
    expect((await call('helperbot', 'avatar/reset', { method: 'POST' })).status).toBe(200)
    expect(existsSync(join(dir, AVATAR_ASIDE))).toBe(true)
    expect(existsSync(join(dir, STILL_FILES['image/webp']))).toBe(false)
    expect(Buffer.compare(readFileSync(join(dir, PICTURE_IMAGE_FILES['image/png'])), pic)).toBe(0)
    expect((await call('helperbot', 'picture-image')).status).toBe(200)
  })

  test('a chosen legacy picture still works, and an upload leaves the legacy file alone', async () => {
    const dir = declare('helperbot', 'BOT_PICTURE=image\n')
    const legacy = join(dir, 'picture.jpg')
    const old = Buffer.from(jpeg())
    writeFileSync(legacy, old)
    const future = new Date(Date.now() + 60_000)
    utimesSync(legacy, future, future)
    for (const route of ['picture-image', 'avatar-still'] as const) {
      const shown = await call('helperbot', route, {}, CHAT)
      expect(shown.status).toBe(200)
      expect(Buffer.from(await shown.arrayBuffer())).toEqual(old)
    }
    const replacement = jpeg(80)
    expect((await postImage('helperbot', replacement)).status).toBe(200)
    expect(readFileSync(legacy)).toEqual(old)
    expect(Buffer.from(await (await call('helperbot', 'picture-image')).arrayBuffer())).toEqual(Buffer.from(replacement))
    expect((await postImage('helperbot', png())).status).toBe(200)
    expect(readFileSync(legacy)).toEqual(old)
    expect(existsSync(join(dir, 'agent-picture.jpg'))).toBe(false)
  })
})

describe('who may ask', () => {
  test('GET and HEAD only serve the chosen image, even to a device with full access', async () => {
    const dir = declare('helperbot')
    writeFileSync(join(dir, 'picture.jpg'), jpeg())
    expect((await call('helperbot', 'picture-image', {}, CHAT)).status).toBe(404)
    expect((await call('helperbot', 'picture-image?stored=1', { method: 'HEAD' })).status).toBe(404)
    expect((await postImage('helperbot', png())).status).toBe(200)
    for (const ctx of [FULL, CHAT]) {
      expect((await call('helperbot', 'picture-image', {}, ctx)).status).toBe(404)
      expect((await call('helperbot', 'picture-image', { method: 'HEAD' }, ctx)).status).toBe(404)
      expect((await call('helperbot', 'picture-image?stored=1', {}, ctx)).status).toBe(404)
    }
    const stored = await call('helperbot', 'picture-image?stored=1', { method: 'HEAD' }, { ...FULL, scope: 'no-terminal' })
    expect(stored.status).toBe(204)
    expect(stored.body).toBeNull()
    expect((await call('helperbot', 'picture-image?stored=1', { method: 'HEAD' }, CHAT)).status).toBe(403)

    expect((await call('helperbot', 'picture', { method: 'POST', body: JSON.stringify({ kind: 'image' }) })).status).toBe(200)
    const shown = await call('helperbot', 'picture-image', {}, CHAT)
    expect(shown.status).toBe(200)
    expect((await call('helperbot', 'picture-image', { method: 'HEAD' }, CHAT)).status).toBe(200)
    expect((await call('helperbot', 'picture', { method: 'POST', body: JSON.stringify({ kind: 'avatar' }) })).status).toBe(200)
    expect((await call('helperbot', 'picture-image', { headers: { 'if-none-match': shown.headers.get('etag')! } }, CHAT)).status).toBe(404)
  })

  test('a chat device may read the picture, and a phone with no terminal may upload it and save the kind', () => {
    const path = '/api/bot/helperbot/picture-image'
    expect(scopeAllows('chat', 'GET', path)).toBe(true)
    expect(scopeAllows('chat', 'HEAD', path)).toBe(true)
    expect(scopeAllows('chat', 'POST', path)).toBe(false)
    expect(scopeAllows('no-terminal', 'POST', path)).toBe(true)
    expect(scopeAllows('no-terminal', 'POST', '/api/bot/helperbot/picture')).toBe(true)
    expect(scopeAllows('chat', 'POST', '/api/bot/helperbot/picture')).toBe(false)
  })
})
