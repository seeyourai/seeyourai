// The loopback app talk API (commands/app-api): guard, auth, scoping, every
// endpoint against a fake voice service and a temp harness home, the long-poll
// and idempotency — and, over real sockets on spare ports, that the listener is
// loopback-only and the dashboard port does not serve it.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { networkInterfaces, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  APP_THREAD,
  botLiveState,
  idleStateFile,
  parseSleepState,
  readSleepState,
  createAppApi,
  IdempotencyCache,
  MAX_CONTEXT_HEADER,
  MAX_MESSAGE_CHARS,
  startAppApiListener,
  type BotLiveState,
} from '../src/commands/app-api.ts'
import { appendMessage, readThread } from '../src/commands/chat.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import { createAppToken } from '../src/lib/access/app-tokens.ts'
import { authDir } from '../src/lib/access/auth-store.ts'
import { VoiceError, type SpeakOpts, type VoiceService } from '../src/lib/voice/voice.ts'
import { makeWav } from './fixtures/wav.ts'
import { sourceHash } from '../packages/talk-sdk/release.ts'
import { repoVersion } from '../src/lib/core/release-version.ts'
import { mkdtemp } from './tmp'

const ROOT = join(import.meta.dir, '..')

// ------------------------------------------------------------------ fixtures

type Calls = { transcribe: { ct: string | null; opts: unknown; bytes: number }[]; render: { text: string; opts: SpeakOpts }[] }

function fakeVoice(over: Partial<{ transcribeErr: VoiceError; renderErr: VoiceError; wav: Uint8Array }> = {}): { voice: VoiceService; calls: Calls } {
  const calls: Calls = { transcribe: [], render: [] }
  const tone = Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 24000))
  const wav = over.wav ?? makeWav([...new Array(4800).fill(0), ...tone])
  const voice = {
    config: {},
    availability: () => ({
      transcribe: { ok: true, missing: [] },
      speak: { ok: true, missing: [], voice: 'kokoro:af_heart', voices: ['kokoro:af_heart', 'kokoro:am_adam', 'en_US-lessac-medium'], engines: {} },
      maxBytes: 12 * 1024 * 1024,
    }),
    transcribe: async (audio: Uint8Array, ct: string | null, opts: unknown) => {
      calls.transcribe.push({ ct, opts, bytes: audio.byteLength })
      if (over.transcribeErr) throw over.transcribeErr
      return { text: 'hello there', empty: false, ms: 5, peakDb: -10 }
    },
    render: async (text: string, opts: SpeakOpts = {}) => {
      calls.render.push({ text, opts })
      if (over.renderErr) throw over.renderErr
      return { wav, engine: 'kokoro' as const }
    },
    speak: async () => wav,
    pending: 0,
    close: async () => {},
  } as unknown as VoiceService
  return { voice, calls }
}

let home = ''
let token = ''
let otherToken = ''
let live: Record<string, BotLiveState> = {}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'app-api-'))
  await mkdir(join(home, 'bots'), { recursive: true })
  for (const b of ['alphabot', 'betabot', 'gammabot']) {
    const dir = join(home, 'checkouts', b)
    await mkdir(join(dir, 'memory'), { recursive: true })
    await writeFile(join(home, 'bots', `${b}.env`), `BOT_DIR=${dir}\n`)
  }
  const a = await createAppToken(authDir(home), 'frontdesk', ['alphabot', 'betabot', 'ghostbot'])
  const b = await createAppToken(authDir(home), 'other', ['gammabot'])
  if (!a.ok || !b.ok) throw new Error('token setup failed')
  token = a.token
  otherToken = b.token
  live = {
    alphabot: { running: true, busy: false, awake: true, waking: false, state: 'awake' },
    betabot: { running: false, busy: false, awake: false, waking: false, state: 'stopped' },
    gammabot: { running: true, busy: true, awake: true, waking: false, state: 'awake' },
  }
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

function api(voice = fakeVoice().voice, extra: Partial<Parameters<typeof createAppApi>[0]> = {}) {
  const logs: string[] = []
  const handle = createAppApi({
    seeyouraiHome: home,
    hasSession: async () => false,
    voice,
    botState: async ref => live[ref.name]!,
    pollMs: 20,
    log: l => logs.push(l),
    ...extra,
  })
  const call = (path: string, init: RequestInit & { peer?: string; auth?: string | null } = {}) => {
    const headers = new Headers(init.headers)
    if (!headers.has('host')) headers.set('host', '127.0.0.1:4302')
    const auth = init.auth === undefined ? token : init.auth
    if (auth) headers.set('authorization', `Bearer ${auth}`)
    return handle(new Request(`http://127.0.0.1:4302/api/app/v1${path}`, { ...init, headers }), { peerIp: init.peer ?? '127.0.0.1' })
  }
  return { call, logs }
}

/** A response's JSON body, loosely typed (r.json() is `unknown` under this tsconfig). */
const j = async (r: Response) => (await r.json()) as Record<string, any>

const postJson = (body: unknown, extra: RequestInit & { auth?: string | null } = {}) => ({
  ...extra,
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(extra.headers as Record<string, string> | undefined) },
  body: JSON.stringify(body),
})

// ------------------------------------------------------------------ guard + auth

describe('loopback-only guard', () => {
  test('non-loopback peers are refused before the token is read', async () => {
    const { call } = api()
    for (const peer of ['192.168.1.20', '100.64.0.5', '::ffff:10.0.0.2', 'fe80::1', '']) {
      const r = await call('/health', { peer })
      expect(r.status).toBe(403)
      expect((await j(r)).code).toBe('not_loopback')
    }
    for (const peer of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect((await call('/health', { peer })).status).toBe(200)
  })

  test('forwarded (proxied), browser (Origin) and non-loopback Host requests are refused', async () => {
    const { call } = api()
    const cases: [Record<string, string>, string][] = [
      [{ 'x-forwarded-for': '100.64.0.5' }, 'proxied'],
      [{ forwarded: 'for=100.64.0.5' }, 'proxied'],
      [{ 'x-forwarded-proto': 'https' }, 'proxied'],
      [{ 'x-real-ip': '1.2.3.4' }, 'proxied'],
      [{ origin: 'http://evil.example' }, 'browser_origin'],
      [{ host: 'evil.example:4302' }, 'bad_host'],
    ]
    for (const [headers, code] of cases) {
      const r = await call('/health', { headers })
      expect(r.status).toBe(403)
      expect((await j(r)).code).toBe(code)
    }
    expect((await call('/health', { headers: { host: 'localhost:4302' } })).status).toBe(200)
    expect((await call('/health', { headers: { host: '[::1]:4302' } })).status).toBe(200)
  })
})

describe('auth and scoping', () => {
  test('no token / bad token → 401 with a JSON error, on any path', async () => {
    const { call, logs } = api()
    for (const auth of [null, 'nope', `${token}x`]) {
      for (const path of ['/health', '/bots/alphabot/messages', '/does/not/exist']) {
        const r = await call(path, { auth })
        expect(r.status).toBe(401)
        expect(await r.json()).toMatchObject({ code: 'unauthorized' })
      }
    }
    expect(logs.join('\n')).not.toContain(token)
  })

  test('a bot not in the token list → 403; remote bot@host → 403; unknown local bot → 404', async () => {
    const { call } = api()
    expect((await call('/bots/gammabot/messages')).status).toBe(403)
    expect((await call('/bots/gammabot/messages', { auth: otherToken })).status).toBe(200)
    expect((await call('/bots/alphabot/messages', { auth: otherToken })).status).toBe(403)
    expect((await call(`/bots/${encodeURIComponent('alphabot@otherhost')}/messages`)).status).toBe(403)
    const ghost = await call('/bots/ghostbot/messages')
    expect(ghost.status).toBe(404)
    expect((await j(ghost)).code).toBe('unknown_bot')
  })

  test('wrong method → 405 with Allow; unknown path → 404', async () => {
    const { call } = api()
    const r = await call('/health', { method: 'POST' })
    expect(r.status).toBe(405)
    expect(r.headers.get('allow')).toBe('GET')
    expect((await call('/bots/alphabot/speak')).status).toBe(405)
    expect((await call('/bots/alphabot/transcribe')).status).toBe(405)
    expect((await call('/bots/alphabot/messages', { method: 'DELETE' })).status).toBe(405)
    expect((await call('/bots/alphabot/nope')).status).toBe(404)
  })

  test('revoking takes effect on the next request (file re-read per request)', async () => {
    const { call } = api()
    expect((await call('/health')).status).toBe(200)
    await writeFile(join(authDir(home), 'apps.json'), JSON.stringify({ apps: [] }))
    expect((await call('/health')).status).toBe(401)
  })
})

// ------------------------------------------------------------------ endpoints

describe('GET /health', () => {
  test("reports the token's bots only, with a marked missing bot", async () => {
    const { call } = api()
    const r = await call('/health')
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({
      bots: {
        alphabot: { awake: true, busy: false, running: true, waking: false, state: 'awake' },
        betabot: { awake: false, busy: false, running: false, waking: false, state: 'stopped' },
        ghostbot: { awake: false, busy: false, running: false, waking: false, state: 'stopped', exists: false },
      },
      features: ['early-transcribe'],
      talk_sdk: repoVersion(ROOT).version,
      talk_sdk_sources: sourceHash(ROOT),
    })
  })

  test('a waking bot → 503 + Retry-After, with the per-bot body still attached', async () => {
    live.alphabot = { running: true, busy: false, awake: false, waking: true, state: 'waking' }
    const { call } = api()
    const r = await call('/health')
    expect(r.status).toBe(503)
    expect(r.headers.get('retry-after')).toBe('5')
    const body = await j(r)
    expect(body.bots.alphabot).toEqual({ awake: false, busy: false, running: true, waking: true, state: 'waking' })
    expect(body.bots.betabot.state).toBe('stopped')
    expect(body.features).toContain('early-transcribe')
    expect(body.talk_sdk).toBe(repoVersion(ROOT).version)
    // asleep is not waking: still a 200
    live.alphabot = { running: true, busy: false, awake: false, waking: false, state: 'asleep' }
    const asleep = await call('/health')
    expect(asleep.status).toBe(200)
    expect((await j(asleep)).bots.alphabot).toEqual({ awake: false, busy: false, running: true, waking: false, state: 'asleep' })
  })

  test('default live state: running from the session, busy from the pane', async () => {
    const ref = { name: 'alphabot', dir: '/x', session: 'alphabot' }
    const up = async () => true
    const awake = async () => 'awake' as const
    expect(await botLiveState(ref, { hasSession: up, capturePane: async () => '✻ Thinking… (esc to interrupt)', sleepState: awake }))
      .toEqual({ running: true, busy: true, awake: true, waking: false, state: 'awake' })
    expect(await botLiveState(ref, { hasSession: up, capturePane: async () => '> ', sleepState: awake }))
      .toEqual({ running: true, busy: false, awake: true, waking: false, state: 'awake' })
    expect(await botLiveState(ref, { hasSession: async () => false, capturePane: async () => 'esc to interrupt', sleepState: awake }))
      .toEqual({ running: false, busy: false, awake: false, waking: false, state: 'stopped' })
  })

  test('default live state reads the idle-stop record: asleep, sleeping, waking; never busy while not awake', async () => {
    const dir = join(home, 'checkouts', 'alphabot')
    const ref = { name: 'alphabot', dir, session: 'alphabot' }
    const deps = { hasSession: async () => true, capturePane: async () => 'esc to interrupt' }
    // No record at all = awake (the feature is optional).
    expect((await botLiveState(ref, deps)).state).toBe('awake')
    await mkdir(join(dir, '.watchdog'), { recursive: true })
    for (const [st, want] of [
      ['asleep', { running: true, busy: false, awake: false, waking: false, state: 'asleep' }],
      ['sleeping', { running: true, busy: false, awake: false, waking: false, state: 'sleeping' }],
      ['waking', { running: true, busy: false, awake: false, waking: true, state: 'waking' }],
      ['awake', { running: true, busy: true, awake: true, waking: false, state: 'awake' }],
    ] as const) {
      await writeFile(idleStateFile(dir), JSON.stringify({ state: st, since: new Date().toISOString() }))
      expect(await botLiveState(ref, deps)).toEqual(want)
    }
    // A record left behind by a bot that has since been stopped: the session wins.
    await writeFile(idleStateFile(dir), JSON.stringify({ state: 'asleep' }))
    expect((await botLiveState(ref, { ...deps, hasSession: async () => false })).state).toBe('stopped')
  })

  test('sleep-state parsing: missing, corrupt or unknown = awake', async () => {
    expect(parseSleepState(null)).toBe('awake')
    expect(parseSleepState('')).toBe('awake')
    expect(parseSleepState('{nope')).toBe('awake')
    expect(parseSleepState('{"state":"hibernating"}')).toBe('awake')
    expect(parseSleepState('[]')).toBe('awake')
    expect(parseSleepState('{"state":"waking"}')).toBe('waking')
    expect(await readSleepState(join(home, 'does-not-exist'))).toBe('awake')
    expect(idleStateFile('/b')).toBe('/b/.watchdog/idle-state.json')
  })
})

describe('POST /transcribe', () => {
  const audio = (ct: string, n = 2048) => ({ method: 'POST', headers: { 'content-type': ct }, body: new Uint8Array(n) })

  test('passes the audio through with the model choice, and no bot name or roster', async () => {
    const fv = fakeVoice()
    const { call } = api(fv.voice)
    const r = await call('/bots/alphabot/transcribe', audio('audio/webm;codecs=opus'))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ text: 'hello there', empty: false })
    expect(fv.calls.transcribe[0]).toMatchObject({ ct: 'audio/webm;codecs=opus', bytes: 2048 })
    // toEqual, so nothing else (a bot name, the roster) can ride along unnoticed.
    expect(fv.calls.transcribe[0]!.opts).toEqual({ vocab: 'caller', context: null, altModel: false })
  })

  test("SPEECH_MODEL in the bot's .env picks the model, per request, and nothing else does", async () => {
    const fv = fakeVoice()
    const { call } = api(fv.voice)
    const alt = async (bot: string) => {
      expect((await call(`/bots/${bot}/transcribe`, audio('audio/wav'))).status).toBe(200)
      return (fv.calls.transcribe.at(-1)!.opts as { altModel: boolean }).altModel
    }
    const envOf = (bot: string) => join(home, 'bots', `${bot}.env`)
    const base = await readFile(envOf('alphabot'), 'utf8')
    expect(await alt('alphabot')).toBe(false)
    await writeFile(envOf('alphabot'), `${base}SPEECH_MODEL=alt\n`)
    expect(await alt('alphabot')).toBe(true)
    await writeFile(envOf('alphabot'), `${base}SPEECH_MODEL=/models/any.bin\n`)
    expect(await alt('alphabot')).toBe(false)
    await writeFile(envOf('alphabot'), `${base}SPEECH_MODEL=default\n`)
    expect(await alt('alphabot')).toBe(false)
  })

  test("the bot's own voice is passed on (for what is loaded ahead of the answer); none, none", async () => {
    const page = join(home, 'checkouts', 'alphabot', 'memory', 'page.json')
    await mkdir(dirname(page), { recursive: true })
    await writeFile(page, JSON.stringify({ voice: { name: 'kokoro:am_adam' } }))
    const fv = fakeVoice()
    const { call } = api(fv.voice)
    await call('/bots/alphabot/transcribe', audio('audio/webm'))
    expect(fv.calls.transcribe[0]!.opts).toMatchObject({ voice: 'kokoro:am_adam' })
    await rm(page)
    await call('/bots/alphabot/transcribe', audio('audio/webm'))
    expect(fv.calls.transcribe[1]!.opts).not.toHaveProperty('voice')
  })
  test('?early=1 is passed on, with the caller going away; anything else is an ordinary clip', async () => {
    const fv = fakeVoice()
    const { call } = api(fv.voice)
    await call('/bots/alphabot/transcribe?early=1', audio('audio/webm'))
    expect(fv.calls.transcribe[0]!.opts).toMatchObject({ vocab: 'caller', early: true })
    expect((fv.calls.transcribe[0]!.opts as { signal: unknown }).signal).toBeInstanceOf(AbortSignal)
    await call('/bots/alphabot/transcribe?early=0', audio('audio/webm'))
    expect(fv.calls.transcribe[1]!.opts).toEqual({ vocab: 'caller', context: null, altModel: false })
  })

  test('X-Speech-Context: percent-encoded UTF-8 reaches the voice service; it is never logged or sent to the bot', async () => {
    const fv = fakeVoice()
    const { call, logs } = api(fv.voice)
    const send = (ctx: string) => {
      const a = audio('audio/wav')
      return call('/bots/alphabot/transcribe', { ...a, headers: { ...a.headers, 'x-speech-context': ctx } })
    }
    const text = 'Teapot. Hint: it has a spout (100%), café 🫖'
    expect((await send(encodeURIComponent(text))).status).toBe(200)
    expect(fv.calls.transcribe[0]!.opts).toEqual({ vocab: 'caller', context: text, altModel: false })
    expect(existsSync(join(home, 'channels'))).toBe(false)
    for (const bad of ['100% teapot', 'caf\u00e9', 'x'.repeat(MAX_CONTEXT_HEADER + 1), '%ff%fe']) {
      const r = await send(bad)
      expect(r.status).toBe(400)
      const body = await j(r)
      expect(body.code).toBe('bad_context')
      expect(body.error).not.toContain('teapot')
    }
    expect(fv.calls.transcribe).toHaveLength(1)
    expect(logs.join('\n')).not.toMatch(/teapot/i)
  })

  test('other content types → 415; too large → 413', async () => {
    const { call } = api()
    expect((await call('/bots/alphabot/transcribe', audio('audio/mpeg'))).status).toBe(415)
    expect((await call('/bots/alphabot/transcribe', audio(''))).status).toBe(415)
    const big = await call('/bots/alphabot/transcribe', {
      method: 'POST', headers: { 'content-type': 'audio/ogg', 'content-length': String(49 * 1024 * 1024) }, body: new Uint8Array(10),
    })
    expect(big.status).toBe(413)
    expect((await j(big)).code).toBe('too_large')
  })

  test('engine failures map to 502 / 504 / 503 / 429', async () => {
    for (const [status, want, code] of [[500, 502, 'voice_failed'], [504, 504, 'voice_timeout'], [503, 503, 'voice_unavailable'], [429, 429, 'voice_busy']] as const) {
      const { call } = api(fakeVoice({ transcribeErr: new VoiceError('x', status) }).voice)
      const r = await call('/bots/alphabot/transcribe', audio('audio/ogg'))
      expect(r.status).toBe(want)
      expect((await j(r)).code).toBe(code)
    }
  })
})

describe('POST /messages', () => {
  test('appends one "in" line on the app thread and returns its id', async () => {
    const { call } = api()
    const r = await call('/bots/alphabot/messages', postJson({ text: 'what is on today?' }))
    expect(r.status).toBe(200)
    const body = await r.json() as { id: string; busy: boolean }
    expect(body.busy).toBe(false)
    const thread = await readThread(home, 'alphabot', APP_THREAD)
    expect(thread).toHaveLength(1)
    expect(thread[0]).toMatchObject({ direction: 'in', text: 'what is on today?', id: body.id })
  })

  test('a busy bot still gets the message (queued), and says so', async () => {
    const { call } = api(undefined, {})
    const r = await call('/bots/gammabot/messages', postJson({ text: 'hi' }, { auth: otherToken }))
    expect(r.status).toBe(200)
    expect((await j(r)).busy).toBe(true)
  })

  test('a bot that is not running → 503 + Retry-After, nothing written; waking → 503 bot_waking', async () => {
    const { call } = api()
    const r = await call('/bots/betabot/messages', postJson({ text: 'hi' }))
    expect(r.status).toBe(503)
    expect(r.headers.get('retry-after')).toBe('30')
    expect((await j(r)).code).toBe('bot_not_running')
    expect(await readThread(home, 'betabot', APP_THREAD)).toEqual([])
    live.betabot = { running: true, busy: false, awake: false, waking: true, state: 'waking' }
    const w = await call('/bots/betabot/messages', postJson({ text: 'hi' }))
    expect(w.status).toBe(503)
    expect(w.headers.get('retry-after')).toBe('5')
    expect((await j(w)).code).toBe('bot_waking')
    expect(await readThread(home, 'betabot', APP_THREAD)).toEqual([])
  })

  test('an asleep (or falling-asleep) bot: accepted as 202 + waking, and the line IS written (it is the wake trigger)', async () => {
    const { call } = api()
    for (const state of ['asleep', 'sleeping'] as const) {
      live.alphabot = { running: true, busy: false, awake: false, waking: false, state }
      const r = await call('/bots/alphabot/messages', postJson({ text: `wake up (${state})` }))
      expect(r.status).toBe(202)
      const body = await j(r)
      expect(body).toMatchObject({ busy: false, waking: true })
      expect(typeof body.id).toBe('string')
    }
    const thread = await readThread(home, 'alphabot', APP_THREAD)
    expect(thread.map(m => m.text)).toEqual(['wake up (asleep)', 'wake up (sleeping)'])
  })

  test('validation: empty, too long (413), attachment marker, bad JSON', async () => {
    const { call } = api()
    expect((await call('/bots/alphabot/messages', postJson({ text: '   ' }))).status).toBe(400)
    expect((await call('/bots/alphabot/messages', postJson({}))).status).toBe(400)
    expect((await call('/bots/alphabot/messages', postJson({ text: 'x'.repeat(MAX_MESSAGE_CHARS) }))).status).toBe(200)
    const long = await call('/bots/alphabot/messages', postJson({ text: 'x'.repeat(MAX_MESSAGE_CHARS + 1) }))
    expect(long.status).toBe(413)
    const marker = await call('/bots/alphabot/messages', postJson({ text: 'look\n[attached image: /etc/hosts]' }))
    expect(marker.status).toBe(400)
    expect((await j(marker)).code).toBe('attachment_marker')
    expect((await call('/bots/alphabot/messages', { method: 'POST', body: '{nope' })).status).toBe(400)
    expect((await call('/bots/alphabot/messages', postJson({ text: 'a', idempotency_key: 42 }))).status).toBe(400)
  })

  test('idempotency: same key → same id, sent once; different text → 409; other app or bot → separate', async () => {
    const { call } = api()
    const send = (text: string, key = 'k-1', auth?: string) => call('/bots/alphabot/messages', postJson({ text, idempotency_key: key }, { auth }))
    const a = await (await send('hello')).json() as { id: string }
    const b = await (await send('hello')).json() as { id: string; duplicate?: boolean }
    expect(b.id).toBe(a.id)
    expect(b.duplicate).toBe(true)
    expect(await readThread(home, 'alphabot', APP_THREAD)).toHaveLength(1)
    const conflict = await send('different')
    expect(conflict.status).toBe(409)
    expect((await j(conflict)).code).toBe('idempotency_conflict')
    const c = await (await send('hello', 'k-2')).json() as { id: string }
    expect(c.id).not.toBe(a.id)
    expect(await readThread(home, 'alphabot', APP_THREAD)).toHaveLength(2)
  })

  test('idempotency: concurrent requests with one key send once', async () => {
    const { call } = api()
    const rs = await Promise.all(Array.from({ length: 5 }, () => call('/bots/alphabot/messages', postJson({ text: 'once', idempotency_key: 'same' }))))
    const ids = new Set(await Promise.all(rs.map(async r => ((await r.json()) as { id: string }).id)))
    expect(ids.size).toBe(1)
    expect(await readThread(home, 'alphabot', APP_THREAD)).toHaveLength(1)
  })
})

describe('IdempotencyCache', () => {
  test('expires after the TTL and evicts the oldest past the cap', async () => {
    let t = 0
    const c = new IdempotencyCache(1000, 3, () => t)
    c.set('a', 'h', Promise.resolve('1'))
    t = 500
    c.set('b', 'h', Promise.resolve('2'))
    expect(await c.get('a')?.id).toBe('1')
    t = 1200
    expect(c.get('a')).toBeUndefined()
    expect(await c.get('b')?.id).toBe('2')
    c.set('c', 'h', Promise.resolve('3'))
    c.set('d', 'h', Promise.resolve('4'))
    c.set('e', 'h', Promise.resolve('5'))
    expect(c.size).toBe(3)
    expect(c.get('b')).toBeUndefined()
  })

  test('a failed send releases its key', async () => {
    const c = new IdempotencyCache()
    const p = Promise.reject(new Error('disk full'))
    c.set('a', 'h', p)
    await p.catch(() => {})
    await Promise.resolve()
    expect(c.get('a')).toBeUndefined()
  })
})

describe('GET /messages', () => {
  test('no `after`: the last 30 lines, roles mapped, bot lines carry speech', async () => {
    for (let i = 0; i < 35; i++) await appendMessage(home, 'alphabot', APP_THREAD, i % 2 ? 'out' : 'in', `line ${i}`)
    await appendMessage(home, 'alphabot', 'main', 'in', 'a dashboard thread is not returned')
    const attach = join(home, 'channels', 'alphabot', 'web', 'attachments', 'app-ab12.png')
    await appendMessage(home, 'alphabot', APP_THREAD, 'out', `Here is **the** map: https://example.com/x\n[attached image: ${attach}]`)
    const { call } = api()
    const r = await call('/bots/alphabot/messages')
    const { lines } = await r.json() as { lines: Record<string, unknown>[] }
    expect(lines).toHaveLength(30)
    // 36 lines on the app thread (35 + the attachment line): the last 30 start at 'line 6'.
    expect(lines[0]).toMatchObject({ role: 'user', text: 'line 6' })
    expect(lines[0]!.speech).toBeUndefined()
    expect(lines[1]).toMatchObject({ role: 'bot', text: 'line 7', speech: 'line 7' })
    const last = lines.at(-1)!
    // No images in v1: the marker (an absolute host path) is not in `text`; the attachment is named instead.
    expect(last.text).toBe('Here is **the** map: https://example.com/x')
    expect(last.speech).toBe('Here is the map: a link')
    expect(last.attachments).toEqual([{ kind: 'image', name: 'app-ab12.png' }])
    expect(typeof last.ts).toBe('string')  })

  test('a marker outside the bot\'s own attachments dir is not an attachment: it stays in the text', async () => {
    await appendMessage(home, 'alphabot', APP_THREAD, 'out', 'see\n[attached file: /etc/hosts]')
    const { call } = api()
    const { lines } = await (await call('/bots/alphabot/messages')).json() as { lines: Record<string, unknown>[] }
    expect(lines[0]!.text).toBe('see\n[attached file: /etc/hosts]')
    expect(lines[0]!.attachments).toBeUndefined()
  })

  test('`after` with no wait: only the lines after it; unknown id → 404', async () => {
    const a = await appendMessage(home, 'alphabot', APP_THREAD, 'in', 'q1')
    await appendMessage(home, 'alphabot', APP_THREAD, 'out', 'a1')
    const { call } = api()
    const { lines } = await (await call(`/bots/alphabot/messages?after=${a.id}`)).json() as { lines: { text: string }[] }
    expect(lines.map(l => l.text)).toEqual(['a1'])
    const miss = await call('/bots/alphabot/messages?after=deadbeef')
    expect(miss.status).toBe(404)
    expect((await j(miss)).code).toBe('unknown_after')
    // ...and at once, not after the whole long-poll wait.
    const t0 = Date.now()
    expect((await call('/bots/alphabot/messages?after=deadbeef&waitMs=5000')).status).toBe(404)
    expect(Date.now() - t0).toBeLessThan(1000)
    expect((await call('/bots/alphabot/messages?waitMs=-1&after=x')).status).toBe(400)
  })

  test('long-poll: held until the bot answers, then returns at once', async () => {
    const { call } = api()
    const { id } = await (await call('/bots/alphabot/messages', postJson({ text: 'are you there?' }))).json() as { id: string }
    const t0 = Date.now()
    setTimeout(() => void appendMessage(home, 'alphabot', APP_THREAD, 'out', 'yes!'), 250)
    const r = await call(`/bots/alphabot/messages?after=${id}&waitMs=5000`)
    const took = Date.now() - t0
    const { lines } = await r.json() as { lines: { role: string; text: string }[] }
    expect(lines).toEqual([expect.objectContaining({ role: 'bot', text: 'yes!' })])
    expect(took).toBeGreaterThanOrEqual(200)
    expect(took).toBeLessThan(3000)
  })

  test('long-poll: a deadline is an empty answer, not an error; waitMs is capped', async () => {
    const { call } = api()
    const { id } = await (await call('/bots/alphabot/messages', postJson({ text: 'hello?' }))).json() as { id: string }
    const t0 = Date.now()
    const r = await call(`/bots/alphabot/messages?after=${id}&waitMs=300`)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ lines: [] })
    expect(Date.now() - t0).toBeGreaterThanOrEqual(280)
  })
})

describe('POST /speak', () => {
  test("returns audio/wav in the bot's configured voice", async () => {
    await writeFile(join(home, 'checkouts', 'alphabot', 'memory', 'page.json'), JSON.stringify({ voice: { name: 'kokoro:am_adam', pitch: 1.2, rate: 0.9 } }))
    const fv = fakeVoice()
    const { call } = api(fv.voice)
    const r = await call('/bots/alphabot/speak', postJson({ text: 'Good morning' }))
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('audio/wav')
    expect(r.headers.get('x-voice-engine')).toBe('kokoro')
    expect(new TextDecoder().decode((await r.arrayBuffer()).slice(0, 4))).toBe('RIFF')
    expect(fv.calls.render[0]).toEqual({ text: 'Good morning', opts: { voice: 'kokoro:am_adam', pitch: 1.2, rate: 0.9 } })
  })

  test('an explicit voice wins (without the bot pitch); no page.json = host default', async () => {
    await writeFile(join(home, 'checkouts', 'alphabot', 'memory', 'page.json'), JSON.stringify({ voice: { name: 'kokoro:am_adam', pitch: 1.2 } }))
    const fv = fakeVoice()
    const { call } = api(fv.voice)
    await call('/bots/alphabot/speak', postJson({ text: 'a', voice: 'en_US-lessac-medium' }))
    expect(fv.calls.render[0]!.opts).toEqual({ voice: 'en_US-lessac-medium' })
    await call('/bots/betabot/speak', postJson({ text: 'b' }))
    expect(fv.calls.render[1]!.opts).toEqual({ voice: null, pitch: undefined, rate: undefined })
  })

  test('?envelope=1 → JSON with base64 audio and a 20 ms envelope', async () => {
    const { call } = api()
    const r = await call('/bots/alphabot/speak?envelope=1', postJson({ text: 'hi' }))
    expect(r.status).toBe(200)
    const env = await r.json() as { audio_b64: string; sample_rate: number; duration_ms: number; envelope: number[]; window_ms: number }
    expect(env.sample_rate).toBe(24000)
    expect(env.duration_ms).toBe(400)
    expect(env.window_ms).toBe(20)
    expect(env.envelope).toHaveLength(20)
    expect(env.envelope.slice(0, 10).every(v => v === 0)).toBe(true)
    expect(Math.min(...env.envelope.slice(10))).toBeGreaterThan(0.95)
    expect(Buffer.from(env.audio_b64, 'base64').subarray(0, 4).toString()).toBe('RIFF')
  })

  test("engine 'piper' keeps the bot's own pitch and rate; anything else is ignored, as it always was", async () => {
    await writeFile(join(home, 'checkouts', 'alphabot', 'memory', 'page.json'), JSON.stringify({ voice: { name: 'kokoro:am_adam', pitch: 1.2, rate: 0.9 } }))
    const fv = fakeVoice()
    const { call } = api(fv.voice)
    const own = { voice: 'kokoro:am_adam', pitch: 1.2, rate: 0.9 }
    await call('/bots/alphabot/speak?envelope=1', postJson({ text: 'the rest', engine: 'piper' }))
    expect(fv.calls.render[0]).toEqual({ text: 'the rest', opts: { ...own, engine: 'piper' } })
    for (const engine of [undefined, null, 'kokoro', 7, '']) {
      expect((await call('/bots/alphabot/speak', postJson({ text: 'a', engine }))).status).toBe(200)
      expect(fv.calls.render.at(-1)!.opts).toEqual(own)
      expect('engine' in fv.calls.render.at(-1)!.opts).toBe(false)
    }
  })
  test('errors: too long → 413, unreadable WAV → 502, engine timeout → 504, unknown voice → 400', async () => {
    expect((await api().call('/bots/alphabot/speak', postJson({ text: 'x'.repeat(2001) }))).status).toBe(413)
    expect((await api().call('/bots/alphabot/speak', postJson({ text: '' }))).status).toBe(400)
    const junk = api(fakeVoice({ wav: new Uint8Array([1, 2, 3]) }).voice)
    const jr = await junk.call('/bots/alphabot/speak?envelope=1', postJson({ text: 'hi' }))
    expect(jr.status).toBe(502)
    expect((await j(jr)).code).toBe('voice_failed')
    const slow = api(fakeVoice({ renderErr: new VoiceError('piper timed out', 504) }).voice)
    expect((await slow.call('/bots/alphabot/speak', postJson({ text: 'hi' }))).status).toBe(504)
    const bad = api(fakeVoice({ renderErr: new VoiceError("unknown voice 'x'", 400) }).voice)
    expect((await bad.call('/bots/alphabot/speak', postJson({ text: 'hi', voice: 'x' }))).status).toBe(400)
  })
})

// ------------------------------------------------------------------ real sockets

needs('listen').describe('listeners (spare ports)', () => {
  test('the listener binds 127.0.0.1 only: a LAN address of this machine cannot connect', async () => {
    const l = startAppApiListener({ port: 0, seeyouraiHome: home, hasSession: async () => false, voice: fakeVoice().voice, log: () => {} })
    if (!l) throw new Error('listener did not start')
    try {
      const r = await fetch(`http://127.0.0.1:${l.port}/api/app/v1/health`, { headers: { authorization: `Bearer ${token}` } })
      expect(r.status).toBe(200)
      const lan = Object.values(networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address
      if (lan) {
        let connected = false
        try {
          await fetch(`http://${lan}:${l.port}/api/app/v1/health`, { signal: AbortSignal.timeout(2000) })
          connected = true
        } catch { /* refused: what we want */ }
        expect(connected).toBe(false)
      }
    } finally {
      l.stop()
    }
  })

  test('a taken port is logged and returns null, never throws', async () => {
    const first = startAppApiListener({ port: 0, seeyouraiHome: home, hasSession: async () => false, voice: fakeVoice().voice, log: () => {} })!
    const logs: string[] = []
    try {
      expect(startAppApiListener({ port: first.port, seeyouraiHome: home, hasSession: async () => false, voice: fakeVoice().voice, log: l => logs.push(l) })).toBeNull()
      expect(logs.join('\n')).toContain('app API is OFF')
    } finally {
      first.stop()
    }
  })

  test('the daemon: dashboard port 404s the app paths even from loopback; app port serves them', async () => {
    const s = await startDaemon({
      port: 0, hostname: '127.0.0.1', seeyouraiHome: home, hasSession: async () => false,
      version: 'test', tlsAutoRenew: false, voice: fakeVoice().voice, appApiPort: 0,
      peerAccess: { trustLoopback: true },
      loginOnly: { cidrs: [], invalid: [] },
    })
    try {
      const h = { authorization: `Bearer ${token}` }
      const dash = await fetch(`http://127.0.0.1:${s.port}/api/app/v1/health`, { headers: h })
      expect(dash.status).toBe(404)
      expect(s.appApiPort).toBeGreaterThan(0)
      const app = await fetch(`http://127.0.0.1:${s.appApiPort}/api/app/v1/health`, { headers: h })
      expect(app.status).toBe(200)
      // and the app port serves nothing else
      expect((await fetch(`http://127.0.0.1:${s.appApiPort}/api/fleet`, { headers: h })).status).toBe(404)
    } finally {
      s.stop()
    }
  })
})
