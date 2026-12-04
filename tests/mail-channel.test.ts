// Integration: boot the real mail channel as a subprocess and prove the
// inbound MAIL path — it writes a presence heartbeat, drains a dropped record
// into seen/, and emits a visible mail envelope (subject header + enriched
// meta). Skipped when the channel's own deps aren't installed (needs @mcp sdk),
// so it never flakes in an environment where the plugin wasn't `bun install`ed.
import { test, expect, describe } from 'bun:test'
import { handshake } from './mcp-handshake.ts'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, readdir, readFile, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const CHANNEL = resolve(import.meta.dir, '..', 'channels', 'mail', 'server.ts')

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
async function waitFor(pred: () => Promise<boolean>, timeoutMs = 6000, stepMs = 150): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (await pred()) return true
    } catch {
      // dir/file not there yet (e.g. failed/ before first dead-letter) — keep polling
    }
    await sleep(stepMs)
  }
  return false
}

// Boot the channel as "chanself" with stdin held open; pump stdout/stderr into
// buffers. Returns getters + a stop() that guarantees teardown.
function startChannel(mailRoot: string, home: string, extraEnv: Record<string, string> = {}) {
  const proc = Bun.spawn(['bun', CHANNEL], {
    env: { ...process.env, BOT_NAME: 'chanself', BOT_MAIL_DIR: mailRoot, SEEYOURAI_HOME: home, BOT_MAIL_SWEEP_MS: '1000', CHANNEL_READY_SETTLE_MS: '1', ...extraEnv },
    stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
  })
  handshake(proc)
  const dec = new TextDecoder()
  let out = '', err = ''
  const rOut = (proc.stdout as ReadableStream<Uint8Array>).getReader()
  const rErr = (proc.stderr as ReadableStream<Uint8Array>).getReader()
  // Structural type: node:stream/web's reader and the global one disagree on
  // extras like readMany, and only read() is used.
  const pump = async (r: { read(): Promise<{ done: boolean; value?: Uint8Array }> }, sink: (s: string) => void) => {
    try { for (;;) { const { done, value } = await r.read(); if (done) break; if (value) sink(dec.decode(value, { stream: true })) } } catch {}
  }
  const pumping = Promise.all([pump(rOut, s => (out += s)), pump(rErr, s => (err += s))])
  return {
    getOut: () => out,
    getErr: () => err,
    stop: async () => {
      await rOut.cancel().catch(() => {})
      await rErr.cancel().catch(() => {})
      proc.kill('SIGKILL')
      await proc.exited
      await pumping
    },
  }
}

// Drop a record into chanself's inbox (atomic write-then-rename), as a peer would.
async function dropRecord(mailRoot: string, fname: string, rec: unknown): Promise<void> {
  const dir = join(mailRoot, 'chanself', 'inbox')
  const tmp = join(dir, `.${fname}.tmp`)
  await writeFile(tmp, typeof rec === 'string' ? rec : JSON.stringify(rec))
  await rename(tmp, join(dir, fname))
}

describe('mail channel — inbound mail + presence (subprocess)', () => {
  test('writes presence, drains a dropped record, emits a mail envelope', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-chan-'))
    const mailRoot = join(home, 'mail')
    await mkdir(join(mailRoot, 'chanself', 'inbox'), { recursive: true })
    await mkdir(join(mailRoot, 'chanself', 'seen'), { recursive: true })

    const proc = Bun.spawn(['bun', CHANNEL], {
      env: { ...process.env, BOT_NAME: 'chanself', BOT_MAIL_DIR: mailRoot, SEEYOURAI_HOME: home, CHANNEL_READY_SETTLE_MS: '1' },
      stdin: 'pipe', // held open so the stdio transport stays up
      stdout: 'pipe',
      stderr: 'pipe',
    })
    handshake(proc)
    // Pump stdout into a buffer concurrently — the process stays alive (stdin
    // open), so we can't await EOF; we read chunks as they arrive.
    const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader()
    const decoder = new TextDecoder()
    let out = ''
    const pumping = (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) out += decoder.decode(value, { stream: true })
        }
      } catch {
        /* cancelled on teardown */
      }
    })()
    try {
      // 1) presence heartbeat appears
      expect(await waitFor(async () => existsSync(join(mailRoot, 'chanself', 'presence.json')))).toBe(true)
      const presence = JSON.parse(await readFile(join(mailRoot, 'chanself', 'presence.json'), 'utf8'))
      expect(typeof presence.ts).toBe('string')

      // 2) drop a mail record into our inbox (atomic write-then-rename)
      // Inert fixture, fake sender/host — never a real bot/host name.
      const rec = {
        from: 'fixture-peer@host-alpha', to: 'chanself', subject: 'TEST-FIXTURE subject',
        body: 'TEST-FIXTURE-DO-NOT-ACT', text: 'TEST-FIXTURE-DO-NOT-ACT',
        id: 'abc12345', ts: '2026-01-13T00:00:00Z', hops: 2, conversation_id: 'conv1',
      }
      const tmp = join(mailRoot, 'chanself', 'inbox', '.drop.tmp')
      await writeFile(tmp, JSON.stringify(rec))
      await rename(tmp, join(mailRoot, 'chanself', 'inbox', `1-abc12345.json`))

      // 3) it gets drained to seen/, keyed by record id (idempotency key)
      expect(await waitFor(async () => (await readdir(join(mailRoot, 'chanself', 'seen'))).includes('abc12345.json'))).toBe(true)
      expect((await readdir(join(mailRoot, 'chanself', 'inbox'))).filter(f => f.endsWith('.json'))).toHaveLength(0)

      // 4) the channel emitted a visible mail envelope on stdout (subject header + meta)
      expect(await waitFor(async () => out.includes('notifications/claude/channel'))).toBe(true)
      expect(out).toContain('✉️')
      expect(out).toContain('TEST-FIXTURE subject') // subject in the rendered content
      expect(out).toContain('"subject":"TEST-FIXTURE subject"') // subject in the meta
      expect(out).toContain('fixture-peer@host-alpha') // qualified from
    } finally {
      await reader.cancel().catch(() => {})
      proc.kill('SIGKILL')
      await proc.exited
      await pumping
    }
  }, 20_000)

  test('loop prevention: a hop-over-ceiling message is NOT delivered, moved to seen, and alerted loudly', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-chan-'))
    const mailRoot = join(home, 'mail')
    await mkdir(join(mailRoot, 'chanself', 'inbox'), { recursive: true })
    await mkdir(join(mailRoot, 'chanself', 'seen'), { recursive: true })

    const proc = Bun.spawn(['bun', CHANNEL], {
      env: { ...process.env, BOT_NAME: 'chanself', BOT_MAIL_DIR: mailRoot, SEEYOURAI_HOME: home, BOT_MAIL_MAX_HOPS: '30' },
      stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
    })
    handshake(proc)
    const rOut = (proc.stdout as ReadableStream<Uint8Array>).getReader()
    const rErr = (proc.stderr as ReadableStream<Uint8Array>).getReader()
    const dec = new TextDecoder()
    let out = '', err = ''
    // Structural type: node:stream/web's reader and the global one disagree on
  // extras like readMany, and only read() is used.
  const pump = async (r: { read(): Promise<{ done: boolean; value?: Uint8Array }> }, sink: (s: string) => void) => {
      try { for (;;) { const { done, value } = await r.read(); if (done) break; if (value) sink(dec.decode(value, { stream: true })) } } catch {}
    }
    const pumping = Promise.all([pump(rOut, s => (out += s)), pump(rErr, s => (err += s))])
    try {
      // A runaway loop message: hops far over the ceiling.
      const rec = {
        from: 'fixture-peer@host-alpha', to: 'chanself', subject: 'TEST-FIXTURE loop',
        body: 'TEST-FIXTURE-DO-NOT-ACT-LOOP', text: 'TEST-FIXTURE-DO-NOT-ACT-LOOP',
        id: 'loop9999', ts: '2026-01-13T00:00:00Z', hops: 999, conversation_id: 'runaway',
      }
      const tmp = join(mailRoot, 'chanself', 'inbox', '.loop.tmp')
      await writeFile(tmp, JSON.stringify(rec))
      await rename(tmp, join(mailRoot, 'chanself', 'inbox', '1-loop9999.json'))

      // It's DEAD-LETTERED to failed/ (the audit trail keeps it), not seen/...
      expect(await waitFor(async () => (await readdir(join(mailRoot, 'chanself', 'failed'))).includes('loop9999.json'))).toBe(true)
      expect((await readdir(join(mailRoot, 'chanself', 'seen'))).includes('loop9999.json')).toBe(false)
      // ...loudly alerted...
      expect(await waitFor(async () => err.includes('DEAD-LETTERED'))).toBe(true)
      expect(err).toContain('hop-limit')
      // ...and NEVER delivered to the agent.
      expect(out).not.toContain('loop9999')
      expect(out).not.toContain('DO-NOT-ACT-LOOP')
    } finally {
      await rOut.cancel().catch(() => {})
      await rErr.cancel().catch(() => {})
      proc.kill('SIGKILL')
      await proc.exited
      await pumping
    }
  }, 20_000)

  test('idempotency: a duplicate record id is dead-lettered, not delivered twice', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-chan-'))
    const mailRoot = join(home, 'mail')
    await mkdir(join(mailRoot, 'chanself', 'inbox'), { recursive: true })
    await mkdir(join(mailRoot, 'chanself', 'seen'), { recursive: true })
    const ch = startChannel(mailRoot, home)
    try {
      const rec = {
        from: 'fixture-peer', to: 'chanself', subject: 'TEST-FIXTURE', body: 'TEST-FIXTURE-DO-NOT-ACT-DUP',
        text: 'TEST-FIXTURE-DO-NOT-ACT-DUP', id: 'dup777', ts: '2026-01-13T00:00:00Z', hops: 1, conversation_id: 'c-dup',
      }
      await dropRecord(mailRoot, '1-dup777.json', rec)
      expect(await waitFor(async () => (await readdir(join(mailRoot, 'chanself', 'seen'))).includes('dup777.json'))).toBe(true)
      // A second delivery of the SAME id (different inbox filename) — a replay.
      await dropRecord(mailRoot, '2-dup777.json', rec)
      expect(await waitFor(async () => (await readdir(join(mailRoot, 'chanself', 'failed'))).some(f => f.includes('dup777') && f.includes('dup')))).toBe(true)
      // Delivered exactly once: the id appears once in the channel notifications.
      const occurrences = ch.getOut().split('"id":"dup777"').length - 1
      expect(occurrences).toBe(1)
    } finally {
      await ch.stop()
    }
  }, 20_000)

  test('dead-letter: a malformed inbox record is quarantined to failed/ and alerted', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-chan-'))
    const mailRoot = join(home, 'mail')
    await mkdir(join(mailRoot, 'chanself', 'inbox'), { recursive: true })
    await mkdir(join(mailRoot, 'chanself', 'seen'), { recursive: true })
    const ch = startChannel(mailRoot, home)
    try {
      await dropRecord(mailRoot, '1-garbage.json', '{ this is not valid json ]:')
      expect(await waitFor(async () => (await readdir(join(mailRoot, 'chanself', 'failed'))).includes('1-garbage.json'))).toBe(true)
      expect(await waitFor(async () => ch.getErr().includes('DEAD-LETTERED') && ch.getErr().includes('malformed'))).toBe(true)
      // Not delivered, not left in inbox.
      expect((await readdir(join(mailRoot, 'chanself', 'inbox'))).filter(f => f.endsWith('.json'))).toHaveLength(0)
    } finally {
      await ch.stop()
    }
  }, 20_000)
})
