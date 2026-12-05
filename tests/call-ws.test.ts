// /ws/call/<bot> on an in-process daemon: a temp home, a fake voice, synthetic audio. "The
// bot" appends to the call thread the way the web channel's reply tool does.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, type DaemonOpts, type DaemonServer } from '../src/commands/daemon.ts'
import { callThreadId, matchCallWs } from '../src/commands/call-ws.ts'
import { threadPath } from '../src/commands/chat.ts'
import { CALL_STARTED, CALLER_HUNG_UP } from '../src/lib/call/session.ts'
import { wavFromPcm } from '../src/lib/call/pcm.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { chunks, room, speech } from './call-audio.ts'

let root: string
let home: string
let server: DaemonServer

const voice = {
  async transcribe() { return { text: 'turn the lights off', empty: false, ms: 5 } },
  async render() { return { wav: wavFromPcm(new Uint8Array(3200)), engine: 'kokoro' as const } },
} as unknown as VoiceService

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'syai-call-'))
  home = join(root, 'home')
  const brain = join(root, 'bots', 'helperbot')
  mkdirSync(join(brain, 'schedules'), { recursive: true })
  writeFileSync(join(brain, 'CLAUDE.md'), '# helperbot\n')
  server = await startDaemon({
    port: 0, hostname: '127.0.0.1', botsDir: join(root, 'bots'), seeyouraiHome: home, harnessDir: join(root, 'harness'),
    hasSession: async () => false, version: 'test', tlsAutoRenew: false, voice, appApiPort: null, peerAccess: {},
    ownerName: null, remotePeers: async () => [], loginOnly: { cidrs: [], invalid: [] },
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    calls: { pollMs: 50 },
  } as DaemonOpts)
})
afterEach(() => {
  server.stop()
  rmSync(root, { recursive: true, force: true })
})

/** A phone on the socket: every frame it got, and a wait for the next one that matches. */
function dial(bot = 'helperbot') {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws/call/${bot}`)
  ws.binaryType = 'arraybuffer'
  const got: (Record<string, unknown> | ArrayBuffer)[] = []
  const waiters: { ok: (f: Record<string, unknown> | ArrayBuffer) => boolean; resolve: (f: any) => void }[] = []
  let closed: () => void
  const whenClosed = new Promise<void>(r => { closed = r })
  ws.onmessage = e => {
    const f = typeof e.data === 'string' ? JSON.parse(e.data) : (e.data as ArrayBuffer)
    got.push(f)
    for (const w of [...waiters]) if (w.ok(f)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(f) }
  }
  ws.onclose = () => closed()
  const next = <T = Record<string, unknown>>(ok: (f: any) => boolean): Promise<T> => {
    const seen = got.find(ok)
    if (seen) { got.splice(got.indexOf(seen), 1); return Promise.resolve(seen as T) }
    return new Promise(resolve => waiters.push({ ok, resolve }))
  }
  const opened = new Promise<void>((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = () => reject(new Error('refused')) })
  return { ws, got, next, opened, whenClosed, type: (t: string) => next(f => !(f instanceof ArrayBuffer) && f.type === t) }
}

const lines = (thread: string) =>
  readFileSync(threadPath(home, 'helperbot', thread), 'utf8').trim().split('\n').map(l => JSON.parse(l))
/** Resolves once the thread has `n` lines (woken by the file changing, not by a timer). */
function untilLines(thread: string, n: number): Promise<void> {
  return new Promise(resolve => {
    const w = watch(threadPath(home, 'helperbot', thread), () => { if (lines(thread).length >= n) { w.close(); resolve() } })
    if (lines(thread).length >= n) { w.close(); resolve() }
  })
}
const reply = (thread: string, text: string, extra: object = {}) =>
  appendFileSync(threadPath(home, 'helperbot', thread), JSON.stringify({ direction: 'out', text, ts: new Date().toISOString(), id: Math.random().toString(16).slice(2, 10), ...extra }) + '\n')

describe('/ws/call/<bot>', () => {
  test('paths and thread ids', () => {
    expect(matchCallWs('/ws/call/helperbot')).toEqual({ bot: 'helperbot' })
    expect(matchCallWs('/ws/call/helperbot/x')).toBeNull()
    expect(matchCallWs('/ws/chat/helperbot/voice')).toBeNull()
    expect(callThreadId(new Date(2026, 11, 5, 1, 2, 3))).toMatch(/^call-20261205-010203-[0-9a-f]{4}$/)
  })

  test('an unknown bot is refused before the upgrade', async () => {
    const r = await fetch(`http://127.0.0.1:${server.port}/ws/call/nosuchbot`, { headers: { upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } })
    expect(r.status).toBe(404)
  })

  test('ring, pick up, a spoken turn, the bot hangs up', async () => {
    const phone = dial()
    await phone.opened
    const { thread } = await phone.type('call') as { thread: string }
    expect(thread).toMatch(/^call-/)
    const first = lines(thread)[0]
    expect(first).toMatchObject({ direction: 'in', text: CALL_STARTED, mode: 'call' })

    reply(thread, 'Hello, helperbot here.')
    await phone.type('answered')
    await phone.next(f => f instanceof ArrayBuffer) // the hello, as a WAV
    phone.ws.send(JSON.stringify({ type: 'playback', on: true }))
    phone.ws.send(JSON.stringify({ type: 'playback', on: false }))
    await phone.next(f => f.type === 'state' && f.state === 'listening')

    for (const c of chunks(new Uint8Array([...room(1000), ...speech(1200), ...room(1500)]))) phone.ws.send(c)
    expect(await phone.type('heard')).toEqual({ type: 'heard', text: 'turn the lights off' })
    await phone.next(f => f.type === 'state' && f.state === 'thinking')
    expect(lines(thread).at(-1)).toMatchObject({ direction: 'in', text: 'turn the lights off', mode: 'call' })

    reply(thread, 'Done. Goodbye!', { end_call: true })
    expect(await phone.type('end')).toEqual({ type: 'end', reason: 'bot' })
    await phone.whenClosed
  })

  test('closing the socket is hanging up', async () => {
    const phone = dial()
    await phone.opened
    const { thread } = await phone.type('call') as { thread: string }
    phone.ws.close()
    await phone.whenClosed
    await untilLines(thread, 2) // the note is written as the server sees the close
    expect(lines(thread).at(-1)).toMatchObject({ text: CALLER_HUNG_UP, mode: 'call' })
  })
})
