// One block per turn (ui/chat-turns.ts): which lines make a turn, what state its block says, what it
// made, and when the chat is drawn as before. Everything is worked out from the stored lines and the
// one live word passed in, so a reload (the same lines again) draws the same block. Time is passed in.

import { describe, expect, test } from 'bun:test'
import {
  ASK_JOIN_MS, FIRST_ANSWER_MAX_MS, NEXT_ANSWER_GAP_MS, canDrawTurns, duration, failureOf, madeCount, madeOf, madeRows,
  noteStopped, readStopped, stoppedKey, turnView, turnsOf, type TurnLine,
} from '../src/ui/chat-turns.ts'
import { FAILED, NO_ANSWER, UNMATCHED, UNSURE } from '../src/commands/reply-fallback.ts'

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0)
const MIN = 60_000
const iso = (ms: number) => new Date(ms).toISOString()
const ask = (id: string, at: number, extra: Partial<TurnLine> = {}): TurnLine => ({ id, direction: 'in', text: `ask ${id}`, ts: iso(at), ...extra })
const say = (id: string, at: number, text = `answer ${id}`): TurnLine => ({ id, direction: 'out', text, ts: iso(at) })
const PIC = '[attached image: /home/demo/.seeyourai/channels/helperbot/web/attachments/a1b2c3.png | chart.png | 2048 bytes]'
const DOC = '[attached file: /home/demo/.seeyourai/channels/helperbot/web/attachments/d4e5f6.pdf | A rather long report name that has to wrap on a phone.pdf]'

const viewOf = (lines: TurnLine[], o: { working?: boolean; now?: number; stoppedAt?: number; made?: boolean } = {}) => {
  const { turns, trailing } = turnsOf(lines)
  const t = turns[turns.length - 1]!
  const made = o.made === false ? [] : madeOf('helperbot', lines.filter(l => t.answers.includes(l.id)).map(l => l.text))
  return turnView(t, { working: o.working ?? false, latest: !trailing, now: o.now ?? T0 + 60 * MIN, ...(o.stoppedAt !== undefined ? { stoppedAt: o.stoppedAt } : {}) }, made)
}

describe('the three states', () => {
  test('working: "Working for 3 min" from the pickup, with or without an answer so far', () => {
    const lines = [ask('a', T0, { receipt: { reached: iso(T0 + 5_000), started: iso(T0 + 10_000) } })]
    const v = viewOf(lines, { working: true, now: T0 + 10_000 + 3 * MIN + 20_000 })
    expect(v).toMatchObject({ state: 'working', header: 'Working for 3 min', showHeader: true, spoken: 'Working' })
    // The first second, before the clock has anything to say.
    expect(viewOf(lines, { working: true, now: T0 + 10_000 })?.header).toBe('Working…')
    // An answer mid-turn does not end it while the agent still works.
    const v2 = viewOf([...lines, say('b', T0 + MIN)], { working: true, now: T0 + 4 * MIN })
    expect(v2?.state).toBe('working')
  })

  test('done: "Done in 6 min" to the last answer, with what it made and a short count', () => {
    const lines = [ask('a', T0), say('b', T0 + 2 * MIN, `Here it is\n${PIC}`), say('c', T0 + 6 * MIN, `And the report\n${DOC}\nhttps://github.com/demo-org/demo-repo/pull/42`)]
    const v = viewOf(lines)!
    expect(v.state).toBe('done')
    expect(v.header).toBe('Done in 6 min')
    expect(v.showHeader).toBe(true)
    expect(v.made.map(m => [m.kind, m.name])).toEqual([
      ['image', 'chart.png'],
      ['file', 'A rather long report name that has to wrap on a phone.pdf'],
      ['pr', 'demo-org/demo-repo #42'],
    ])
    expect(v.count).toBe('1 picture, 1 file, 1 pull request')
    // Opened through the chat's own attachment route, never a path on the host.
    expect(v.made[0]!.url).toBe('/api/chat/helperbot/attachments/a1b2c3.png')
    expect(v.made.some(m => m.url.includes('/home/'))).toBe(false)
  })

  test('stopped: the harness said the turn failed, in plain words, in the error state', () => {
    const v = viewOf([ask('a', T0), say('b', T0 + 4 * MIN, FAILED)])!
    expect(v).toMatchObject({ state: 'stopped', header: 'Stopped after 4 min', reason: 'The model failed on this message. Please send it again.', showHeader: true })
    expect(viewOf([ask('a', T0), say('b', T0 + MIN, NO_ANSWER)])?.reason).toBe('No answer came back for this message. Please send it again.')
  })

  test('stopped by you: a Stop pressed on this turn, unless the agent answered after it', () => {
    const lines = [ask('a', T0), say('b', T0 + MIN)]
    expect(viewOf(lines, { stoppedAt: T0 + 4 * MIN })).toMatchObject({ state: 'stopped', header: 'Stopped by you after 4 min', spoken: 'Stopped by you' })
    expect(viewOf([...lines, say('c', T0 + 5 * MIN)], { stoppedAt: T0 + 4 * MIN })?.state).toBe('done')
  })

  test('the harness lines the block reads are the ones reply-fallback writes', () => {
    expect(failureOf(FAILED)).toBeTruthy()
    expect(failureOf(NO_ANSWER)).toBeTruthy()
    expect(failureOf(UNMATCHED)).toBeTruthy()
    // "Can't tell whether this reached the agent" is a note, not a stop.
    expect(failureOf(UNSURE)).toBeNull()
  })
})

describe('the live word belongs to the agent, not the turn', () => {
  test('busy long after the turn\'s last answer: the turn stays done (the row at the end says it works)', () => {
    const lines = [ask('a', T0), say('b', T0 + 5 * MIN)]
    expect(viewOf(lines, { working: true, now: T0 + 5 * MIN + NEXT_ANSWER_GAP_MS + MIN })?.state).toBe('done')
    expect(viewOf(lines, { working: true, now: T0 + 10 * MIN })?.state).toBe('working')
  })
  test('busy hours after an unanswered message: not "Working for 20 h"', () => {
    const lines = [ask('a', T0, { receipt: { started: iso(T0) } })]
    expect(viewOf(lines, { working: true, now: T0 + 20 * 60 * MIN })?.state).toBe('last-active')
  })
})

describe('quick replies', () => {
  test('an answer under a minute that made nothing is a plain bubble: no header', () => {
    const v = viewOf([ask('a', T0), say('b', T0 + 20_000)])
    expect(v?.state).toBe('done')
    expect(v?.showHeader).toBe(false)
  })
  test('an answer in a minute exactly is still quick; just over gets the header', () => {
    expect(viewOf([ask('a', T0), say('b', T0 + MIN)])?.showHeader).toBe(false)
    expect(viewOf([ask('a', T0), say('b', T0 + MIN + 1_000)])?.showHeader).toBe(true)
  })
  test('a quick answer that made something gets the header', () => {
    expect(viewOf([ask('a', T0), say('b', T0 + 20_000, PIC)])?.showHeader).toBe(true)
  })
})

describe('reload and a second device', () => {
  test('the same stored lines give the same block, whatever order the page read them in', () => {
    const lines = [ask('a', T0, { receipt: { reached: iso(T0 + 1_000), started: iso(T0 + 2_000) } }), say('b', T0 + 7 * MIN, PIC)]
    const first = viewOf(lines)
    const again = viewOf(JSON.parse(JSON.stringify(lines)))
    expect(again).toEqual(first)
    expect(first?.header).toBe('Done in 6 min')
  })

  test('a start inferred from a reply is not a pickup: the turn counts from the send', () => {
    const lines = [ask('a', T0, { receipt: { started: iso(T0 + 7 * MIN), via: 'reply' } }), say('b', T0 + 7 * MIN)]
    expect(viewOf(lines)?.header).toBe('Done in 7 min')
  })
})

describe('turns from the lines', () => {
  test('two messages from you before the answer are one turn', () => {
    const lines = [ask('a', T0), ask('b', T0 + MIN), say('c', T0 + 5 * MIN)]
    const { turns } = turnsOf(lines)
    expect(turns).toHaveLength(1)
    expect(turns[0]!.asks).toEqual(['a', 'b'])
    expect(viewOf(lines)?.header).toBe('Done in 5 min')
  })

  test('a message long after an unanswered one starts its own turn', () => {
    const { turns } = turnsOf([ask('a', T0), ask('b', T0 + ASK_JOIN_MS + MIN)])
    expect(turns.map(t => t.asks)).toEqual([['a'], ['b']])
  })

  test('a message after an answer starts a new turn; the turn before is done', () => {
    const lines = [ask('a', T0), say('b', T0 + 2 * MIN), ask('c', T0 + 3 * MIN), say('d', T0 + 3 * MIN + 10_000)]
    const { turns } = turnsOf(lines)
    expect(turns.map(t => t.key)).toEqual(['a', 'c'])
    expect(turnView(turns[0]!, { working: true, latest: false, now: T0 + 10 * MIN })?.state).toBe('done')
  })

  test('two answers in one turn: both in it, done at the last', () => {
    const lines = [ask('a', T0), say('b', T0 + MIN), say('c', T0 + 3 * MIN)]
    const { turns, of } = turnsOf(lines)
    expect(turns[0]!.answers).toEqual(['b', 'c'])
    expect(of.get('c')?.key).toBe('a')
    expect(viewOf(lines)?.header).toBe('Done in 3 min')
  })

  test('the agent speaking first (a schedule, a heartbeat) is in no turn and claims to answer nothing', () => {
    const { turns, of, trailing } = turnsOf([say('x', T0)])
    expect(turns).toHaveLength(0)
    expect(of.has('x')).toBe(false)
    expect(trailing).toBe(true)
  })

  test('a line of the agent long after its last answer is not part of that turn, and ends it', () => {
    const lines = [ask('a', T0), say('b', T0 + MIN), say('hb', T0 + MIN + NEXT_ANSWER_GAP_MS + MIN)]
    const { turns, of, trailing } = turnsOf(lines)
    expect(turns[0]!.answers).toEqual(['b'])
    expect(of.has('hb')).toBe(false)
    expect(trailing).toBe(true)
    // Not the newest turn any more: the live word cannot make it "Working".
    expect(viewOf(lines, { working: true })?.state).toBe('done')
  })

  test('a first answer hours later is not taken as the answer', () => {
    const { turns, of } = turnsOf([ask('a', T0), say('b', T0 + FIRST_ANSWER_MAX_MS + MIN)])
    expect(turns[0]!.answers).toEqual([])
    expect(of.has('b')).toBe(false)
  })

  test('a clone\u2019s side messages and its started note are in no turn', () => {
    const { turns } = turnsOf([ask('a', T0), { ...say('s', T0 + MIN), side: 'to-original' }, { ...say('n', T0 + MIN), cloneSystem: true }])
    expect(turns[0]!.answers).toEqual([])
  })
})

describe('when the end is not known', () => {
  test('no answer and not working: "Last active", from the pickup, never "Done"', () => {
    const lines = [ask('a', T0, { receipt: { reached: iso(T0), started: iso(T0 + MIN) } })]
    const v = viewOf(lines, { now: T0 + 5 * MIN })
    expect(v).toMatchObject({ state: 'last-active', header: 'Last active 4 min ago', showHeader: true })
  })

  test('no answer and nothing known of the agent: as today (the ticks say what is known)', () => {
    expect(viewOf([ask('a', T0)], { now: T0 + 5 * MIN })).toBeNull()
  })

  test('an older turn with no answer is drawn as before', () => {
    const { turns } = turnsOf([ask('a', T0, { receipt: { started: iso(T0) } }), ask('b', T0 + ASK_JOIN_MS + MIN)])
    expect(turnView(turns[0]!, { working: false, latest: false, now: T0 + 2 * ASK_JOIN_MS })).toBeNull()
  })
})

describe('fallback: today\u2019s row', () => {
  test('only Claude Code on a host that says when it works gets blocks', () => {
    expect(canDrawTurns({})).toBe(true)
    expect(canDrawTurns(undefined)).toBe(false)
    expect(canDrawTurns({ harness: 'codex' })).toBe(false)
    expect(canDrawTurns({ harness: 'grok' })).toBe(false)
    expect(canDrawTurns({ harness: 'antigravity' })).toBe(false)
    expect(canDrawTurns({ provider: { name: 'ollama' } })).toBe(false)
    expect(canDrawTurns({ remote: { host: 'demo-host' } })).toBe(false)
    expect(canDrawTurns({ remote: { host: 'demo-host' }, startedVersion: 'v2026.12.3' })).toBe(true)
  })
})

describe('what a turn made', () => {
  test('only this agent\u2019s attachments and pull request links, each once; a foreign path stays text', () => {
    const m = madeOf('helperbot', [
      `${PIC}\n${PIC}`,
      '[attached image: /etc/hosts]',
      '[attached file: /home/demo/.seeyourai/channels/otherbot/web/attachments/x.pdf]',
      'see https://github.com/demo-org/demo-repo/pull/7 and https://github.com/demo-org/demo-repo/pull/7',
      'https://example.com/not-a-pr',
      NO_ANSWER,
    ])
    expect(m.map(x => x.kind)).toEqual(['image', 'pr'])
  })
  test('counts', () => {
    expect(madeCount([])).toBe('')
    expect(madeCount(madeOf('helperbot', [DOC, DOC.replace('d4e5f6', 'a7b8c9')]))).toBe('2 files')
  })
})

describe('durations and the Stop note', () => {
  test('duration words', () => {
    expect(duration(42_000)).toBe('42 s')
    expect(duration(3 * MIN + 5_000)).toBe('3 min')
    expect(duration(65 * MIN)).toBe('1 h 5 min')
    expect(duration(120 * MIN)).toBe('2 h')
    expect(duration(-5)).toBe('0 s')
  })

  test('a Stop is kept per thread on this device, newest first, a few only', () => {
    const store = new Map<string, string>()
    const kv = { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => { store.set(k, v) } }
    for (let i = 0; i < 25; i++) noteStopped(kv, 'helperbot', 'main', `t${i}`, T0 + i)
    const got = readStopped(kv, 'helperbot', 'main')
    expect(Object.keys(got)).toHaveLength(20)
    expect(got.t24).toBe(T0 + 24)
    expect(got.t0).toBeUndefined()
    expect(readStopped(kv, 'helperbot', 'other')).toEqual({})
    store.set(stoppedKey('helperbot', 'main'), 'not json')
    expect(readStopped(kv, 'helperbot', 'main')).toEqual({})
  })
})

test('rows under "Made in this turn": not what the last answer already shows right above them; a pull request always', () => {
  const pic = '[attached image: /home/demo/.seeyourai/channels/helperbot/web/attachments/a1.png | one.png]'
  const file = '[attached file: /home/demo/.seeyourai/channels/helperbot/web/attachments/b2.csv | two.csv | 5 bytes]'
  const first = `A first look\n${pic}`
  const last = `Done: https://github.com/demo-org/demo-repo/pull/42\n${file}`
  const all = madeOf('helperbot', [first, last])
  expect(all.map(m => m.kind)).toEqual(['image', 'pr', 'file'])
  expect(madeRows(all, 'helperbot', last).map(m => m.kind)).toEqual(['image', 'pr'])
  expect(madeRows(all, 'helperbot', undefined)).toEqual(all)
})

test('Stop just pressed: "Stopped by you" at once, though the live word still says working; later that word counts again', () => {
  const T = Date.UTC(2026, 10, 2, 9, 0, 0)
  const t = turnsOf([{ id: 'a', direction: 'in', text: 'go', ts: new Date(T).toISOString() }]).turns[0]!
  const at = T + 120_000
  expect(turnView(t, { working: true, latest: true, stoppedAt: at, now: at + 2_000 })).toMatchObject({ state: 'stopped', header: 'Stopped by you after 2 min' })
  expect(turnView(t, { working: true, latest: true, stoppedAt: at, now: at + 60_000 })).toMatchObject({ state: 'working' })
})
