// Which notes a memory index marks retired: the marker must be about the note, not about something its line mentions.

import { describe, expect, test } from 'bun:test'
import { indexLinks } from '../src/lib/bot/memory-index-links.ts'

const retired = (line: string) => indexLinks(line).map(l => l.retired)

describe('a line that marks its note retired', () => {
  for (const line of [
    '- [Old watch](a.md) — RETIRED 2026-08-29 (both schedules archived)',
    '- [Model policy](a.md) — ⚠️ SUPERSEDED 12-10 by the new one',
    '- [Dash](a.md) - RETIRED',
    '- [Price watch — DEAD, FOUND 10-15](a.md) — bought 10-16',
    '- [🛑 Cruise — DEAD](a.md) — kept for reference',
    '- [Plan (SUPERSEDED)](a.md) — superseded 12-07',
    '- [RETIRED: old plan](a.md) — hook',
    '- RETIRED: [Old plan](a.md)',
    '- [Plan (historical)](a.md) — hook',
    '- [Plan](a.md) (Historical) hook',
    '- 🗄️ [Old server](a.md) — hook',
    '- [Old server](a.md) — hook 🗄️ closed',
    '- [~~Old plan~~](a.md) — hook',
    '- ~~[old-check](a.md)~~ — 🛑 DEAD 11-08, answered in full',
    '- [[a]] — RETIRED',
  ]) test(line, () => expect(retired(line)).toEqual([true]))
})

describe('a current note whose line mentions something retired', () => {
  for (const line of [
    '- [Board = the Board tab](a.md) — cards in backlog/tasks; the old server + backlog.json RETIRED; move cards the same turn',
    '- [Edge beacon (12-02)](a.md) — off at the zone does not stop it; the page block RETIRED 12-05',
    '- [Club notes (oldbot RETIRED 11-30) + transcripts](a.md) — recipe: photos, then audio',
    '- [Roster](a.md) — one per agent; demo-old retired 11-30',
    '- [🛑 Never restart at noon](a.md) — current rule',
    '- [DEADLINES](a.md) — every date this month',
  ]) test(line, () => expect(retired(line)).toEqual([false]))
})

test('two notes on one line: only the one the marker follows', () => {
  expect(retired('- [New](a.md) replaces [Old](b.md) — SUPERSEDED')).toEqual([false, true])
})

test('a heading marks its whole section; linked as current anywhere, a note is current', () => {
  expect(retired('## Historical\n- [A](a.md) — hook\n## Now\n- [B](b.md) — hook')).toEqual([true, false])
  expect(retired('- [A](a.md) — RETIRED\n- [A](a.md) — in use')).toEqual([false])
})

test('a note retired only by the heading above it is told apart from one its own line retires', () => {
  const links = indexLinks(['- [A](a.md) - RETIRED', '## Historical', '- [B](b.md) - live words', '- [C](c.md) - DEAD', '- [D](d.md)', '## Now', '- [D](d.md)'].join('\n'))
  expect(links.map(l => [l.slug, l.retired, l.byHeading ?? false])).toEqual([['a', true, false], ['b', true, true], ['c', true, false], ['d', false, false]])
})
