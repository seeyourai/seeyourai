// The learning lines of the Tasks timeline: read from the brain-change queue and the dream log, never written;
// a held change carries no text; merged with the card lines in time order, with the paging cursor.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { learningFeed, learningFeedEvents } from '../src/commands/activity-learning.ts'
import { mergeFeeds } from '../src/lib/bot/board-feed.ts'
import { dreamLogPath } from '../src/lib/bot/dream-log-file.ts'
import type { FeedEvent } from '../src/lib/bot/board-feed-event.ts'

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
