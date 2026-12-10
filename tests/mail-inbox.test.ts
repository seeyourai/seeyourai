// Tests for the mailbox-participant path (src/commands/mail.ts readInbox /
// registerMailbox) — how a turn-based identity receives and acknowledges mail
// messages without a live session, and the invariant that a mailbox comes into
// existence ONLY through explicit registration (never a bare read/peek).
//
// Fixtures here are deliberately INERT: bodies say TEST-FIXTURE-DO-NOT-ACT and
// senders/participants are obviously-fake names — never a real bot/host — so a
// fixture can never read as a genuine instruction from a trusted peer even if it
// somehow escaped its sandbox. (It once did; see tests/preload.ts.)

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { rm, readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readInbox, registerMailbox, mailParticipantExists, messageBot, ingestRemoteRecord } from '../src/commands/mail.ts'
import { mkdtemp } from './tmp'

const INERT = 'TEST-FIXTURE-DO-NOT-ACT'
const MAILBOX = 'test-mailbox' // NOT a real participant name — never claude_dispatch

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-inbox-'))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

const botsDir = () => join(home, 'bots')

describe('mailbox registration', () => {
  test('a bare read of an unknown name creates NOTHING (no phantom mailbox)', async () => {
    const msgs = await readInbox(home, MAILBOX)
    expect(msgs).toEqual([])
    expect(existsSync(join(home, 'mail', MAILBOX))).toBe(false) // <- the invariant
    expect(mailParticipantExists(home, MAILBOX)).toBe(false)
  })

  test('registerMailbox is what makes a name exist (dirs + mailbox marker)', async () => {
    await registerMailbox(home, MAILBOX)
    expect(existsSync(join(home, 'mail', MAILBOX, 'inbox'))).toBe(true)
    expect(existsSync(join(home, 'mail', MAILBOX, 'seen'))).toBe(true)
    const meta = JSON.parse(await readFile(join(home, 'mail', MAILBOX, 'meta.json'), 'utf8'))
    expect(meta.kind).toBe('mailbox')
    expect(mailParticipantExists(home, MAILBOX)).toBe(true)
  })

  test('readInbox({register:true}) registers, then the ordinary send path delivers', async () => {
    // Before registration a known-gated send is refused (no inbox, not declared).
    await expect(messageBot(home, botsDir(), MAILBOX, INERT, { from: 'fixture-sender' })).rejects.toThrow(/unknown agent/)
    // Register, then the SAME send path delivers — no special-casing of the name.
    await readInbox(home, MAILBOX, { register: true })
    const { id } = await messageBot(home, botsDir(), MAILBOX, INERT, { from: 'fixture-sender' })
    const pending = await readInbox(home, MAILBOX)
    expect(pending.map(m => m.id)).toContain(id)
    expect(pending[0]!.text).toBe(INERT)
  })
})

describe('readInbox — drain / acknowledge', () => {
  test('--drain moves messages to seen; a second read is empty', async () => {
    await registerMailbox(home, MAILBOX)
    await messageBot(home, botsDir(), MAILBOX, `${INERT}-one`, { from: 'fixture-a' })
    await messageBot(home, botsDir(), MAILBOX, `${INERT}-two`, { from: 'fixture-b' })

    const drained = await readInbox(home, MAILBOX, { drain: true })
    expect(drained.length).toBe(2)
    expect(drained.map(m => m.text).sort()).toEqual([`${INERT}-one`, `${INERT}-two`])
    expect(drained.every(m => typeof m.file === 'string' && m.file.endsWith('.json'))).toBe(true)

    const after = await readInbox(home, MAILBOX)
    expect(after).toEqual([])
    const seen = await readdir(join(home, 'mail', MAILBOX, 'seen'))
    expect(seen.filter(f => f.endsWith('.json')).length).toBe(2)
  })
})

describe('readInbox — remote delivery', () => {
  test('a registered mailbox accepts a cross-host record; a bare name lands in a bare inbox', async () => {
    await registerMailbox(home, MAILBOX)
    const stored = await ingestRemoteRecord(
      home,
      { from: 'fixture-peer@host-beta', to: MAILBOX, text: INERT, hops: 1 },
      { botsDir: botsDir() },
    )
    expect(stored.to).toBe(MAILBOX)
    expect(stored.hops).toBe(1) // depth preserved; the network crossing is trace, not depth
    expect(stored.received?.some(h => h.by.startsWith('daemon'))).toBe(true) // crossing recorded in the trace

    // No ghost `<name>@host` dir — delivery keys off the bare name.
    const mailDirs = await readdir(join(home, 'mail'))
    expect(mailDirs).toContain(MAILBOX)
    expect(mailDirs.some(d => d.includes('@'))).toBe(false)

    const pending = await readInbox(home, MAILBOX)
    expect(pending[0]!.from).toBe('fixture-peer@host-beta') // reply address preserved
  })
})
