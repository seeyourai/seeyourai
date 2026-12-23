// The learning lines of the Tasks timeline: read from the brain-change queue and the dream log, never written;
// a held change carries no text; merged with the card lines in time order, with the paging cursor.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveChange, type ChangeRecord } from '../src/brain/brain-changes.ts'
import { sentenceOf } from '../src/ui/board-timeline.ts'
import { learningEvents, learningFeed, learningFeedEvents } from '../src/brain-care/learning-feed.ts'
import { mergeFeeds } from '../src/board/feed.ts'
import { dreamLogPath } from '../src/brain/dream-log-file.ts'
import type { FeedEvent } from '../src/board/feed-event.ts'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function home(): string {
  const h = mkdtempSync(join(tmpdir(), 'learning-feed-'))
  dirs.push(h)
  return h
}

describe('learning feed lines', () => {
  test('a dream run is a learning line with its one-liner; an empty agent has none', async () => {
    const h = home()
    expect(await learningFeedEvents(h, 'helperbot')).toEqual([])
    const path = dreamLogPath(h, 'helperbot')
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, `${JSON.stringify({ finishedAt: '2026-12-02T07:00:00Z', outcome: 'ok', line: 'Read 12 items, kept 2.' })}\n`)
    const got = await learningFeedEvents(h, 'helperbot')
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ kind: 'learning', change: 'dream', bot: 'helperbot', title: 'Read 12 items, kept 2.', ts: '2026-12-02T07:00:00.000Z' })
  })
  test('`before` leaves out the lines at or after it', async () => {
    const h = home()
    const path = dreamLogPath(h, 'helperbot')
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, ['2026-12-01T07:00:00Z', '2026-12-02T07:00:00Z'].map(t => JSON.stringify({ finishedAt: t, outcome: 'ok', line: 'x' })).join('\n'))
    expect((await learningFeed(h, 'helperbot', '2026-12-02T07:00:00.000Z')).map(e => e.ts)).toEqual(['2026-12-01T07:00:00.000Z'])
  })
})

describe('merged with the card lines', () => {
  const card = (ts: string): FeedEvent => ({ ts, bot: 'helperbot', id: 'task-1', title: 'Water the ferns', kind: 'status', to: 'Done', by: 'bot' })
  const learn = (ts: string): FeedEvent => ({ ts, bot: 'helperbot', id: `learning-learned-${ts}`, title: 'A rule', kind: 'learning', change: 'learned', by: 'unknown' })
  test('newest first across both, cut at the limit', () => {
    const got = mergeFeeds([[card('2026-12-02T10:00:00.000Z'), card('2026-12-01T10:00:00.000Z')], [learn('2026-12-02T12:00:00.000Z'), learn('2026-12-01T12:00:00.000Z')]], 3)
    expect(got.map(e => e.kind + e.ts.slice(8, 13))).toEqual(['learning02T12', 'status02T10', 'learning01T12'])
  })
})

describe('what the agent decided about held notes, in Activity and on the Tasks timeline', () => {
  const AT = Date.now() - 3_600_000
  const rec = (o: Partial<ChangeRecord>): ChangeRecord => ({
    id: 'c-00000001', agent: 'helperbot', kind: 'note', name: 'dream-fact-0123456789', op: 'add', content: 'The plan is ready.\n', base: 'unknown', source: 'board:HELP-1 2026-12-14',
    worker: 'local', createdAt: AT, state: 'quarantined', trust: 'untrusted', outside: 'dream-own', ...o,
  })
  const said = async (o: Partial<ChangeRecord>) => {
    const h = home()
    await saveChange(h, rec(o))
    const line = sentenceOf((await learningFeedEvents(h, 'helperbot'))[0]!)
    return [(await learningEvents(h, 'helperbot'))[0]!.text, line.lead, line.why]
  }
  test('kept and dropped say who decided and what it rested on', async () => {
    expect(await said({ state: 'accepted', promotedBy: 'agent', decidedAt: AT })).toEqual(['Kept by the agent, from the board, 12-14: The plan is ready.', 'Kept by the agent: ', 'Kept by the agent, from its own day (the board, 12-14)'])
    const gone = { state: 'declined' as const, reason: 'dropped from quarantine', content: '', decidedAt: AT }
    expect(await said({ ...gone, droppedBy: 'agent' })).toEqual(['Dropped the held note dream-fact-0123456789, by the agent, from the board, 12-14', 'Dropped by the agent: ', "From dreaming, from the agent's own day (the board, 12-14)"])
    expect((await said({ ...gone, droppedBy: 'owner' })).slice(0, 2)).toEqual(['Dropped the held note dream-fact-0123456789, by you, from the board, 12-14', 'Dropped by you: '])
    expect((await said(gone))[1]).toBe('Dropped: ')
  })
  test('a held note says who it waits for: only the owner\'s is "held for your review"', async () => {
    expect((await said({}))[0]).toBe('A note is held until the agent sorts it')
    expect((await said({ outside: 'dream' }))[0]).toBe('A note from the nightly read was set aside: nothing to do, it goes by itself')
    expect((await said({ name: 'a-note', source: 'job:j-1', outside: 'mail' }))[0]).toBe('A change is held for your review')
  })
})
