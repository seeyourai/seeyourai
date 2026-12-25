// Requests the daemon holds open must ask Bun for a longer idle limit (Bun cuts a quiet
// request at 10 s). The table is checked directly and through the real daemon; the real
// ~10 s cut itself is too slow for the suite and was shown by hand.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, type DaemonServer } from '../src/commands/daemon.ts'
import { BUN_MAX_IDLE_S, extendHold, HOLD_MARGIN_S, holdSeconds, JOB_STORE_HOLD_S, USAGE_HOLD_S } from '../src/lib/core/hold-timeout.ts'
import { mkdtemp } from './tmp'

const u = (p: string) => new URL(`http://localhost${p}`)

describe('holdSeconds', () => {
  test('a usage read may go through every transcript first; writes and other pages keep the default', () => {
    for (const p of ['/api/usage', '/api/usage/window?hours=24', '/api/board/usage?by=kind']) expect(holdSeconds('GET', u(p))).toBe(USAGE_HOLD_S)
    for (const p of ['/api/usage-other', '/api/plan-meter']) expect(holdSeconds('GET', u(p))).toBeNull()
    expect(holdSeconds('POST', u('/api/usage'))).toBeNull()
  })

  test('a chat wait is held for the wait plus a margin, never past the wait cap', () => {
    expect(holdSeconds('GET', u('/api/chat/helperbot/threads/main?after=m1&waitMs=25000'))).toBe(25 + HOLD_MARGIN_S)
    expect(holdSeconds('GET', u('/api/chat/helperbot/threads/main?after=m1&waitMs=999999'))).toBe(60 + HOLD_MARGIN_S)
    expect(holdSeconds('GET', u('/api/chat/helperbot@demo-host/threads/main?after=m1&waitMs=60000'))).toBe(60 + HOLD_MARGIN_S)
    expect(60 + HOLD_MARGIN_S).toBeLessThanOrEqual(BUN_MAX_IDLE_S)
  })

  test('a plain read, or a wait with nothing to wait for, keeps the default', () => {
    expect(holdSeconds('GET', u('/api/chat/helperbot/threads/main'))).toBeNull()
    expect(holdSeconds('GET', u('/api/chat/helperbot/threads/main?after=m1'))).toBeNull()
    expect(holdSeconds('GET', u('/api/chat/helperbot/threads/main?waitMs=5000'))).toBeNull()
    expect(holdSeconds('GET', u('/api/chat/helperbot/threads/main?after=m1&waitMs=0'))).toBeNull()
    expect(holdSeconds('GET', u('/api/schedules'))).toBeNull()
  })

  test('writes to a bot on another computer wait for that computer; local ones do not', () => {
    expect(holdSeconds('POST', u('/api/chat/helperbot@demo-host/threads/main/send'))).toBe(70)
    expect(holdSeconds('POST', u('/api/chat/helperbot%40demo-host/threads/main/attach'))).toBe(70)
    expect(holdSeconds('POST', u('/api/chat/helperbot/threads/main/send'))).toBeNull()
    // One model call (90 s) with another before it for the same agent.
    expect(holdSeconds('POST', u('/api/brain-changes/learn'))).toBeGreaterThanOrEqual(180)
    expect(holdSeconds('GET', u('/api/brain-changes/learn'))).toBeNull()
  })

  test('live worker inventory holds the POST open and cached reads use the default', () => {
    expect(holdSeconds('POST', u('/api/workers/demo-linux/info'))).toBe(25 + HOLD_MARGIN_S)
    expect(holdSeconds('GET', u('/api/workers/demo-linux/info?cached=1'))).toBeNull()
    expect(holdSeconds('GET', u('/api/workers/demo-linux/info'))).toBeNull()
  })

  test('a job\'s ask-back wait (POST .../tool) and an instance inbox wait outlast the 10 s cut (ECONNRESET on ask)', () => {
    // The tool call of `ask` waits up to 25 s for the answer with no byte moving; at Bun's default it was reset.
    expect(holdSeconds('POST', u('/api/worker/jobs/j-abc12345/tool'))).toBe(25 + HOLD_MARGIN_S)
    expect(holdSeconds('GET', u('/api/worker/jobs/j-abc12345/inbox?after=0&wait=25'))).toBe(25 + HOLD_MARGIN_S)
    // Without a wait they are still job-store calls: a minute, not the 10 s default (below).
    expect(holdSeconds('GET', u('/api/worker/jobs/j-abc12345/inbox?after=0'))).toBe(JOB_STORE_HOLD_S)
    expect(holdSeconds('POST', u('/api/worker/jobs/j-abc12345/events'))).toBe(JOB_STORE_HOLD_S)
  })

  test('a call answered in the job store\'s one-at-a-time chain gets a minute: on a busy computer it was cut at 10 s (job list ECONNRESET, a worker\'s report lost)', () => {
    expect(holdSeconds('GET', u('/api/jobs'))).toBe(JOB_STORE_HOLD_S)
    expect(holdSeconds('GET', u('/api/jobs?worker=demo-linux'))).toBe(JOB_STORE_HOLD_S)
    expect(holdSeconds('GET', u('/api/jobs/j-abc12345'))).toBe(JOB_STORE_HOLD_S)
    expect(holdSeconds('GET', u('/api/jobs/j-abc12345/events?after=0'))).toBe(JOB_STORE_HOLD_S)
    expect(holdSeconds('POST', u('/api/worker/jobs/j-abc12345/finish'))).toBe(JOB_STORE_HOLD_S)
    expect(holdSeconds('POST', u('/api/worker/jobs/j-abc12345/bundle'))).toBe(JOB_STORE_HOLD_S)
    // A wait keeps its own length; anything else keeps the default.
    expect(holdSeconds('GET', u('/api/jobs/j-abc12345/events?after=3&wait=25'))).toBe(25 + HOLD_MARGIN_S)
    expect(holdSeconds('GET', u('/api/jobsx'))).toBeNull()
    expect(holdSeconds('GET', u('/api/bots'))).toBeNull()
    expect(JOB_STORE_HOLD_S).toBeLessThanOrEqual(BUN_MAX_IDLE_S)
  })

  test('transcription and speech run longer than 10 s', () => {
    // A clip of 15 minutes takes whisper up to 220 s: the request is held to Bun's ceiling.
    expect(holdSeconds('POST', u('/api/voice/transcribe?bot=helperbot'))).toBe(255)
    expect(holdSeconds('POST', u('/api/voice/speak'))).toBe(130)
    expect(holdSeconds('GET', u('/api/voice'))).toBeNull()
  })

  test('extendHold hands Bun the per-request value and says what it set', () => {
    const calls: [string, number][] = []
    const server = { timeout: (r: Request, s: number) => calls.push([new URL(r.url).pathname, s]) }
    const url = u('/api/chat/helperbot/threads/main?after=m1&waitMs=10000')
    expect(extendHold(server, new Request(url.toString()), url)).toBe(25)
    expect(calls).toEqual([['/api/chat/helperbot/threads/main', 25]])
    const quiet = u('/api/schedules')
    expect(extendHold(server, new Request(quiet.toString()), quiet)).toBeNull()
    expect(calls).toHaveLength(1)
  })
})

needs('listen').describe('the daemon applies it', () => {
  let base: string
  let server: DaemonServer
  const held: [string, string, number][] = []
  beforeEach(async () => {
    held.length = 0
    base = await mkdtemp(join(tmpdir(), 'syai-hold-'))
    await mkdir(join(base, 'bots', 'helperbot'), { recursive: true })
    await writeFile(join(base, 'bots', 'helperbot', 'CLAUDE.md'), '# helperbot\n')
    server = await startDaemon({
      port: 0,
      hostname: '127.0.0.1',
      botsDir: join(base, 'bots'),
      seeyouraiHome: join(base, 'home'),
      hasSession: async () => false,
      version: 'test',
      appApiPort: null,
      idleTimeoutS: 1,
      onHold: (m, p, s) => held.push([m, p, s]),
    })
  })
  afterEach(async () => {
    server.stop()
    await rm(base, { recursive: true, force: true })
  })

  test('a chat wait that ends with nothing yet answers cleanly and was given the longer limit', async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/api/chat/helperbot/threads/main?after=nope&waitMs=300`)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { messages: unknown[] }).messages).toEqual([])
    expect(held).toEqual([['GET', '/api/chat/helperbot/threads/main', 15 + 1]])
  })

  test('an ordinary request is not extended', async () => {
    await fetch(`http://127.0.0.1:${server.port}/api/schedules`)
    expect(held).toEqual([])
  })
})
