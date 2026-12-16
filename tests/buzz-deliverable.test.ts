// Only the owner's own word reaches the agent: a message relayed for another agent is dropped even
// when it carries owner=true, and is never rendered as the owner's.
import { describe, expect, test } from 'bun:test'
import { cleanInbound, deliverable, envelope, fallbackMessage, type Inbound } from '../channels/buzz/buzz.ts'

const OWNER = 'a'.repeat(64)
const BOT2 = 'b'.repeat(64)
const base = { channel: 'chan-1', message_id: 'evt_1', from: 'someone', text: 'hi', ts: 't', community: 'wss://chat.example.com', pubkey: OWNER } as const
const msg = (over: object = {}) => ({ ...base, owner: true, ...over }) as Inbound

describe('deliverable', () => {
  test('the owner\'s own message is delivered', () => expect(deliverable(msg())).toBe(true))
  test('a message relayed for another agent is dropped, though owner=true', () => expect(deliverable(msg({ relayed_from: BOT2 }))).toBe(false))
  test('a community member is dropped', () => expect(deliverable(msg({ owner: false }))).toBe(false))
  test('an old-format message without owner is dropped', () => expect(deliverable(msg({ owner: undefined }))).toBe(false))
  test('an empty or blank relayed_from is not a relay', () => {
    for (const r of ['', '   ']) expect(deliverable(msg({ relayed_from: r }))).toBe(true)
  })
  test('a malformed relayed_from still counts as a relay: it fails closed', () => {
    for (const r of ['not-a-key', 'b'.repeat(63), 'B'.repeat(64), ` ${'b'.repeat(64)} `]) {
      expect(deliverable(msg({ relayed_from: r }))).toBe(false)
      const c = cleanInbound({ ...msg(), relayed_from: r })
      expect(c && deliverable(c)).toBe(false)
    }
  })
})

describe('a relayed message is never rendered as the owner\'s', () => {
  const rel = msg({ relayed_from: BOT2, name: 'Olly' })
  test('envelope says owner=false and carries no name', () => {
    const e = envelope(rel, 'n')
    expect(e.meta.owner).toBe('false')
    expect(e.meta.name).toBeUndefined()
    expect(e.content).not.toContain('Olly')
  })
  test('fallback line says member', () => expect(fallbackMessage(rel, 'n')).toContain(', member]'))
})
