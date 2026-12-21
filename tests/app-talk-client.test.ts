// The talk SDK's server half (packages/talk-sdk/src/app-talk-client.ts) against the REAL app talk API handler
// (commands/app-api.ts), so the client cannot drift from the API it calls. A temp harness home,
// a fake voice service; the client's fetch is pointed at the handler.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAppApi, type BotLiveState } from '../src/commands/app-api.ts'
import { APP_THREAD } from '../src/chat/store.ts'
import { appendMessage, readThread } from '../src/chat/store.ts'
import { AppTalkError, BOT_NAME, createAppTalkClient } from '../packages/talk-sdk/src/app-talk-client.ts'
import { createAppToken } from '../src/access/app-tokens.ts'
import { BOT_NAME_RE } from '../src/agents/name.ts'
import { sourceHash } from '../packages/talk-sdk/release.ts'
import { repoVersion } from '../src/lib/core/release-version.ts'
import { authDir } from '../src/access/auth-store.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { makeWav } from './fixtures/wav.ts'
import { mkdtemp } from './tmp'

const ROOT = join(import.meta.dir, '..')

const wav = makeWav(Array.from({ length: 9600 }, (_, i) => (i > 4800 ? Math.sin(i / 8) : 0)))
const heardWith: { ct: string | null; opts: unknown }[] = []
const voice = {
  config: {},
  availability: () => ({ transcribe: { ok: true, missing: [] }, speak: { ok: true, missing: [], voice: 'kokoro:af_heart', voices: ['kokoro:af_heart'], engines: {} }, maxBytes: 12 * 1024 * 1024 }),
  transcribe: async (_a: Uint8Array, ct: string | null, opts: unknown) => { heardWith.push({ ct, opts }); return { text: 'hello there', empty: false, ms: 5, peakDb: -10 } },
  render: async () => ({ wav, engine: 'kokoro' as const }),
  speak: async () => wav,
  pending: 0,
  close: async () => {},
} as unknown as VoiceService

let home = ''
let token = ''
let live: Record<string, BotLiveState> = {}

beforeEach(async () => {
  heardWith.length = 0
  home = await mkdtemp(join(tmpdir(), 'app-talk-client-'))
  await mkdir(join(home, 'bots'), { recursive: true })
  for (const b of ['alphabot', 'betabot']) {
    const dir = join(home, 'checkouts', b)
    await mkdir(join(dir, 'memory'), { recursive: true })
    await writeFile(join(home, 'bots', `${b}.env`), `BOT_DIR=${dir}\n`)
  }
  const a = await createAppToken(authDir(home), 'frontdesk', ['alphabot', 'betabot'])
  if (!a.ok) throw new Error('token setup failed')
  token = a.token
  live = {
    alphabot: { running: true, busy: false, awake: true, waking: false, state: 'awake' },
    betabot: { running: true, busy: false, awake: true, waking: false, state: 'awake' },
  }
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

function client(o: { token?: string | null; sleep?: (ms: number) => Promise<void> } = {}) {
  const handle = createAppApi({ seeyouraiHome: home, hasSession: async () => false, voice, botState: async ref => live[ref.name]!, pollMs: 20, log: () => {} })
  const seen: Request[] = []
  const f = (async (input: string, init?: RequestInit) => {
    const req = new Request(input, init)
    req.headers.set('host', '127.0.0.1:4302')
    seen.push(new Request(input, init)) // a second copy of the same call, to read back
    return handle(req, { peerIp: '127.0.0.1' })
  }) as typeof fetch
  const c = createAppTalkClient({ token: o.token === undefined ? token : () => o.token, fetch: f, sleep: o.sleep })
  return { c, seen }
}

describe('app talk client against the real handler', () => {
  test('health: the bots, the features and the SDK version the host ships', async () => {
    const h = await client().c.health()
    expect(h.bots.alphabot).toMatchObject({ awake: true, state: 'awake' })
    expect(h.features).toContain('early-transcribe')
    expect(h.talkSdk).toBe(repoVersion(ROOT).version)
    expect(h.talkSdkSources).toBe(sourceHash(ROOT))
    expect(h.talkSdkSources).toMatch(/^[0-9a-f]{64}$/)
  })

  test('health: a waking bot is a 503 with a body, returned not thrown', async () => {
    live.betabot = { running: true, busy: false, awake: false, waking: true, state: 'waking' }
    const h = await client().c.health()
    expect(h.bots.betabot!.state).toBe('waking')
    expect(h.talkSdk).toBe(repoVersion(ROOT).version)
  })

  test('send, then wait for the reply after it', async () => {
    const { c } = client()
    const sent = await c.send('alphabot', 'are you there?')
    expect(sent).toMatchObject({ busy: false, waking: false, duplicate: false })
    setTimeout(() => void appendMessage(home, 'alphabot', APP_THREAD, 'out', 'yes!'), 100)
    const reply = await c.waitForReply('alphabot', sent.id, { maxMs: 5000 })
    expect(reply).toMatchObject({ role: 'bot', text: 'yes!' })
    const all = await c.lines('alphabot')
    expect(all.map(l => [l.role, l.text])).toEqual([['user', 'are you there?'], ['bot', 'yes!']])
  })

  test('send: the same key twice is one line; a waking bot is retried with the same key', async () => {
    const naps: number[] = []
    const { c, seen } = client({ sleep: async ms => { naps.push(ms); live.alphabot = { running: true, busy: false, awake: true, waking: false, state: 'awake' } } })
    const a = await c.send('alphabot', 'hello', { idempotencyKey: 'k-1' })
    const b = await c.send('alphabot', 'hello', { idempotencyKey: 'k-1' })
    expect(b).toMatchObject({ id: a.id, duplicate: true })
    live.alphabot = { running: true, busy: false, awake: false, waking: true, state: 'waking' }
    await c.send('alphabot', 'wake')
    expect(naps).toEqual([5000])
    const keys = await Promise.all(seen.filter(r => r.method === 'POST').slice(-2).map(async r => (await r.json() as { idempotency_key: string }).idempotency_key))
    expect(keys[0]).toBe(keys[1]!)
    expect((await readThread(home, 'alphabot', APP_THREAD)).map(m => m.text)).toEqual(['hello', 'wake'])
  })

  test('lines: an after the host does not have is AppTalkError 404 unknown_after', async () => {
    const e = await client().c.lines('alphabot', { after: 'deadbeef' }).catch(x => x)
    expect(e).toBeInstanceOf(AppTalkError)
    expect(e).toMatchObject({ status: 404, code: 'unknown_after' })
  })

  test('transcribe: content type, the context header (percent-encoded), early', async () => {
    const { c, seen } = client()
    const h = await c.transcribe('alphabot', new Uint8Array(wav), 'audio/wav', { context: 'Ünïcode, comet', early: true })
    expect(h).toEqual({ text: 'hello there', empty: false })
    const req = seen.at(-1)!
    expect(new URL(req.url).search).toBe('?early=1')
    expect(req.headers.get('x-speech-context')).toBe(encodeURIComponent('Ünïcode, comet'))
    expect(heardWith[0]!.ct).toBe('audio/wav')
  })

  test('speak: a WAV with its engine; and the envelope form', async () => {
    const { c } = client()
    const s = await c.speak('alphabot', 'Hello there.')
    expect(new TextDecoder().decode(new Uint8Array(s.wav).slice(0, 4))).toBe('RIFF')
    expect(s.engine).toBe('kokoro')
    const e = await c.speakWithEnvelope('alphabot', 'Hello there.')
    expect(e.audioB64.length).toBeGreaterThan(100)
    expect(e.envelope.length).toBeGreaterThan(0)
    expect(e.windowMs).toBeGreaterThan(0)
  })

  test('errors: a wrong token is 401 unauthorized, no token never calls out, nothing answering is unreachable', async () => {
    expect(await client({ token: 'nope' }).c.health().catch(x => x)).toMatchObject({ status: 401, code: 'unauthorized' })
    const none = client({ token: null })
    expect(await none.c.health().catch(x => x)).toMatchObject({ status: 0, code: 'no_token' })
    expect(none.seen).toHaveLength(0)
    const down = createAppTalkClient({ token: 't', fetch: (async () => { throw new TypeError('connection refused') }) as unknown as typeof fetch })
    expect(await down.health().catch(x => x)).toMatchObject({ status: 0, code: 'unreachable' })
  })

  test('a bot name that is not one is refused before any URL is made', async () => {
    const { c, seen } = client()
    for (const bot of ['', '-alpha', '../health', 'a b', 'alphabot/x', 'é', 'a'.repeat(65)]) {
      expect(await c.lines(bot).catch(x => x)).toMatchObject({ status: 0, code: 'bad_bot' })
      expect(await c.send(bot, 'hi').catch(x => x)).toMatchObject({ code: 'bad_bot' })
    }
    expect(seen).toHaveLength(0)
  })

  test("bot names follow the server's rule (one rule, shared with app-tokens.ts)", async () => {
    expect(BOT_NAME).toBe(BOT_NAME_RE)
    for (const bot of ['alphabot', 'Alpha', 'a', 'bot_1-x', 'a'.repeat(64)]) expect(BOT_NAME.test(bot)).toBe(true)
  })

  test('an abort during the wait before a retry clears its timer (the default sleep)', async () => {
    live.alphabot = { running: true, busy: false, awake: false, waking: true, state: 'waking' }
    const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout
    const waits = new Set<unknown>(), cleared = new Set<unknown>()
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...a: unknown[]) => { const t = realSet(fn, ms, ...a); if (ms === 5000) waits.add(t); return t }) as typeof setTimeout
    globalThis.clearTimeout = ((t: Parameters<typeof clearTimeout>[0]) => { cleared.add(t); return realClear(t) }) as typeof clearTimeout
    try {
      const { c } = client()
      const ac = new AbortController()
      const p = c.send('alphabot', 'hello', { signal: ac.signal }).catch(x => x)
      for (let i = 0; i < 50 && waits.size === 0; i++) await new Promise(res => realSet(res, 5))
      expect(waits.size).toBe(1)
      ac.abort()
      expect(await p).toMatchObject({ status: 0, code: 'aborted' })
      for (const t of waits) expect(cleared.has(t)).toBe(true)
    } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear }
  })

  test('the wait before trying a waking bot again stops when the caller aborts', async () => {
    live.alphabot = { running: true, busy: false, awake: false, waking: true, state: 'waking' }
    const { c } = client({ sleep: () => new Promise(() => {}) }) // a wait that never ends by itself
    const ac = new AbortController()
    const p = c.send('alphabot', 'hello', { signal: ac.signal }).catch(x => x)
    await new Promise(res => setTimeout(res, 20))
    ac.abort()
    expect(await p).toMatchObject({ status: 0, code: 'aborted' })
    expect(await readThread(home, 'alphabot', APP_THREAD)).toEqual([])
  })

  test('a call with no answer in timeoutMs is a timeout', async () => {
    const hang = ((_: unknown, init?: RequestInit) => new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))))) as unknown as typeof fetch
    const c = createAppTalkClient({ token: 't', fetch: hang, timeoutMs: 50 })
    expect(await c.health().catch(x => x)).toMatchObject({ status: 0, code: 'timeout' })
  })
})
