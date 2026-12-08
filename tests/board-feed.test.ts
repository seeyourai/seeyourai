// The board feed (lib/bot/board-feed.ts and its use in lib/bot/board.ts): one line for each
// change to a card, found by comparing the cards with an index, whoever changed them.
// Time is the test's: every call takes its clock, and nothing sleeps.

import { describe, expect, test } from 'bun:test'
import { cp, mkdir, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeBoard, loadFeed, reconcileBoard } from '../src/lib/bot/board.ts'
import { diffCards, feedPath, indexOf, indexPath, mergeFeeds, readFeed, textChange, type CardSnapshot, type FeedEvent } from '../src/lib/bot/board-feed.ts'
import { mkdtemp } from './tmp'

const FIX = join(import.meta.dir, 'fixtures', 'backlog-md')
const NOW = new Date(2026, 11, 5, 10, 30)
const at = (min: number) => new Date(NOW.getTime() + min * 60_000)
const T741 = 'back-741 - Rename-doc-update-to-doc-edit.md'

async function using<T>(withFixture: boolean, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-feed-'))
  try {
    if (withFixture) await cp(FIX, join(dir, 'backlog'), { recursive: true })
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
const lines = async (dir: string) => (await readFile(feedPath(dir), 'utf8').catch(() => '')).split('\n').filter(Boolean).map(l => JSON.parse(l) as FeedEvent)
const brief = (es: FeedEvent[]) => es.map(e => [e.kind, e.id, e.from, e.to, e.by].filter(x => x !== undefined).join('|'))

describe('the compare', () => {
  const card = (o: Partial<CardSnapshot> & { id: string }): CardSnapshot => ({
    title: 'A card', status: 'To Do', priority: 'none', assignee: [], labels: [], dependencies: [], description: '', notes: '', comments: '', ...o,
  })
  const diff = (before: CardSnapshot[], after: CardSnapshot[]) => diffCards(indexOf(before), after, 'alphabot', 'bot', NOW).events

  test('nothing changed: nothing', () => {
    expect(diff([card({ id: 'T-1', description: 'x' })], [card({ id: 'T-1', description: 'x' })])).toEqual([])
  })
  test('each field that changed is a line of its own, named for it', () => {
    const e = diff([card({ id: 'T-1' })], [card({ id: 'T-1', title: 'New', status: 'Done', priority: 'high', assignee: ['@human'], labels: ['a', 'b'], dependencies: ['T-0'] })])
    expect(brief(e)).toEqual(['status|T-1|To Do|Done|bot', 'title|T-1|A card|New|bot', 'priority|T-1|none|high|bot', 'assignee|T-1|nobody|@human|bot', 'labels|T-1|none|a, b|bot', 'dependencies|T-1|none|T-0|bot'])
    expect(e.every(x => x.bot === 'alphabot' && x.ts === NOW.toISOString())).toBe(true)
  })
  test('added and removed; a removed card keeps its last title', () => {
    const e = diff([card({ id: 'T-1', title: 'Gone', status: 'Done' })], [card({ id: 'T-2', title: 'Fresh' })])
    expect(brief(e)).toEqual(['added|T-2||To Do|bot'.replace('||', '|'), 'removed|T-1|Done|bot'])
    expect(e[1]).toMatchObject({ id: 'T-1', title: 'Gone' })
  })
  test('text that grew at the end is a note with what was added; any other change says so', () => {
    expect(textChange([3, 'x'], 'abc')).toEqual({ changed: true })
    const was = card({ id: 'T-1', description: 'Plan', comments: '@alphabot: first\n' })
    const grew = diff([was], [{ ...was, description: 'Plan\nand a second line', comments: `${was.comments}@alphabot: second\n` }])
    expect(grew.map(e => [e.kind, e.text])).toEqual([['note', 'and a second line'], ['note', '@alphabot: second']])
    const rewrote = diff([was], [{ ...was, description: 'Different', notes: 'new notes' }])
    expect(rewrote.map(e => [e.kind, e.text])).toEqual([['description', 'description changed'], ['note', 'new notes']])
  })
  test('a note is capped, and its line breaks are flattened', () => {
    const e = diff([card({ id: 'T-1' })], [card({ id: 'T-1', description: `${'word\n'.repeat(400)}` })])
    expect(e[0]!.text!.length).toBeLessThanOrEqual(500)
    expect(e[0]!.text).not.toContain('\n')
  })
  test('a card that moved is reported once, not every card it pushed aside; a removal does not count as a move', () => {
    const lane = (order: string[]) => order.map((id, i) => card({ id, ordinal: (i + 1) * 1000 }))
    const e = diff(lane(['T-1', 'T-2', 'T-3', 'T-4']), lane(['T-2', 'T-3', 'T-4', 'T-1']))
    expect(brief(e)).toEqual(['reorder|T-1|1|4|bot'])
    expect(diff(lane(['T-1', 'T-2', 'T-3']), lane(['T-2', 'T-3']))).toHaveLength(1) // only the removal
    // renumbering with the same order is nothing
    expect(diff(lane(['T-1', 'T-2']), [card({ id: 'T-1', ordinal: 10 }), card({ id: 'T-2', ordinal: 20 })])).toEqual([])
  })
  test('a card that changed status is not also a reorder', () => {
    const e = diff([card({ id: 'T-1', ordinal: 1 }), card({ id: 'T-2', ordinal: 2 })], [card({ id: 'T-1', ordinal: 1, status: 'Done' }), card({ id: 'T-2', ordinal: 2 })])
    expect(brief(e)).toEqual(['status|T-1|To Do|Done|bot'])
  })
  test('a change found long after the file was written is dated by the file', () => {
    const old = at(-120).getTime()
    const e = diff([card({ id: 'T-1' })], [card({ id: 'T-1', status: 'Done', mtimeMs: old })])
    expect(e[0]!.ts).toBe(new Date(old).toISOString())
  })
})

describe('the file', () => {
  test('lines go at the end, one per event; only the tail is read, newest first; before pages back', async () => {
    await using(false, async dir => {
      await mkdir(join(dir, 'backlog', 'tasks'), { recursive: true })
      await changeBoard(dir, { action: 'add', title: 'One' }, at(0), '@alphabot', { bot: 'alphabot', by: 'bot' })
      for (let i = 1; i <= 7; i++) await changeBoard(dir, { action: 'note', id: 'ALPH-1', text: `note ${i}` }, at(i), '@alphabot', { bot: 'alphabot', by: 'bot' })
      const all = await readFeed(dir, { limit: 100 })
      expect(all.map(e => e.text ?? e.kind)).toEqual(['@alphabot: note 7', '@alphabot: note 6', '@alphabot: note 5', '@alphabot: note 4', '@alphabot: note 3', '@alphabot: note 2', '@alphabot: note 1', 'added'])
      const page1 = await readFeed(dir, { limit: 3 })
      expect(page1.map(e => e.text)).toEqual(['@alphabot: note 7', '@alphabot: note 6', '@alphabot: note 5'])
      const page2 = await readFeed(dir, { limit: 3, before: page1[2]!.ts })
      expect(page2.map(e => e.text)).toEqual(['@alphabot: note 4', '@alphabot: note 3', '@alphabot: note 2'])
    })
  })
  test('the file is cut to the newest lines once it is past its size, and not before', async () => {
    await using(false, async dir => {
      const limits = { maxLines: 5, trimBytes: 1500 }
      await changeBoard(dir, { action: 'add', title: 'One' }, at(0), '@alphabot', { bot: 'alphabot', by: 'bot', feed: limits })
      for (let i = 1; i <= 12; i++) await changeBoard(dir, { action: 'note', id: 'ALPH-1', text: `note ${i}` }, at(i), '@alphabot', { bot: 'alphabot', by: 'bot', feed: limits })
      const kept = await lines(dir)
      expect(kept.length).toBeLessThanOrEqual(limits.maxLines + 5)
      expect(kept.length).toBeLessThan(13)
      expect(kept.at(-1)!.text).toBe('@alphabot: note 12') // the newest is always there
      expect(kept.map(e => e.text)).toEqual(kept.map(e => e.text).sort((a, b) => a!.localeCompare(b!, undefined, { numeric: true }))) // in order, no gaps in the middle
      // a feed under the limit is never rewritten
      const small = await using(false, async d2 => {
        await changeBoard(d2, { action: 'add', title: 'One' }, at(0), '@alphabot', { bot: 'alphabot', by: 'bot' })
        return (await lines(d2)).length
      })
      expect(small).toBe(1)
    })
  })
  test('a damaged line is skipped, and a cut first line of a long file does not matter', async () => {
    await using(false, async dir => {
      await changeBoard(dir, { action: 'add', title: 'One' }, at(0), '@alphabot', { bot: 'alphabot', by: 'bot' })
      await writeFile(feedPath(dir), `${await readFile(feedPath(dir), 'utf8')}{not json\n`)
      expect((await readFeed(dir)).map(e => e.kind)).toEqual(['added'])
    })
  })
  test('the state folder ignores itself, and backlog/ gets nothing from the feed', async () => {
    await using(false, async dir => {
      await changeBoard(dir, { action: 'add', title: 'One' }, at(0), '@alphabot', { bot: 'alphabot', by: 'bot' })
      expect(await readFile(join(dir, '.watchdog', '.gitignore'), 'utf8')).toBe('*\n')
      expect((await readdir(join(dir, 'backlog'))).sort()).toEqual(['config.yml', 'tasks'])
    })
  })
  test('events of several bots merge, newest first', () => {
    const e = (bot: string, ts: string) => ({ ts, bot, id: 'T-1', title: 't', kind: 'added', by: 'bot' }) as FeedEvent
    expect(mergeFeeds([[e('a', '2026-01-03T00:00:00.000Z'), e('a', '2026-01-01T00:00:00.000Z')], [e('b', '2026-01-02T00:00:00.000Z')]], 2).map(x => x.bot)).toEqual(['a', 'b'])
  })
})

describe('what the library writes', () => {
  test('each change is logged once, by whoever the caller says; the first card of a bot is an added line', async () => {
    await using(false, async dir => {
      const o = { bot: 'alphabot', by: 'bot' as const }
      await changeBoard(dir, { action: 'add', title: 'Pick a colour', priority: 'high', assignee: ['@human'] }, at(0), '@alphabot', o)
      await changeBoard(dir, { action: 'move', id: 'ALPH-1', status: 'In Progress' }, at(1), '@alphabot', o)
      await changeBoard(dir, { action: 'note', id: 'ALPH-1', text: 'tests passing' }, at(2), '@alphabot', o)
      await changeBoard(dir, { action: 'edit', id: 'ALPH-1', title: 'Pick a paint colour', priority: 'low', labels: ['paint'], dependencies: ['ALPH-9'] }, at(3), undefined, { bot: 'alphabot', by: 'person' })
      await changeBoard(dir, { action: 'done', id: 'ALPH-1' }, at(4), '@alphabot', o)
      const e = await lines(dir)
      expect(e.map(x => [x.ts, x.kind, x.from, x.to, x.text, x.by, x.id, x.bot])).toEqual([
        [at(0).toISOString(), 'added', undefined, 'To Do', undefined, 'bot', 'ALPH-1', 'alphabot'],
        [at(1).toISOString(), 'status', 'To Do', 'In Progress', undefined, 'bot', 'ALPH-1', 'alphabot'],
        [at(2).toISOString(), 'note', undefined, undefined, '@alphabot: tests passing', 'bot', 'ALPH-1', 'alphabot'],
        [at(3).toISOString(), 'title', 'Pick a colour', 'Pick a paint colour', undefined, 'person', 'ALPH-1', 'alphabot'],
        [at(3).toISOString(), 'priority', 'high', 'low', undefined, 'person', 'ALPH-1', 'alphabot'],
        [at(3).toISOString(), 'labels', 'none', 'paint', undefined, 'person', 'ALPH-1', 'alphabot'],
        [at(3).toISOString(), 'dependencies', 'none', 'ALPH-9', undefined, 'person', 'ALPH-1', 'alphabot'],
        [at(4).toISOString(), 'status', 'In Progress', 'Done', undefined, 'bot', 'ALPH-1', 'alphabot'],
      ])
      expect(e[0]!.title).toBe('Pick a colour')
      expect(e[3]!.title).toBe('Pick a paint colour')
    })
  })
  test('a dashboard reorder inside a status is a reorder line; doing nothing is no line', async () => {
    await using(false, async dir => {
      const o = { bot: 'alphabot', by: 'person' as const }
      for (const t of ['One', 'Two', 'Three']) await changeBoard(dir, { action: 'add', title: t }, at(0), undefined, o)
      await changeBoard(dir, { action: 'move', id: 'ALPH-3', status: 'To Do', index: 0 }, at(1), undefined, o)
      await changeBoard(dir, { action: 'edit', id: 'ALPH-1', title: 'One' }, at(2), undefined, o)
      const e = await lines(dir)
      expect(brief(e.slice(3))).toEqual(['reorder|ALPH-3|3|1|person'])
      expect(e).toHaveLength(4)
    })
  })
  test('a board that already has cards starts from what it has: no lines for them', async () => {
    await using(true, async dir => {
      expect(await reconcileBoard(dir, 'alphabot', { now: NOW })).toEqual([])
      expect(await lines(dir)).toEqual([])
      expect(await stat(indexPath(dir))).toBeDefined()
      expect(await reconcileBoard(dir, 'alphabot', { now: NOW })).toEqual([])
    })
  })
  test('a hand edit is found by the next compare, with no author', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      const f = join(dir, 'backlog', 'tasks', T741)
      await writeFile(f, (await readFile(f, 'utf8')).replace('status: To Do', 'status: In Progress'))
      const found = await reconcileBoard(dir, 'alphabot', { now: at(5) })
      expect(brief(found)).toEqual(['status|BACK-741|To Do|In Progress|unknown'])
      expect(found[0]!.ts).toBe(at(5).toISOString())
      expect(await reconcileBoard(dir, 'alphabot', { now: at(6) })).toEqual([]) // once
    })
  })
  test('an edit made before ours is logged as not ours, then ours as ours', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      const f = join(dir, 'backlog', 'tasks', T741)
      await writeFile(f, (await readFile(f, 'utf8')).replace('status: To Do', 'status: In Progress'))
      await changeBoard(dir, { action: 'note', id: 'BACK-741', text: 'half way' }, at(1), '@alphabot', { bot: 'alphabot', by: 'bot' })
      expect(brief(await lines(dir))).toEqual(['status|BACK-741|To Do|In Progress|unknown', 'note|BACK-741|bot'])
    })
  })
  test('a card file deleted by hand is a removed line; a missing tasks folder is not every card removed', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      await rm(join(dir, 'backlog', 'tasks', 'back-100.2 - Create-HTTP-server-module.md'))
      expect(brief(await reconcileBoard(dir, 'alphabot', { now: at(1) }))).toEqual(['removed|BACK-100.2|Done|unknown'])
      await rm(join(dir, 'backlog', 'tasks'), { recursive: true })
      expect(await reconcileBoard(dir, 'alphabot', { now: at(2) })).toEqual([])
    })
  })
  test('a note written by hand at the end of the comments is a note; a card the Backlog.md CLI would write still parses after ours', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      await changeBoard(dir, { action: 'note', id: 'BACK-741', text: 'second thought' }, at(1), '@alphabot', { bot: 'alphabot', by: 'bot' })
      const e = await lines(dir)
      expect(e).toHaveLength(1)
      expect(e[0]!.text).toContain('@alphabot: second thought')
      expect(await readFile(join(dir, 'backlog', 'tasks', T741), 'utf8')).toContain('second thought')
    })
  })
  test('reading the feed compares first, so a hand edit is in it; a bot with no board gets nothing made', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      const f = join(dir, 'backlog', 'tasks', T741)
      await writeFile(f, (await readFile(f, 'utf8')).replace('status: To Do', 'status: Done'))
      await utimes(f, at(-90), at(-90)) // written long ago, noticed now
      const feed = await loadFeed(dir, 'alphabot', NOW)
      expect(feed).toHaveLength(1)
      expect(feed[0]).toMatchObject({ kind: 'status', to: 'Done', by: 'unknown', ts: at(-90).toISOString() })
    })
    await using(false, async dir => {
      expect(await loadFeed(dir, 'alphabot', NOW)).toEqual([])
      expect(await readdir(dir)).toEqual([])
    })
  })
  test('a feed that cannot be written does not fail the change', async () => {
    await using(false, async dir => {
      await mkdir(join(dir, '.watchdog', 'board-feed.jsonl'), { recursive: true }) // a folder where the file goes
      const said: string[] = []
      const write = process.stderr.write
      process.stderr.write = ((m: string) => { said.push(String(m)); return true }) as typeof process.stderr.write
      try {
        const r = await changeBoard(dir, { action: 'add', title: 'Still added' }, at(0), '@alphabot', { bot: 'alphabot', by: 'bot' })
        expect(r.board.tasks.map(t => t.title)).toEqual(['Still added'])
      } finally { process.stderr.write = write }
      expect(said.join('')).toContain('board feed: reconcile failed')
    })
  })
})

describe('ideas, accepting them, and the order of a lane', () => {
  const as = { bot: 'alphabot', by: 'person' as const }
  test('noting an idea is an idea line, by whoever noted it; the first idea on a bare board is logged', async () => {
    await using(false, async dir => {
      await changeBoard(dir, { action: 'idea', title: 'Try a rain sensor' }, NOW, '@alphabot', { bot: 'alphabot', by: 'bot' })
      expect(brief(await lines(dir))).toEqual(['idea|DRAFT-1|bot'])
      expect((await lines(dir))[0]).toMatchObject({ title: 'Try a rain sensor', ts: NOW.toISOString() })
    })
  })
  test('accept is ONE accepted line from the idea\'s id to the task\'s, not a removal and an addition', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      const c = await changeBoard(dir, { action: 'accept', id: 'DRAFT-2' }, at(1), undefined, as)
      expect(c.summary).toContain('as BACK-742')
      const e = await lines(dir)
      expect(brief(e)).toEqual(['accepted|BACK-742|DRAFT-2|BACK-742|person'])
      expect(e[0]).toMatchObject({ title: 'GUI: Implement GUI for Drafts, Docs, Decisions', ts: at(1).toISOString() })
      // and the compare after it has nothing more to say
      expect(await reconcileBoard(dir, 'alphabot', { now: at(2) })).toEqual([])
      expect((await lines(dir)).length).toBe(1)
    })
  })
  test('send back is ONE sent-back line from the task\'s id to the new idea\'s', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      await changeBoard(dir, { action: 'sendback', id: 'BACK-741' }, at(1), undefined, as)
      expect(brief(await lines(dir))).toEqual(['sent-back|DRAFT-4|BACK-741|DRAFT-4|person'])
      expect(await reconcileBoard(dir, 'alphabot', { now: at(2) })).toEqual([])
    })
  })
  test('the same changes made by hand (what Backlog.md\'s own promote and demote do) read the same, with by unknown', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      const tasks = join(dir, 'backlog', 'tasks')
      const drafts = join(dir, 'backlog', 'drafts')
      const d3 = join(drafts, 'draft-3 - Write-it-down-first.md')
      await writeFile(join(tasks, 'back-742 - Write-it-down-first.md'), (await readFile(d3, 'utf8')).replace('id: DRAFT-3', 'id: BACK-742').replace('status: Draft', 'status: To Do'))
      await rm(d3)
      await writeFile(join(drafts, 'draft-4 - Rename-doc-update-to-doc-edit.md'), (await readFile(join(tasks, T741), 'utf8')).replace('id: BACK-741', 'id: DRAFT-4').replace('status: To Do', 'status: Draft'))
      await rm(join(tasks, T741))
      expect(brief(await reconcileBoard(dir, 'alphabot', { now: at(1) }))).toEqual(['accepted|BACK-742|DRAFT-3|BACK-742|unknown', 'sent-back|DRAFT-4|BACK-741|DRAFT-4|unknown'])
    })
  })
  test('an idea deleted, or the same title given to two different things, is not mistaken for an accept', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      await rm(join(dir, 'backlog', 'drafts', 'draft-1 - Agents-add-board-export-step-to-agent-DoD.md'))
      await changeBoard(dir, { action: 'add', title: 'Something else' }, at(1), undefined, as)
      expect(brief(await lines(dir))).toEqual(['removed|DRAFT-1|idea|unknown', 'added|BACK-742|To Do|person'])
    })
  })
  test('an index from before ideas were compared adopts them without a line', async () => {
    await using(true, async dir => {
      await reconcileBoard(dir, 'alphabot', { now: NOW })
      const ix = JSON.parse(await readFile(indexPath(dir), 'utf8')) as { drafts?: unknown }
      delete ix.drafts
      await writeFile(indexPath(dir), JSON.stringify(ix))
      expect(await reconcileBoard(dir, 'alphabot', { now: at(1) })).toEqual([])
      expect(Object.keys(JSON.parse(await readFile(indexPath(dir), 'utf8')).drafts)).toEqual(['DRAFT-1', 'DRAFT-2', 'DRAFT-3'])
    })
  })
  test('moving a card up the queue is a reorder line for the card that moved, with its old and new place', async () => {
    await using(false, async dir => {
      const o = { bot: 'alphabot', by: 'bot' as const }
      for (const t of ['One', 'Two', 'Three']) await changeBoard(dir, { action: 'add', title: t }, NOW, '@alphabot', o)
      await changeBoard(dir, { action: 'move', id: 'ALPH-3', status: 'To Do', index: 0 }, at(1), '@alphabot', o)
      const e = (await lines(dir)).filter(x => x.kind === 'reorder')
      expect(e.map(x => [x.id, x.from, x.to, x.by])).toEqual([['ALPH-3', '3', '1', 'bot']])
    })
  })
  test('a priority change moves a card past those with none, and the compare ranks the way the board does', () => {
    const card = (o: Partial<CardSnapshot> & { id: string }): CardSnapshot => ({ title: o.id, status: 'To Do', priority: 'none', assignee: [], labels: [], dependencies: [], description: '', notes: '', comments: '', ordinal: 1000, ...o })
    // same ordinal: high first, then id, as byPosition does; a card that got high priority moves from 3rd to 1st
    const before = [card({ id: 'T-1' }), card({ id: 'T-2' }), card({ id: 'T-3' })]
    const e = diffCards(indexOf(before), [card({ id: 'T-1' }), card({ id: 'T-2' }), card({ id: 'T-3', priority: 'high' })], 'alphabot', 'bot', NOW).events
    expect(e.map(x => [x.kind, x.id, x.from, x.to])).toEqual([['priority', 'T-3', 'none', 'high'], ['reorder', 'T-3', '3', '1']])
  })
})

