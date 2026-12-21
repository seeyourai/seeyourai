// A bot's avatar on the talk page (pictures/routes.ts, pictures/avatar.ts): the default,
// a bot's own avatar.vrm, setting it and going back to the default. On a real daemon, with
// example bots in a throwaway home.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { avatarRoutes } from '../src/pictures/routes.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { AVATAR_ASIDE, glbProblem, MAX_AVATAR_BYTES, saveAvatar } from '../src/pictures/avatar.ts'
import { AVATAR_FILE } from '../src/lib/core/agent-files.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { tlsTestPort } from './fixtures/tls-port.ts'
import { mkdtempSync } from './tmp'

const voice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

let root: string
let home: string
let bh: string
let server: { port: number; stop: () => void } | undefined
const env = { tls: process.env.SEEYOURAI_TLS_PORT }

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-avatar-')))
  home = join(root, 'home')
  bh = join(home, '.seeyourai')
  mkdirSync(join(bh, 'bots'), { recursive: true })
})
afterEach(() => {
  server?.stop()
  server = undefined
  if (env.tls === undefined) delete process.env.SEEYOURAI_TLS_PORT
  else process.env.SEEYOURAI_TLS_PORT = env.tls
  rmSync(root, { recursive: true, force: true })
})

async function up(over: Partial<DaemonOpts> = {}): Promise<string> {
  process.env.SEEYOURAI_TLS_PORT = String(tlsTestPort())
  server = await startDaemon({
    port: 0, hostname: '127.0.0.1', botsDir: join(bh, 'bots'), seeyouraiHome: bh, harnessDir: join(root, 'harness'), hasSession: async () => false, version: 'test',
    tlsAutoRenew: false, voice, appApiPort: null, peerAccess: {}, ownerName: null, remotePeers: async () => [],
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] }, ...over,
  } as DaemonOpts)
  return `http://127.0.0.1:${server.port}`
}
const declare = (name: string) => {
  const dir = join(home, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'CLAUDE.md'), 'mine')
  writeFileSync(join(bh, 'bots', `${name}.env`), `BOT_DIR=${dir}\n`)
  return dir
}

/** A glTF binary of `size` bytes: the 12-byte header, then filler. Only the header is ever read. */
function glb(size = 64, o: { magic?: string; version?: number; declared?: number } = {}): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(size)
  const v = new DataView(b.buffer)
  b.set(new TextEncoder().encode((o.magic ?? 'glTF').slice(0, 4)), 0)
  v.setUint32(4, o.version ?? 2, true)
  v.setUint32(8, o.declared ?? size, true)
  b.fill(7, 12)
  return b
}
/** The file at `path` is exactly `b`. */
const holds = (path: string, b: Uint8Array) => Buffer.compare(readFileSync(path), b) === 0
const post = (url: string, body: Uint8Array | string, headers: Record<string, string> = {}) =>
  fetch(url, { method: 'POST', body, headers: { 'content-type': 'model/gltf-binary', ...headers } })

needs('listen').describe('the default: Eye-bot', () => {
  test('is served, a glTF binary with a name tag on it', async () => {
    const base = await up()
    const r = await fetch(`${base}/api/avatar/eyebot.vrm`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('model/gltf-binary')
    const bytes = new Uint8Array(await r.arrayBuffer())
    expect(glbProblem(bytes.subarray(0, 12), bytes.byteLength)).toBeNull()
    // The JSON chunk names the meshes: the one the bot's name is printed on is there.
    const json = new TextDecoder().decode(bytes.subarray(20, 20 + new DataView(bytes.buffer).getUint32(12, true)))
    expect(json).toContain('"NameTag"')
    // Asked again with what it has: not sent again.
    const again = await fetch(`${base}/api/avatar/eyebot.vrm`, { headers: { 'if-none-match': r.headers.get('etag')! } })
    expect(again.status).toBe(304)
  })

  test('only to read', async () => {
    const base = await up()
    expect((await post(`${base}/api/avatar/eyebot.vrm`, glb())).status).toBe(405)
  })
})

describe("a bot's own", () => {
  test('no custom model: GET and HEAD answer with no content', async () => {
    const dir = declare('helperbot')
    const url = new URL('http://localhost/api/bot/helperbot/avatar')
    const call = (method: string) => avatarRoutes(new Request(url.href, { method }), url, { access: 'full' }, { seeyouraiHome: bh, botsDir: join(bh, 'bots') })
    for (const method of ['GET', 'HEAD']) {
      const res = (await call(method))!
      expect(res.status).toBe(204)
      expect(await res.text()).toBe('')
    }
    writeFileSync(join(dir, AVATAR_FILE), glb())
    expect((await call('HEAD'))?.status).toBe(200)
  })

  needs('listen').test('its avatar.vrm, as it is', async () => {
    const dir = declare('alphabot')
    const file = glb(4096)
    writeFileSync(join(dir, AVATAR_FILE), file)
    const base = await up()
    const r = await fetch(`${base}/api/bot/alphabot/avatar`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('model/gltf-binary')
    expect(Buffer.compare(new Uint8Array(await r.arrayBuffer()), file)).toBe(0)
    expect((await fetch(`${base}/api/bot/alphabot/avatar`, { method: 'HEAD' })).status).toBe(200)
    expect((await fetch(`${base}/api/bot/alphabot/avatar`, { headers: { 'if-none-match': r.headers.get('etag')! } })).status).toBe(304)
  })

  needs('listen').test('a file that is not a glTF binary, is cut short, too big or not a file: never served', async () => {
    const dir = declare('alphabot')
    const base = await up()
    const bad: [string, () => void][] = [
      ['text', () => writeFileSync(join(dir, AVATAR_FILE), 'hello, not a model')],
      ['empty', () => writeFileSync(join(dir, AVATAR_FILE), '')],
      ['glTF 1', () => writeFileSync(join(dir, AVATAR_FILE), glb(64, { version: 1 }))],
      ['cut short', () => writeFileSync(join(dir, AVATAR_FILE), glb(64, { declared: 128 }))],
      ['too big', () => writeFileSync(join(dir, AVATAR_FILE), glb(MAX_AVATAR_BYTES + 16))],
      ['a folder', () => { rmSync(join(dir, AVATAR_FILE), { force: true }); mkdirSync(join(dir, AVATAR_FILE)) }],
    ]
    for (const [what, make] of bad) {
      make()
      expect([what, (await fetch(`${base}/api/bot/alphabot/avatar`)).status]).toEqual([what, 204])
    }
  })

  needs('listen').test('a bad name or an unknown bot: refused, and nothing outside a bot is read', async () => {
    declare('alphabot')
    // A file a path trick would reach.
    writeFileSync(join(bh, AVATAR_FILE), glb())
    writeFileSync(join(home, AVATAR_FILE), glb())
    const base = await up()
    for (const name of ['..%2f..', 'a%2fb', '.hidden', 'alpha%00bot', 'alpha%20bot', '%zz']) {
      expect([name, (await fetch(`${base}/api/bot/${name}/avatar`)).status]).toEqual([name, 400])
    }
    // '.' and '..' as they reach the route (a client's URL parser would fold them away first).
    const o = { botsDir: join(bh, 'bots'), seeyouraiHome: bh }
    for (const name of ['..', '.', '%2e%2e']) {
      for (const method of ['GET', 'POST']) {
        const url = { pathname: `/api/bot/${name}/avatar` } as URL
        const r = await avatarRoutes(new Request('http://127.0.0.1/', { method, ...(method === 'POST' ? { body: glb() } : {}) }), url, {}, o)
        expect([name, method, r!.status]).toEqual([name, method, 400])
      }
    }
    expect(holds(join(home, AVATAR_FILE), glb())).toBe(true)
    expect((await fetch(`${base}/api/bot/nobot/avatar`)).status).toBe(404)
    expect((await post(`${base}/api/bot/nobot/avatar`, glb())).status).toBe(404)
  })
})

describe('setting it', () => {
  needs('listen').test('an upload becomes the avatar, whole', async () => {
    const dir = declare('betabot')
    const base = await up()
    const file = glb(200_000)
    const r = await post(`${base}/api/bot/betabot/avatar`, file)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, size: 200_000 })
    expect(holds(join(dir, AVATAR_FILE), file)).toBe(true)
    expect((await fetch(`${base}/api/bot/betabot/avatar`)).status).toBe(200)
    // Nothing left beside it.
    expect(readdirSync(dir).sort()).toEqual(['CLAUDE.md', AVATAR_FILE])
  })

  needs('listen').test('only a .vrm: the wrong magic, version or length is refused, and the old one stays', async () => {
    const dir = declare('betabot')
    const old = glb(96)
    writeFileSync(join(dir, AVATAR_FILE), old)
    const base = await up()
    const bad: [string, Uint8Array | string][] = [
      ['a png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])],
      ['text', 'just some words, not a model at all'],
      ['too short', 'glTF'],
      ['empty', ''],
      ['glTF 1', glb(64, { version: 1 })],
      ['says it is longer', glb(64, { declared: 4096 })],
    ]
    for (const [what, body] of bad) {
      const r = await post(`${base}/api/bot/betabot/avatar`, body)
      expect([what, r.status]).toEqual([what, 400])
      expect(((await r.json()) as { error: string }).error).toContain('not a .vrm')
    }
    expect(holds(join(dir, AVATAR_FILE), old)).toBe(true)
    expect(readdirSync(dir).sort()).toEqual(['CLAUDE.md', AVATAR_FILE])
  })

  needs('listen').test('too big: refused by its length before it is read, and as it arrives', async () => {
    const dir = declare('betabot')
    const base = await up()
    const r = await post(`${base}/api/bot/betabot/avatar`, glb(MAX_AVATAR_BYTES + 1))
    expect(r.status).toBe(413)
    expect(existsSync(join(dir, AVATAR_FILE))).toBe(false)

    // A stream that does not say how long it is, and goes on past the cap.
    let sent = 0
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        const chunk = sent === 0 ? glb(1 << 20, { declared: MAX_AVATAR_BYTES * 2 }) : new Uint8Array(1 << 20)
        sent += chunk.byteLength
        c.enqueue(chunk)
      },
    })
    await expect(saveAvatar(dir, endless, null)).rejects.toMatchObject({ status: 413 })
    expect(sent).toBeLessThan(MAX_AVATAR_BYTES + 4 * (1 << 20))
    expect(readdirSync(dir)).toEqual(['CLAUDE.md'])
  })

  test('a wrong file is refused at its first bytes, before the rest is read', async () => {
    const dir = declare('betabot')
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(c) { pulls++; c.enqueue(new TextEncoder().encode('<html>'.padEnd(64 * 1024, ' '))) },
    })
    await expect(saveAvatar(dir, stream, null)).rejects.toMatchObject({ status: 400 })
    expect(pulls).toBeLessThan(4)
    expect(readdirSync(dir)).toEqual(['CLAUDE.md'])
  })

  test('only from a device with full access', async () => {
    const dir = declare('betabot')
    const o = { botsDir: join(bh, 'bots'), seeyouraiHome: bh }
    for (const path of ['/api/bot/betabot/avatar', '/api/bot/betabot/avatar/reset']) {
      for (const access of ['login', 'host'] as const) {
        const url = new URL(`http://127.0.0.1${path}`)
        const r = await avatarRoutes(new Request(url.href, { method: 'POST', body: glb() }), url, { access }, o)
        expect([path, access, r!.status]).toEqual([path, access, 403])
      }
    }
    expect(readdirSync(dir)).toEqual(['CLAUDE.md'])
  })

  needs('listen').test('and never from another web page', async () => {
    const dir = declare('betabot')
    const base = await up()
    const r = await post(`${base}/api/bot/betabot/avatar`, glb(), { origin: 'https://evil.example' })
    expect(r.status).toBe(403)
    expect(readdirSync(dir)).toEqual(['CLAUDE.md'])
  })
})

needs('listen').describe('use default', () => {
  test('moves the bot\'s own aside, never deletes it', async () => {
    const dir = declare('gammabot')
    const file = glb(128)
    writeFileSync(join(dir, AVATAR_FILE), file)
    const base = await up()
    const r = await post(`${base}/api/bot/gammabot/avatar/reset`, '{}', { 'content-type': 'application/json' })
    expect(await r.json()).toEqual({ ok: true, moved: true })
    expect(existsSync(join(dir, AVATAR_FILE))).toBe(false)
    expect(holds(join(dir, AVATAR_ASIDE), file)).toBe(true)
    expect((await fetch(`${base}/api/bot/gammabot/avatar`)).status).toBe(204)
    // Again: nothing to move.
    expect(await (await post(`${base}/api/bot/gammabot/avatar/reset`, '{}', { 'content-type': 'application/json' })).json()).toEqual({ ok: true, moved: false })
    expect(existsSync(join(dir, AVATAR_ASIDE))).toBe(true)
  })

  test('only with POST', async () => {
    declare('gammabot')
    const base = await up()
    expect((await fetch(`${base}/api/bot/gammabot/avatar/reset`)).status).toBe(405)
  })
})

needs('listen').test('a symlinked avatar.vrm that leads out of the bot: served only if it is a real model', async () => {
  // The bot's folder is its owner's; what is in it is theirs to point anywhere. What is checked is
  // that whatever it is, only a well-formed glTF binary under the cap goes out.
  const dir = declare('alphabot')
  writeFileSync(join(root, 'secret.txt'), 'not for the page')
  symlinkSync(join(root, 'secret.txt'), join(dir, AVATAR_FILE))
  const base = await up()
  expect((await fetch(`${base}/api/bot/alphabot/avatar`)).status).toBe(204)
})
