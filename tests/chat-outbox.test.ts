import { describe, expect, test } from 'bun:test'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { outboxKey, readOutbox, writeOutbox } from '../src/ui/chat-outbox.ts'
import {
  discard, markFailed, markRetry, resolvePending, startSend, startWaiting, waitingItems, type Pending,
} from '../src/ui/chat-status.ts'

const T0 = Date.parse('2026-12-02T14:53:00.000Z')

describe('chat outbox persistence', () => {
  test('persists waiting messages per bot and thread in FIFO order', () => {
    const kv = memoryKV()
    let helperVoice = startWaiting([], { cid: 'c1', text: 'First', at: T0, before: ['m0'], replyTo: 'm0' })
    helperVoice = startWaiting(helperVoice, { cid: 'c2', text: 'Second', at: T0 + 1000, before: ['m0'] })
    writeOutbox(kv, 'helperbot', 'voice', helperVoice)

    const gardenVoice = startWaiting([], { cid: 'g1', text: 'Water plants', at: T0 + 2000, before: [] })
    writeOutbox(kv, 'gardenbot', 'voice', gardenVoice)

    const helperTask = startWaiting([], { cid: 't1', text: 'Task note', at: T0 + 3000, before: [] })
    writeOutbox(kv, 'helperbot', 'task-1', helperTask)

    expect(readOutbox(kv, 'helperbot', 'voice').map(p => [p.cid, p.text, p.replyTo, p.state])).toEqual([
      ['c1', 'First', 'm0', 'waiting'],
      ['c2', 'Second', undefined, 'waiting'],
    ])
    expect(readOutbox(kv, 'gardenbot', 'voice').map(p => p.text)).toEqual(['Water plants'])
    expect(readOutbox(kv, 'helperbot', 'task-1').map(p => p.text)).toEqual(['Task note'])
  })

  test('ignores sending, failed, and un-uploaded file items; keeps text with uploaded attachment markers', () => {
    const kv = memoryKV()
    let list: Pending[] = startWaiting([], { cid: 'c1', text: 'Already uploaded [attached image: a.png]', at: T0, before: [] })
    list = startWaiting(list, { cid: 'c2', text: 'Pending upload', files: 1, at: T0 + 100, before: [] })
    list = startSend(list, { cid: 'c3', text: 'In flight', at: T0 + 200, before: [] })
    list = markFailed(startSend(list, { cid: 'c4', text: 'Rejected', at: T0 + 300, before: [] }), 'c4', 'Not sent: 400')
    writeOutbox(kv, 'helperbot', 'voice', list)

    const restored = readOutbox(kv, 'helperbot', 'voice')
    expect(restored.map(p => p.cid)).toEqual(['c1'])
    expect(restored[0]!.text).toBe('Already uploaded [attached image: a.png]')
  })

  test('clears storage when the last waiting item is discarded or resolved', () => {
    const kv = memoryKV()
    const list = startWaiting([], { cid: 'c1', text: 'Check list', at: T0, before: ['m0'] })
    writeOutbox(kv, 'helperbot', 'voice', list)
    expect(readOutbox(kv, 'helperbot', 'voice')).toHaveLength(1)

    const afterDiscard = discard(list, 'c1')
    writeOutbox(kv, 'helperbot', 'voice', afterDiscard)
    expect(kv.get(outboxKey('helperbot', 'voice'))).toBe('')
    expect(readOutbox(kv, 'helperbot', 'voice')).toEqual([])

    writeOutbox(kv, 'helperbot', 'voice', list)
    const afterResolve = resolvePending(readOutbox(kv, 'helperbot', 'voice'), [
      { id: 'm0', direction: 'out', text: 'Hi', ts: new Date(T0 - 1000).toISOString() },
      { id: 'm1', direction: 'in', text: 'Check list', ts: new Date(T0 + 500).toISOString() },
    ])
    writeOutbox(kv, 'helperbot', 'voice', afterResolve)
    expect(readOutbox(kv, 'helperbot', 'voice')).toEqual([])
  })

  test('handles malformed storage gracefully and supports retry ordering', () => {
    const kv = memoryKV({ [outboxKey('helperbot', 'voice')]: '{bad json' })
    expect(readOutbox(kv, 'helperbot', 'voice')).toEqual([])

    kv.set(outboxKey('helperbot', 'voice'), JSON.stringify([{ cid: '', text: 'bad' }, { cid: 'ok', text: 'valid', at: T0, before: [] }]))
    const restored = readOutbox(kv, 'helperbot', 'voice')
    expect(restored.map(p => p.cid)).toEqual(['ok'])

    const retrying = markRetry(restored, 'ok', T0 + 1000, ['m0'])
    expect(waitingItems(retrying)).toEqual([])
    expect(retrying[0]!.state).toBe('sending')
  })
})
