// The Activity list (src/ui/activity-rows.ts, components/ActivityFeed.tsx): what a row says, which
// rows the bot filter and "Problems only" keep, where a row leads, and the same list on a bot's
// own tab. Example data and a fixed clock: nothing waits.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  activityBots, activityRow, filterActivity, kindCounts, kindLook, mergeActivity, newestTelegramEvents, NO_FILTER, rowHref, telegramEvents,
  type ActivityEvent,
} from '../src/ui/activity-rows.ts'
import type { ChannelItem } from '../src/ui/chat-activity.ts'

// Imported by a computed name: a browser file, outside the test tsconfig's libs.
const { ActivityRows } = (await import(`../src/ui/${'components/ActivityFeed.tsx'}`)) as {
  ActivityRows: (p: { events: ActivityEvent[]; now: number; scopedTo?: string | null; hostOf?: (b: string) => string | null }) => ReactElement
}

const NOW = Date.parse('2026-01-10T12:00:00Z')
const at = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString()

const EVENTS: ActivityEvent[] = [
  { ts: at(2), bot: 'helperbot', kind: 'chat', text: 'you → what is on the list today?', detail: 'thread voice' },
  { ts: at(5), bot: 'researchbot', kind: 'mail', text: 'The digest is ready', peer: 'helperbot', subject: 'Weekly digest', state: 'processed' },
  { ts: at(9), bot: 'homebot', kind: 'system', text: 'channel check: telegram FAILED TO SPAWN … GIVING UP on channel restarts.', problem: 'Channel gave up' },
  { ts: at(40), bot: 'homebot', kind: 'system', text: 'launching: claude' },
  { ts: at(50), bot: 'helperbot', kind: 'mail', text: 'homebot has not read it: can you tell the owner?', peer: 'homebot', state: 'pending', problem: 'Not picked up' },
  { ts: at(70), bot: 'codebot@demo-mac', kind: 'mail', text: 'build is green', peer: 'helperbot', state: 'processed' },
]

describe('the filters', () => {
  test('no filter keeps everything, in order', () => {
    expect(filterActivity(EVENTS, NO_FILTER)).toEqual(EVENTS)
  })

  test('a bot keeps what it did and mail to it', () => {
    const got = filterActivity(EVENTS, { ...NO_FILTER, bot: 'homebot' })
    expect(got.map(e => e.text)).toEqual([EVENTS[2]!.text, EVENTS[3]!.text, EVENTS[4]!.text])
  })

  test('Problems only keeps the failures, with or without a bot', () => {
    expect(filterActivity(EVENTS, { ...NO_FILTER, problemsOnly: true }).map(e => e.problem)).toEqual(['Channel gave up', 'Not picked up'])
    expect(filterActivity(EVENTS, { ...NO_FILTER, problemsOnly: true, bot: 'researchbot' })).toEqual([])
  })

  test('a kind, and the kinds with their counts', () => {
    expect(filterActivity(EVENTS, { ...NO_FILTER, kind: 'mail' })).toHaveLength(3)
    expect(kindCounts(EVENTS)).toEqual([['chat', 1], ['mail', 3], ['system', 2]])
  })

  test('the bot filter offers every sender and recipient', () => {
    expect(activityBots(EVENTS)).toEqual(['codebot@demo-mac', 'helperbot', 'homebot', 'researchbot'])
  })

  test('a kind the list does not know yet shows under its own name', () => {
    expect(kindLook('mail').label).toBe('mail')
    expect(kindLook('something-new')).toEqual({ label: 'something-new', tone: 'var(--text-faint)' })
  })
})

describe('a row', () => {
  test('says the time, the bot in full, its kind, how long ago, and the text', () => {
    const r = activityRow(EVENTS[2]!, 0, { now: NOW })
    expect([r.bot, r.kind.label, r.problem, r.ago, r.text]).toEqual(['homebot', 'system', 'Channel gave up', '9m ago', EVENTS[2]!.text])
    expect(r.time).toMatch(/\d/)
  })

  test('a mail says who it went to, its subject, and "pending" while it waits', () => {
    const r = activityRow(EVENTS[1]!, 1, { now: NOW })
    expect([r.bot, r.to, r.subject, r.state]).toEqual(['researchbot', 'helperbot', 'Weekly digest', undefined])
    expect(activityRow(EVENTS[4]!, 4, { now: NOW }).state).toBe('pending')
  })

  test('where it leads: chat to the chat, a problem to the bot, the rest to its Activity', () => {
    expect(rowHref(EVENTS[0]!, null)).toBe('/bot/helperbot')
    expect(rowHref(EVENTS[2]!, null)).toBe('/bot/homebot')
    expect(rowHref(EVENTS[3]!, null)).toBe('/bot/homebot/activity')
    // Mail that was not picked up: the bot that did not read it.
    expect(rowHref(EVENTS[4]!, null)).toBe('/bot/homebot')
    expect(activityRow(EVENTS[4]!, 4, { now: NOW }).open).toBe('Open homebot ›')
    // A bot on another computer is not linked.
    expect(rowHref(EVENTS[5]!, null)).toBeNull()
  })

  test('on the bot\'s own tab: a problem opens its terminal, and the rest go nowhere', () => {
    expect(rowHref(EVENTS[2]!, 'homebot')).toBe('/terminal?bot=homebot')
    expect(activityRow(EVENTS[2]!, 2, { now: NOW, scopedTo: 'homebot' }).open).toBe('Open its terminal ›')
    expect(rowHref(EVENTS[3]!, 'homebot')).toBeNull()
    expect(activityRow(EVENTS[3]!, 3, { now: NOW, scopedTo: 'homebot' }).open).toBeNull()
  })
})

describe('a bot\'s own tab', () => {
  const items: ChannelItem[] = [
    { key: 't1', ts: at(3), source: 'telegram', direction: 'in', from: 'alex', text: 'running late' },
    { key: 't2', ts: at(1), source: 'telegram', direction: 'out', to: 'alex', text: 'noted' },
    { key: 'm1', ts: at(4), source: 'mail', direction: 'in', from: 'researchbot', text: 'already in the mail log' },
    { key: 's1', ts: at(6), source: 'schedule', direction: 'in', text: 'a schedule run' },
  ]

  test('its Telegram is folded in; its mail and schedules are not (the mail log and schedule history have them)', () => {
    const tg = telegramEvents(items, 'helperbot')
    expect(tg.map(e => [e.kind, e.text])).toEqual([['telegram', 'alex → running late'], ['telegram', 'helperbot → noted']])
  })

  test('merged newest first with the rest', () => {
    const mine = filterActivity(EVENTS, { ...NO_FILTER, bot: 'helperbot' })
    const all = mergeActivity(mine, telegramEvents(items, 'helperbot'))
    expect(all.map(e => e.ts)).toEqual([...all.map(e => e.ts)].sort().reverse())
    expect(all[0]!.text).toBe('helperbot → noted')
  })
})

describe('the rows, drawn', () => {
  const html = renderToStaticMarkup(createElement(ActivityRows, { events: EVENTS, now: NOW, hostOf: () => 'demo-host' }))

  test('every bot name whole, its text on a line of its own', () => {
    for (const b of ['helperbot', 'researchbot', 'homebot']) expect(html).toContain(`<span class="botname-name">${b}</span>`)
    expect(html.match(/class="act-text/g)).toHaveLength(EVENTS.length)
    expect(html).toContain('what is on the list today?')
  })

  test("every row carries the bot's picture, so who is who can be told at a glance", () => {
    expect(html.match(/data-testid="bot-picture"/g)?.length).toBeGreaterThanOrEqual(EVENTS.length)
    // Nothing chosen: a row picture is tiny, so one letter, on a colour from its name.
    expect(html).toContain('data-pic-size="xs"')
    expect(html).toMatch(/>H<\/span>/)
  })

  test('a failure is marked, says its error, and links to the bot', () => {
    expect(html.match(/class="[^"]*\bact-row\b[^"]*\bis-problem\b/g)).toHaveLength(2)
    expect(html).toContain('>Channel gave up</span>')
    expect(html).toContain('href="/bot/homebot"')
  })

  test('a mail shows sender → recipient and its subject', () => {
    expect(html).toContain('Weekly digest')
    expect(html).toMatch(/researchbot<\/span>.*?→.*?helperbot/)
  })
})

describe('the page with no bot picked: each bot\'s newest Telegram line', () => {
  const at = '2026-12-04T15:00:00.000Z'
  test('a bot whose newest line is Telegram gets one event; web, mail and a bot with none get none', () => {
    const events = newestTelegramEvents([
      { bot: 'helperbot', lastActivity: { source: 'telegram', direction: 'in', text: 'Are we out of milk?', ts: at, who: 'alex' } },
      { bot: 'gardenbot', lastActivity: { source: 'telegram', direction: 'out', text: 'Yes, I added it.', ts: at } },
      { bot: 'quietbot', lastActivity: { source: 'web', direction: 'in', text: 'hi', ts: at } },
      { bot: 'mailbot', lastActivity: { source: 'mail', direction: 'out', text: 'Re: rota', ts: at, who: 'gardenbot' } },
      { bot: 'newbot' },
      { bot: 'weatherbot@demo-host', lastActivity: { source: 'telegram', direction: 'in', text: 'Rain later', ts: at } },
    ])
    expect(events.map(e => [e.bot, e.kind, e.text])).toEqual([
      ['helperbot', 'telegram', 'alex → Are we out of milk?'],
      ['gardenbot', 'telegram', 'gardenbot → Yes, I added it.'],
      ['weatherbot@demo-host', 'telegram', 'someone → Rain later'],
    ])
  })
})

describe('the list is built from the shared components', () => {
  test('rows are Items in a Card, tags are Badges, and no hand-made act- styles remain', () => {
    const html = renderToStaticMarkup(createElement(ActivityRows, { events: EVENTS, now: NOW }))
    expect(html).toContain('data-slot="card"')
    expect(html).toContain('data-slot="item"')
    expect(html).toContain('data-slot="badge"')
    expect(html).not.toContain('class="card act-list"')
    expect(html).not.toContain('class="tag')
  })
})

describe('learning rows', () => {
  const L: ActivityEvent[] = [
    { ts: at(3), bot: 'helperbot', kind: 'learning', change: 'proposed', text: 'Proposed a note for review: pantry-list' },
    { ts: at(8), bot: 'helperbot', kind: 'learning', change: 'learned', text: 'Learned: Give prices with tax included.' },
    ...EVENTS,
  ]

  test('a row opens the agent\'s Memory & learning tab, also on its own Activity tab', () => {
    expect(rowHref(L[0]!, null)).toBe('/bot/helperbot/memory')
    expect(rowHref(L[1]!, 'helperbot')).toBe('/bot/helperbot/memory')
    expect(rowHref({ ...L[0]!, bot: 'codebot@demo-mac' }, null)).toBeNull()
  })

  test('the Learning chip keeps only learning rows and counts them', () => {
    expect(kindLook('learning').label).toBe('learning')
    expect(kindCounts(L).find(([k]) => k === 'learning')![1]).toBe(2)
    expect(filterActivity(L, { ...NO_FILTER, kind: 'learning' })).toEqual(L.slice(0, 2))
  })

  test('a proposed change is marked to review; a learned one is not', () => {
    expect(activityRow(L[0]!, 0, { now: NOW }).state).toBe('to review')
    expect(activityRow(L[1]!, 1, { now: NOW }).state).toBeUndefined()
  })
})
