// How fast a Live turn is answered (packages/talk-sdk call-speed.ts): the arithmetic, the marks a
// turn takes as it goes (turns.ts, live.ts, live-chat.ts, speaker.ts, sdk.ts), and how the host
// keeps them (src/lib/voice/call-speed-log.ts, /api/voice/speed). Injected clocks only: nothing sleeps.

import { describe, expect, test } from 'bun:test'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { felt, seconds, speedReport, summarize, turnSpeed, type KeptSpeed, type SpeedRecord, type TurnMarks, type TurnSpeed } from '../packages/talk-sdk/src/browser/call-speed.ts'
import type { ChatLine } from '../packages/talk-sdk/src/browser/conversation.ts'
import { END_PAUSE_MS } from '../packages/talk-sdk/src/browser/endpoint.ts'
import { LEVEL_EVERY_MS, type MeterFrame } from '../packages/talk-sdk/src/browser/level.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { createPageSDK } from '../packages/talk-sdk/src/browser/sdk.ts'
import { createSpeaker, type SpeechOutputs } from '../packages/talk-sdk/src/browser/speaker.ts'
import { createTurnDetector, type TurnEvent } from '../packages/talk-sdk/src/browser/turns.ts'
import { appendSpeed, cleanSpeed, readSpeeds, speedFile } from '../src/lib/voice/call-speed-log.ts'
import { voiceRoutes } from '../src/commands/voice-routes.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport, flush } from './talk-sdk-fakes.ts'
import { mkdtempSync } from './tmp'

const marks = (o: Partial<TurnMarks> = {}): TurnMarks => ({
  quietAt: 1000, endAt: 2400, heardAt: 2900, sentAt: 2900, replyAt: 4100, readyAt: 4500, playingAt: 4560, ...o,
})

describe('turnSpeed: where the time went', () => {
  test('every mark: each stage, the figure (end to playing) and the felt time (quiet to playing)', () => {
    expect(turnSpeed(marks())).toEqual({
      totalMs: 2160, heardMs: 3560,
      stages: { endpoint: 1400, transcribe: 500, queued: 0, reply: 1200, voice: 400, play: 60 },
    })
  })
  test('the stages after the end add up to the figure', () => {
    const s = turnSpeed(marks({ sentAt: 3300 }))
    const { transcribe, queued, reply, voice, play } = s.stages
    expect(transcribe! + queued! + reply! + voice! + play!).toBe(s.totalMs!)
    expect(queued).toBe(400)
  })
  test('a mark that never came leaves its stages, and the totals that need it, null', () => {
    // Let go (a hold): no quiet. Muted voice: no audio.
    expect(turnSpeed(marks({ quietAt: null, readyAt: null, playingAt: null }))).toEqual({
      totalMs: null, heardMs: null,
      stages: { endpoint: null, transcribe: 500, queued: 0, reply: 1200, voice: null, play: null },
    })
    // Talked over before any answer.
    expect(turnSpeed(marks({ replyAt: null, readyAt: null, playingAt: null })).stages.reply).toBeNull()
  })
  test('marks out of order are not a time', () => {
    expect(turnSpeed(marks({ heardAt: 2000 })).stages.transcribe).toBeNull()
    expect(turnSpeed(marks({ playingAt: Number.NaN })).totalMs).toBeNull()
  })
})

describe('felt: the figure a person is shown', () => {
  test('from when they went quiet, which includes waiting for them to finish', () => {
    const s = turnSpeed(marks())
    expect(felt(s)).toEqual({ ms: 3560, from: 'quiet' })
    expect(felt(s)!.ms).toBe(s.totalMs! + s.stages.endpoint!)
  })
  test('no quiet moment (a hold let go, a tap, a cap): from the end of the turn, and it says so', () => {
    expect(felt(turnSpeed(marks({ quietAt: null })))).toEqual({ ms: 2160, from: 'end' })
  })
  test('no audio: no figure', () => {
    expect(felt(turnSpeed(marks({ readyAt: null, playingAt: null })))).toBeNull()
  })
})

describe('summarize and seconds', () => {
  test('median and 90th percentile, nearest rank; what is missing is left out', () => {
    expect(summarize([])).toBeNull()
    expect(summarize([null, undefined, -5, Number.NaN])).toBeNull()
    expect(summarize([1200])).toEqual({ n: 1, medianMs: 1200, p90Ms: 1200 })
    expect(summarize([3000, 1000, null, 2000])).toEqual({ n: 3, medianMs: 2000, p90Ms: 3000 })
    const ten = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(x => x * 100)
    expect(summarize(ten)).toEqual({ n: 10, medianMs: 500, p90Ms: 900 })
    expect(summarize([...ten, 5000])).toEqual({ n: 11, medianMs: 600, p90Ms: 1000 })
  })
  test('one decimal under ten seconds, whole seconds after, a dash for nothing', () => {
    expect([seconds(0), seconds(440), seconds(1849), seconds(9960), seconds(12_400), seconds(null), seconds(-1)])
      .toEqual(['0.0 s', '0.4 s', '1.8 s', '10 s', '12 s', '–', '–'])
  })
})

describe('turns.ts: when the speech went quiet', () => {
  test('the first quiet reading of the pause that ended it; null after a cap, and once a new turn starts', () => {
    const d = createTurnDetector({ pauseMs: 900 })
    let t = 0
    const got: [TurnEvent, number][] = []
    const push = (db: number) => { t += LEVEL_EVERY_MS; const e = d.push(db, t); if (e) got.push([e, t]) }
    for (let i = 0; i < 40; i++) push(i % 4 < 2 ? -20 : -30)
    const lastSound = t
    expect(d.endedQuietAt).toBeNull()
    for (let i = 0; i * LEVEL_EVERY_MS < 1500; i++) push(-62)
    const end = got.find(([e]) => e === 'end')!
    expect(d.endedQuietAt).toBe(lastSound + LEVEL_EVERY_MS)
    expect(end[1] - d.endedQuietAt!).toBeGreaterThanOrEqual(900)
    for (let i = 0; i < 10; i++) push(i % 4 < 2 ? -20 : -30)
    expect(got.at(-1)![0]).toBe('start')
    expect(d.endedQuietAt).toBeNull()
    const capped = createTurnDetector({ pauseMs: 900, maxTurnMs: 1000 })
    let u = 0, cap: TurnEvent | null = null
    for (let i = 0; i < 80 && cap !== 'cap'; i++) { u += LEVEL_EVERY_MS; cap = capped.push(i % 4 < 2 ? -20 : -30, u) ?? cap }
    expect(cap).toBe('cap')
    expect(capped.endedQuietAt).toBeNull()
  })
})

describe('speaker.ts: ready and playing', () => {
  test('a player that says when it sounds: ready when the first piece is rendered, playing when it says so (once)', async () => {
    const clock = fakeClock()
    let sound: (() => void) | null = null
    const out: SpeechOutputs = {
      prime() {}, stop() {}, browser: async () => {},
      render: async text => { clock.advance(300); return { clip: text as unknown as Blob, engine: 'kokoro' } },
      play: (_clip, onPlaying) => { sound = () => onPlaying?.(); return Promise.resolve() },
    }
    const sp = createSpeaker(out, { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout })
    const at: Record<string, number> = {}
    const said = sp.say('One. Two.', 'piper', { voice: '', pitch: 1, rate: 1 }, undefined, undefined, {
      ready: () => { at.ready = clock.now() }, playing: () => { at.playing = (at.playing ?? 0) + clock.now() },
    })
    const t0 = clock.now()
    await flush(20)
    expect(at.ready).toBe(t0 + 300)
    expect(at.playing).toBeUndefined()
    clock.advance(80)
    sound!()
    expect(at.playing).toBe(t0 + 380)
    await said
    sound!() // the next piece's start is not counted again
    expect(at.playing).toBe(t0 + 380)
  })
  test('a player that cannot tell, and the browser voice: playing as it is started', async () => {
    const speech = fakeSpeech()
    const clock = fakeClock()
    const sp = createSpeaker(speech.out, { now: clock.now })
    const at: string[] = []
    await sp.say('Hello there.', 'piper', { voice: '', pitch: 1, rate: 1 }, undefined, undefined, { ready: () => at.push('ready'), playing: () => at.push('playing') })
    speech.breakHost()
    await sp.say('Hi again.', 'piper', { voice: '', pitch: 1, rate: 1 }, undefined, undefined, { ready: () => at.push('ready2'), playing: () => at.push('playing2') })
    expect(at).toEqual(['ready', 'playing', 'ready2', 'playing2'])
    expect(speech.said.map(s => s.via)).toEqual(['host', 'browser'])
  })
})

/** A page with live talk, a scripted microphone and a fake bot (as talk-sdk-live-chat.test.ts). */
function rig(o: { muted?: boolean } = {}) {
  const clock = fakeClock()
  const mic = fakeMic(clock, { asyncStop: true })
  const speech = fakeSpeech()
  speech.holdSpeech()
  const tr = fakeTransport()
  const saved: { bot: string; rec: SpeedRecord }[] = []
  tr.t.saveSpeed = async (bot, rec) => { saved.push({ bot, rec }) }
  let onDb: ((db: number, f?: MeterFrame) => void) | null = null
  const { sdk, host } = createPageSDK({
    profile: 'owner', bot: 'sparkbot', kv: memoryKV(), transport: tr.t, speech: speech.out, mic: true, secure: true,
    recorder: { ...mic.deps, meter: (_s: unknown, fn: (db: number, f?: MeterFrame) => void) => { onDb = fn; return () => { if (onDb === fn) onDb = null } } },
    now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  })
  host.setVoiceHost({ ok: true, kokoroOk: true, defaultVoice: 'kokoro:af_heart', voices: ['kokoro:af_heart'] })
  if (o.muted) void sdk.voice.set({ muted: true })
  const speeds: { replyId: string | null; speed: TurnSpeed }[] = []
  sdk.on('speed', e => speeds.push({ replyId: e.replyId, speed: e.speed }))
  const thread: ChatLine[] = []
  /** Readings at `db` for `ms`; returns the time of the last one. */
  const sound = async (db: number, ms: number) => { for (let t = 0; t < ms; t += LEVEL_EVERY_MS) { clock.advance(LEVEL_EVERY_MS); onDb?.(db); await flush(4) } return clock.now() }
  const SYL = [-3, 0, -1, -2, -6, -14, -13, -8]
  const talk = async (ms: number) => { let last = 0; for (let i = 0; i * LEVEL_EVERY_MS < ms; i++) last = await sound(-24 + SYL[i % 8]!, LEVEL_EVERY_MS); return last }
  return {
    clock, sdk, host, speech, saved, speeds, sound, talk,
    reply: async (id: string, text: string) => {
      thread.push({ id: `in-${tr.sends.length}`, direction: 'in', text: 'q', ts: '' }, { id, direction: 'out', text, ts: '' })
      host.setLines([...thread])
      await flush(30)
    },
  }
}

describe('a Live turn, timed as it goes', () => {
  test('said, answered, spoken: one figure from the end of the turn to its first audio, and kept on the host', async () => {
    const r = rig()
    await r.sdk.live.start()
    await r.sound(-62, 300)
    const lastSound = await r.talk(900)
    const endAt = await r.sound(-62, END_PAUSE_MS + 200) // the turn ends in here, and is sent at once
    expect(r.sdk.getState().live.phase).toBe('busy')
    await r.sound(-62, 700) // the bot thinks
    await r.reply('r1', 'A ball of ice.')
    expect(r.speeds).toHaveLength(1)
    const { replyId, speed } = r.speeds[0]!
    expect(replyId).toBe('r1')
    // The pause that ended it: from the first quiet reading to the reading that ended the turn.
    expect(speed.stages.endpoint).toBeGreaterThanOrEqual(END_PAUSE_MS)
    expect(speed.stages.endpoint).toBeLessThan(END_PAUSE_MS + 2 * LEVEL_EVERY_MS)
    // The fakes render and play at once; the rig's clock moves between its flushes, so the steps
    // before the send take a reading or so. The stages after the end add up to the figure.
    expect(speed.stages).toMatchObject({ voice: 0, play: 0 })
    const { transcribe, queued, reply, voice, play } = speed.stages
    expect(transcribe! + queued! + reply! + voice! + play!).toBe(speed.totalMs!)
    expect(transcribe! + queued!).toBeLessThan(3 * LEVEL_EVERY_MS)
    const ended = (lastSound + LEVEL_EVERY_MS) + speed.stages.endpoint!
    expect(speed.totalMs).toBe(r.clock.now() - ended)
    expect(speed.totalMs).toBeGreaterThanOrEqual(700 + (endAt - ended))
    expect(speed.heardMs).toBe(speed.totalMs! + speed.stages.endpoint!)
    expect(r.sdk.getState().speeds).toEqual({ r1: speed })
    await flush(10)
    expect(r.saved).toEqual([{ bot: 'sparkbot', rec: { ...speed, replyId: 'r1', surface: 'browser' } }])
    // The answer plays on, the turn is over: nothing is told twice.
    r.speech.finish()
    await flush(30)
    expect(r.speeds).toHaveLength(1)
    await r.sdk.live.stop()
  })

  test('nothing read aloud (the voice muted): told when the turn is over, with no figure', async () => {
    const r = rig({ muted: true })
    r.host.setSurface('app-call')
    await r.sdk.live.start()
    await r.sound(-62, 300)
    await r.talk(900)
    await r.sound(-62, END_PAUSE_MS + 200)
    await r.sound(-62, 400)
    await r.reply('r1', 'A ball of ice.')
    await flush(30)
    expect(r.speeds).toHaveLength(1)
    const { speed } = r.speeds[0]!
    expect([speed.totalMs, speed.heardMs, speed.stages.voice, speed.stages.play]).toEqual([null, null, null, null])
    expect(speed.stages.reply).toBeGreaterThanOrEqual(400)
    await flush(10)
    expect(r.saved[0]!.rec.surface).toBe('app-call')
    await r.sdk.live.stop()
  })

  test('nothing sent (no words in it): nothing is told', async () => {
    const r = rig()
    await r.sdk.live.start()
    await r.sound(-62, 300)
    await r.talk(200) // a short sound, then quiet: no turn worth sending
    await r.sound(-62, END_PAUSE_MS + 200)
    await r.sdk.live.stop()
    await flush(20)
    expect(r.speeds).toEqual([])
    expect(r.saved).toEqual([])
  })
})

describe('kept on the host: bounded, cleaned, reported', () => {
  const tmp = () => mkdtempSync(join(tmpdir(), 'sya-speed-'))
  const rec = (totalMs: number | null, replyId = 'r'): SpeedRecord => ({
    totalMs, heardMs: totalMs === null ? null : totalMs + 1000, replyId, surface: 'browser',
    stages: { endpoint: 1000, transcribe: 300, queued: 0, reply: 900, voice: 200, play: 20 },
  })

  test('what a page sends is cleaned: junk refused, numbers bounded, an odd id dropped', () => {
    expect(cleanSpeed(null)).toBeNull()
    expect(cleanSpeed({ hello: 1 })).toBeNull()
    expect(cleanSpeed({ totalMs: 'fast' })).toBeNull()
    expect(cleanSpeed({ totalMs: 1234.4, stages: { reply: 900, voice: -3, bogus: 7 }, replyId: '../x', surface: 'tv' })).toEqual({
      totalMs: 1234, heardMs: null, replyId: null, surface: 'browser',
      stages: { endpoint: null, transcribe: null, queued: null, reply: 900, voice: null, play: null },
    })
    expect(cleanSpeed({ totalMs: 99 * 60_000 })).toBeNull()
    expect(cleanSpeed(rec(1500, 'msg-1'))).toEqual(rec(1500, 'msg-1'))
  })

  test('the file is cut back to its newest lines once it is past its size, and a torn line is skipped', async () => {
    const home = tmp()
    try {
      const file = speedFile(home, 'sparkbot')
      for (let i = 0; i < 12; i++) await appendSpeed(file, rec(1000 + i, `r${i}`), { ts: `2026-12-01T00:00:${String(i).padStart(2, '0')}Z`, v: '2026.12.1' }, { maxBytes: 2000, keepLines: 4 })
      const lines = readFileSync(file, 'utf8').trim().split('\n')
      expect(lines.length).toBeLessThanOrEqual(8)
      expect(readFileSync(file).length).toBeLessThanOrEqual(2000 + 400)
      const kept = await readSpeeds(file)
      expect(kept.at(-1)!.replyId).toBe('r11')
      expect(kept.at(-1)!.v).toBe('2026.12.1')
      writeFileSync(file, readFileSync(file, 'utf8') + '{"torn":\n')
      expect((await readSpeeds(file)).length).toBe(kept.length)
      expect(await readSpeeds(join(home, 'nothing.jsonl'))).toEqual([])
    } finally { rmSync(home, { recursive: true, force: true }) }
  })

  test('a bot name that could leave the folder is refused', () => {
    expect(() => speedFile('/h', '../x')).toThrow()
    expect(() => speedFile('/h', 'a/b')).toThrow()
    expect(speedFile('/h', 'sparkbot@demo-host')).toBe(join('/h', 'call-speed', 'sparkbot@demo-host.jsonl'))
  })

  test('the report: the latest turns, the median and p90 of what was felt, and each version the same way', () => {
    // rec(): went quiet a second before the turn ended, so the figure is totalMs + 1000.
    const kept = (v: string, totalMs: number | null): KeptSpeed => ({ ts: '2026-12-01T00:00:00Z', v, ...rec(totalMs) })
    // A hold let go: no quiet moment, so it counts from the end of the turn.
    const held: KeptSpeed = { ...kept('2026.12.2', 1200), heardMs: null }
    const all = [kept('2026.12.1', 3000), kept('2026.12.1', 2000), kept('2026.12.1', null), kept('2026.12.2', 1000), kept('2026.12.2', 1500), held]
    expect(speedReport(all, { turns: 3 })).toEqual({
      turns: all.slice(-3),
      recent: { n: 3, medianMs: 2000, p90Ms: 2500 },
      versions: [{ v: '2026.12.1', n: 2, medianMs: 3000, p90Ms: 4000 }, { v: '2026.12.2', n: 3, medianMs: 2000, p90Ms: 2500 }],
    })
    expect(speedReport([]).recent).toBeNull()
  })

  test('/api/voice/speed: a turn posted is kept with the time and the host version, and read back', async () => {
    const home = tmp()
    try {
      const o = { seeyouraiHome: home, voice: {} as VoiceService, roster: async () => ['sparkbot'], version: '2026.12.9', now: () => new Date('2026-12-02T14:53:00Z') }
      const call = (method: string, bot: string, body?: unknown) => {
        const url = new URL(`http://x/api/voice/speed?bot=${encodeURIComponent(bot)}`)
        return voiceRoutes(new Request(url.href, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), url, {}, o)
      }
      expect((await call('POST', 'sparkbot', rec(1800, 'm1')))!.status).toBe(200)
      expect((await call('POST', 'sparkbot', { nothing: true }))!.status).toBe(400)
      expect((await call('POST', 'nobody', rec(1)))!.status).toBe(404)
      expect((await call('POST', '../etc', rec(1)))!.status).toBe(400)
      expect((await call('POST', 'sparkbot', 'x'.repeat(5000)))!.status).toBe(413)
      const got = await (await call('GET', 'sparkbot'))!.json() as { turns: KeptSpeed[]; recent: unknown }
      expect(got.turns).toEqual([{ ts: '2026-12-02T14:53:00.000Z', v: '2026.12.9', ...rec(1800, 'm1') }])
      expect(got.recent).toEqual({ n: 1, medianMs: 2800, p90Ms: 2800 })
    } finally { rmSync(home, { recursive: true, force: true }) }
  })
})
