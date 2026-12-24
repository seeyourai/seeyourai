// The board timeline: the sentence for each kind of change, the filter, the day groups (with a clock
// the test sets), the card link, the pages put together, and what the list draws for them.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FEED_KINDS, type FeedEvent, type FeedKind } from '../src/board/feed-event.ts'
import { activityHref, activityViewOf, jobsFilterOf, jobsHref } from '../src/ui/activity-view.ts'
import { byLabel, cardHref, dayLabel, detailsOf, feedUrl, groupByDay, joinPages, olderCursor, sentenceOf, statusEvents } from '../src/ui/board-timeline.ts'

const ev = (kind: FeedKind, o: Partial<FeedEvent> = {}): FeedEvent =>
  ({ ts: '2026-12-06T15:00:00.000Z', bot: 'alphabot', id: 'task-3', title: 'Water the ferns', kind, by: 'bot', ...o })

/** What each kind says, as the lead before the title and the tail after it. */
const CASES: [string, FeedEvent, string, string][] = [
  ['started', ev('status', { from: 'To Do', to: 'In Progress' }), 'Started: ', ''],
  ['finished', ev('status', { from: 'In Progress', to: 'Done' }), 'Finished: ', ''],
  ['moved to the queue', ev('status', { from: 'In Progress', to: 'To Do' }), 'Moved to Queue: ', ''],
  ['moved on a board with its own lanes', ev('status', { from: 'Todo', to: 'Review' }), 'Moved to Review: ', ''],
  ['added', ev('added', { to: 'To Do' }), 'New card in Queue: ', ''],
  ['added with no status', ev('added'), 'New card: ', ''],
  ['removed', ev('removed', { from: 'To Do' }), 'Removed: ', ''],
  ['an idea removed', ev('removed', { from: 'idea' }), 'Idea removed: ', ''],
  ['renamed', ev('title', { from: 'Water ferns', to: 'Water the ferns' }), 'Renamed: ', ' (was “Water ferns”)'],
  ['priority', ev('priority', { from: 'high', to: 'low' }), 'Priority high → low: ', ''],
  ['assigned to a bot', ev('assignee', { from: 'nobody', to: '@betabot' }), 'Assigned to betabot: ', ''],
  ['assigned to two', ev('assignee', { from: 'nobody', to: '@betabot, @alphabot' }), 'Assigned to betabot, alphabot: ', ''],
  ['waiting on you', ev('assignee', { from: '@alphabot', to: '@human' }), 'Waiting on you: ', ''],
  ['waiting on you (another word for the person)', ev('assignee', { from: '@alphabot', to: '@alphabot, @owner' }), 'Waiting on you: ', ''],
  ['unassigned', ev('assignee', { from: '@alphabot', to: 'nobody' }), 'Unassigned: ', ''],
  ['labels', ev('labels', { from: 'none', to: 'garden, urgent' }), 'Labels now garden, urgent: ', ''],
  ['labels cleared', ev('labels', { from: 'garden', to: 'none' }), 'Labels cleared: ', ''],
  ['dependencies', ev('dependencies', { from: 'none', to: 'task-1' }), 'Now depends on task-1: ', ''],
  ['dependencies cleared', ev('dependencies', { from: 'task-1', to: 'none' }), 'Dependencies cleared: ', ''],
  ['up the queue', ev('reorder', { from: '3', to: '1' }), 'Moved up the queue (3 → 1): ', ''],
  ['down the queue', ev('reorder', { from: '1', to: '3' }), 'Moved down the queue (1 → 3): ', ''],
  ['a reorder with no numbers', ev('reorder'), 'Moved in the queue: ', ''],
  ['a note', ev('note', { text: 'Waiting for the delivery.' }), 'Note on ', ''],
  ['the description edited', ev('description', { text: 'description changed' }), 'Edited the description: ', ''],
  ['the notes edited', ev('description', { text: 'notes changed' }), 'Edited the notes: ', ''],
  ['an idea', ev('idea', { id: 'draft-1' }), 'Idea noted: ', ''],
  ['accepted', ev('accepted', { from: 'draft-1', to: 'task-9' }), 'Accepted into the queue: ', ''],
  ['sent back', ev('sent-back', { from: 'task-9', to: 'draft-1' }), 'Sent back to ideas: ', ''],
  ['learned', ev('learning', { change: 'learned', title: 'Answer in one paragraph.' }), 'Learned: ', ''],
  ['learned on its own', ev('learning', { change: 'auto' }), 'Learned on its own: ', ''],
  ['kept after review', ev('learning', { change: 'kept' }), 'Kept after review: ', ''],
  ['proposed', ev('learning', { change: 'proposed' }), 'Proposed (to review): ', ''],
  ['a skill the dream proposed', ev('learning', { change: 'proposed', from: 'dream-skill', title: 'drawing-logos' }), 'New skill proposed: ', ''],
  ['declined', ev('learning', { change: 'declined' }), 'Declined: ', ''],
  ['taken back', ev('learning', { change: 'flagged' }), 'Taken back: ', ''],
  ['restored', ev('learning', { change: 'restored' }), 'Restored: ', ''],
  ['held', ev('learning', { change: 'held', title: '' }), 'A change is held for your review. ', ''],
  ['the nightly dream', ev('learning', { change: 'dream' }), 'Nightly dream: ', ''],
]

describe('the sentence for each kind', () => {
  for (const [name, e, lead, tail] of CASES) {
    test(name, () => {
      const s = sentenceOf(e)
      expect(s.lead).toBe(lead)
      expect(s.tail).toBe(tail)
    })
  }
  test('every kind the feed can hold has a sentence above', () => {
    const covered = new Set(CASES.map(([, e]) => e.kind))
    for (const k of FEED_KINDS) expect(covered.has(k)).toBe(true)
  })
  test('a note carries its text; the sentence is not the text', () => {
    expect(sentenceOf(ev('note', { text: 'Waiting for the delivery.' })).text).toBe('Waiting for the delivery.')
    expect(sentenceOf(ev('title', { from: 'a', to: 'b' })).text).toBeUndefined()
  })
  test("the board's own statuses name the lane, and decide what is finished", () => {
    const lanes = ['Backlog', 'Doing', 'Shipped']
    expect(sentenceOf(ev('status', { to: 'Shipped' }), lanes).lead).toBe('Finished: ')
    expect(sentenceOf(ev('status', { to: 'Doing' }), lanes).lead).toBe('Started: ')
    expect(sentenceOf(ev('status', { to: 'Backlog' }), lanes).lead).toBe('Moved to Backlog: ')
    // The three default statuses are called what the Board calls them.
    expect(sentenceOf(ev('status', { to: 'To Do' }), ['To Do', 'In Progress', 'Done']).lead).toBe('Moved to Queue: ')
  })
  test('an unknown kind from a newer harness still reads as a line', () => {
    expect(sentenceOf(ev('something-new' as FeedKind)).lead).toBe('Changed: ')
  })
})

describe('what is strong', () => {
  test('only a status change', () => {
    for (const k of FEED_KINDS.filter(k => k !== 'learning')) expect(sentenceOf(ev(k)).strong).toBe(k === 'status')
  })
  test('finished and started are toned; a plain move is not', () => {
    expect(sentenceOf(ev('status', { to: 'Done' })).tone).toBe('done')
    expect(sentenceOf(ev('status', { to: 'In Progress' })).tone).toBe('start')
    expect(sentenceOf(ev('status', { to: 'To Do' })).tone).toBeUndefined()
  })
})

describe('the reason', () => {
  test('a reason is shown; a blank one is not', () => {
    expect(sentenceOf(ev('status', { to: 'Done', why: 'The plumber replied.' })).why).toBe('The plumber replied.')
    expect(sentenceOf(ev('status', { to: 'Done', why: '   ' })).why).toBeUndefined()
    expect(sentenceOf(ev('status', { to: 'Done' })).why).toBeUndefined()
  })
})

describe('who made it', () => {
  test('the bot, the person, and nothing when unknown', () => {
    expect(byLabel('bot')?.word).toBe('agent')
    expect(byLabel('person')?.word).toBe('you')
    expect(byLabel('unknown')).toBeNull()
    expect(byLabel(undefined)).toBeNull()
  })
})

describe('the lines listed', () => {
  const events = [ev('note'), ev('status', { to: 'Done' }), ev('priority'), ev('status', { to: 'In Progress' })]
  test('only status lines, in order', () => expect(statusEvents(events).map(e => e.kind)).toEqual(['status', 'status']))
  test('it never changes the list it is given', () => {
    const before = events.length
    statusEvents(events)
    expect(events.length).toBe(before)
  })
})

describe('the details a status line opens to', () => {
  const at = (h: number, kind: FeedKind, o: Partial<FeedEvent> = {}) => ev(kind, { ts: new Date(Date.UTC(2026, 11, 6, h)).toISOString(), ...o })
  const feed = [ // newest first, as the feed comes
    at(15, 'status', { to: 'Done' }),
    at(14, 'note', { text: 'second note' }),
    at(13, 'description', { text: 'plan changed' }),
    at(12, 'status', { to: 'In Progress' }),
    at(11, 'note', { text: 'before it started' }),
    at(10, 'added', { to: 'To Do' }),
    at(14, 'note', { id: 'task-9', text: 'another card' }),
    at(14, 'note', { bot: 'betabot', text: 'another bot, same id' }),
  ]
  test('the same card\'s other lines since its previous status change, oldest first', () => {
    expect(detailsOf(feed, feed[0]!).map(e => e.text)).toEqual(['plan changed', 'second note'])
  })
  test('the first status change gets everything before it', () => {
    expect(detailsOf(feed, feed[3]!).map(e => e.kind)).toEqual(['added', 'note'])
  })
  test('other cards and other bots are left out, and so are status lines', () => {
    const all = detailsOf(feed, feed[0]!)
    expect(all.every(e => e.bot === 'alphabot' && e.id === 'task-3' && e.kind !== 'status')).toBe(true)
  })
  test('a status line with nothing in between has no details', () => {
    expect(detailsOf([at(12, 'status'), at(9, 'status')], at(12, 'status'))).toEqual([])
    expect(detailsOf([], at(12, 'status'))).toEqual([])
  })
  test('lines after the row are not its details', () => {
    expect(detailsOf(feed, feed[3]!).some(e => e.text === 'second note')).toBe(false)
  })
  test('it never changes the list it is given', () => {
    const before = feed.map(e => e.ts)
    detailsOf(feed, feed[0]!)
    expect(feed.map(e => e.ts)).toEqual(before)
  })
})

describe('lines after a card\'s newest status line', () => {
  const at = (h: number, kind: FeedKind, o: Partial<FeedEvent> = {}) => ev(kind, { ts: new Date(Date.UTC(2026, 11, 6, h)).toISOString(), ...o })
  test('a note after the newest status line is under that line, in time order', () => {
    const feed = [at(14, 'note', { text: 'after 2' }), at(13, 'note', { text: 'after 1' }), at(12, 'status', { to: 'In Progress' })]
    expect(detailsOf(feed, feed[2]!).map(e => e.text)).toEqual(['after 1', 'after 2'])
  })
  test('one status row with lines on both sides gets both', () => {
    const feed = [at(14, 'note', { text: 'after' }), at(12, 'status', { to: 'In Progress' }), at(11, 'note', { text: 'before' })]
    expect(detailsOf(feed, feed[1]!).map(e => e.text)).toEqual(['before', 'after'])
  })
  test('an older status row does not take the lines after the newer one', () => {
    const feed = [at(16, 'note', { text: 'last' }), at(15, 'status', { to: 'Done' }), at(13, 'note', { text: 'middle' }), at(12, 'status', { to: 'In Progress' }), at(11, 'note', { text: 'first' })]
    expect(detailsOf(feed, feed[1]!).map(e => e.text)).toEqual(['middle', 'last'])
    expect(detailsOf(feed, feed[3]!).map(e => e.text)).toEqual(['first'])
  })
  test('two cards interleaved keep their own lines', () => {
    const feed = [
      at(15, 'note', { id: 'task-9', text: 'b after' }), at(14, 'note', { text: 'a after' }),
      at(13, 'status', { id: 'task-9', to: 'In Progress' }), at(12, 'status', { to: 'In Progress' }),
    ]
    expect(detailsOf(feed, feed[3]!).map(e => e.text)).toEqual(['a after'])
    expect(detailsOf(feed, feed[2]!).map(e => e.text)).toEqual(['b after'])
  })
  test('no line is under two rows', () => {
    const feed = [at(16, 'note', { text: 'n4' }), at(15, 'status', { to: 'Done' }), at(14, 'note', { text: 'n3' }), at(13, 'status', { to: 'In Progress' }), at(12, 'note', { text: 'n2' }), at(11, 'description', { text: 'n1' })]
    const seen = feed.filter(e => e.kind === 'status').flatMap(r => detailsOf(feed, r))
    expect(seen.length).toBe(4)
    expect(new Set(seen).size).toBe(4)
  })
})

describe('days', () => {
  // A clock the test sets: Sunday 6 December 2026, 21:30 in the viewer's own time.
  const now = new Date(2026, 11, 6, 21, 30)
  const at = (month: number, day: number, h: number, m = 0) => new Date(2026, month, day, h, m).toISOString()
  const events = [
    ev('status', { ts: at(11, 6, 20, 5), id: 'a' }),
    ev('note', { ts: at(11, 6, 0, 10), id: 'b' }), // just after midnight: still today
    ev('status', { ts: at(11, 5, 23, 55), id: 'c' }), // just before it: yesterday
    ev('status', { ts: at(11, 5, 9), id: 'd' }),
    ev('added', { ts: at(10, 30, 9), id: 'e' }),
  ]
  test('Today, Yesterday, then a date; newest first stays newest first', () => {
    const g = groupByDay(events, now)
    expect(g.map(x => x.label).slice(0, 2)).toEqual(['Today', 'Yesterday'])
    expect(g[2]!.label).toContain('30')
    expect(g.map(x => x.events.map(e => e.id))).toEqual([['a', 'b'], ['c', 'd'], ['e']])
  })
  test('the labels', () => {
    expect(dayLabel(new Date(2026, 11, 6, 3), now)).toBe('Today')
    expect(dayLabel(new Date(2026, 11, 5, 23, 59), now)).toBe('Yesterday')
    const older = dayLabel(new Date(2026, 10, 30), now)
    expect(older).not.toBe('Today')
    expect(older).not.toBe('Yesterday')
    expect(older).toContain('30')
    expect(older).not.toContain('2026') // this year: no year
    expect(dayLabel(new Date(2025, 10, 30), now)).toContain('2025')
  })
  test('the clock decides: a day later, today is yesterday', () => {
    const tomorrow = new Date(2026, 11, 7, 8, 0)
    const g = groupByDay(events, tomorrow).map(x => x.label)
    expect(g[0]).toBe('Yesterday')
    expect(g[1]).not.toBe('Yesterday')
    expect(g[1]).not.toBe('Today')
  })
  test('across the month end: the 1st is yesterday of the 2nd', () => {
    const g = groupByDay([ev('status', { ts: at(11, 1, 12) })], new Date(2026, 11, 2, 9))
    expect(g[0]!.label).toBe('Yesterday')
  })
  test('no lines, no groups; a line with no readable time is left out', () => {
    expect(groupByDay([], now)).toEqual([])
    expect(groupByDay([ev('note', { ts: 'not a time' })], now)).toEqual([])
  })
})

describe('the card link', () => {
  test('opens that card\'s page', () => {
    expect(cardHref(ev('status', { bot: 'betabot', id: 'task-7' }))).toBe('/bot/betabot/task/task-7')
    expect(cardHref(ev('note', { id: 'task-10.2' }))).toBe('/bot/alphabot/task/task-10.2')
  })
  test('an accepted card opens as the task it became', () => {
    expect(cardHref(ev('accepted', { id: 'task-9', from: 'draft-1', to: 'task-9' }))).toBe('/bot/alphabot/task/task-9')
  })
  test('a card that is gone, or was only an idea, goes to the board', () => {
    expect(cardHref(ev('removed', { id: 'task-3' }))).toBe('/bot/alphabot/board')
    expect(cardHref(ev('idea', { id: 'draft-1' }))).toBe('/bot/alphabot/board')
    expect(cardHref(ev('sent-back', { id: 'draft-1' }))).toBe('/bot/alphabot/board')
  })
  test('a bot name that needs encoding is encoded', () => {
    expect(cardHref(ev('status', { bot: 'a b', id: 'task-1' }))).toBe('/bot/a%20b/task/task-1')
  })
})

describe('pages', () => {
  test('the address: one bot, or every bot', () => {
    expect(feedUrl('alphabot')).toBe('/api/bot/alphabot/board/feed')
    expect(feedUrl(undefined, { limit: 50 })).toBe('/api/board/feed?limit=50')
    expect(feedUrl('alphabot', { limit: 50, before: '2026-12-06T10:00:00.000Z' })).toBe('/api/bot/alphabot/board/feed?limit=50&before=2026-12-06T10%3A00%3A00.000Z')
  })
  test('one card\'s lines: `id`, on a bot\'s feed only', () => {
    expect(feedUrl('alphabot', { limit: 50, id: 'task-7' })).toBe('/api/bot/alphabot/board/feed?limit=50&id=task-7')
    expect(feedUrl('alphabot', { id: 'TASK 7/1' })).toBe('/api/bot/alphabot/board/feed?id=TASK+7%2F1')
    expect(feedUrl(undefined, { limit: 50, id: 'task-7' })).toBe('/api/board/feed?limit=50')
  })
  const at = (h: number, id: string) => ev('note', { ts: `2026-12-06T${String(h).padStart(2, '0')}:00:00.000Z`, id })
  test('older lines go under the newest, newest first', () => {
    expect(joinPages([at(12, 'a'), at(11, 'b')], [at(9, 'd'), at(8, 'e')]).map(e => e.id)).toEqual(['a', 'b', 'd', 'e'])
  })
  test('a line in both pages is kept once', () => {
    expect(joinPages([at(12, 'a'), at(11, 'b'), at(10, 'c')], [at(10, 'c'), at(9, 'd')]).map(e => e.id)).toEqual(['a', 'b', 'c', 'd'])
  })
  test('a refresh that brings a newer line puts it on top', () => {
    expect(joinPages([at(13, 'z'), at(12, 'a')], [at(11, 'b')]).map(e => e.id)).toEqual(['z', 'a', 'b'])
  })
  test('what "Load older" asks for: the last page loaded, else the newest page, else nothing', () => {
    expect(olderCursor({ next: 'T1' }, null)).toBe('T1')
    expect(olderCursor({ next: 'T1' }, { next: 'T2' })).toBe('T2')
    expect(olderCursor({ next: 'T1' }, {})).toBeUndefined() // the older page was the last
    expect(olderCursor({}, null)).toBeUndefined()
    expect(olderCursor(null, null)).toBeUndefined()
  })
})

describe("Activity's views", () => {
  test('the activity timeline has no detached computer caption', () => {
    // The global timeline's footer was drawn only after the feed's browser poll.
    expect(readFileSync(new URL('../src/ui/components/Timeline.tsx', import.meta.url), 'utf8')).not.toContain('The agents on this computer.')
  })
  test('Tasks is the default at both scopes, and only the Messages URL selects Messages', () => {
    for (const bot of [undefined, 'helperbot', 'helperbot@demo-mac']) {
      const base = activityHref('tasks', bot)
      expect(activityViewOf(base)).toBe('tasks')
      expect(activityViewOf(`${base}?view=work`)).toBe('tasks') // an old link
      expect(activityViewOf(`${base}?view=other`)).toBe('tasks')
      const messages = activityHref('messages', bot)
      expect(messages).toBe(`${base}?view=messages`)
      expect(activityViewOf(`${messages}#top`)).toBe('messages')
    }
    expect(activityHref('tasks')).toBe('/activity')
    expect(activityHref('tasks', 'helperbot')).toBe('/bot/helperbot/activity')
    expect(activityHref('messages', 'helperbot@demo-mac')).toBe('/bot/helperbot%40demo-mac/activity?view=messages')
  })

  test('the Jobs view has an address, with its filters in it', () => {
    expect(jobsHref()).toBe('/activity?view=jobs')
    expect(jobsHref({ agent: 'helper bot', computer: 'demo-mac' })).toBe('/activity?view=jobs&agent=helper+bot&computer=demo-mac')
    expect(jobsHref({ agent: 'gardenbot', computer: 'demo-mac' }, 'helperbot')).toBe('/bot/helperbot/activity?view=jobs&computer=demo-mac')
    for (const f of [{}, { agent: 'helper bot' }, { agent: 'a', computer: 'this-computer' }]) {
      expect(activityViewOf(jobsHref(f))).toBe('jobs')
      expect(jobsFilterOf(`${jobsHref(f)}#x`)).toEqual(f)
    }
  })

  test('Jobs is a tab at both scopes, and not for an agent on another computer', async () => {
    const { ActivityView } = await import(`../src/ui/${'views/ActivityView.tsx'}`)
    const tabs = (props: object) => [...renderToStaticMarkup(createElement(ActivityView, props)).matchAll(/role="tab" [^>]*>(\w+)</g)].map(m => m[1])
    expect(tabs({})).toEqual(['Tasks', 'Messages', 'Jobs'])
    expect(tabs({ bot: 'helperbot' })).toEqual(['Tasks', 'Messages', 'Jobs'])
    expect(tabs({ bot: 'helperbot@demo-mac', readOnly: true })).toEqual(['Tasks', 'Messages'])
  })

  test('a bare Activity page renders Tasks selected and starts reading the timeline', async () => {
    const { ActivityView } = await import(`../src/ui/${'views/ActivityView.tsx'}`)
    for (const bot of [undefined, 'helperbot']) {
      const html = renderToStaticMarkup(createElement(ActivityView, { bot }))
      expect(html).toMatch(/role="tab" [^>]*aria-selected="true"[^>]*>Tasks</)
      expect(html).toContain('Reading the timeline')
      expect(html).not.toContain('Reading activity')
    }
  })
})

describe("the Board tab's views", () => {
  const render = async (path: string) => {
    const { BoardViews } = await import(`../src/ui/${'components/BoardTab.tsx'}`)
    const g = globalThis as unknown as { location?: { pathname: string; search: string } }
    const old = g.location
    const [pathname, search = ''] = path.split('?')
    g.location = { pathname: pathname!, search: search ? `?${search}` : '' }
    try {
      return renderToStaticMarkup(createElement(BoardViews, { bot: 'x', statuses: ['To Do', 'Done'] }, createElement('p', null, 'THE-BOARD')))
    } finally { if (old) g.location = old; else delete g.location }
  }
  test('?view=timeline opens on Timeline, and no view opens on Board', async () => {
    const t = await render('/bot/x/board?view=timeline')
    expect(t).toMatch(/role="tab" [^>]*aria-selected="true"[^>]*>Timeline</)
    expect(t).toContain('Reading the timeline')
    expect(t).not.toContain('THE-BOARD')
    const b = await render('/bot/x/board')
    expect(b).toMatch(/role="tab" [^>]*aria-selected="true"[^>]*>Board</)
    expect(b).toContain('THE-BOARD')
    expect(b).not.toContain('Reading the timeline')
  })
  test('the old Boards page keeps the switch on itself', async () => {
    const t = await render('/boards?bot=x&view=timeline')
    expect(t).toMatch(/aria-selected="true"[^>]*>Timeline</)
  })
})

// ---------------------------------------------------------------- the list

const ui = (f: string) => import(`../src/ui/${f}`)
type Props = { events: FeedEvent[]; now: Date; showBot: boolean; statuses?: string[]; everyLine?: boolean; cursor?: string; onMore: () => void; busy?: boolean; error?: string | null }
const { Timeline, EMPTY_TEXT } = (await ui('components/Timeline.tsx')) as { Timeline: (p: Props) => ReactElement; EMPTY_TEXT: string }

const NOW = new Date(2026, 11, 6, 21, 30)
const local = (d: number, h: number) => new Date(2026, 11, d, h).toISOString()
const SAMPLE: FeedEvent[] = [
  ev('status', { ts: local(6, 20), bot: 'alphabot', id: 'task-3', title: 'Water the ferns', to: 'Done', why: 'All three are done.' }),
  ev('note', { ts: local(6, 19), bot: 'betabot', id: 'task-8', title: 'Order <b>soil</b>', text: 'Out of stock until Friday.', by: 'unknown' }),
  ev('status', { ts: local(5, 10), bot: 'betabot', id: 'task-8', title: 'Order <b>soil</b>', to: 'In Progress', by: 'person' }),
]
const draw = (o: Partial<Props> = {}) => renderToStaticMarkup(createElement(Timeline, { events: SAMPLE, now: NOW, showBot: true, onMore: () => {}, ...o }))

describe('what the list draws', () => {
  test('a real list, with the days as headings and the times as <time> with a full stamp', () => {
    const html = draw({ everyLine: true })
    expect(html.match(/role="list"/g)?.length).toBe(2) // one list a day
    expect(html.match(/role="listitem"/g)?.length).toBe(3)
    expect(html).toMatch(/<h3 [^>]*>Today<\/h3>/)
    expect(html).toMatch(/<h3 [^>]*>Yesterday<\/h3>/)
    expect(html).toMatch(/<time [^>]*datetime="[^"]+" title="[^"]*2026[^"]*">/i)
  })
  test('each title is a link to its card on its bot\'s board; a title is text, never markup', () => {
    const html = draw({ everyLine: true })
    expect(html).toContain('href="/bot/alphabot/task/task-3"')
    expect(html).toContain('href="/bot/betabot/task/task-8"')
    expect(html).toContain('Order &lt;b&gt;soil&lt;/b&gt;')
    expect(html).not.toContain('<b>soil</b>')
  })
  test('the bot is named when several are shown, and not when it is one bot\'s', () => {
    expect(draw()).toContain('botname-name">betabot<')
    expect(draw({ showBot: false })).not.toContain('botname')
  })
  test('a reason is shown under its line, and a line without one says nothing about it', () => {
    const html = draw()
    expect(html).toContain('All three are done.')
    expect(html).not.toContain('no reason given')
  })
  test('in Status changes a row with lines to open has a closed button; one with none has no button', () => {
    const extra = ev('note', { ts: local(6, 18), bot: 'alphabot', id: 'task-3', title: 'Water the ferns', text: 'Bought the fertiliser.' })
    const html = draw({ events: [...SAMPLE, extra] })
    expect(html.match(/<button[^>]*class="[^"]*\btl-expand\b/g)?.length).toBe(2) // the finished line (note before it) and the started one (note after it)
    expect(html).toContain('aria-expanded="false"')
    expect(html.match(/Details \(1\)/g)?.length).toBe(2)
    expect(html).not.toContain('Bought the fertiliser') // closed until tapped
    expect(draw().match(/tl-expand/g)?.length).toBe(1) // the betabot note is after its started line
  })
  test('on one card\'s page every line is listed and there are no buttons', () => {
    const extra = ev('note', { ts: local(6, 18), bot: 'alphabot', id: 'task-3', title: 'Water the ferns', text: 'Bought the fertiliser.' })
    const html = draw({ everyLine: true, events: [...SAMPLE, extra] })
    expect(html.match(/role="listitem"/g)?.length).toBe(4)
    expect(html).toContain('Bought the fertiliser')
    expect(html).not.toContain('tl-expand')
  })
  test('there is no switch between Status changes and All', () => {
    const html = draw()
    expect(html).not.toContain('tl-filter')
    expect(html).not.toContain('tl-seg')
    expect(html).not.toContain('Status changes')
  })
  test('a note shows its text', () => expect(draw({ everyLine: true })).toContain('Out of stock until Friday.'))
  test('who made it: the bot and you are marked; unknown is not printed', () => {
    const html = draw({ everyLine: true })
    expect(html).toContain('title="Changed by the agent">agent<')
    expect(html).toContain('title="Changed from the dashboard">you<')
    expect(html).not.toContain('unknown')
    expect(html.match(/data-slot="badge"/g)?.length).toBe(2)
  })
  test('a status change is marked as the strong kind', () => {
    const html = draw({ everyLine: true })
    expect(html.match(/\bis-status\b/g)?.length).toBe(2)
    expect(html.match(/\btl-row\b/g)?.length).toBe(3)
  })
  test('only the status changes are listed', () => {
    const html = draw()
    expect(html.match(/role="listitem"/g)?.length).toBe(2)
    expect(html).not.toContain('Out of stock')
  })
  test('with no status change loaded it says so, and offers older ones if there are some', () => {
    const html = draw({ events: [SAMPLE[1]!], cursor: 'T' })
    expect(html).toContain('No status changes in what is loaded yet.')
    expect(html).toContain('Load older')
  })
  test('"Load older" only while there is more, and "Loading…" while it is fetched', () => {
    expect(draw()).not.toContain('Load older')
    expect(draw({ cursor: 'T' })).toContain('>Load older<')
    const busy = draw({ cursor: 'T', busy: true })
    expect(busy).toContain('Loading…')
    expect(busy).toContain('disabled')
  })
  test('a failed page is told, above the button that tries again', () => {
    expect(draw({ cursor: 'T', error: 'Could not reach the dashboard' })).toContain('Could not reach the dashboard')
  })
  test('with nothing yet: one sentence', () => {
    const html = draw({ events: [] })
    expect(html).toContain(EMPTY_TEXT)
    expect(html).not.toContain('listitem')
    expect(html).not.toContain('Status changes')
    expect(EMPTY_TEXT.split('. ').length).toBe(1)
  })
})

describe('learning lines', () => {
  const l = (change: FeedEvent['change'], o: Partial<FeedEvent> = {}) => ev('learning', { id: 'learning-x', change, title: 'Answer in one paragraph.', ...o })
  test('what was saved is green like Finished; the rest is plain', () => {
    for (const c of ['learned', 'auto', 'kept'] as const) expect(sentenceOf(l(c))).toMatchObject({ strong: true, tone: 'done' })
    for (const c of ['proposed', 'declined', 'flagged', 'restored', 'held', 'dream'] as const) expect(sentenceOf(l(c)).strong).toBe(false)
  })
  test('the Why uses the Memory tab\'s words, then the reason', () => {
    expect(sentenceOf(l('learned', { from: 'owner:/learn', to: 'accepted' })).why).toBe('You taught me with /learn')
    expect(sentenceOf(l('auto', { from: 'agent', to: 'accepted' })).why).toBe('From your own words')
    expect(sentenceOf(l('learned', { from: 'agent', to: 'accepted', why: 'It saves a step.' })).why).toBe('My idea, you accepted it · It saves a step.')
    expect(sentenceOf(l('auto', { from: 'dream-owner', to: 'accepted', text: 'web:main#m-1 2026-12-01' })).why).toBe('From your web chat, 12-01')
    expect(sentenceOf(l('proposed', { why: 'Two orders clashed.' })).why).toBe('Two orders clashed.')
    expect(sentenceOf(l('dream')).why).toBeUndefined()
  })
  test('a held change never shows text, and its link says where to go', () => {
    const s = sentenceOf(l('held', { title: '' }))
    expect(s.linkText).toBe('Open Memory & learning')
    expect(s.why).toBeUndefined()
  })
  test('the title opens the agent\'s Memory & learning tab', () => {
    expect(cardHref(l('learned'))).toBe('/bot/alphabot/memory')
  })
  test('learning lines are listed with status lines, in time order by day', () => {
    const events = [l('learned', { ts: '2026-12-06T16:00:00.000Z' }), ev('status', { to: 'Done', ts: '2026-12-06T15:30:00.000Z' }), ev('note', { text: 'x' }), l('dream', { ts: '2026-12-05T07:00:00.000Z' })]
    const shown = statusEvents(events)
    expect(shown.map(e => e.kind)).toEqual(['learning', 'status', 'learning'])
    expect(groupByDay(shown, new Date('2026-12-06T18:00:00.000Z')).map(g => g.events.length)).toEqual([2, 1])
  })
})
