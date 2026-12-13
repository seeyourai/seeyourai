// The chat's work-in-progress rules (ui/chat-status.ts): your message's state (sending, sent, failed), its
// line matched once it arrives, and when the working row shows. Time is passed in; nothing sleeps.

import { describe, expect, test } from 'bun:test'
import {
  GRACE_MS, MAX_MS, NO_WORK_SEEN, awaiting, awaitingKey, discard, isOfflineError, markFailed, markRetry, markSent, markWaiting,
  pendingLine, resolvePending, seeWork, showsWorking, startSend, startWaiting, stateWord, timersWanted, failureText, waitingItems, retryDelay, shouldRetryWaiting,
  type Pending, type Seen,
} from '../src/ui/chat-status.ts'

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0)
const iso = (ms: number) => new Date(ms).toISOString()
const line = (id: string, direction: 'in' | 'out', text: string, at = T0): Seen => ({ id, direction, text, ts: iso(at) })
const one = (extra: Partial<{ text: string; files: number; before: string[]; at: number }> = {}): Pending[] =>
  startSend([], { cid: 'p1', text: extra.text ?? 'hello', files: extra.files, at: extra.at ?? T0, before: extra.before ?? [] })

describe('your message', () => {
  test('starts as sending, then sent with the server id, or failed with the text kept', () => {
    const a = one()
    expect(a[0]).toMatchObject({ state: 'sending', text: 'hello' })
    expect(stateWord(a[0]!)).toBe('Sending…')
    const s = markSent(a, 'p1', 'm9')
    expect(s[0]).toMatchObject({ state: 'sent', serverId: 'm9' })
    expect(stateWord(s[0]!)).toBe('')
    const f = markFailed(a, 'p1', 'offline')
    expect(f[0]).toMatchObject({ state: 'failed', text: 'hello', error: 'offline' })
    expect(stateWord(f[0]!)).toBe('Not sent')
  })

  test('retry sends again from now and forgets the old error; discard removes it', () => {
    const f = markFailed(one(), 'p1', 'offline')
    const r = markRetry(f, 'p1', T0 + 5000, ['m1'])
    expect(r[0]).toMatchObject({ state: 'sending', at: T0 + 5000, before: ['m1'], error: undefined })
    expect(discard(r, 'p1')).toEqual([])
  })

  test('its line is matched by the server id, once', () => {
    const sent = markSent(one(), 'p1', 'm2')
    expect(resolvePending(sent, [line('m1', 'out', 'hi')])).toHaveLength(1)
    expect(resolvePending(sent, [line('m1', 'out', 'hi'), line('m2', 'in', 'hello')])).toEqual([])
  })

  test('a line that beats the send answer is matched by text, so it is not drawn twice', () => {
    const a = one({ before: ['m1'] })
    expect(resolvePending(a, [line('m1', 'in', 'hello'), line('m2', 'in', 'hello')])).toEqual([])
  })

  test('an older line with the same text is not its line', () => {
    const a = one({ before: ['m1'] })
    expect(resolvePending(a, [line('m1', 'in', 'hello')])).toHaveLength(1)
  })

  test('the bot saying the same words is not its line', () => {
    expect(resolvePending(one(), [line('m2', 'out', 'hello')])).toHaveLength(1)
  })

  test('two identical messages are two lines, one each', () => {
    let a = startSend([], { cid: 'p1', text: 'ok', at: T0, before: [] })
    a = startSend(a, { cid: 'p2', text: 'ok', at: T0 + 1, before: [] })
    const left = resolvePending(a, [line('m1', 'in', 'ok')])
    expect(left.map(p => p.cid)).toEqual(['p2'])
    expect(resolvePending(left, [line('m1', 'in', 'ok'), line('m2', 'in', 'ok')])).toEqual([])
  })

  test('a failed message whose line turns up anyway is dropped (it went)', () => {
    const f = markFailed(one(), 'p1', 'timeout')
    expect(resolvePending(f, [line('m2', 'in', 'hello')])).toEqual([])
  })

  test('files are matched by an attachment line', () => {
    const a = one({ text: 'look', files: 2 })
    expect(resolvePending(a, [line('m2', 'in', '[attached image: /x/a.jpg]\nlook')])).toEqual([])
    expect(resolvePending(a, [line('m2', 'in', 'look')])).toHaveLength(1)
  })

  test('nothing changes: the same list comes back', () => {
    const a = one()
    expect(resolvePending(a, [])).toBe(a)
  })

  test('as a line: yours, text kept, stays after the newest line even when the clocks differ', () => {
    const p = one({ at: T0 })[0]!
    expect(pendingLine(p, undefined)).toMatchObject({ id: 'p1', direction: 'in', text: 'hello', ts: iso(T0) })
    expect(pendingLine(p, iso(T0 + 3000)).ts).toBe(iso(T0 + 3001))
    expect(pendingLine(one({ text: '', files: 1 })[0]!, undefined).text).toBe('1 file')
    expect(pendingLine(one({ text: 'look', files: 3 })[0]!, undefined).text).toBe('look\n(3 files)')
  })
})

describe('what the bot is on', () => {
  test('your newest line, when the bot has not answered', () => {
    expect(awaiting([line('m1', 'in', 'a', T0)], [])).toEqual({ key: 'm1', at: T0 })
    expect(awaiting([line('m1', 'in', 'a'), line('m2', 'out', 'b')], [])).toBeNull()
    expect(awaiting([], [])).toBeNull()
  })
  test('a message being sent counts, a failed one does not', () => {
    expect(awaiting([line('m1', 'out', 'b')], one({ at: T0 + 10 }))).toEqual({ key: 'p1', at: T0 + 10 })
    expect(awaiting([line('m1', 'out', 'b')], markFailed(one(), 'p1', 'x'))).toBeNull()
  })
  test('its key follows the pending message to its server id', () => {
    expect(awaitingKey({ key: 'p1' }, markSent(one(), 'p1', 'm5'))).toBe('m5')
    expect(awaitingKey({ key: 'm5' }, [])).toBe('m5')
    expect(awaitingKey(null, [])).toBeNull()
  })
})

describe('the working row', () => {
  const aw = { at: T0 }
  const show = (o: { working?: boolean; saw?: boolean; ago: number; a?: { at: number } | null }) =>
    showsWorking({ awaiting: o.a === undefined ? aw : o.a, working: o.working, sawWorking: o.saw ?? false, now: T0 + o.ago })

  test('nothing awaited: never', () => { expect(show({ ago: 0, a: null, working: true })).toBe(false) })
  test('while the bot is working: shown', () => { expect(show({ ago: 120_000, working: true })).toBe(true) })
  test('not told yet: shown for the grace time, then not', () => {
    expect(show({ ago: 0 })).toBe(true)
    expect(show({ ago: GRACE_MS - 1 })).toBe(true)
    expect(show({ ago: GRACE_MS })).toBe(false)
  })
  test('seen working and now idle: over at once', () => {
    expect(show({ ago: 5000, working: false, saw: true })).toBe(false)
    expect(show({ ago: 5000, working: undefined, saw: true })).toBe(false)
  })
  test('never longer than the cap, even if the list still says working', () => {
    expect(show({ ago: MAX_MS + 1, working: true })).toBe(false)
  })

  test('seeWork: a new message starts a new turn; working is remembered', () => {
    let w = seeWork(NO_WORK_SEEN, 'm1', undefined)
    expect(w).toEqual({ key: 'm1', sawWorking: false })
    w = seeWork(w, 'm1', true)
    expect(w.sawWorking).toBe(true)
    w = seeWork(w, 'm1', false)
    expect(w.sawWorking).toBe(true)
    expect(seeWork(w, 'm2', false)).toEqual({ key: 'm2', sawWorking: false })
    expect(seeWork(w, 'm2', true)).toEqual({ key: 'm2', sawWorking: true })
    expect(seeWork(w, null, false)).toEqual({ key: null, sawWorking: false })
  })

  test('a whole turn: sent, grace, working, idle', () => {
    let w = NO_WORK_SEEN
    const step = (ago: number, working: boolean | undefined) => {
      w = seeWork(w, 'm1', working)
      return showsWorking({ awaiting: aw, working, sawWorking: w.sawWorking, now: T0 + ago })
    }
    expect([step(0, undefined), step(10_000, undefined), step(25_000, true), step(60_000, true), step(75_000, undefined)])
      .toEqual([true, true, true, true, false])
  })
})

describe('the clocks', () => {
  const want = (o: { ago: number; working?: boolean; saw?: boolean; a?: { at: number } | null }) =>
    timersWanted({ awaiting: o.a === undefined ? { at: T0 } : o.a, working: o.working, sawWorking: o.saw ?? false, now: T0 + o.ago })
  const none = { tick: false, ask: false }
  const both = { tick: true, ask: true }

  test('a message older than the cap when the page opens: no clocks', () => {
    expect(want({ ago: MAX_MS + 1 })).toEqual(none)
    expect(want({ ago: MAX_MS + 1, working: true })).toEqual(none)
    expect(want({ ago: 3 * 3_600_000 })).toEqual(none)
  })
  test('nothing awaited: none', () => { expect(want({ ago: 0, a: null })).toEqual(none) })
  test('inside the grace time: both', () => { expect(want({ ago: 1000 })).toEqual(both) })
  test('grace over and never seen working: no extra ask, no clock', () => {
    expect(want({ ago: GRACE_MS })).toEqual(none)
    expect(want({ ago: 10 * 60_000 })).toEqual(none)
  })
  test('while working: both, until the cap', () => {
    expect(want({ ago: 5 * 60_000, working: true })).toEqual(both)
    expect(want({ ago: MAX_MS + 1, working: true })).toEqual(none)
  })
  test('working seen, then idle: they stop', () => {
    expect(want({ ago: 30_000, working: false, saw: true })).toEqual(none)
  })
})

describe('why a send failed', () => {
  test('the network call failing is plain words, not the browser\'s', () => {
    expect(failureText(new TypeError('Failed to fetch'))).toBe('Not sent. Check your connection.')
    expect(failureText(new TypeError('Load failed'))).toBe('Not sent. Check your connection.')
    expect(failureText(new Error('whatever'), true)).toBe('Not sent. Check your connection.')
    expect(failureText(undefined)).toBe('Not sent. Check your connection.')
  })
  test('a server\'s own message is kept', () => {
    expect(failureText(new Error('That bot is not running'))).toBe('Not sent: That bot is not running')
    expect(failureText('Too many messages')).toBe('Not sent: Too many messages')
  })
})

describe('offline queue: waiting to send', () => {
  test('starts waiting or moves to waiting on offline error, in FIFO order', () => {
    let p: Pending[] = startWaiting([], { cid: 'c1', text: 'first', at: T0, before: ['m0'], replyTo: 'm0' })
    p = startSend(p, { cid: 'c2', text: 'second', at: T0 + 1000, before: ['m0'] })
    expect(stateWord(p[0]!)).toBe('Waiting to send')
    expect(waitingItems(p).map(x => x.cid)).toEqual(['c1'])

    p = markWaiting(p, 'c2')
    expect(waitingItems(p).map(x => x.cid)).toEqual(['c1', 'c2'])
    expect(stateWord(p[1]!)).toBe('Waiting to send')
  })

  test('waiting messages do not show the bot as working', () => {
    const p = startWaiting([], { cid: 'c1', text: 'queued', at: T0, before: [] })
    expect(awaiting([line('m1', 'out', 'hello', 0)], p)).toBeNull()
  })

  test('retry moves a waiting message back to sending; discard drops it', () => {
    let p = startWaiting([], { cid: 'c1', text: 'queued', at: T0, before: [] })
    p = markRetry(p, 'c1', T0 + 5000, ['m1'])
    expect(p[0]!.state).toBe('sending')
    expect(p[0]!.at).toBe(T0 + 5000)
    expect(p[0]!.before).toEqual(['m1'])
    expect(discard(p, 'c1')).toEqual([])
  })

  test('isOfflineError distinguishes connection drops from server errors', () => {
    expect(isOfflineError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isOfflineError(new Error('HTTP 500'), true)).toBe(true)
    expect(isOfflineError(new Error('HTTP 500'), false)).toBe(false)
  })
})

describe('waiting messages retry on their own', () => {
  test('backoff is 5 s, 10 s, 30 s, then 30 s for good', () => {
    expect([0, 1, 2, 3, 9].map(retryDelay)).toEqual([5_000, 10_000, 30_000, 30_000, 30_000])
    expect(retryDelay(-1)).toBe(5_000)
  })
  test('retry whenever anything waits, in order, and not when nothing does', () => {
    let l = startWaiting(startWaiting([], { cid: 'a', text: 'one', at: T0, before: [] }), { cid: 'b', text: 'two', at: T0 + 1, before: [] })
    expect(shouldRetryWaiting(l)).toBe(true)
    expect(waitingItems(l).map(p => p.cid)).toEqual(['a', 'b'])
    l = markSent(markSent(l, 'a', 'm1'), 'b', 'm2')
    expect(shouldRetryWaiting(l)).toBe(false)
    expect(shouldRetryWaiting(markWaiting(one(), 'p1'))).toBe(true)
  })
  test('a waiting message whose line arrived is dropped, so a retry cannot duplicate it', () => {
    const l = startWaiting([], { cid: 'a', text: 'hi helperbot', at: T0, before: [] })
    expect(resolvePending(l, [line('m1', 'in', 'hi helperbot', T0 + 5)])).toEqual([])
  })
})
