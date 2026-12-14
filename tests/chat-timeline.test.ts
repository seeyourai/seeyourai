// The Chat view's timeline (src/ui/chat-timeline.ts, chat-people.ts): which messages are "us" and
// which are background, how a run of background folds, the chips, a merged turn drawn once, and
// names instead of chat numbers. Pure: no page, no clock, no timers.

import { describe, expect, test } from 'bun:test'
import { partiesOf, telegramPerson, whoOf } from '../src/ui/chat-people.ts'
import {
  buildTimeline, promptOf, readShowSchedules, runsLine, cadenceOf, saveShowSchedules, filterKey, filterLabel, FILTERS, foldLabel, isUs, parseFilter, previewOf, readFilter, saveFilter, showsChatFilter,
  type ChatFilter, type TimelineEntry,
} from '../src/ui/chat-timeline.ts'
import type { ChannelItem } from '../src/ui/chat-activity.ts'

const T0 = Date.parse('2026-12-04T15:00:00Z')
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString()
const line = (id: string, direction: 'in' | 'out', text: string, sec: number) => ({ id, direction, text, ts: at(sec) })
const item = (key: string, sec: number, o: Partial<ChannelItem>): ChannelItem =>
  ({ key, ts: at(sec), source: 'mail', direction: 'in', text: key, ...o })
const mine = (key: string, sec: number, o: Partial<ChannelItem> = {}) =>
  item(key, sec, { source: 'telegram', from: 'Alex', operator: true, ...o })
const other = (key: string, sec: number, o: Partial<ChannelItem> = {}) =>
  item(key, sec, { source: 'telegram', from: 'Jordan', ...o })
const mail = (key: string, sec: number, o: Partial<ChannelItem> = {}) => item(key, sec, { source: 'mail', from: 'beta', ...o })
const tick = (key: string, sec: number, o: Partial<ChannelItem> = {}) => item(key, sec, { source: 'schedule', from: 'plant-check', ...o })

/** A short picture of a timeline: b = bubble, e = event, f<N> = fold of N; the key after a colon. */
const shape = (es: TimelineEntry<{ id: string; ts: string; direction: 'in' | 'out'; text: string }>[]) =>
  es.map(e => (e.kind === 'fold' ? `f${e.items.length}` : e.kind === 'runs' ? `r${e.items.length}` : `${e.kind[0]}:${e.kind === 'bubble' ? e.line?.id ?? e.item?.key : e.item.key}`))

describe('who is us', () => {
  test('only the operator’s own Telegram chat; another person, mail and schedules are background', () => {
    expect(isUs(mine('a', 1))).toBe(true)
    expect(isUs(other('b', 1))).toBe(false)
    expect(isUs(mail('c', 1))).toBe(false)
    expect(isUs(tick('d', 1))).toBe(false)
    // The flag is the host's word for it: a mail that carries it is still mail.
    expect(isUs(mail('e', 1, { operator: true }))).toBe(false)
  })
})

describe('buildTimeline', () => {
  const lines = [line('w1', 'in', 'hello', 10), line('w2', 'out', 'hi there', 20)]

  test('web lines and the operator’s Telegram are bubbles, in time order, tagged by channel', () => {
    const es = buildTimeline(lines, [mine('t1', 15, { text: 'from my phone' }), mine('t2', 30, { direction: 'out', from: undefined, text: 'the bot answers' })])
    expect(shape(es)).toEqual(['b:w1', 'b:t1', 'b:w2', 'b:t2'])
    expect(es.map(e => (e.kind === 'bubble' ? e.channels : null))).toEqual([['web'], ['telegram'], ['web'], ['telegram']])
  })

  test('mail, schedules and other people’s Telegram are background events, between the bubbles', () => {
    const es = buildTimeline(lines, [mail('m1', 5), other('o1', 15), tick('s1', 25)], { filter: 'all' })
    expect(shape(es)).toEqual(['e:m1', 'b:w1', 'e:o1', 'b:w2', 'e:s1'])
  })

  test('a run of background events folds into one, a lone one stays a line; bubbles break runs', () => {
    const es = buildTimeline(lines, [mail('m1', 1), tick('s1', 2), mail('m2', 3), other('o1', 12), mail('m3', 25), mail('m4', 26), tick('s2', 27)])
    expect(shape(es)).toEqual(['f3', 'b:w1', 'e:o1', 'b:w2', 'f3'])
    const fold = es[0]!
    expect(fold.kind === 'fold' && fold.items.map(i => i.key)).toEqual(['m1', 's1', 'm2'])
    expect(foldLabel(3)).toBe('+3 background events')
    expect(foldLabel(1)).toBe('+1 background event')
  })

  test('with no other channels it is the thread, every line a web bubble', () => {
    expect(shape(buildTimeline(lines, []))).toEqual(['b:w1', 'b:w2'])
  })

  describe('the chips', () => {
    const items = [mine('t1', 12), other('o1', 13), mail('m1', 14), mail('m2', 15), tick('s1', 16), tick('s2', 17)]
    const run = (f: ChatFilter) => shape(buildTimeline(lines, items, { filter: f }))

    test('All: everything, with the background folded', () => {
      expect(run('all')).toEqual(['b:w1', 'b:t1', 'f3', 'r2', 'b:w2'])
    })
    test('Just us: the web thread and the operator’s Telegram, no background at all', () => {
      expect(run('us')).toEqual(['b:w1', 'b:t1', 'b:w2'])
    })
    test('Telegram: Telegram only, the operator’s as a bubble and others’ as slim rows, not folded', () => {
      expect(run('telegram')).toEqual(['b:t1', 'e:o1'])
    })
    test('Mail and Schedules: just those, one slim row each; a schedule run of fires is one ran-N-times row', () => {
      expect(run('mail')).toEqual(['e:m1', 'e:m2'])
      expect(run('schedule')).toEqual(['r2'])
    })
  })

  test('an unreadable time goes last and nothing is lost', () => {
    const es = buildTimeline(lines, [mail('bad', 0, { ts: 'later, maybe' })], { filter: 'all' })
    expect(shape(es)).toEqual(['b:w1', 'b:w2', 'e:bad'])
  })
})

describe('a turn answered on two channels is one bubble', () => {
  const web = line('w2', 'out', 'Done.  I will ping you at 4:00.', 20)
  test('the same words on the web and on the operator’s Telegram, seconds apart: one bubble tagged with both', () => {
    const tg = mine('t9', 22, { direction: 'out', from: undefined, text: 'Done. I will ping you at 4:00.' })
    const es = buildTimeline([web], [tg])
    expect(shape(es)).toEqual(['b:w2'])
    expect(es[0]!.kind === 'bubble' && es[0]!.channels).toEqual(['web', 'telegram'])
  })
  test('only the view merges: the inputs are not changed', () => {
    const items = [mine('t9', 22, { direction: 'out', text: 'Done. I will ping you at 4:00.' })]
    const before = JSON.stringify([[web], items])
    buildTimeline([web], items)
    expect(JSON.stringify([[web], items])).toBe(before)
  })
  test('different words, or far apart in time, are two bubbles', () => {
    expect(shape(buildTimeline([web], [mine('t', 22, { direction: 'out', text: 'Something else' })]))).toEqual(['b:w2', 'b:t'])
    expect(shape(buildTimeline([web], [mine('t', 20 + 600, { direction: 'out', text: web.text })]))).toEqual(['b:w2', 'b:t'])
  })
  test('on the Telegram chip there is no web line to merge into, so it stays', () => {
    expect(shape(buildTimeline([web], [mine('t9', 22, { direction: 'out', text: web.text })], { filter: 'telegram' }))).toEqual(['b:t9'])
  })
  test('one web line answers one Telegram send, not two', () => {
    const a = mine('a', 21, { direction: 'out', text: web.text })
    const b = mine('b', 23, { direction: 'out', text: web.text })
    expect(shape(buildTimeline([web], [a, b]))).toEqual(['b:w2', 'b:b'])
  })
  test('someone else’s Telegram reply with the same words is not merged', () => {
    const stranger = other('x', 22, { direction: 'out', to: 'Jordan', text: web.text })
    expect(shape(buildTimeline([web], [stranger]))).toEqual(['b:w2', 'e:x'])
  })
})

describe('the chip is remembered per bot', () => {
  const store = () => {
    const m = new Map<string, string>()
    return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v) }, m }
  }
  test('each bot has its own, and the first time is All', () => {
    const kv = store()
    expect(readFilter(kv, 'alpha')).toBe('all')
    saveFilter(kv, 'alpha', 'us')
    saveFilter(kv, 'beta', 'mail')
    expect([readFilter(kv, 'alpha'), readFilter(kv, 'beta'), readFilter(kv, 'gamma')]).toEqual(['us', 'mail', 'all'])
    expect(kv.m.get(filterKey('alpha'))).toBe('us')
  })
  test('something stored that is no chip (an old build, a typo) is All', () => {
    expect(parseFilter('everything')).toBe('all')
    expect(parseFilter(null)).toBe('all')
    for (const f of FILTERS) expect(parseFilter(f.id)).toBe(f.id)
  })
  test('the choices are, in order: All, Just us, Telegram, Buzz, Mail, Schedules', () => {
    expect(FILTERS.map(f => f.label)).toEqual(['All', 'Just us', 'Telegram', 'Buzz', 'Mail', 'Schedules'])
  })
  test("the filter's button says the chosen one", () => {
    expect(filterLabel('all')).toBe('All')
    expect(filterLabel('us')).toBe('Just us')
    expect(filterLabel('schedule')).toBe('Schedules')
    expect(filterLabel('nonsense' as ChatFilter)).toBe('All')
  })
  test('the filter shows on the Chat tab only, and only for a bot that can have other channels', () => {
    expect(showsChatFilter('chat', true)).toBe(true)
    expect(showsChatFilter('chat', false)).toBe(false)
    for (const tab of ['board', 'activity', 'schedules', 'memory', 'settings']) expect(showsChatFilter(tab, true)).toBe(false)
  })
})

describe('names, never chat numbers', () => {
  test('a name is shown; a number is a neutral label, and a group number a group', () => {
    expect(telegramPerson('Jordan')).toBe('Jordan')
    expect(telegramPerson('111222333')).toBe('Telegram user')
    expect(telegramPerson('-100987654')).toBe('Telegram group')
    expect(telegramPerson(undefined)).toBe('Telegram user')
    expect(telegramPerson('  ')).toBe('Telegram user')
  })
  test('the operator is "you" on Telegram too; the bot is named on its side', () => {
    expect(partiesOf(mine('a', 1), 'alpha', 'you')).toEqual({ from: 'you', to: 'alpha' })
    expect(partiesOf(mine('a', 1, { direction: 'out', from: undefined, to: '111222333' }), 'alpha', 'you')).toEqual({ from: 'alpha', to: 'you' })
  })
  test('the bug that showed "→ 111222333": a reply to a number reads "to Telegram user"', () => {
    const reply = other('r', 1, { direction: 'out', from: undefined, to: '111222333' })
    expect(whoOf(reply, 'alpha', 'you')).toBe('to Telegram user')
    expect(partiesOf(reply, 'alpha', 'you').to).not.toMatch(/\d/)
  })
  test('mail is between bots by their names; a schedule is named for itself', () => {
    expect(partiesOf(mail('m', 1), 'alpha', 'you')).toEqual({ from: 'beta', to: 'alpha' })
    expect(partiesOf(mail('m', 1, { direction: 'out', from: undefined, to: 'beta@laptop' }), 'alpha', 'you')).toEqual({ from: 'alpha', to: 'beta@laptop' })
    expect(whoOf(tick('s', 1), 'alpha', 'you')).toBe('plant-check')
  })
})

describe('the one line of a background row', () => {
  test('a mail shows its subject; anything else its first words, on one line, cut with an ellipsis', () => {
    expect(previewOf(mail('m', 1, { subject: 'Parcel locker code', text: 'long body' }))).toBe('Parcel locker code')
    expect(previewOf(other('o', 1, { text: 'first line\n\n  second   line' }))).toBe('first line second line')
    // A schedule shows what it was told to do, not the scheduler's header.
    expect(previewOf(tick('s', 1, { text: '[scheduled-tick 2026-12-04 15:00, run r1] Time to run the "plant-check" schedule.\n\nLook at the soil sensor.' }))).toBe('Look at the soil sensor.')
    expect(previewOf(tick('s', 1, { text: 'no header here' }))).toBe('no header here')
    const cut = previewOf(other('o', 1, { text: 'x'.repeat(300) }), 20)
    expect(cut.length).toBe(20)
    expect(cut.endsWith('…')).toBe(true)
  })
})

describe('what the schedule chip says', () => {
  test('one run, many runs, and runs at the same time', () => {
    expect(runsLine(['10:00 AM'])).toBe('ran at 10:00 AM')
    expect(runsLine(['10:00 AM', '11:00 AM', '2:00 PM'])).toBe('3 runs since the last message · 10:00 AM–2:00 PM')
    expect(runsLine(['10:00 AM', '10:00 AM'])).toBe('2 runs since the last message · 10:00 AM')
    expect(runsLine(['', ''])).toBe('2 runs since the last message')
  })
  test('cadence phrases for common crons; nothing for odd ones', () => {
    expect(cadenceOf('*/5 * * * *')).toBe('every 5 minutes')
    expect(cadenceOf('* * * * *')).toBe('every minute')
    expect(cadenceOf('0 * * * *')).toBe('hourly')
    expect(cadenceOf('15 */2 * * *')).toBe('every 2 hours')
    expect(cadenceOf('0 21 * * *')).toBe('daily at 9:00 PM')
    expect(cadenceOf('30 0 * * *')).toBe('daily at 12:30 AM')
    expect(cadenceOf('0 8 * * 1-5')).toBe('weekdays at 8:00 AM')
    expect(cadenceOf('0 9 * * 6,0')).toBe('weekends at 9:00 AM')
    expect(cadenceOf('0 9 * * 1')).toBe('Mondays at 9:00 AM')
    for (const odd of ['', null, undefined, '0 9 1 * *', '0 9 * 3 *', '0,30 9 * * *', '0 9-17 * * *', '*/0 * * * *', '61 9 * * *', '0 9 * * 1,3', '0 9 * *']) expect(cadenceOf(odd)).toBe('')
  })
})

describe('schedule runs in the chat', () => {
  const ran = (key: string, sec: number, name = 'plant-check') => tick(key, sec, { from: name, text: `[scheduled-tick] Time to run the "${name}" schedule\n\nWater the ferns.` })
  const lines = [line('l1', 'in', 'hi', 0), line('l2', 'out', 'hello', 600)]

  test('a lone run stays one event; runs of one schedule with nothing between are one "ran N times" entry', () => {
    const one = buildTimeline(lines, [ran('a', 100)])
    expect(one.map(e => e.kind)).toEqual(['bubble', 'event', 'bubble'])
    const many = buildTimeline(lines, [ran('a', 100), ran('b', 200), ran('c', 300)])
    expect(many.map(e => e.kind)).toEqual(['bubble', 'runs', 'bubble'])
    const r = many[1]!
    expect(r.kind === 'runs' && r.items.length).toBe(3)
    expect(r.kind === 'runs' && r.schedule).toBe('plant-check')
  })
  test('a message between, or a different schedule, breaks the run', () => {
    const es = buildTimeline(lines, [ran('a', -10), ran('b', 100), ran('c', 700), ran('d', 710, 'other')])
    expect(es.map(e => e.kind)).toEqual(['event', 'bubble', 'event', 'bubble', 'fold'])
  })
  test('the prompt for a tap has no scheduler header; no copy is stored', () => {
    expect(promptOf(ran('a', 1))).toBe('Water the ferns.')
  })
  test('showSchedules false hides runs on every chip but Schedules', () => {
    const its = [ran('a', 100), ran('b', 200), mail('m', 300)]
    expect(buildTimeline(lines, its, { showSchedules: false }).some(e => e.kind === 'runs' || (e.kind === 'event' && e.item.source === 'schedule'))).toBe(false)
    expect(buildTimeline(lines, its, { showSchedules: false, filter: 'schedule' }).some(e => e.kind === 'runs')).toBe(true)
  })
  test('the choice is kept per browser; shown by default', () => {
    const m = new Map<string, string>()
    const kv = { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v) }
    expect(readShowSchedules(kv)).toBe(true)
    saveShowSchedules(kv, false)
    expect(readShowSchedules(kv)).toBe(false)
    saveShowSchedules(kv, true)
    expect(readShowSchedules(kv)).toBe(true)
  })
})
