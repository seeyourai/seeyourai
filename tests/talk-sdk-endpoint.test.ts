// When a spoken turn is over (endpoint.ts), and how the turn detector takes it (turns.ts endAfter).
// Pure: readings carry their own time, nothing sleeps.

import { describe, expect, test } from 'bun:test'
import { END_PAUSE_DONE_MS, END_PAUSE_MS, END_PAUSE_OPEN_MS, endPauseFor, endpointOf } from '../packages/talk-sdk/src/browser/endpoint.ts'
import { LEVEL_EVERY_MS } from '../packages/talk-sdk/src/browser/level.ts'
import { createTurnDetector, type TurnEvent } from '../packages/talk-sdk/src/browser/turns.ts'

describe('endpointOf', () => {
  test('mid-sentence: a word a sentence does not end on, with or without the full stop a transcriber adds', () => {
    for (const t of ["I'm just going to.", 'I’m just going to', 'You have a question about', 'Can you check the', 'Put it in my',
      'I want eggs and', 'because', 'Tell me if', 'Well, um', 'So I think that I']) expect([t, endpointOf(t)]).toEqual([t, 'open'])
  })
  test('mid-sentence: a trailing comma, dash or ellipsis', () => {
    for (const t of ['First,', 'Then the —', 'and then...', 'and then…', 'One more thing:', 'Hold on -']) expect([t, endpointOf(t)]).toEqual([t, 'open'])
  })
  test('finished: a full stop after an ordinary word, a question, an exclamation (a quote or bracket after it is fine)', () => {
    for (const t of ['Thank you.', 'Is it?', 'Stop!', 'Come in.', 'I think so.', 'Yes, I can.', 'What is a comet?"', 'Fine (really).'])
      expect([t, endpointOf(t)]).toEqual([t, 'done'])
  })
  test('cannot tell: no punctuation and an ordinary last word, or nothing', () => {
    for (const t of ['hello there', 'what is a comet', '', '   ']) expect([t, endpointOf(t)]).toEqual([t, null])
  })
  test('the pauses: snappy after a finished sentence, longer after an open one, the base in between', () => {
    expect([endPauseFor('done'), endPauseFor(null), endPauseFor('open')]).toEqual([END_PAUSE_DONE_MS, END_PAUSE_MS, END_PAUSE_OPEN_MS])
    expect(END_PAUSE_DONE_MS).toBeLessThan(END_PAUSE_MS)
    expect(END_PAUSE_MS).toBeLessThan(END_PAUSE_OPEN_MS)
    expect(END_PAUSE_MS).toBeGreaterThanOrEqual(1200) // a thinking pause mid-sentence is about a second
  })
})

describe('turns: endAfter', () => {
  const ROOM = -62
  /** Talking (in syllables) for `ms`, then quiet; the time each event came. */
  const drive = (pauseMs: number, at: (t: number, d: ReturnType<typeof createTurnDetector>) => void, quietMs = 4000) => {
    const d = createTurnDetector({ pauseMs })
    const got: [TurnEvent, number][] = []
    let t = 0
    const push = (db: number) => { t += LEVEL_EVERY_MS; at(t, d); const e = d.push(db, t); if (e) got.push([e, t]) }
    for (let i = 0; i < 60; i++) push(i % 4 < 2 ? -20 : -30)
    const quietFrom = t
    for (let i = 0; i * LEVEL_EVERY_MS < quietMs; i++) push(ROOM)
    return { got, quietFrom }
  }
  test('without it, pauseMs ends the turn', () => {
    const { got, quietFrom } = drive(1400, () => {})
    const end = got.find(([e]) => e === 'end')!
    expect(end[1] - quietFrom).toBeGreaterThanOrEqual(1400)
    expect(end[1] - quietFrom).toBeLessThan(1400 + 3 * LEVEL_EVERY_MS)
  })
  test('a shorter pause set in the quiet (as the early words come back) ends it sooner; a longer one later', () => {
    const talked = 60 * LEVEL_EVERY_MS
    for (const ms of [1000, 2500]) {
      let set = false
      // Set 400 ms into the quiet, as EARLY_MS's transcript would.
      const { got, quietFrom } = drive(1400, (t, d) => { if (!set && t > talked + 400) { d.endAfter(ms); set = true } })
      const end = got.find(([e]) => e === 'end')!
      expect(end[1] - quietFrom).toBeGreaterThanOrEqual(ms)
      expect(end[1] - quietFrom).toBeLessThan(ms + 3 * LEVEL_EVERY_MS)
    }
  })
  test('forgotten when they talk on, and when the turn ends; ignored when nobody is talking', () => {
    const d = createTurnDetector({ pauseMs: 1400 })
    d.endAfter(5000) // nobody talking: no effect
    let t = 0
    const run = (db: number, ms: number) => { const got: [TurnEvent, number][] = []; for (let i = 0; i * LEVEL_EVERY_MS < ms; i++) { t += LEVEL_EVERY_MS; const e = d.push(db, t); if (e) got.push([e, t]) } return got }
    const talk = (ms: number) => { const got: [TurnEvent, number][] = []; for (let i = 0; i * LEVEL_EVERY_MS < ms; i++) { t += LEVEL_EVERY_MS; const e = d.push(i % 4 < 2 ? -20 : -30, t); if (e) got.push([e, t]) } return got }
    expect(talk(1500).map(([e]) => e)).toEqual(['start'])
    d.endAfter(3000)
    expect(run(ROOM, 500)).toEqual([])
    talk(500) // talked on: the 3000 is old news
    const q = t
    const end = run(ROOM, 2000).find(([e]) => e === 'end')!
    expect(end[1] - q).toBeLessThan(1400 + 3 * LEVEL_EVERY_MS)
    // The next turn starts from pauseMs too.
    talk(1500)
    const q2 = t
    const end2 = run(ROOM, 2000).find(([e]) => e === 'end')!
    expect(end2[1] - q2).toBeLessThan(1400 + 3 * LEVEL_EVERY_MS)
  })
})
