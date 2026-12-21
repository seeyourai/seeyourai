// How a Board lane is ordered, what a card says about its dates, and which Done cards show.
// Pure: dates are made from local parts and `now` is given, so nothing here reads the clock or
// depends on the machine's time zone.

import { describe, expect, test } from 'bun:test'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import type { BoardTask } from '../src/lib/core/board-model.ts'
import {
  cutLane, DEFAULT_SORT, dateLine, dateParts, DONE_SHOWN, followedDate, fullDate, fullDates, parseTaskDate, queueIndex, readSort, reorderable, SORT_KEY, sortLane, writeSort, type SortMode,
} from '../src/ui/board-sort.ts'

const task = (id: string, over: Partial<BoardTask> = {}): BoardTask =>
  ({ id, title: `Task ${id}`, status: 'To Do', assignee: [], labels: [], dependencies: [], created: '', updated: '', description: '', notes: '', comments: [], ...over })
const ids = (cards: BoardTask[]) => cards.map(c => c.id)
/** Local time, like the files'. */
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime()
const NOW = at(2026, 12, 5, 22, 0)

describe('reading a date from a task file', () => {
  test('date and time, date only, and ISO', () => {
    expect(parseTaskDate('2026-12-05 20:41')).toBe(at(2026, 12, 5, 20, 41))
    expect(parseTaskDate('2026-12-05')).toBe(at(2026, 12, 5))
    expect(parseTaskDate(' 2026-12-05T20:41 ')).toBe(at(2026, 12, 5, 20, 41))
    expect(parseTaskDate('2026-12-05T20:41:30Z')).toBe(Date.UTC(2026, 11, 5, 20, 41, 30))
    expect(parseTaskDate('2026-12-05T20:41+02:00')).toBe(Date.UTC(2026, 11, 5, 18, 41))
  })
  test('nothing, words and dates that do not exist are not dates', () => {
    for (const bad of [undefined, '', '  ', 'soon', '2026-13-01', '2026-02-30', '2026-12-05 25:00', '2026-12-05 20:61', '05/12/2026']) expect(parseTaskDate(bad)).toBeNull()
  })
})

describe('Priority', () => {
  test('yours first, then high to low to none, then last updated, then id', () => {
    const cards = [
      task('1', { priority: 'low', updated: '2026-12-05 10:00' }),
      task('2', { priority: 'high', updated: '2026-12-01 10:00' }),
      task('3', { assignee: ['@human'], priority: 'low', updated: '2026-11-01 10:00' }),
      task('4', { priority: 'medium', updated: '2026-12-02 10:00' }),
      task('5', { updated: '2026-12-09 10:00' }),
      task('6', { priority: 'high', updated: '2026-12-04 10:00' }),
    ]
    expect(ids(sortLane(cards, 'priority'))).toEqual(['3', '6', '2', '4', '1', '5'])
  })
  test("the person's own come first whatever the case or @, and one who is also given to a bot still counts", () => {
    const cards = [task('1', { priority: 'high' }), task('2', { assignee: ['Owner'] }), task('3', { assignee: ['@helperbot', '@me'] }), task('4', { assignee: ['@helperbot'], priority: 'high' })]
    expect(ids(sortLane(cards, 'priority'))).toEqual(['2', '3', '1', '4'])
  })
  test('a priority in capitals, or one that is not one, is read as the board reads it', () => {
    const cards = [task('1', { priority: 'urgent' }), task('2', { priority: 'HIGH' }), task('3', { priority: ' Medium ' })]
    expect(ids(sortLane(cards, 'priority'))).toEqual(['2', '3', '1'])
  })
  test('with no updated date it falls back to created; no date at all, or one that is not a date, goes last', () => {
    const cards = [
      task('1'),
      task('2', { created: '2026-12-03' }),
      task('3', { updated: 'yesterday', created: 'also not' }),
      task('4', { updated: '2026-12-04 09:00', created: '2026-01-01' }),
      task('5', { created: '2026-12-05 08:00' }),
    ]
    expect(ids(sortLane(cards, 'priority'))).toEqual(['5', '4', '2', '1', '3'])
  })
  test('the same in everything: by id, 2 before 10', () => {
    const cards = [task('task-10'), task('task-2'), task('task-1.1'), task('task-1')]
    expect(ids(sortLane(cards, 'priority'))).toEqual(['task-1', 'task-1.1', 'task-2', 'task-10'])
  })
  test('the Done lane is last updated first, whatever the priority or who it was for', () => {
    const cards = [
      task('1', { priority: 'high', assignee: ['@human'], updated: '2026-12-01 10:00' }),
      task('2', { priority: 'low', updated: '2026-12-05 10:00' }),
      task('3', { updated: '2026-12-03 10:00' }),
    ]
    expect(ids(sortLane(cards, 'priority', true))).toEqual(['2', '3', '1'])
    expect(ids(sortLane(cards, 'priority', false))).toEqual(['1', '2', '3'])
  })
  test('the lane it is given is not changed', () => {
    const cards = [task('2'), task('1')]
    sortLane(cards, 'priority')
    expect(ids(cards)).toEqual(['2', '1'])
  })
})

describe('Newest', () => {
  test('last updated first, created when never updated, no date last, then id; priority and who it is for do not count', () => {
    const cards = [
      task('1', { updated: '2026-12-01 10:00', priority: 'high', assignee: ['@human'] }),
      task('2', { updated: '2026-12-05 09:00' }),
      task('3', { created: '2026-12-04' }),
      task('4'),
      task('5', { updated: '2026-12-05 09:00' }),
    ]
    expect(ids(sortLane(cards, 'newest'))).toEqual(['2', '5', '3', '1', '4'])
  })
  test('a time of day breaks a tie on the date', () => {
    expect(ids(sortLane([task('1', { updated: '2026-12-05 09:00' }), task('2', { updated: '2026-12-05 17:30' }), task('3', { updated: '2026-12-05' })], 'newest'))).toEqual(['2', '1', '3'])
  })
})

describe('Oldest first', () => {
  test('created first, updated when it has no created date, no date last, then id', () => {
    const cards = [
      task('1', { created: '2026-12-05 10:00', updated: '2026-12-06 10:00' }),
      task('2', { created: '2026-11-01' }),
      task('3', { updated: '2026-11-15' }),
      task('4'),
      task('5', { created: 'never', updated: 'never' }),
      task('6', { created: '2026-11-01' }),
    ]
    expect(ids(sortLane(cards, 'oldest'))).toEqual(['2', '6', '3', '1', '4', '5'])
  })
  test('it follows created, not updated', () => {
    const cards = [task('1', { created: '2026-12-01', updated: '2026-12-02' }), task('2', { created: '2026-12-02', updated: '2026-12-09' })]
    expect(ids(sortLane(cards, 'oldest'))).toEqual(['1', '2'])
    expect(ids(sortLane(cards, 'newest'))).toEqual(['2', '1'])
  })
})

describe('Title', () => {
  test('A to Z whatever the case, numbers as numbers, then id', () => {
    const cards = [
      task('1', { title: 'zebra feed' }),
      task('2', { title: 'Apple order' }),
      task('3', { title: 'step 10' }),
      task('4', { title: 'Step 2' }),
      task('5', { title: 'apple order' }),
      task('6', { title: '  banana' }),
    ]
    expect(ids(sortLane(cards, 'title'))).toEqual(['2', '5', '6', '4', '3', '1'])
  })
  test('it ignores priority, who it is for and the dates', () => {
    const cards = [task('1', { title: 'B', priority: 'high' }), task('2', { title: 'A', priority: 'low', updated: '2020-01-01' })]
    expect(ids(sortLane(cards, 'title'))).toEqual(['2', '1'])
  })
})

describe('Queue', () => {
  test("is Backlog.md's own order: ordinal, those with one before those without, then priority high to low, then id", () => {
    const cards = [
      task('task-3'),
      task('task-2', { ordinal: 2000, priority: 'low' }),
      task('task-10', { ordinal: 1000 }),
      task('task-1', { ordinal: 2000, priority: 'high' }),
      task('task-4', { priority: 'medium' }),
      task('task-5', { priority: 'high' }),
      task('task-6', { ordinal: 2000, priority: 'low' }),
    ]
    expect(ids(sortLane(cards, 'queue'))).toEqual(['task-10', 'task-1', 'task-2', 'task-6', 'task-5', 'task-4', 'task-3'])
  })
  test("who a card is for, and how old it is, do not move it in the queue: position, then priority", () => {
    const cards = [task('2', { ordinal: 2, assignee: ['@human'] }), task('1', { ordinal: 1, updated: '2020-01-01' }), task('3', { ordinal: 1, priority: 'high', updated: '2019-01-01' })]
    expect(ids(sortLane(cards, 'queue'))).toEqual(['3', '1', '2'])
  })
  test('the Done lane is last updated first, whatever the positions', () => {
    const cards = [task('1', { ordinal: 1, updated: '2026-12-01' }), task('2', { ordinal: 2, updated: '2026-12-05' }), task('3', { ordinal: 3 })]
    expect(ids(sortLane(cards, 'queue', true))).toEqual(['2', '1', '3'])
  })
})

describe('moving in the queue', () => {
  const lane = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
  test('up one, down one, to the top: the place among the others', () => {
    expect(queueIndex(lane, 'c', 'up')).toBe(1)
    expect(queueIndex(lane, 'c', 'down')).toBe(3)
    expect(queueIndex(lane, 'c', 'top')).toBe(0)
    expect(queueIndex(lane, 'b', 'top')).toBe(0)
    expect(queueIndex(lane, 'b', 'up')).toBe(0)
  })
  test('where it already is, there is nothing to do', () => {
    expect(queueIndex(lane, 'a', 'up')).toBeNull()
    expect(queueIndex(lane, 'a', 'top')).toBeNull()
    expect(queueIndex(lane, 'd', 'down')).toBeNull()
    expect(queueIndex(lane, 'zz', 'up')).toBeNull()
    expect(queueIndex([{ id: 'only' }], 'only', 'down')).toBeNull()
  })
  test('only the Queue, and not its Done lane, can be put in another place', () => {
    expect(reorderable('queue', false)).toBe(true)
    expect(reorderable('queue', true)).toBe(false)
    for (const m of ['priority', 'newest', 'oldest', 'title'] as SortMode[]) expect(reorderable(m, false)).toBe(false)
  })
})

describe('the date a card says', () => {
  test('a recent update is told as an age, the creation as a day', () => {
    const t = task('1', { created: '2026-12-03 09:00', updated: '2026-12-05 20:00' })
    expect(dateParts(t, NOW)).toEqual([{ kind: 'updated', text: 'updated 2h ago' }, { kind: 'created', text: 'created Dec 3' }])
    expect(dateLine(t, NOW)).toBe('updated 2h ago · created Dec 3')
  })
  test('an update more than a week old is a day too; another year says the year', () => {
    expect(dateLine(task('1', { created: '2025-11-30', updated: '2026-11-20 10:00' }), NOW)).toBe('updated Nov 20 · created Nov 30, 2025')
  })
  test('under a minute is "just now"', () => {
    expect(dateLine(task('1', { created: '2026-12-01', updated: '2026-12-05 21:59' }), NOW)).toBe('updated 1m ago · created Dec 1')
    expect(dateLine(task('1', { created: '2026-12-01', updated: '2026-12-05 22:00' }), NOW)).toBe('updated just now · created Dec 1')
  })
  test('created and updated at the same moment: only "created"', () => {
    expect(dateLine(task('1', { created: '2026-12-05 20:41', updated: '2026-12-05 20:41' }), NOW)).toBe('created Dec 5')
    expect(dateLine(task('1', { created: '2026-12-05', updated: '2026-12-05 00:00' }), NOW)).toBe('created Dec 5')
  })
  test('one date: that one; none, or none that is a date: nothing, not a placeholder', () => {
    expect(dateLine(task('1', { created: '2026-12-03' }), NOW)).toBe('created Dec 3')
    expect(dateLine(task('1', { updated: '2026-12-05 21:00' }), NOW)).toBe('updated 1h ago')
    expect(dateLine(task('1', { created: '2026-12-03', updated: 'whenever' }), NOW)).toBe('created Dec 3')
    expect(dateLine(task('1', { updated: 'whenever' }), NOW)).toBe('')
    expect(dateParts(task('1'), NOW)).toEqual([])
    expect(dateLine(task('1', { created: '2026-02-30', updated: '' }), NOW)).toBe('')
  })
  test('an update from the future (a clock that ran ahead) is a day, not "in 3h"', () => {
    expect(dateLine(task('1', { created: '2026-12-01', updated: '2026-12-06 01:00' }), NOW)).toBe('updated Dec 6 · created Dec 1')
  })
  test('a whole hour or day has no "0m" or "0h" after it; a part one keeps both', () => {
    expect(dateLine(task('1', { created: '2026-11-30', updated: '2026-12-03 22:00' }), NOW)).toBe('updated 2d ago · created Nov 30')
    expect(dateLine(task('1', { created: '2026-11-30', updated: '2026-12-03 19:00' }), NOW)).toBe('updated 2d 3h ago · created Nov 30')
    expect(dateLine(task('1', { created: '2026-11-30', updated: '2026-12-05 20:30' }), NOW)).toBe('updated 1h 30m ago · created Nov 30')
  })
  test('both dates in full for the sheet; the same moment, or one missing, says it once', () => {
    expect(fullDates(task('1', { created: '2026-12-03 09:00', updated: '2026-12-05 20:00' }))).toEqual(['Created Dec 3, 2026, 09:00', 'Last updated Dec 5, 2026, 20:00'])
    expect(fullDates(task('1', { created: '2026-12-03 09:00', updated: '2026-12-03 09:00' }))).toEqual(['Created Dec 3, 2026, 09:00'])
    expect(fullDates(task('1', { updated: '2026-12-03' }))).toEqual(['Last updated Dec 3, 2026'])
    expect(fullDates(task('1', { created: 'x', updated: '' }))).toEqual([])
  })
  test('in full, for the sheet', () => {
    expect(fullDate('2026-12-05 20:41')).toBe('Dec 5, 2026, 20:41')
    expect(fullDate('2026-12-05')).toBe('Dec 5, 2026')
    expect(fullDate('')).toBe('')
    expect(fullDate('soon')).toBe('')
    expect(fullDate(undefined)).toBe('')
  })
  test('which date the order follows', () => {
    expect(followedDate('newest', false)).toBe('updated')
    expect(followedDate('oldest', false)).toBe('created')
    expect(followedDate('priority', true)).toBe('updated')
    expect(followedDate('priority', false)).toBeNull()
    expect(followedDate('title', false)).toBeNull()
    expect(followedDate('queue', true)).toBeNull()
    expect(followedDate('queue', false)).toBeNull()
  })
})

describe('a long Done lane', () => {
  const lane = Array.from({ length: 14 }, (_, i) => i)
  test('shows the first 10 and says how many are left out', () => {
    expect(cutLane(lane, true, false)).toEqual({ shown: lane.slice(0, DONE_SHOWN), hidden: 4 })
  })
  test('opened, it shows all of them', () => expect(cutLane(lane, true, true)).toEqual({ shown: lane, hidden: 0 }))
  test('exactly 10, or fewer, is not cut', () => {
    expect(cutLane(lane.slice(0, 10), true, false).hidden).toBe(0)
    expect(cutLane(lane.slice(0, 3), true, false).shown).toHaveLength(3)
  })
  test('another lane is never cut', () => expect(cutLane(lane, false, false)).toEqual({ shown: lane, hidden: 0 }))
})

describe('the remembered choice', () => {
  test('Queue until another is chosen; then that one', () => {
    const kv = memoryKV()
    expect(readSort(kv)).toBe('queue')
    expect(DEFAULT_SORT).toBe('queue')
    for (const m of ['newest', 'oldest', 'title', 'priority', 'queue'] as SortMode[]) {
      writeSort(kv, m)
      expect(readSort(kv)).toBe(m)
    }
    expect(kv.dump()).toEqual({ [SORT_KEY]: 'queue' })
  })
  test('something that is not a choice reads as the default', () => {
    expect(readSort(memoryKV({ [SORT_KEY]: 'random' }))).toBe('queue')
    expect(readSort(memoryKV({ [SORT_KEY]: '' }))).toBe('queue')
  })
})
