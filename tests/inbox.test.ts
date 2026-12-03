// Tests for the operator-inbox projection (src/commands/mail.ts
// operatorThreads / operatorConversation) — the read side of the dashboard's
// Mail view. Pure functions over a mail snapshot, so no I/O here.

import { describe, expect, test } from 'bun:test'
import { operatorConversation, operatorThreads, type MailMessage } from '../src/commands/mail.ts'

const ME = 'claude_dispatch'

function msg(o: Partial<MailMessage> & { from: string; to: string; ts: string; state: 'pending' | 'processed' }): MailMessage {
  return {
    from: o.from, to: o.to, ts: o.ts, state: o.state,
    text: o.text ?? 'hi', body: o.body, subject: o.subject ?? '',
    id: o.id ?? `${o.from}-${o.to}-${o.ts}`, hops: o.hops ?? 1,
    conversation_id: o.conversation_id ?? 'c1',
  }
}

describe('operatorThreads', () => {
  test('one row per peer, newest first, with unread = inbound still pending', () => {
    const messages: MailMessage[] = [
      msg({ from: ME, to: 'alpha', ts: '2026-01-14T10:00:00Z', state: 'processed' }), // I sent, alpha read
      msg({ from: 'alpha', to: ME, ts: '2026-01-14T10:05:00Z', state: 'pending' }), // alpha replied, I haven't read
      msg({ from: 'alpha', to: ME, ts: '2026-01-14T10:06:00Z', state: 'processed' }), // alpha, I read it
      msg({ from: ME, to: 'beta', ts: '2026-01-14T11:00:00Z', state: 'pending' }), // I sent beta, undelivered/unseen
      msg({ from: 'gamma', to: 'delta', ts: '2026-01-14T12:00:00Z', state: 'pending' }), // not my traffic
    ]
    const threads = operatorThreads(messages, ME)
    expect(threads.map(t => t.bot)).toEqual(['beta', 'alpha']) // beta 11:00 newer than alpha 10:06
    const alpha = threads.find(t => t.bot === 'alpha')!
    expect(alpha.total).toBe(3)
    expect(alpha.unread).toBe(1) // only the one inbound+pending
    const beta = threads.find(t => t.bot === 'beta')!
    expect(beta.unread).toBe(0) // outbound pending is not "unread" for me
    // traffic between two other bots never appears
    expect(threads.find(t => t.bot === 'gamma' || t.bot === 'delta')).toBeUndefined()
  })

  test('empty when the operator has no mail traffic', () => {
    expect(operatorThreads([msg({ from: 'a', to: 'b', ts: '2026-01-14T10:00:00Z', state: 'pending' })], ME)).toEqual([])
  })
})

describe('operatorConversation', () => {
  test('both directions with the one bot, oldest first, direction from the operator seat', () => {
    const messages: MailMessage[] = [
      msg({ from: 'alpha', to: ME, ts: '2026-01-14T10:05:00Z', state: 'processed', text: 'reply' }),
      msg({ from: ME, to: 'alpha', ts: '2026-01-14T10:00:00Z', state: 'processed', text: 'question' }),
      msg({ from: ME, to: 'beta', ts: '2026-01-14T10:01:00Z', state: 'pending', text: 'other bot' }),
    ]
    const conv = operatorConversation(messages, ME, 'alpha')
    expect(conv.map(m => m.text)).toEqual(['question', 'reply']) // sorted oldest→newest
    expect(conv.map(m => m.dir)).toEqual(['out', 'in'])
    expect(conv.every(m => m.from === 'alpha' || m.to === 'alpha')).toBe(true)
    expect(conv.find(m => m.text === 'other bot')).toBeUndefined() // beta excluded
  })

  test('prefers body over legacy text and carries state through unchanged', () => {
    const conv = operatorConversation(
      [msg({ from: ME, to: 'alpha', ts: '2026-01-14T10:00:00Z', state: 'pending', text: 'legacy', body: 'rich body' })],
      ME, 'alpha',
    )
    expect(conv[0]!.text).toBe('rich body')
    expect(conv[0]!.state).toBe('pending') // delivered-not-seen, unreinterpreted
  })

  test('threads cross-host records: bot@host and bare bot are the same conversation', () => {
    const messages: MailMessage[] = [
      // outbound to the qualified remote address (from the local outbox)
      msg({ from: ME, to: 'remote@linuxbox', ts: '2026-01-14T10:00:00Z', state: 'pending', text: 'hi remote' }),
      // reply comes back stamped with @host
      msg({ from: 'remote@linuxbox', to: ME, ts: '2026-01-14T10:05:00Z', state: 'pending', text: 'hi back' }),
      // and a later reply that arrived bare
      msg({ from: 'remote', to: ME, ts: '2026-01-14T10:06:00Z', state: 'processed', text: 'again' }),
    ]
    // All three belong to the ONE 'remote' conversation, in order, right directions.
    const conv = operatorConversation(messages, ME, 'remote')
    expect(conv.map(m => m.text)).toEqual(['hi remote', 'hi back', 'again'])
    expect(conv.map(m => m.dir)).toEqual(['out', 'in', 'in'])
    // querying by the qualified name resolves to the same thread
    expect(operatorConversation(messages, ME, 'remote@linuxbox').map(m => m.text))
      .toEqual(['hi remote', 'hi back', 'again'])
    // and the thread list collapses them under one bare peer, not three ghosts
    const threads = operatorThreads(messages, ME)
    expect(threads).toHaveLength(1)
    expect(threads[0]!.bot).toBe('remote')
    expect(threads[0]!.total).toBe(3)
    expect(threads[0]!.unread).toBe(1) // the one inbound still pending
  })
})
