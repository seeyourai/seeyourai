// The still of a bot's own avatar (lib/bot/avatar.ts ownStill/saveStill, commands/avatar-routes.ts
// /api/bot/<bot>/avatar-still): kept beside its avatar.vrm, listed with the bot, read through this
// computer for a bot on another one, and drawn by BotPicture instead of Eye-bot. Example bots in a
// throwaway home; the "peer" is an injected fetch, so nothing leaves this process.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { avatarRoutes } from '../src/commands/avatar-routes.ts'
import { gatherBriefs } from '../src/commands/fleet.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { hostRoute } from '../src/lib/access/host-credential.ts'
import { AVATAR_ASIDE, AVATAR_FILE, customAvatar, MAX_STILL_BYTES, modelVersion, ownStill, STILL_FILES, stillType } from '../src/lib/bot/avatar.ts'
import { findPeer, type Fetch, type RemotePeer } from '../src/lib/channels/remote-bots.ts'
import { createRemoteChatProxy } from '../src/lib/channels/remote-chat-proxy.ts'
import { createRemoteFleet } from '../src/lib/channels/remote-fleet.ts'
import { decidePicture, ownStillUrl, stillFor } from '../src/ui/bot-picture.ts'
import { mkdtempSync } from './tmp'

const ui = (f: string) => import(`../src/ui/${f}`)
const { BotPicture } = (await ui('components/BotPicture.tsx')) as {
  BotPicture: (p: { bot: string; host?: string | null; picture?: string | null; still?: string | null }) => ReactElement
}
const { registerPictures, botPictureOf } = (await ui('bot-identity.ts')) as {
  registerPictures: (b: { bot: string; picture?: string; emoji?: string; avatarStill?: string }[]) => void
  botPictureOf: (b: string) => { picture: string; emoji: string; still: string; loop: string } | null
}
const html = (p: Parameters<typeof BotPicture>[0]) => renderToStaticMarkup(createElement(BotPicture, p))

/** A glTF binary header and filler: all a model is checked for. */
function glb(size = 64): Uint8Array {
  const b = new Uint8Array(size)
  const v = new DataView(b.buffer)
  b.set(new TextEncoder().encode('glTF'), 0)
  v.setUint32(4, 2, true)
  v.setUint32(8, size, true)
  return b
}
/** A WebP's or PNG's first bytes, then filler: all a still is checked for. */
function webp(size = 200): Uint8Array {
  const b = new Uint8Array(size).fill(3)
  b.set(new TextEncoder().encode('RIFF'), 0)
  new DataView(b.buffer).setUint32(4, size - 8, true)
  b.set(new TextEncoder().encode('WEBPVP8 '), 8)
  return b
}
function png(size = 200): Uint8Array {
  const b = new Uint8Array(size).fill(5)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0)
  return b
}

let root: string
let bh: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-still-')))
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
const call = async (bot: string, init: RequestInit = {}, ctx: RouteCtx = FULL, extra = '') => {
  const url = new URL(`http://127.0.0.1/api/bot/${bot}/avatar-still${extra}`)
  return (await avatarRoutes(new Request(url.href, init), url, ctx, o()))!
}
/** The version of the model on disk now, as a page that drew from it says it (?model=). */
const modelOf = async (bot: string) => { const m = await customAvatar(join(root, 'brains', bot)); return m ? modelVersion(m) : 'none' }
const put = async (bot: string, body: Uint8Array | string, ctx: RouteCtx = FULL, model?: string) =>
  call(bot, { method: 'PUT', body, headers: { 'content-type': 'image/webp' } }, ctx, `?model=${model ?? (await modelOf(bot))}`)

describe('the type of a still', () => {
  test('a WebP or a PNG by its bytes; anything else is none', () => {
    expect(stillType(webp())).toBe('image/webp')
    expect(stillType(png())).toBe('image/png')
    expect(stillType(glb())).toBeNull()
    expect(stillType(new TextEncoder().encode('GIF89a and then some more'))).toBeNull()
    expect(stillType(webp().subarray(0, 10))).toBeNull()
  })
})

describe('keeping one: PUT /api/bot/<bot>/avatar-still', () => {
  test('a bot with its own avatar: kept beside it, served as its type, asked again with a 304', async () => {
    const dir = declare('helperbot')
    writeFileSync(join(dir, AVATAR_FILE), glb())
    expect((await call('helperbot')).status).toBe(404)
    const pic = webp(300)
    const r = await put('helperbot', pic)
    expect(r.status).toBe(200)
    const body = (await r.json()) as { ok: boolean; version: string; type: string; size: number }
    expect(body).toMatchObject({ ok: true, type: 'image/webp', size: 300 })
    expect(body.version).toMatch(/^[a-z0-9-]+$/)
    expect(Buffer.compare(readFileSync(join(dir, STILL_FILES['image/webp'])), pic)).toBe(0)
    const got = await call('helperbot', {}, FULL, `?v=${body.version}`)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/webp')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.compare(new Uint8Array(await got.arrayBuffer()), pic)).toBe(0)
    expect((await call('helperbot', { headers: { 'if-none-match': got.headers.get('etag')! } })).status).toBe(304)
    expect((await call('helperbot', { method: 'HEAD' })).status).toBe(200)
  })

  test('a PNG (a browser that cannot write WebP) replaces it: one still at a time', async () => {
    const dir = declare('helperbot')
    writeFileSync(join(dir, AVATAR_FILE), glb())
    expect((await put('helperbot', webp())).status).toBe(200)
    expect((await put('helperbot', png())).status).toBe(200)
    expect(existsSync(join(dir, STILL_FILES['image/webp']))).toBe(false)
    expect((await call('helperbot')).headers.get('content-type')).toBe('image/png')
  })

  test('no avatar of its own: nothing to be a still of (409)', async () => {
    const dir = declare('helperbot')
    expect((await put('helperbot', webp())).status).toBe(409)
    expect(readdirSync(dir)).toEqual(['CLAUDE.md'])
  })

  test('not a picture, or too big: refused, and the old still stays', async () => {
    const dir = declare('helperbot')
    writeFileSync(join(dir, AVATAR_FILE), glb())
    const old = webp(120)
    expect((await put('helperbot', old)).status).toBe(200)
    for (const [what, body, status] of [
      ['a model', glb(), 400], ['text', 'not a picture at all, just words', 400], ['a gif', 'GIF89a.................', 400], ['empty', '', 400],
      ['too big', webp(MAX_STILL_BYTES + 1), 413],
    ] as const) {
      expect([what, (await put('helperbot', body)).status]).toEqual([what, status])
    }
    expect(Buffer.compare(readFileSync(join(dir, STILL_FILES['image/webp'])), old)).toBe(0)
    expect(readdirSync(dir).sort()).toEqual(['CLAUDE.md', AVATAR_FILE, STILL_FILES['image/webp']].sort())
  })

  test('only from a device with full access; any signed-in page or a listed host may read it', async () => {
    const dir = declare('helperbot')
    writeFileSync(join(dir, AVATAR_FILE), glb())
    for (const access of ['login', 'host'] as const) {
      expect([access, (await put('helperbot', webp(), { access })).status]).toEqual([access, 403])
    }
    expect(readdirSync(dir).sort()).toEqual(['CLAUDE.md', AVATAR_FILE])
    expect((await put('helperbot', webp())).status).toBe(200)
    expect((await call('helperbot', {}, { access: 'host', via: 'host', host: { name: 'demo-mac', aliases: [] }, signIn: true })).status).toBe(200)
  })

  test('a bad name, an unknown bot, another method', async () => {
    declare('helperbot')
    for (const name of ['..%2f..', '.hidden', 'a%2fb', '%zz']) expect([name, (await call(name)).status]).toEqual([name, 400])
    expect((await call('nobot')).status).toBe(404)
    expect((await call('helperbot', { method: 'POST', body: webp() })).status).toBe(405)
  })
})

describe('when it counts', () => {
  test('only while it is newer than the model: a model swapped by hand shows Eye-bot until a new still is made', async () => {
    const dir = declare('helperbot')
    writeFileSync(join(dir, AVATAR_FILE), glb())
    expect((await put('helperbot', webp())).status).toBe(200)
    const later = new Date(Date.now() + 60_000)
    utimesSync(join(dir, AVATAR_FILE), later, later)
    expect(await ownStill(dir)).toBeNull()
    expect((await call('helperbot')).status).toBe(404)
  })

  test('a new model drops the old still', async () => {
    const dir = declare('helperbot')
    writeFileSync(join(dir, AVATAR_FILE), glb())
    expect((await put('helperbot', webp())).status).toBe(200)
    const url = new URL('http://127.0.0.1/api/bot/helperbot/avatar')
    expect((await avatarRoutes(new Request(url.href, { method: 'POST', body: glb(128) }), url, FULL, o()))!.status).toBe(200)
    expect(existsSync(join(dir, STILL_FILES['image/webp']))).toBe(false)
  })

  test('"Use default" moves the still aside with the model, never deleting either', async () => {
    const dir = declare('helperbot')
    writeFileSync(join(dir, AVATAR_FILE), glb())
    const pic = webp()
    expect((await put('helperbot', pic)).status).toBe(200)
    const url = new URL('http://127.0.0.1/api/bot/helperbot/avatar/reset')
    const r = (await avatarRoutes(new Request(url.href, { method: 'POST' }), url, FULL, o()))!
    expect(await r.json()).toEqual({ ok: true, moved: true })
    expect(readdirSync(dir).sort()).toEqual(['CLAUDE.md', AVATAR_ASIDE, `${STILL_FILES['image/webp']}.bak`].sort())
    expect(Buffer.compare(readFileSync(join(dir, `${STILL_FILES['image/webp']}.bak`)), pic)).toBe(0)
    expect((await call('helperbot')).status).toBe(404)
  })

  test('the list says which bots have one, and its version', async () => {
    const dir = declare('helperbot', "BOT_PICTURE=avatar\n")
    declare('gardenbot', "BOT_PICTURE=avatar\n")
    writeFileSync(join(dir, AVATAR_FILE), glb())
    const opts = { claudeProjectsDir: join(root, 'projects'), seeyouraiHome: bh, hasSession: async () => false }
    expect((await gatherBriefs(opts)).bots.every(b => !('avatarStill' in b))).toBe(true)
    const { version } = (await (await put('helperbot', webp())).json()) as { version: string }
    const bots = (await gatherBriefs(opts)).bots
    expect(bots.find(b => b.bot === 'helperbot')!.avatarStill).toBe(version)
    expect('avatarStill' in bots.find(b => b.bot === 'gardenbot')!).toBe(false)
  })
})

describe('a bot on another computer', () => {
  const PEER: RemotePeer = { name: 'demo-host', ip: '127.0.0.1', port: 4300, reachable: true, self: false }
  const ADDR = { bot: 'helperbot', host: 'demo-host', address: 'helperbot@demo-host' }
  type Seen = { url: string; headers: Headers }
  const peer = (answer: () => Response) => {
    const seen: Seen[] = []
    const fetch: Fetch = async (u, init) => { seen.push({ url: u, headers: new Headers(init?.headers) }); return answer() }
    return { fetch, seen }
  }
  const still = (fetch: Fetch, init?: RequestInit) => {
    const url = new URL('http://this-host/api/bot/helperbot%40demo-host/avatar-still?v=abc')
    return createRemoteChatProxy({ resolvePeer: async h => findPeer(h, [PEER]), fetch }).still(new Request(url.href, init), url, ADDR)
  }

  test('its still is read from its own host, for the bare bot, and passed on as a picture only', async () => {
    const pic = png()
    const pe = peer(() => new Response(pic, { headers: { 'content-type': 'text/html' } }))
    const r = await still(pe.fetch, { headers: { cookie: 'sya_session=SECRET' } })
    expect(r.status).toBe(200)
    // Its type from its bytes, never what the other host called it.
    expect(r.headers.get('content-type')).toBe('image/png')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.compare(new Uint8Array(await r.arrayBuffer()), pic)).toBe(0)
    expect(new URL(pe.seen[0]!.url).pathname).toBe('/api/bot/helperbot/avatar-still')
    expect(pe.seen[0]!.headers.get('x-seeyourai-call')).toBe('host')
    expect(pe.seen[0]!.headers.get('cookie')).toBeNull()
  })

  test('not a picture, too big, none there or an older host: an error, and the page keeps Eye-bot', async () => {
    expect((await still(peer(() => new Response('<html>hello</html>.......')).fetch)).status).toBe(502)
    expect((await still(peer(() => new Response(webp(MAX_STILL_BYTES + 10))).fetch)).status).toBe(502)
    expect((await still(peer(() => Response.json({ error: 'none' }, { status: 404 })).fetch)).status).toBe(404)
    expect((await still(peer(() => new Response(png())).fetch, { method: 'POST' })).status).toBe(405)
  })

  test('through the dashboard: full access only, and a malformed address asks no one', async () => {
    const pe = peer(() => new Response(webp()))
    const web = await webRoute({ port: 0, seeyouraiHome: bh, hasSession: async () => false, remotePeers: async () => [PEER], remoteFetch: pe.fetch })
    const path = 'http://h/api/bot/helperbot%40demo-host/avatar-still?v=x1'
    const ok = (await web(new Request(path), FULL))!
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('image/webp')
    expect((await web(new Request(path), { access: 'login', via: 'login', signIn: true }))!.status).toBe(403)
    expect((await web(new Request(path), { access: 'host', via: 'host', host: { name: 'demo-mac', aliases: [], chat: true }, signIn: true }))!.status).toBe(403)
    expect((await web(new Request('http://h/api/bot/helperbot%40demo-host.example.com/avatar-still'), FULL))!.status).toBe(400)
    expect(pe.seen.length).toBe(1)
  })

  test('another host may read a still of this computer (as it may its list), never through it to a third', () => {
    const r = (m: string, p: string) => hostRoute(m, new URL(`http://100.64.0.1:4300${p}`))
    expect(r('GET', '/api/bot/helperbot/avatar-still')).toBe('describe')
    expect(r('PUT', '/api/bot/helperbot/avatar-still')).toBeNull()
    expect(r('GET', '/api/bot/helperbot%40demo-mac/avatar-still')).toBeNull()
  })

  test("its host's list carries the version over; anything not shaped like one is dropped", async () => {
    const p = { name: 'demo-host', ip: '127.0.0.1', port: 1, reachable: true, self: false, version: '1', bots: [{ name: 'a', status: 'RUNNING' }] }
    const body = { bots: [{ bot: 'a', running: true, avatarStill: 'mabc-5k' }, { bot: 'b', running: true, avatarStill: '../x?y' }, { bot: 'c', running: true }] }
    const rf = createRemoteFleet({ peers: async () => [p], fetch: async () => Response.json(body), log: () => {} })
    expect((await rf.get()).bots.map(b => b.avatarStill)).toEqual(['mabc-5k', undefined, undefined])
  })
})

describe('what is drawn', () => {
  test('a chosen avatar with a still of its own: that still, at an address with its version', () => {
    expect(decidePicture({ bot: 'helperbot', picture: 'avatar', still: 'v1' })).toEqual({ kind: 'avatar', frame: stillFor('helperbot'), chosen: true, own: '/api/bot/helperbot/avatar-still?v=v1' })
    expect(ownStillUrl('helperbot@demo-mac', 'v1')).toBe('/api/bot/helperbot%40demo-mac/avatar-still?v=v1')
    // Without one: Eye-bot, as before. Another choice: the still is not used.
    expect(decidePicture({ bot: 'helperbot', picture: 'avatar' })).not.toHaveProperty('own')
    expect(decidePicture({ bot: 'helperbot', picture: 'emoji:🦊:teal', still: 'v1' })).toMatchObject({ kind: 'emoji' })
  })

  test('BotPicture: marked as its own still, with Eye-bot under it until it loads; never a canvas', () => {
    const h = html({ bot: 'helperbot', picture: 'avatar', still: 'v1' })
    expect(h).toContain('data-own="yes"')
    expect(h).toContain('data-still=')
    expect(h).not.toContain('<canvas')
    expect(html({ bot: 'helperbot', picture: 'avatar' })).not.toContain('data-own')
  })

  test("the page's list feeds it, for this computer's bots and another's", () => {
    registerPictures([{ bot: 'stillbot', picture: 'avatar', avatarStill: 'v2' }, { bot: 'stillfarbot@demo-mac', picture: 'avatar', avatarStill: 'v3' }])
    expect(botPictureOf('stillbot')).toEqual({ picture: 'avatar', emoji: '', still: 'v2', loop: '' })
    expect(html({ bot: 'stillbot' })).toContain('data-own="yes"')
    expect(html({ bot: 'stillfarbot', host: 'demo-mac' })).toContain('data-own="yes"')
    // The still went (Use default): Eye-bot again.
    registerPictures([{ bot: 'stillbot', picture: 'avatar' }, { bot: 'stillfarbot@demo-mac' }])
    expect(html({ bot: 'stillbot' })).not.toContain('data-own')
  })
})
