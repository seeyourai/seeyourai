// The task board's front door (src/board/index.ts): what it promises. Every test runs twice, against the real board in a temp folder
// and against the fake that other tests use, so the two cannot drift apart.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dreamCaps, readBoardSince } from '../src/brain-care/dream-read.ts'
import { BoardError, boardOf, type TaskBoard } from '../src/board/index.ts'
import { fakeBoard } from '../src/board/fake.ts'
import type { Job } from '../src/workers/job-store.ts'
import { mkdtempSync } from './tmp'

const real = (): TaskBoard => boardOf({ dir: mkdtempSync('board-door-'), name: 'helperbot' })
const NOW = new Date('2026-12-20T10:00:00Z')
const at = (min: number) => new Date(NOW.getTime() + min * 60_000)

const job = (id: string): Job => ({
  id, agent: 'helperbot', card: { bot: 'helperbot', id: 'HELP-1' }, status: 'done', createdAt: NOW.getTime(), endedAt: NOW.getTime() + 1000,
  worker: 'local', tokens: { input: 10, output: 5, cacheRead: 0, cacheCreation: 0 }, costUsd: 0.25,
}) as unknown as Job

for (const [name, make] of [['the real board', real], ['the fake', () => fakeBoard('helperbot')]] as const) {
  describe(name, () => {
    test('a new board is empty, with the prefix its agent\'s name makes', async () => {
      const b = await make().read()
      expect([b.tasks, b.ideas, b.prefix, b.statuses]).toEqual([[], [], 'HELP', ['To Do', 'In Progress', 'Done']])
    })

    test('a card is added, moved, noted and finished, and the board shows each step', async () => {
      const board = make()
      expect((await board.change({ action: 'add', title: 'Build it', why: 'asked' }, { now: NOW })).summary).toBe('added HELP-1 "Build it" to To Do')
      expect((await board.change({ action: 'move', id: 'HELP-1', status: 'In Progress' }, { now: at(1) })).summary).toContain('from To Do to In Progress')
      await board.change({ action: 'note', id: 'help-1', text: 'on it' }, { now: at(2), who: 'helperbot', by: 'bot' })
      expect((await board.change({ action: 'done', id: 'HELP-1' }, { now: at(3) })).summary).toBe('marked "Build it" (HELP-1) done')
      const [card] = (await board.read()).tasks
      expect([card!.id, card!.status, card!.comments.map(c => [c.author, c.body])]).toEqual(['HELP-1', 'Done', [['helperbot', 'on it']]])
    })

    test('a change that cannot be made throws a BoardError that says why', async () => {
      const board = make()
      await board.change({ action: 'add', title: 'One' }, { now: NOW })
      const err = async (act: Parameters<TaskBoard['change']>[0]) => board.change(act, { now: NOW }).then(() => null, e => e)
      const none = await err({ action: 'move', id: 'HELP-9', status: 'Done' })
      expect([none instanceof BoardError, none.status, none.message]).toEqual([true, 404, 'no task HELP-9'])
      const lane = await err({ action: 'move', id: 'HELP-1', status: 'Nope' })
      expect([lane.status, lane.message]).toEqual([400, 'no lane called Nope'])
    })

    test('an idea is noted apart from the queue, and accepted into it', async () => {
      const board = make()
      expect((await board.change({ action: 'idea', title: 'Maybe' }, { now: NOW })).summary).toBe('noted an idea DRAFT-1 "Maybe"')
      expect((await board.read()).tasks).toEqual([])
      expect((await board.change({ action: 'accept', id: 'DRAFT-1' }, { now: at(1) })).summary).toBe('accepted the idea DRAFT-1 "Maybe" into the queue as HELP-1')
      const b = await board.read()
      expect([b.tasks.map(t => t.id), b.ideas]).toEqual([['HELP-1'], []])
    })

    test('find: a card by what a person types, never by guessing', async () => {
      const board = make()
      await board.change({ action: 'add', title: 'First' }, { now: NOW })
      await board.change({ action: 'add', title: 'Second' }, { now: NOW })
      await board.change({ action: 'idea', title: 'Maybe' }, { now: NOW })
      const id = async (typed: string) => { const r = await board.find(typed); return 'error' in r ? r.error : `${r.card.id}${r.idea ? ' (idea)' : ''}` }
      expect(await id('HELP-2')).toBe('HELP-2')
      expect(await id('help-2')).toBe('HELP-2')
      expect(await id(' HELP-2 ')).toBe('HELP-2')
      expect(await id('draft-1')).toBe('DRAFT-1 (idea)')
      expect(await id('2')).toBe('HELP-2')
      expect(await id('1')).toBe('1 is on more than one card (HELP-1, DRAFT-1): give the full id')
      expect(await id('HELP-7')).toBe('no card HELP-7 (seeyourai board list)')
      expect(await id('first')).toBe('no card first (seeyourai board list)')
      expect((await board.find('HELP-1')).board.tasks).toHaveLength(2)
    })

    test('the feed is newest first, has who changed what, and one card can be asked for', async () => {
      const board = make()
      await board.change({ action: 'add', title: 'One', why: 'asked' }, { now: NOW })
      await board.change({ action: 'add', title: 'Two' }, { now: at(1) })
      await board.change({ action: 'move', id: 'HELP-1', status: 'Done', why: 'shipped' }, { now: at(2), by: 'bot', who: 'helperbot' })
      const all = await board.feed({ now: at(3) })
      expect(all.map(e => [e.kind, e.id])).toEqual([['status', 'HELP-1'], ['added', 'HELP-2'], ['added', 'HELP-1']])
      expect(all[0]).toMatchObject({ from: 'To Do', to: 'Done', why: 'shipped', by: 'bot' })
      expect((await board.feed({ now: at(3), id: 'help-1' })).map(e => e.kind)).toEqual(['status', 'added'])
      expect((await board.feed({ now: at(3), limit: 1 })).map(e => e.id)).toEqual(['HELP-1'])
      expect((await board.feedSoFar({ before: all[0]!.ts })).map(e => e.id)).toEqual(['HELP-2', 'HELP-1'])
      expect((await board.feedSoFar({ id: ['HELP-2', 'TASK-2'] })).map(e => e.id)).toEqual(['HELP-2'])
    })

    test('nothing is skipped on a healthy board, and the folder is one place', async () => {
      const board = make()
      await board.change({ action: 'add', title: 'One' }, { now: NOW })
      expect(await board.skipped()).toEqual({ skipped: [], hidden: 0 })
      expect(board.folder()).toBe(board.folder())
      expect(board.folder().length).toBeGreaterThan(0)
    })

    test('a finished job is counted on its card once', async () => {
      const board = make()
      await board.change({ action: 'add', title: 'One' }, { now: NOW })
      expect(await board.recordJob(job('j-1'))).toBe(true)
      expect(await board.recordJob(job('j-1'))).toBe(false)
      expect(await board.recordJob({ ...job('j-2'), card: undefined } as Job)).toBe(false)
      expect((await board.usageLines()).map(l => [l.key, l.card, l.costUsd])).toEqual([['job:j-1', 'HELP-1', 0.25]])
    })
  })
}

test('code that takes a TaskBoard runs on the fake: the dream reads what the feed holds', async () => {
  const board = fakeBoard('helperbot')
  await board.change({ action: 'add', title: 'One' }, { now: NOW })
  await board.change({ action: 'note', id: 'HELP-1', text: 'hi' }, { now: at(1), who: 'helperbot', by: 'bot' })
  const r = await readBoardSince(board, undefined)
  expect(r.items).toHaveLength(2)
  expect(typeof dreamCaps).toBe('function')
})

test('the fake says so when it is asked to do what it does not', async () => {
  await expect(fakeBoard('helperbot').change({ action: 'link', id: 'HELP-1', url: 'https://example.com' }, { now: NOW })).rejects.toThrow("does not do 'link'")
})

// The dashboard's pages import ./view.ts: it and everything it shows must be free of node: modules.
test('view.ts is pure: no node: or bun: module, however deep', () => {
  const seen = new Set<string>()
  const walk = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const m of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1]!
      expect(spec.startsWith('node:') || spec.startsWith('bun:'), `${file} imports ${spec}`).toBe(false)
      if (spec.startsWith('.')) walk(join(dirname(file), spec))
    }
  }
  walk(join(import.meta.dir, '..', 'src', 'board', 'view.ts'))
  expect(seen.size).toBeGreaterThan(2)
})
