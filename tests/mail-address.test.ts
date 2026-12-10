// Tests for the canonical mail address parser (src/lib/channels/mail-address.ts) —
// the single place `<bot>` vs `<bot>@<host>` is interpreted.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isMailboxName as channelIsMailboxName, parseAddr } from '../channels/mail/mail.ts'
import { deliverRecord } from '../src/commands/mail.ts'
import { parseBotAddress, isMailboxName } from '../src/lib/channels/mail-address.ts'
import { mkdtempSync } from './tmp'

describe('parseBotAddress', () => {
  test('the mark for a sender nobody could place is not an address', () => {
    for (const a of ['betabot@unverified', 'betabot@Unverified', 'betabot@unverified.', 'betabot@unverified.example.ts.net']) {
      expect(() => parseBotAddress(a)).toThrow('could not be verified')
      expect(() => parseAddr(a)).toThrow('could not be verified')
    }
    expect(parseBotAddress('betabot@unverified-box')).toEqual({ bot: 'betabot', host: 'unverified-box' })
  })
  test('bare name → local (host null) — the backward-compat path', () => {
    expect(parseBotAddress('fixture-bot')).toEqual({ bot: 'fixture-bot', host: null })
  })

  test('bot@host → split into first-class fields', () => {
    expect(parseBotAddress('fixture-bot@host-alpha')).toEqual({
      bot: 'fixture-bot',
      host: 'host-alpha',
    })
  })

  test('claude_dispatch is just another participant — no special treatment', () => {
    // Dispatch's mail identity must fall straight out of the abstraction: parsed
    // exactly like a bot, so the send path never special-cases it.
    expect(parseBotAddress('claude_dispatch')).toEqual({ bot: 'claude_dispatch', host: null })
    expect(parseBotAddress('claude_dispatch@studio')).toEqual({ bot: 'claude_dispatch', host: 'studio' })
    // Per-host instances are genuinely distinct addresses.
    expect(parseBotAddress('claude_dispatch@host-alpha').host).toBe('host-alpha')
  })

  test('host can be a tailnet IP', () => {
    expect(parseBotAddress('fixture-bot@100.64.0.9')).toEqual({ bot: 'fixture-bot', host: '100.64.0.9' })
  })

  test('trims surrounding whitespace on both parts', () => {
    expect(parseBotAddress('  bot @ host ')).toEqual({ bot: 'bot', host: 'host' })
  })

  test('empty address throws', () => {
    expect(() => parseBotAddress('   ')).toThrow(/empty/)
  })

  test('missing bot before @ throws (no silent half-address)', () => {
    expect(() => parseBotAddress('@host')).toThrow(/missing agent/)
  })

  test('missing host after @ throws', () => {
    expect(() => parseBotAddress('bot@')).toThrow(/missing host/)
  })

  test('a second @ is rejected rather than guessed', () => {
    expect(() => parseBotAddress('bot@host@extra')).toThrow(/more than one/)
  })
})

describe('a bot name is one path segment (it becomes a directory under the mail dir)', () => {
  const bad = ['../x', 'a/b', '/etc', '..', '.hidden', 'a\\b', '']
  test('isMailboxName, and the channel mirrors it', () => {
    for (const n of bad) expect([n, isMailboxName(n), channelIsMailboxName(n)]).toEqual([n, false, false])
    for (const n of ['a', 'fixture-bot', 'claude_dispatch', 'mail-postmaster', 'app-0a1b2c3d']) {
      expect([n, isMailboxName(n), channelIsMailboxName(n)]).toEqual([n, true, true])
    }
  })
  test('send_mail addresses refuse it, with or without a host', () => {
    for (const n of bad) {
      expect(() => parseAddr(n)).toThrow()
      expect(() => parseAddr(`${n}@host-alpha`)).toThrow()
    }
    expect(parseAddr('fixture-bot@host-alpha')).toEqual({ bot: 'fixture-bot', host: 'host-alpha' })
  })
  test('delivery refuses it too (records can arrive from another host)', async () => {
    const home = mkdtempSync(join(tmpdir(), 'mail-seg-'))
    try {
      mkdirSync(join(home, 'mail'))
      const rec = (over: object) => ({ from: 'a', to: 'b', text: 't', id: 'i1', ts: '', hops: 1, conversation_id: 'c', ...over })
      await expect(deliverRecord(home, rec({ to: '../escape' }))).rejects.toThrow(/plain name/)
      await expect(deliverRecord(home, rec({ id: '../../escape' }))).rejects.toThrow(/plain name/)
      expect(existsSync(join(home, 'escape'))).toBe(false)
      await deliverRecord(home, rec({}))
      expect(existsSync(join(home, 'mail', 'b', 'inbox'))).toBe(true)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})
