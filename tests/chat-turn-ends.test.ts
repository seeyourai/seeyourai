// A turn's end, noted by the agent's computer (lib/claude/web-turn-end.ts → receipts.jsonl, "ended"),
// and read by the turn block (ui/chat-turns.ts) the same way on every device. Without a note (an older
// computer, another tool) the block keeps its own rule. Time is passed in; transcripts are invented.

import { describe, expect, test } from 'bun:test'
import {
  applyReceipts, cleanReceipt, endedLine, foldReceiptLines, openTurnsOf, receiptLine, receiptSig, sinceLine, type ChatReceipt,
} from '../src/lib/channels/chat-receipts.ts'
import { ADOPT_TAIL_BYTES, WATCH_MAX_MS, feedLines, lookAtWatch, newWatch, type WatchIo } from '../src/lib/claude/web-turn-end.ts'
import { NEXT_ANSWER_GAP_MS, OPEN_GRACE_MS, STOP_LAG_MS, turnView, turnsOf, type TurnLine } from '../src/ui/chat-turns.ts'

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0)
const S = 1000
const MIN = 60_000
const iso = (ms: number) => new Date(ms).toISOString()

// ---- the transcript ------------------------------------------------------------------------------

const channel = (id: string) => `<channel source="web" thread="voice" id="${id}" ts="${iso(T0)}">hello</channel>`
const tr = {
  pickedIdle: (id: string, at: number) => ({ type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { role: 'user', content: channel(id) }, timestamp: iso(at) }),
  pickedMid: (id: string, at: number) => ({ type: 'attachment', attachment: { type: 'queued_command', prompt: channel(id), origin: { kind: 'channel' } }, timestamp: iso(at) }),
  enqueue: (id: string, at: number) => ({ type: 'queue-operation', operation: 'enqueue', content: channel(id), timestamp: iso(at) }),
  says: (stop: string | null, at: number, extra: object = {}) => ({ type: 'assistant', message: { role: 'assistant', stop_reason: stop, content: [{ type: 'text', text: 'x' }] }, timestamp: iso(at), ...extra }),
  toolResult: (at: number) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] }, timestamp: iso(at) }),
  interrupted: (at: number) => ({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, timestamp: iso(at) }),
  turnEnded: (at: number) => ({ type: 'system', subtype: 'turn_duration', durationMs: 1, timestamp: iso(at) }),
  typed: (text: string, at: number) => ({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text }, timestamp: iso(at) }),
}
const jsonl = (...recs: object[]) => recs.map(r => JSON.stringify(r)).join('\n') + '\n'

/** A transcript store in memory: file → text. */
function fakeIo(files: Record<string, string>, active: string | null, now: number): WatchIo {
  return {
    active,
    now,
    size: f => Buffer.byteLength(files[f] ?? ''),
    read: (f, from, len) => Buffer.from(files[f] ?? '').subarray(from, from + len),
  }
}

describe('the end of a turn, from the transcript', () => {
  const watch = (id = 'w1') => {
    const w = newWatch(id, 'voice', T0)
    return w
  }

  test('finished: the first end_turn after the pick-up, not one before it', () => {
    const w = watch()
    const text = jsonl(tr.says('end_turn', T0 - 5 * S), tr.pickedIdle('w1', T0), tr.says('tool_use', T0 + 10 * S), tr.toolResult(T0 + 20 * S), tr.says('end_turn', T0 + 2 * MIN))
    expect(feedLines(w, text)).toEqual({ how: 'finished', at: T0 + 2 * MIN })
  })

  test('stopped: an interruption, wherever the Stop came from', () => {
    const w = watch()
    expect(feedLines(w, jsonl(tr.pickedIdle('w1', T0), tr.says('tool_use', T0 + 10 * S), tr.interrupted(T0 + 40 * S)))).toEqual({ how: 'stopped', at: T0 + 40 * S })
  })

  test('failed: an error answer, then the turn is over', () => {
    const w = watch()
    expect(feedLines(w, jsonl(tr.pickedIdle('w1', T0), tr.says(null, T0 + 30 * S, { error: 'api_error' }), tr.turnEnded(T0 + 31 * S)))).toEqual({ how: 'failed', at: T0 + 31 * S })
    const w2 = watch()
    expect(feedLines(w2, jsonl(tr.pickedIdle('w1', T0), tr.says(null, T0 + 30 * S, { error: 'api_error' }), tr.typed('next', T0 + 5 * MIN)))).toEqual({ how: 'failed', at: T0 + 30 * S })
  })

  test('lost: the next turn began with no end of this one; its end is the last that was seen of it', () => {
    const w = watch()
    expect(feedLines(w, jsonl(tr.pickedIdle('w1', T0), tr.says('tool_use', T0 + 10 * S), tr.toolResult(T0 + 20 * S), tr.typed('something else', T0 + 3 * MIN)))).toEqual({ how: 'lost', at: T0 + 20 * S })
  })

  test('a waiting message and a sub-agent are not the turn: only its own pick-up starts the watch, sidechains are skipped', () => {
    const w = watch()
    expect(feedLines(w, jsonl(tr.enqueue('w1', T0 - S), tr.says('end_turn', T0)))).toBeNull()
    expect(w.here).toBeUndefined()
    expect(feedLines(w, jsonl(tr.pickedIdle('w1', T0 + S), tr.says('end_turn', T0 + 2 * S, { isSidechain: true })))).toBeNull()
    expect(feedLines(w, jsonl(tr.says('end_turn', T0 + 9 * S)))).toEqual({ how: 'finished', at: T0 + 9 * S })
  })

  test('a second message sent during a turn ends with the turn it joined', () => {
    const text = jsonl(tr.pickedIdle('w1', T0), tr.says('tool_use', T0 + 10 * S), tr.enqueue('w2', T0 + MIN), tr.pickedMid('w2', T0 + 70 * S), tr.says('end_turn', T0 + 3 * MIN))
    expect(feedLines(newWatch('w1', 'voice', T0), text)).toEqual({ how: 'finished', at: T0 + 3 * MIN })
    expect(feedLines(newWatch('w2', 'voice', T0 + 70 * S), text)).toEqual({ how: 'finished', at: T0 + 3 * MIN })
  })
})

describe('watching the transcript as it grows', () => {
  test('reads only what is new and whole: a line still being written waits for the next look', () => {
    const files: Record<string, string> = { a: jsonl(tr.pickedIdle('w1', T0)) }
    const w = newWatch('w1', 'voice', T0)
    expect(lookAtWatch(w, fakeIo(files, 'a', T0 + S))).toBeNull()
    const end = JSON.stringify(tr.says('end_turn', T0 + MIN))
    files.a += end.slice(0, 20)
    expect(lookAtWatch(w, fakeIo(files, 'a', T0 + MIN))).toBeNull()
    files.a += end.slice(20) + '\n'
    expect(lookAtWatch(w, fakeIo(files, 'a', T0 + MIN))).toEqual({ how: 'finished', at: T0 + MIN })
  })

  test('the session lost mid-turn: it went on in another transcript, so this turn is lost at its last sign', () => {
    const files: Record<string, string> = { a: jsonl(tr.pickedIdle('w1', T0), tr.says('tool_use', T0 + 10 * S)) }
    const w = newWatch('w1', 'voice', T0)
    expect(lookAtWatch(w, fakeIo(files, 'a', T0 + 20 * S))).toBeNull()
    files.b = jsonl(tr.typed('hello again', T0 + 10 * MIN))
    expect(lookAtWatch(w, fakeIo(files, 'b', T0 + 10 * MIN))).toEqual({ how: 'lost', at: T0 + 10 * S })
  })

  test('a server started again mid-turn watches on, and finds the end that came while it was away', () => {
    // The receipts the last run left: the turn started, no end.
    const receipts = [sinceLine(iso(T0 - MIN), true), receiptLine('voice', 'w1', 'reached', iso(T0)), receiptLine('voice', 'w1', 'started', iso(T0)), receiptLine('voice', 'w0', 'started', iso(T0 - 30 * S)), endedLine('voice', 'w0', 'finished', iso(T0 - 20 * S))].join('\n')
    const open = openTurnsOf(foldReceiptLines(receipts), T0 - WATCH_MAX_MS)
    expect(open).toEqual([{ id: 'w1', thread: 'voice', started: T0 }])
    const w = newWatch('w1', 'voice', T0, { adopted: true })
    expect(w.tail).toBe(ADOPT_TAIL_BYTES)
    const files = { a: jsonl(tr.pickedIdle('w1', T0), tr.says('tool_use', T0 + 10 * S), tr.says('end_turn', T0 + 2 * MIN)) }
    expect(lookAtWatch(w, fakeIo(files, 'a', T0 + 5 * MIN))).toEqual({ how: 'finished', at: T0 + 2 * MIN })
  })

  test('started again after the session was lost: the turn is in no transcript it can read, so it is lost', () => {
    const w = newWatch('w1', 'voice', T0, { adopted: true })
    const files = { b: jsonl(tr.typed('a new session', T0 + 30 * MIN)) }
    expect(lookAtWatch(w, fakeIo(files, 'b', T0 + 30 * MIN))).toEqual({ how: 'lost', at: T0 })
  })

  test('a watch that cannot tell lets go as unknown: its record not found, or nothing ended it in hours', () => {
    expect(lookAtWatch(newWatch('w1', 'voice', T0), fakeIo({ a: jsonl(tr.typed('x', T0)) }, 'a', T0 + S))).toEqual({ how: 'unknown', at: T0 + S })
    const w = newWatch('w1', 'voice', T0)
    const files = { a: jsonl(tr.pickedIdle('w1', T0), tr.says('tool_use', T0 + S)) }
    expect(lookAtWatch(w, fakeIo(files, 'a', T0 + MIN))).toBeNull()
    expect(lookAtWatch(w, fakeIo(files, 'a', T0 + WATCH_MAX_MS + S))).toEqual({ how: 'unknown', at: T0 + WATCH_MAX_MS + S })
  })
})

// ---- the receipts file ---------------------------------------------------------------------------

describe('the note in the receipts', () => {
  const msg = (id: string, min: number, direction: 'in' | 'out' = 'in'): { id: string; direction: 'in' | 'out'; ts: string; receipt?: ChatReceipt } => ({ id, direction, ts: iso(T0 + min * MIN) })

  test('a message gets the end of its turn, or open while a server that notes ends watches it', () => {
    const file = [
      sinceLine(iso(T0 - MIN), true),
      receiptLine('voice', 'a', 'started', iso(T0)), endedLine('voice', 'a', 'stopped', iso(T0 + 2 * MIN)),
      endedLine('voice', 'a', 'finished', iso(T0 + 3 * MIN)), // a turn ends once: the first note wins
      receiptLine('voice', 'b', 'started', iso(T0 + 5 * MIN)),
      receiptLine('voice', 'c', 'started', iso(T0 + 6 * MIN)), endedLine('voice', 'c', 'unknown', iso(T0 + 9 * MIN)),
      '{"thread":"voice","id":"d","stage":"ended","how":"sideways","ts":"' + iso(T0) + '"}', // not a known end: skipped
    ].join('\n')
    const out = applyReceipts([msg('a', 0), msg('b', 5), msg('c', 6)], foldReceiptLines(file))
    expect(out[0]!.receipt).toEqual({ started: iso(T0), ended: iso(T0 + 2 * MIN), how: 'stopped' })
    expect(out[1]!.receipt).toEqual({ started: iso(T0 + 5 * MIN), open: true })
    // `unknown` says nothing: neither an end nor open.
    expect(out[2]!.receipt).toEqual({ started: iso(T0 + 6 * MIN) })
  })

  test('an older computer (its server never said it notes ends): no end and never open', () => {
    const file = [sinceLine(iso(T0 - MIN)), receiptLine('voice', 'a', 'started', iso(T0))].join('\n')
    expect(applyReceipts([msg('a', 0)], foldReceiptLines(file))[0]!.receipt).toEqual({ started: iso(T0) })
    expect(openTurnsOf(foldReceiptLines(file), 0)).toEqual([])
  })

  test('a pick-up only inferred from a reply is not a turn the server watches', () => {
    const file = [sinceLine(iso(T0 - MIN), true)].join('\n')
    const r = applyReceipts([msg('a', 0), msg('b', 1, 'out')], foldReceiptLines(file))[0]!.receipt
    expect(r).toEqual({ started: iso(T0 + MIN), via: 'reply' })
  })

  test('the live socket sends the change: the signature moves with the end; a peer\'s receipt keeps only known words', () => {
    const before: ChatReceipt = { started: iso(T0), open: true }
    const after: ChatReceipt = { started: iso(T0), ended: iso(T0 + MIN), how: 'finished' }
    expect(receiptSig({ receipt: before })).not.toBe(receiptSig({ receipt: after }))
    expect(cleanReceipt({ ...after, extra: 'x' })).toEqual(after)
    expect(cleanReceipt({ started: iso(T0), ended: iso(T0 + MIN), how: 'unknown' })).toEqual({ started: iso(T0) })
    expect(cleanReceipt({ started: iso(T0), ended: 'soon', how: 'finished', open: true })).toEqual({ started: iso(T0), open: true })
    expect(cleanReceipt({ started: iso(T0), open: 'yes' })).toEqual({ started: iso(T0) })
  })
})

// ---- the block ------------------------------------------------------------------------------------

const ask = (id: string, at: number, receipt?: TurnLine['receipt']): TurnLine => ({ id, direction: 'in', text: `ask ${id}`, ts: iso(at), ...(receipt ? { receipt } : {}) })
const say = (id: string, at: number, text = `answer ${id}`): TurnLine => ({ id, direction: 'out', text, ts: iso(at) })
const picked = (at: number, more: Partial<NonNullable<TurnLine['receipt']>> = {}): TurnLine['receipt'] => ({ reached: iso(at), started: iso(at), ...more })

function views(lines: TurnLine[], o: { working?: boolean; now: number; stoppedAt?: number; down?: boolean }) {
  const { turns, trailing } = turnsOf(lines)
  return turns.map((t, i) => {
    const latest = i === turns.length - 1 && !trailing
    const next = turns[i + 1]
    return turnView(t, { working: latest && !!o.working, latest, now: o.now, ...(o.down ? { down: true } : {}), ...(next ? { nextStart: next.sent } : {}), ...(latest && o.stoppedAt !== undefined ? { stoppedAt: o.stoppedAt } : {}) })
  })
}
const last = (lines: TurnLine[], o: Parameters<typeof views>[1]) => views(lines, o).at(-1) ?? null

describe('the block reads the note', () => {
  test('stop on one device, seen from another: "Stopped by you" with no press on this one', () => {
    const lines = [ask('a', T0, picked(T0, { ended: iso(T0 + 4 * MIN), how: 'stopped' })), say('b', T0 + MIN)]
    // The live word may still lag behind; the note wins.
    const v = last(lines, { working: true, now: T0 + 4 * MIN + 2 * S })
    expect(v).toMatchObject({ state: 'stopped', header: 'Stopped by you after 4 min', spoken: 'Stopped by you' })
  })

  test('a turn that ends normally: Done, timed to its last answer, not to the other work the agent went on with', () => {
    const lines = [ask('a', T0, picked(T0, { ended: iso(T0 + 6 * MIN), how: 'finished' })), say('b', T0 + 2 * MIN)]
    expect(last(lines, { now: T0 + 7 * MIN })).toMatchObject({ state: 'done', header: 'Done in 2 min', showHeader: true })
    // A quick one stays a plain bubble.
    const quick = [ask('a', T0, picked(T0, { ended: iso(T0 + 20 * S), how: 'finished' })), say('b', T0 + 15 * S)]
    expect(last(quick, { now: T0 + MIN })).toMatchObject({ state: 'done', showHeader: false })
  })

  test('answered long ago, the agent still in the same turn: the question is done, whatever happens to the turn later', () => {
    const at = T0 + 2 * MIN
    const later = at + NEXT_ANSWER_GAP_MS + MIN
    const done = { state: 'done', header: 'Done in 2 min' }
    expect(last([ask('a', T0, picked(T0, { open: true })), say('b', at)], { working: true, now: later })).toMatchObject(done)
    for (const how of ['stopped', 'failed', 'lost'] as const)
      expect(last([ask('a', T0, picked(T0, { ended: iso(later), how })), say('b', at)], { now: later + MIN })).toMatchObject(done)
    // Not answered: the turn still says how it went.
    expect(last([ask('a', T0, picked(T0, { ended: iso(later), how: 'stopped' }))], { now: later + MIN })?.state).toBe('stopped')
  })

  test('never Done while the note says it runs: Working while it is fresh, else Last active', () => {
    const lines = [ask('a', T0, picked(T0, { open: true })), say('b', T0 + 2 * MIN)]
    // The live word says idle, a moment after the answer: the end is on its way, so still Working.
    expect(last(lines, { working: false, now: T0 + 2 * MIN + 10 * S })?.state).toBe('working')
    expect(last(lines, { working: true, now: T0 + 30 * MIN })?.state).toBe('working')
    const idle = last(lines, { working: false, now: T0 + 2 * MIN + OPEN_GRACE_MS + S })
    expect(idle).toMatchObject({ state: 'last-active', spoken: 'Not done yet' })
    // Known offline: not working, and still not Done.
    expect(last(lines, { working: false, down: true, now: T0 + 2 * MIN + 10 * S })?.state).toBe('last-active')
  })

  test('a session lost mid-turn: Stopped, with why, at its last sign', () => {
    const lines = [ask('a', T0, picked(T0, { ended: iso(T0 + 3 * MIN), how: 'lost' })), say('b', T0 + MIN)]
    expect(last(lines, { now: T0 + 10 * MIN })).toMatchObject({ state: 'stopped', header: 'Stopped after 3 min', reason: 'Its session ended before it finished.' })
    const failed = [ask('a', T0, picked(T0, { ended: iso(T0 + 2 * MIN), how: 'failed' }))]
    expect(last(failed, { now: T0 + 10 * MIN })).toMatchObject({ state: 'stopped', reason: 'It ended on an error before it finished.' })
  })

  test('a server restart mid-turn: open before, the end after, the same block on every reload', () => {
    const before = [ask('a', T0, picked(T0, { open: true })), say('b', T0 + MIN)]
    expect(last(before, { working: true, now: T0 + 2 * MIN })?.state).toBe('working')
    const after = [ask('a', T0, picked(T0, { ended: iso(T0 + 3 * MIN), how: 'finished' })), say('b', T0 + MIN)]
    expect(last(after, { now: T0 + 4 * MIN })).toMatchObject({ state: 'done', header: 'Done in 1 min' })
  })

  test('an older computer with no note: today\'s rule, the local Stop included', () => {
    const lines = [ask('a', T0, picked(T0)), say('b', T0 + 2 * MIN)]
    expect(last(lines, { now: T0 + 3 * MIN })).toMatchObject({ state: 'done', header: 'Done in 2 min' })
    expect(last([ask('a', T0, picked(T0))], { now: T0 + 3 * MIN, stoppedAt: T0 + 3 * MIN })).toMatchObject({ header: 'Stopped by you after 3 min' })
    expect(last([ask('a', T0, picked(T0))], { now: T0 + 3 * MIN + STOP_LAG_MS + S, stoppedAt: T0 + 3 * MIN })).toMatchObject({ state: 'stopped' })
  })

  test('a Stop that did not stop anything is not Stopped: the note wins once it says how the turn went', () => {
    const lines = (r: TurnLine['receipt']) => [ask('a', T0, r), say('b', T0 + 2 * MIN)]
    // At once, on the device that pressed it, before the note comes.
    expect(last(lines(picked(T0, { open: true })), { working: true, now: T0 + 3 * MIN + S, stoppedAt: T0 + 3 * MIN })?.header).toBe('Stopped by you after 3 min')
    // Still running after the lag: the press stopped nothing.
    expect(last(lines(picked(T0, { open: true })), { working: true, now: T0 + 3 * MIN + STOP_LAG_MS + S, stoppedAt: T0 + 3 * MIN })?.state).toBe('working')
    // It had finished anyway.
    expect(last(lines(picked(T0, { ended: iso(T0 + 2 * MIN + S), how: 'finished' })), { now: T0 + 4 * MIN, stoppedAt: T0 + 3 * MIN })?.state).toBe('done')
  })

  test('a second message sent during a turn: the turn it joined decides, and the earlier block is not stretched over the later one', () => {
    // No answer in between: one turn of two messages, the newest message's note decides.
    const joined = [ask('a', T0, picked(T0, { ended: iso(T0 + 5 * MIN), how: 'finished' })), ask('b', T0 + MIN, picked(T0 + MIN + 10 * S, { ended: iso(T0 + 5 * MIN), how: 'finished' })), say('c', T0 + 5 * MIN)]
    expect(views(joined, { now: T0 + 6 * MIN })).toHaveLength(1)
    // An end noted before the newest message was sent is about the one before it: not known, so today's rule.
    const queued = [ask('a', T0, picked(T0, { ended: iso(T0 + 2 * MIN), how: 'stopped' })), ask('b', T0 + 3 * MIN)]
    expect(turnsOf(queued).turns[0]!.server).toBeUndefined()
    // An answer in between: two blocks; the agent took both in one turn of its own, so both carry the same end.
    const end = { ended: iso(T0 + 8 * MIN), how: 'finished' as const }
    const split = [ask('a', T0, picked(T0, end)), say('r1', T0 + 2 * MIN), ask('b', T0 + 3 * MIN, picked(T0 + 3 * MIN + 5 * S, end)), say('r2', T0 + 8 * MIN)]
    const [first, second] = views(split, { now: T0 + 9 * MIN })
    expect(first).toMatchObject({ state: 'done', header: 'Done in 2 min' }) // its own last answer, not the later end
    expect(second).toMatchObject({ state: 'done', header: 'Done in 4 min' })
    // While that turn of the agent's runs, the earlier block claims nothing, the newer one works.
    const running = [ask('a', T0, picked(T0, { open: true })), say('r1', T0 + 2 * MIN), ask('b', T0 + 3 * MIN, picked(T0 + 3 * MIN + 5 * S, { open: true }))]
    const [r1, r2] = views(running, { working: true, now: T0 + 4 * MIN })
    expect(r1).toBeNull()
    expect(r2?.state).toBe('working')
  })
})
