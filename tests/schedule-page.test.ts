// The Schedules page and a schedule's page: which rows are problems and in what order, what the
// filters keep, what is remembered, that every place a schedule is listed links to its page, that
// the address round-trips and opens that page, and what the page says. Pure logic is imported
// directly; components are rendered to markup. Nothing waits on a clock: times are passed in.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { calendarFor, calendarWhere } from '../src/ui/bot-calendar.ts'
import { scheduleHref } from '../src/lib/core/links.ts'
import {
  botChips, botStillThere, isProblem, listRows, nameMatches, NO_FILTER, PREFS_KEY, readPrefs, runsOfBot, visibleRows, writePrefs,
} from '../src/ui/schedule-list.ts'
import type { RunTally, RunView } from '../src/ui/format.ts'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
type Route = { kind: string; tab: string; bot?: string; schedule?: string; unknown?: true }
const { parseRoute, destOf } = (await ui('App.tsx')) as { parseRoute(p: string): Route; destOf(r: Route): string }
const agenda = (await ui('views/AgendaView.tsx')) as Record<string, (p: any) => ReactElement>
const { Detail } = (await ui('views/ScheduleDetailView.tsx')) as { Detail: (p: { d: unknown }) => ReactElement }

const NOW = Date.UTC(2026, 0, 8, 14, 0)
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString()
const tally = (t: Partial<RunTally> = {}): RunTally => ({ ran: 0, running: 0, noReply: 0, error: 0, missed: 0, ...t })
const view = (outcome: RunView['outcome'], minAgo = 60, extra: Partial<RunView> = {}): RunView => ({ outcome, at: iso(minAgo), ...extra })
const names = (rs: { name: string }[]) => rs.map(r => r.name)

/** alpha: plant-check (ran), bin-day (missed), tide-table (nothing yet). helperbot: mail-sort (error), tidy-notes (ran), water-bill (no reply). */
const OUTCOME_KEY: Record<RunView['outcome'], keyof RunTally> = {
  ran: 'ran', running: 'running', 'no-reply': 'noReply', error: 'error', missed: 'missed', checked: 'checked', 'check-error': 'checkError', 'check-waiting': 'checkWaiting',
}
const sched = (name: string, last: RunView | null) => ({ name, cron: null, human: '', last, counts: tally(), lastDay: tally(last ? { [OUTCOME_KEY[last.outcome]]: 1 } : {}), recent: [] })
const runs = {
  generatedAt: iso(0),
  days: 7,
  lastDay: tally({ ran: 2, error: 1, noReply: 1, missed: 1 }),
  bots: [
    { bot: 'alpha', running: true, schedules: [sched('bin-day', view('missed')), sched('plant-check', view('ran', 30, { durationMs: 96_000 })), sched('tide-table', null)] },
    { bot: 'helperbot', running: true, schedules: [sched('mail-sort', view('error', 5, { error: 'Login expired' })), sched('tidy-notes', view('ran', 600)), sched('water-bill', view('no-reply', 90))] },
  ],
}
const rows = listRows(runs)

describe('the list', () => {
  test('every schedule of every bot, in the order the page gave them', () => {
    expect(names(rows)).toEqual(['bin-day', 'plant-check', 'tide-table', 'mail-sort', 'tidy-notes', 'water-bill'])
    expect(rows[0]).toEqual({ bot: 'alpha', name: 'bin-day', last: runs.bots[0]!.schedules[0]!.last })
  })

  test('missed, error, no reply and a check error are problems; ran, running, a quiet check and nothing yet are not', () => {
    expect((['missed', 'error', 'no-reply', 'check-error'] as const).map(o => isProblem(view(o)))).toEqual([true, true, true, true])
    expect((['ran', 'running', 'checked'] as const).map(o => isProblem(view(o)))).toEqual([false, false, false])
    expect(isProblem(null)).toBe(false)
  })

  test('problems first puts them on top and keeps each group in its order', () => {
    expect(names(visibleRows(rows, NO_FILTER))).toEqual(names(rows))
    expect(names(visibleRows(rows, { ...NO_FILTER, problemsFirst: true }))).toEqual(['bin-day', 'mail-sort', 'water-bill', 'plant-check', 'tide-table', 'tidy-notes'])
  })

  test('one bot, and the order within it', () => {
    expect(names(visibleRows(rows, { ...NO_FILTER, bot: 'helperbot' }))).toEqual(['mail-sort', 'tidy-notes', 'water-bill'])
    expect(names(visibleRows(rows, { bot: 'helperbot', query: '', problemsFirst: true }))).toEqual(['mail-sort', 'water-bill', 'tidy-notes'])
    expect(visibleRows(rows, { ...NO_FILTER, bot: 'ghost' })).toEqual([])
  })

  test('words in the name: any case, every word, any order', () => {
    expect(nameMatches('plant-check', 'PLANT')).toBe(true)
    expect(nameMatches('plant-check', 'check plant')).toBe(true)
    expect(nameMatches('plant-check', 'plant bin')).toBe(false)
    expect(nameMatches('plant-check', '   ')).toBe(true)
    expect(names(visibleRows(rows, { ...NO_FILTER, query: 'ti' }))).toEqual(['tide-table', 'tidy-notes'])
    expect(names(visibleRows(rows, { bot: 'alpha', query: 'ti', problemsFirst: false }))).toEqual(['tide-table'])
  })

  test('the bots to choose from, with their schedules and their problems', () => {
    expect(botChips(rows)).toEqual([{ bot: 'alpha', count: 3, problems: 1 }, { bot: 'helperbot', count: 3, problems: 2 }])
  })

  test("a bot's own runs, its last-24-hours line counted over its schedules only", () => {
    const mine = runsOfBot(runs, 'helperbot')
    expect(mine.bots.map(b => b.bot)).toEqual(['helperbot'])
    expect(mine.lastDay).toEqual(tally({ ran: 1, error: 1, noReply: 1 }))
    expect(runs.bots).toHaveLength(2) // the original is not changed
  })
})

describe('what is remembered', () => {
  test('the bot and the order come back; the words are not kept', () => {
    const kv = memoryKV()
    expect(readPrefs(kv)).toEqual({ bot: null, problemsFirst: false })
    writePrefs(kv, { bot: 'helperbot', problemsFirst: true })
    expect(readPrefs(kv)).toEqual({ bot: 'helperbot', problemsFirst: true })
    expect(JSON.parse(kv.get(PREFS_KEY)!)).toEqual({ bot: 'helperbot', problemsFirst: true })
  })

  test('anything that does not read back is the default', () => {
    for (const junk of ['', 'nope', '[]', 'null', '{"bot":7,"problemsFirst":"yes"}', '{"bot":""}']) {
      expect(readPrefs(memoryKV({ [PREFS_KEY]: junk }))).toEqual({ bot: null, problemsFirst: false })
    }
  })

  test('a remembered bot that is gone is no filter', () => {
    expect(botStillThere('helperbot', rows)).toBe('helperbot')
    expect(botStillThere('retired', rows)).toBeNull()
    expect(botStillThere(null, rows)).toBeNull()
  })
})

describe('the calendar, filtered', () => {
  const ev = (bot: string, schedule: string) => ({ bot, schedule })
  const cal = {
    days: [{ events: [ev('alpha', 'bin-day'), ev('helperbot', 'water-bill')] }],
    recurring: [ev('helperbot', 'mail-sort'), ev('alpha', 'tide-table')],
    unfinished: [ev('alpha', 'plant-check')],
  } as any
  test('by a test on the bot and the name', () => {
    const f = calendarWhere(cal, x => x.bot === 'helperbot' && (x.schedule ?? '').includes('mail'))
    expect(f.days[0]!.events).toEqual([])
    expect(f.recurring).toEqual([ev('helperbot', 'mail-sort')])
    expect(f.unfinished).toEqual([])
  })
  test('a bot, as its own tab shows it', () => {
    expect(calendarFor(cal, 'alpha').days[0]!.events).toEqual([ev('alpha', 'bin-day')])
  })
})

describe("a schedule's address", () => {
  test('is one address, and reads back to the bot and the name', () => {
    expect(scheduleHref('alpha', 'plant-check')).toBe('/schedules/alpha/plant-check')
    expect(parseRoute('/schedules/alpha/plant-check')).toMatchObject({ kind: 'schedule', tab: 'schedules', bot: 'alpha', schedule: 'plant-check' })
    expect(parseRoute('/schedules/alpha/plant-check/')).toMatchObject({ kind: 'schedule', schedule: 'plant-check' })
  })
  test('any name survives the round trip', () => {
    for (const [bot, name] of [['alpha', 'bin day'], ['alpha', 'a&b?c#d'], ['my bot', 'x'], ['alpha', '../x'], ['alpha', 'a/b'], ['alpha', 'ünï']] as const) {
      const r = parseRoute(scheduleHref(bot, name))
      expect(r).toMatchObject({ kind: 'schedule', bot, schedule: name })
      expect(r.unknown).toBeUndefined()
    }
  })
  test('sits under Schedules, and the old week address opens the week view', () => {
    expect(destOf(parseRoute(scheduleHref('alpha', 'plant-check')))).toBe(destOf(parseRoute('/schedules')))
    expect(parseRoute('/schedules/week')).toMatchObject({ kind: 'moved', tab: 'schedules', to: '/schedules?view=week' })
    expect(parseRoute('/schedules')).toMatchObject({ kind: 'tab', tab: 'schedules' })
  })
})

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]!.replaceAll('&amp;', '&'))
const render = (el: ReactElement) => renderToStaticMarkup(el)

describe('every place a schedule is listed links to its page', () => {
  const alwaysOn = { bot: 'helperbot', schedule: 'mail-sort', cron: '*/30 * * * *', human: 'every 30 minutes', next: iso(-5), perDay: 48, sampleDay: '2026-01-08', sampleIsToday: true, firstAt: iso(0), lastAt: iso(0), intervalMin: 30, times: [], daysActive: [] }
  const unfinished = [{ bot: 'alpha', schedule: 'plant-check', at: iso(120), text: 'sent, not seen in the session yet' }]
  const day = { key: '2026-01-08', label: 'Today', weekday: 'THU', day: 8, month: 'Jan', events: [{ iso: iso(-60), bot: 'alpha', schedule: 'bin-day', cron: '0 18 * * 3', human: 'at 18:00 on Wed', body: 'Bring the bins in.' }] }

  test('the run history: each row, in the order it is given, each with a chevron', () => {
    const shown = visibleRows(rows, { ...NO_FILTER, problemsFirst: true })
    const html = render(createElement(agenda.RunHistory!, { data: runs, rows: shown }))
    expect(hrefs(html)).toEqual(shown.map(r => scheduleHref(r.bot, r.name)))
    expect(html.match(/class="go /g)).toHaveLength(6)
    expect(html).toContain('error: Login expired')
  })

  test('a quiet check and a check error are named, and the output path is text because the row is already a link', () => {
    const quiet = sched('pr-watch', view('checked', 15))
    const bad = sched('feed-check', view('check-error', 20, { error: 'cannot start: ./scripts/new-mail.sh' }))
    const found = sched('inbox-watch', view('ran', 10, { payload: 'data/helperbot/runs/k7ab-0123abcd.txt', payloadId: 'k7ab-0123abcd' }))
    const data = { ...runs, bots: [{ bot: 'helperbot', running: true, schedules: [quiet, bad, found] }] }
    const shown = listRows(data)
    const html = render(createElement(agenda.RunHistory!, { data, rows: shown }))
    expect(html).toContain('checked, nothing new')
    expect(html).toContain('check error: cannot start: ./scripts/new-mail.sh')
    expect(html).toContain('data/helperbot/runs/k7ab-0123abcd.txt')
    expect(html).not.toContain('/api/schedules/payload')
  })

  test('says so when the filter keeps nothing, and keeps the summary line', () => {
    const html = render(createElement(agenda.RunHistory!, { data: runs, rows: [] }))
    expect(html).toContain('No schedule matches.')
    expect(html).toContain('Last 24 h: 2 of 5 ran')
  })

  test('Not done, Always on and the day lists', () => {
    expect(hrefs(render(createElement(agenda.NotDone!, { items: unfinished })))).toEqual(['/schedules/alpha/plant-check'])
    expect(hrefs(render(createElement(agenda.RecurringCard!, { r: alwaysOn })))).toEqual(['/schedules/helperbot/mail-sort'])
    expect(hrefs(render(createElement(agenda.Day!, { day, alwaysOn: [] })))).toEqual(['/schedules/alpha/bin-day'])
  })
})

describe('the filters', () => {
  const props = { rows, prefs: { bot: null, problemsFirst: false }, query: '', onPrefs: () => {}, onQuery: () => {} }
  const buttons = (html: string) => [...html.matchAll(/<button/g)].length

  test('all-bots page: a chip per bot and All, problems first, and a name box', () => {
    const html = render(createElement(agenda.Filters!, props))
    for (const w of ['All agents', 'alpha', 'helperbot', 'Problems first', 'placeholder="Filter by name"']) expect(html).toContain(w)
    expect(buttons(html)).toBe(4)
    expect(html).toMatch(/aria-pressed="true"[^>]*>All agents/)
  })

  test("an agent's own tab has no agent filter", () => {
    const mine = rows.filter(r => r.bot === 'helperbot')
    const html = render(createElement(agenda.Filters!, { ...props, rows: mine, bot: 'helperbot' }))
    expect(html).not.toContain('All bots')
    expect(html).toContain('Problems first')
    expect(html).toContain('placeholder="Filter by name"')
    expect(buttons(html)).toBe(1)
  })

  test('the chosen bot is marked, and the order switch says it is on', () => {
    const html = render(createElement(agenda.Filters!, { ...props, prefs: { bot: 'helperbot', problemsFirst: true } }))
    expect(html).toMatch(/aria-pressed="true"[^>]*>[^]*?helperbot/)
    expect(html).toContain('aria-checked="true"')
  })

  test('a remembered bot that is gone is not marked: All is', () => {
    const html = render(createElement(agenda.Filters!, { ...props, prefs: { bot: 'retired', problemsFirst: false } }))
    expect(html).toMatch(/aria-pressed="true"[^>]*>All agents/)
  })
})

describe("a schedule's page", () => {
  const detail = {
    generatedAt: new Date(NOW).toISOString(), bot: 'alpha', running: true, name: 'plant-check', file: 'schedules/plant-check.md',
    lead: 'Plant check', cron: '0 9 * * *', human: 'at 09:00 daily', next: [iso(-60 * 19), iso(-60 * 43)], delivery: 'tracked',
    settings: [
      { key: 'ack', label: 'Says when it is done', text: 'Required: the bot is asked to report back when it finishes', used: true },
      { key: 'owner', label: 'owner', text: 'the garden', used: false },
    ],
    prompt: '# Plant check\nLook at each plant & say which need water.\n<script>alert(1)</script>', truncated: false, size: 120,
    days: 7, counts: tally({ ran: 1, error: 1, missed: 1 }), lastDay: tally({ ran: 1, error: 1 }),
    runs: [view('error', 5, { error: 'Login expired · Please run /login', errorKind: 'authentication_failed', way: 'typed' }), view('ran', 1445, { durationMs: 96_000, way: 'channel' }), view('missed', 2900)],
  }
  const html = (d: object = detail) => render(createElement(Detail, { d }))

  test('names the schedule, its bot (a link) and whether it is running', () => {
    const h = html()
    expect(h).toContain('plant-check')
    expect(hrefs(h)).toContain('/bot/alpha/schedules')
    expect(h).toContain('running')
    expect(html({ ...detail, running: false })).toContain('stopped')
  })

  test('says when it runs in words, the raw cron, the next times, and how it is delivered', () => {
    const h = html()
    for (const w of ['at 9:00 AM daily', '0 9 * * *', 'in 19h', 'in 1d', 'Typed when the agent is idle, and followed to the end.']) expect(h).toContain(w)
  })

  test('shows the options the file has, and says which ones do nothing', () => {
    const h = html()
    for (const w of ['Says when it is done', 'Other lines in the file', 'the garden', 'seeyourai does not read these']) expect(h).toContain(w)
    expect(html({ ...detail, settings: [] })).not.toContain('Other lines in the file')
  })

  test('the prompt in full, escaped, with a Copy button; a cut says so', () => {
    const h = html()
    expect(h).toContain('Look at each plant &amp; say which need water.')
    expect(h).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(h).not.toContain('<script>')
    expect(h).toContain('>Copy<')
    expect(h).not.toContain('data-testid="truncated"')
    const cut = html({ ...detail, truncated: true, size: 90_000 })
    expect(cut).toContain('data-testid="truncated"')
    expect(cut).toContain('of this 88 KB file')
  })

  test("the runs: outcome in the list's own words, the time it took, the error text", () => {
    const h = html()
    for (const w of ['error: Login expired · Please run /login', 'took 1m 36s', 'missed · was due', 'run-err', 'run-ok', 'run-warn', 'Last 24 h: 1 of 2 ran']) expect(h).toContain(w)
    expect(html({ ...detail, runs: [] })).toContain('Nothing was due, and nothing ran')
    const linked = html({
      ...detail,
      runs: [view('ran', 30, { payload: 'data/alpha/runs/k7ab-0123abcd.txt', payloadId: 'k7ab-0123abcd' }), view('checked', 90), view('check-error', 120, { error: 'timed out after 60s' })],
    })
    // A plain link cannot carry the window key: the page fetches it with the header (no href to the API).
    expect(linked).not.toContain('/api/schedules/payload')
    expect(linked).toContain('href="#payload"')
    expect(linked).toContain('data/alpha/runs/k7ab-0123abcd.txt')
    expect(linked).toContain('checked, nothing new')
    expect(linked).toContain('check error: timed out after 60s')
  })

  test('is built from the shared components: sections, property rows and cards, none of the old classes', () => {
    const h = html()
    expect(h).toContain('data-slot="section-title"')
    expect(h).toContain('data-slot="property-list"')
    expect(h).toContain('data-slot="property"')
    expect(h).toContain('data-slot="item"')
    for (const old of ['class="card"', 'class="h2"', 'sd-facts', 'class="item ']) expect(h).not.toContain(old)
    // `sd` stays as the marker class the media scenes look for.
    expect(h).toContain('sd ')
  })

  test('says where the file is, and has no button but Copy (nothing here changes a schedule)', () => {
    const h = html()
    expect(h).toContain('schedules/plant-check.md')
    expect([...h.matchAll(/<button/g)]).toHaveLength(1)
    expect([...h.matchAll(/<input|<textarea|<select/g)]).toHaveLength(0)
  })

  test('a schedule with no cron says it runs only by hand', () => {
    const h = html({ ...detail, cron: null, human: '(no cron — manual only)', next: [] })
    expect(h).toContain('Never by itself')
    expect(h).not.toContain('>Cron<')
  })
})
