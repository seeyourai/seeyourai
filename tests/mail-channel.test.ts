// Integration: boot the real mail channel as a subprocess and prove the
// inbound MAIL path — it writes a presence heartbeat, drains a dropped record
// into seen/, and emits a visible mail envelope (subject header + enriched
// meta). Skipped when the channel's own deps aren't installed (needs @mcp sdk),
// so it never flakes in an environment where the plugin wasn't `bun install`ed.
import { test, expect, describe, afterEach } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, readdir, readFile, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startChannelServer, type ChannelServer } from './channel-server.ts'

let ch: ChannelServer | undefined
afterEach(async () => {
  await ch?.stop()
  ch = undefined
})

// A fresh mail root with chanself's inbox, and the channel booted as "chanself" and handshaken.
async function startChannel(extraEnv: Record<string, string> = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-chan-'))
  const mailRoot = join(home, 'mail')
  await mkdir(join(mailRoot, 'chanself', 'inbox'), { recursive: true })
  await mkdir(join(mailRoot, 'chanself', 'seen'), { recursive: true })
  ch = startChannelServer('channels/mail/server.ts', { BOT_NAME: 'chanself', BOT_MAIL_DIR: mailRoot, SEEYOURAI_HOME: home, ...extraEnv })
  await ch.handshake()
  return { ch, mailRoot }
}

// Drop a record into chanself's inbox (atomic write-then-rename), as a peer would.
async function dropRecord(mailRoot: string, fname: string, rec: unknown): Promise<void> {
  const dir = join(mailRoot, 'chanself', 'inbox')
  const tmp = join(dir, `.${fname}.tmp`)
  await writeFile(tmp, typeof rec === 'string' ? rec : JSON.stringify(rec))
  await rename(tmp, join(dir, fname))
}
const files = (mailRoot: string, sub: string) => readdir(join(mailRoot, 'chanself', sub))

describe('mail channel — inbound mail + presence (subprocess)', () => {
  test('writes presence, drains a dropped record, emits a mail envelope', async () => {
    const { ch, mailRoot } = await startChannel()
    // 1) presence heartbeat: written before it says it is up
    await ch.logged('mail: up as')
    expect(existsSync(join(mailRoot, 'chanself', 'presence.json'))).toBe(true)
    const presence = JSON.parse(await readFile(join(mailRoot, 'chanself', 'presence.json'), 'utf8'))
    expect(typeof presence.ts).toBe('string')

    // 2) drop a mail record into our inbox (atomic write-then-rename)
    // Inert fixture, fake sender/host — never a real bot/host name.
    await dropRecord(mailRoot, '1-abc12345.json', {
      from: 'fixture-peer@host-alpha', to: 'chanself', subject: 'TEST-FIXTURE subject',
      body: 'TEST-FIXTURE-DO-NOT-ACT', text: 'TEST-FIXTURE-DO-NOT-ACT',
      id: 'abc12345', ts: '2026-01-13T00:00:00Z', hops: 2, conversation_id: 'conv1',
    })

    // 3) the channel emitted a visible mail envelope on stdout (subject header + meta)
    await ch.until(() => ch.delivered().length, 'the mail envelope')
    expect(ch.stdout()).toContain('✉️')
    expect(ch.stdout()).toContain('TEST-FIXTURE subject') // subject in the rendered content
    expect(ch.stdout()).toContain('"subject":"TEST-FIXTURE subject"') // subject in the meta
    expect(ch.stdout()).toContain('fixture-peer@host-alpha') // qualified from

    // 4) claimed before it was sent: in seen/, keyed by record id (idempotency key)
    expect(await files(mailRoot, 'seen')).toContain('abc12345.json')
    expect((await files(mailRoot, 'inbox')).filter(f => f.endsWith('.json'))).toHaveLength(0)
  })

  test('loop prevention: a hop-over-ceiling message is NOT delivered, moved to seen, and alerted loudly', async () => {
    const { ch, mailRoot } = await startChannel({ BOT_MAIL_MAX_HOPS: '30' })
    // A runaway loop message: hops far over the ceiling.
    await dropRecord(mailRoot, '1-loop9999.json', {
      from: 'fixture-peer@host-alpha', to: 'chanself', subject: 'TEST-FIXTURE loop',
      body: 'TEST-FIXTURE-DO-NOT-ACT-LOOP', text: 'TEST-FIXTURE-DO-NOT-ACT-LOOP',
      id: 'loop9999', ts: '2026-01-13T00:00:00Z', hops: 999, conversation_id: 'runaway',
    })

    // Loudly alerted, after it was moved...
    await ch.logged('DEAD-LETTERED')
    expect(ch.stderr()).toContain('hop-limit')
    // ...to failed/ (the audit trail keeps it), not seen/...
    expect(await files(mailRoot, 'failed')).toContain('loop9999.json')
    expect(await files(mailRoot, 'seen')).not.toContain('loop9999.json')
    // ...and NEVER delivered to the agent.
    await ch.settled()
    expect(ch.stdout()).not.toContain('loop9999')
    expect(ch.stdout()).not.toContain('DO-NOT-ACT-LOOP')
  })

  test('idempotency: a duplicate record id is dead-lettered, not delivered twice', async () => {
    const { ch, mailRoot } = await startChannel()
    const rec = {
      from: 'fixture-peer', to: 'chanself', subject: 'TEST-FIXTURE', body: 'TEST-FIXTURE-DO-NOT-ACT-DUP',
      text: 'TEST-FIXTURE-DO-NOT-ACT-DUP', id: 'dup777', ts: '2026-01-13T00:00:00Z', hops: 1, conversation_id: 'c-dup',
    }
    await dropRecord(mailRoot, '1-dup777.json', rec)
    await ch.until(() => ch.delivered().length, 'the first copy')
    expect(await files(mailRoot, 'seen')).toContain('dup777.json')
    // A second delivery of the SAME id (different inbox filename) — a replay.
    await dropRecord(mailRoot, '2-dup777.json', rec)
    await ch.logged('duplicate id dup777')
    expect((await files(mailRoot, 'failed')).some(f => f.includes('dup777') && f.includes('dup'))).toBe(true)
    // Delivered exactly once: the id appears once in the channel notifications.
    await ch.settled()
    expect(ch.stdout().split('"id":"dup777"').length - 1).toBe(1)
  })

  test('dead-letter: a malformed inbox record is quarantined to failed/ and alerted', async () => {
    const { ch, mailRoot } = await startChannel()
    await dropRecord(mailRoot, '1-garbage.json', '{ this is not valid json ]:')
    await ch.logged('DEAD-LETTERED mail (malformed)')
    expect(await files(mailRoot, 'failed')).toContain('1-garbage.json')
    // Not delivered, not left in inbox.
    expect((await files(mailRoot, 'inbox')).filter(f => f.endsWith('.json'))).toHaveLength(0)
    await ch.settled()
    expect(ch.delivered()).toEqual([])
  })
})
