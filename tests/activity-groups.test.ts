// The watchdog's lines folded into events a person can read (src/ui/activity-groups.ts), the
// default filter that hides the routine ones (src/ui/activity-rows.ts), and the chart's hours.
// Example data and a fixed clock: nothing waits.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { groupActivity, hourBuckets, hourStart, hourTick, HOUR_MS, summarise } from '../src/ui/activity-groups.ts'
import { chipCounts, filterActivity, NO_FILTER, type ActivityEvent } from '../src/ui/activity-rows.ts'
import { problemOf } from '../src/commands/activity.ts'

// Imported by a computed name: a browser file, outside the test tsconfig's libs.
const { ActivityRows } = (await import(`../src/ui/${'components/ActivityFeed.tsx'}`)) as {
  ActivityRows: (p: { events: ActivityEvent[]; now: number; opened?: string[] }) => ReactElement
}

const NOW = Date.parse('2026-01-10T12:30:00Z')
const SEC = 1000
const MIN = 60 * SEC
const at = (ago: number) => new Date(NOW - ago).toISOString()
/** A watchdog line as /api/activity gives it: `problem` from the server's own labels. */
const sys = (bot: string, ago: number, text: string): ActivityEvent => {
  const problem = problemOf(text)
  return { ts: at(ago), bot, kind: 'system', text, ...(problem ? { problem } : {}) }
}
/** Newest first, as the server sends it. */
const newestFirst = (es: ActivityEvent[]) => [...es].sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))

/** What one restart writes, about eight lines in three seconds. */
const restart = (bot: string, ago: number): ActivityEvent[] => [
  sys(bot, ago, `restarting its service 'bot.${bot}'…`),
  sys(bot, ago - 200, `started session '${bot}'`),
  sys(bot, ago - 900, `session '${bot}' is back up. attach with: tmux attach -t ${bot}`),
  sys(bot, ago - 1000, 'rebased onto origin/main (1a2b3c4)'),
  sys(bot, ago - 1100, 'push ok'),
  sys(bot, ago - 1200, 'launching: claude --dangerously-load-development-channels server:mail server:web'),
  sys(bot, ago - 2500, 'auto-accepted the development-channels prompt'),
  sys(bot, ago - 3000, 'delivery: channels work (Claude Code registered their messages)'),
]

describe('grouping the watchdog lines', () => {
  test('a restart sequence is one event, in plain words, with its lines kept', () => {
    const lines = restart('helperbot', 2 * MIN)
    const got = groupActivity(newestFirst(lines))
    expect(got).toHaveLength(1)
    expect(got[0]!.text).toBe('restarted · all channels connected')
    expect(got[0]!.routine).toBe(true)
    expect(got[0]!.problem).toBeUndefined()
    expect(got[0]!.lines!.map(l => l.text)).toEqual(lines.map(l => l.text))
    // It sits at its last line.
    expect(got[0]!.ts).toBe(lines.at(-1)!.ts)
  })

  test('lines stamped in the same second keep the order they were written in', () => {
    // As the server sends them: newest first, but a log's own order within one second.
    const same = at(MIN)
    const lines = ["restarting its service 'bot.a'…", "started session 'a'", 'launching: claude'].map(text => ({ ...sys('a', 0, text), ts: same }))
    expect(groupActivity(lines)[0]!.lines!.map(l => l.text)).toEqual(lines.map(l => l.text))
  })

  test('a start, a stop, a crash: each said plainly', () => {
    expect(summarise([sys('a', 10 * SEC, "started session 'a'"), sys('a', 9 * SEC, 'non-git bot — skipping git sync'), sys('a', 8 * SEC, 'launching: claude')]))
      .toEqual({ text: 'started', routine: true })
    expect(summarise([sys('a', 10 * SEC, 'agent exited with code 0'), sys('a', 9 * SEC, "session 'a' ended")]))
      .toEqual({ text: 'stopped', routine: false })
    expect(summarise([sys('a', 10 * SEC, 'agent exited with code 1'), sys('a', 8 * SEC, 'launching: claude')]))
      .toEqual({ text: 'crashed — restarting', routine: false, problem: 'Crashed' })
  })

  test('a channel that does not come up says which, and is never routine', () => {
    const tg = 'telegram@claude-plugins-official'
    const got = groupActivity(newestFirst([
      sys('homebot', 10 * MIN, 'launching: claude'),
      sys('homebot', 9 * MIN, `channel check: ${tg} never spawned (attempt 1) — letting the launch settle for 240s, THEN relaunching once.`),
      sys('homebot', 5 * MIN, 'agent exited with code 143'),
      sys('homebot', 5 * MIN - 2 * SEC, 'launching: claude'),
      sys('homebot', 4 * MIN, `channel check: ${tg} STILL absent after a settled relaunch — the bot is UP but unreachable there.`),
    ]))
    expect(got).toHaveLength(1)
    expect(got[0]!.text).toBe('restarted · telegram failed to connect')
    expect(got[0]!.problem).toBe('Channel down')
    expect(got[0]!.routine).toBeUndefined()
  })

  test('problem lines are never hidden: not by grouping, not by the default filter', () => {
    const tg = 'telegram@claude-plugins-official'
    const events = newestFirst([
      ...restart('helperbot', 50 * MIN),
      // A restart that went fine, except that a channel then gave up.
      ...restart('homebot', 30 * MIN),
      sys('homebot', 30 * MIN - 50 * SEC, `channel check: ${tg} FAILED TO SPAWN — expected a process within 45s. GIVING UP on channel restarts.`),
      // A problem the summary words do not cover keeps its own line.
      sys('researchbot', 20 * MIN, 'something FAILED in a way nobody named'),
    ])
    const raw = events.filter(e => e.problem)
    const grouped = groupActivity(events)
    const shown = filterActivity(grouped, NO_FILTER)
    // Every raw problem line is inside a shown event, and that event is marked a problem.
    for (const p of raw) expect(shown.some(e => e.problem && e.lines?.includes(p))).toBe(true)
    expect(shown.find(e => e.bot === 'homebot')!.text).toBe('restarted · telegram failed to connect — gave up retrying')
    expect(shown.find(e => e.bot === 'researchbot')!.text).toBe('something FAILED in a way nobody named')
    // Problems only keeps them too.
    expect(filterActivity(grouped, { ...NO_FILTER, problemsOnly: true }).map(e => e.bot).sort()).toEqual(['homebot', 'researchbot'])
  })

  test('two bots restarting at once do not merge, even with their lines interleaved', () => {
    const a = restart('helperbot', 3 * MIN)
    const b = restart('homebot', 3 * MIN - 100)
    const got = groupActivity(newestFirst([...a, ...b]))
    expect(got).toHaveLength(2)
    expect(got.map(e => e.bot).sort()).toEqual(['helperbot', 'homebot'])
    for (const e of got) expect(e.lines!.every(l => l.bot === e.bot)).toBe(true)
  })

  test('a gap, or the bot chatting in between, starts a new event; chat and mail pass through', () => {
    const chat: ActivityEvent = { ts: at(20 * MIN), bot: 'helperbot', kind: 'chat', text: 'you → hello' }
    const mail: ActivityEvent = { ts: at(19 * MIN), bot: 'researchbot', kind: 'mail', text: 'digest', peer: 'helperbot' }
    const got = groupActivity(newestFirst([
      ...restart('helperbot', 60 * MIN),
      ...restart('helperbot', 40 * MIN), // 20 minutes later: another event
      chat,
      sys('helperbot', 20 * MIN - 30 * SEC, 'rebased onto origin/main (1a2b3c4)'), // after the chat: another
      mail,
    ]))
    expect(got.map(e => e.kind)).toEqual(['mail', 'system', 'chat', 'system', 'system'])
    expect(got[0]).toBe(mail)
    expect(got[2]).toBe(chat)
    expect(got[1]!.text).toBe('synced its memory')
  })
})

describe('the default filter', () => {
  const tg = 'telegram@claude-plugins-official'
  const events = groupActivity(newestFirst([
    ...restart('helperbot', 90 * MIN),
    ...restart('researchbot', 80 * MIN),
    { ts: at(70 * MIN), bot: 'helperbot', kind: 'chat', text: 'you → what is on the list today?' },
    { ts: at(60 * MIN), bot: 'researchbot', kind: 'mail', text: 'The digest is ready', peer: 'helperbot', state: 'processed' },
    sys('homebot', 50 * MIN, `channel check: ${tg} FAILED TO SPAWN … GIVING UP on channel restarts.`),
  ]))

  test('shows chat, mail and problems; hides the restarts that came up fine', () => {
    const shown = filterActivity(events, NO_FILTER)
    expect(shown.map(e => e.kind)).toEqual(['system', 'mail', 'chat'])
    expect(shown[0]!.problem).toBe('Channel gave up')
  })

  test('Show routine reveals them', () => {
    expect(filterActivity(events, { ...NO_FILTER, showRoutine: true })).toHaveLength(5)
  })

  test('the chip counts are the rows each shows', () => {
    const n = chipCounts(events, NO_FILTER)
    expect(n).toEqual({ all: 3, problems: 1, kinds: [['chat', 1], ['mail', 1], ['system', 1]], routine: 2 })
    for (const [k, c] of n.kinds) expect(filterActivity(events, { ...NO_FILTER, kind: k })).toHaveLength(c)
    expect(chipCounts(events, { ...NO_FILTER, showRoutine: true }).kinds).toEqual([['chat', 1], ['mail', 1], ['system', 3]])
  })

  test('an hour picked in the chart keeps that hour only', () => {
    const h = hourStart(Date.parse(at(70 * MIN)))
    const got = filterActivity(events, { ...NO_FILTER, showRoutine: true, hour: h })
    expect(got.length).toBeGreaterThan(0)
    for (const e of got) expect(Date.parse(e.ts) >= h && Date.parse(e.ts) < h + HOUR_MS).toBe(true)
  })
})

describe('the chart', () => {
  test('24 clock hours, the current one last, each counted by stack; a problem counts red', () => {
    const events: ActivityEvent[] = [
      { ts: at(5 * MIN), bot: 'a', kind: 'chat', text: 'x' },
      { ts: at(6 * MIN), bot: 'a', kind: 'telegram', text: 'x' },
      { ts: at(7 * MIN), bot: 'a', kind: 'mail', text: 'x', problem: 'Not picked up' },
      { ts: at(3 * HOUR_MS), bot: 'a', kind: 'system', text: 'restarted' },
      { ts: at(30 * HOUR_MS), bot: 'a', kind: 'chat', text: 'too old' },
    ]
    const b = hourBuckets(events, NOW)
    expect(b).toHaveLength(24)
    expect(b[23]!.start).toBe(hourStart(NOW))
    expect(b.reduce((n, x) => n + x.total, 0)).toBe(4)
    const last = b.find(x => x.start === hourStart(Date.parse(at(5 * MIN))))!
    expect(last.counts).toEqual({ chat: 2, mail: 0, system: 0, problem: 1 })
  })

  test('the axis marks 12a, 6a, 12p, 6p and now', () => {
    const b = hourBuckets([], NOW)
    const ticks = b.map((_, i) => hourTick(b, i)).filter(Boolean)
    expect(ticks.at(-1)).toBe('now')
    for (const t of ticks.slice(0, -1)) expect(['12a', '6a', '12p', '6p']).toContain(t!)
    // 24 hours always hold at least three of the four marks (one may sit too close to "now").
    expect(ticks.length).toBeGreaterThanOrEqual(4)
  })
})

describe('a group, drawn', () => {
  const grouped = groupActivity(newestFirst(restart('helperbot', 2 * MIN)))

  test('closed: its plain words and how many lines it holds', () => {
    const html = renderToStaticMarkup(createElement(ActivityRows, { events: grouped, now: NOW }))
    expect(html).toContain('restarted · all channels connected')
    expect(html).toContain('8 lines')
    expect(html).not.toContain('act-lines')
  })

  test('opened: every raw line, whole', () => {
    const key = `${grouped[0]!.ts}-system-0`
    const html = renderToStaticMarkup(createElement(ActivityRows, { events: grouped, now: NOW, opened: [key] }))
    expect(html).toContain('data-testid="act-lines"')
    expect(html).toContain('launching: claude --dangerously-load-development-channels server:mail server:web')
    expect(html).toContain('auto-accepted the development-channels prompt')
  })
})
