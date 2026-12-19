// Board reads parse a card file only when it changed (readTasks' card cache in lib/bot/board.ts):
// a busy machine's ~2,000 cards were read and parsed again for every page and every compare.

import { expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cardCacheSize, loadBoard, newTaskFile } from '../src/lib/bot/board.ts'

test('an unchanged card is not parsed again; a changed, added or removed one is seen at once', async () => {
  const bot = mkdtempSync(join(tmpdir(), 'syai-cards-'))
  try {
    const tasks = join(bot, 'backlog', 'tasks')
    mkdirSync(tasks, { recursive: true })
    const card = (n: number, title: string, status = 'To Do') =>
      writeFileSync(join(tasks, `task-${n} - Card ${n}.md`), newTaskFile({ id: `TASK-${n}`, title, status, assignee: [], labels: [], ordinal: n * 1000, description: '' }, new Date(Date.UTC(2026, 0, 1))))
    for (let n = 1; n <= 3; n++) card(n, `Card ${n}`)
    const before = cardCacheSize()

    const a = await loadBoard(bot, 'helperbot')
    expect(a.tasks.map(t => t.title)).toEqual(['Card 1', 'Card 2', 'Card 3'])
    expect(cardCacheSize()).toBe(before + 3)

    // Nothing changed: the very same parsed tasks come back.
    const b = await loadBoard(bot, 'helperbot')
    for (const [i, t] of b.tasks.entries()) expect(t).toBe(a.tasks[i]!)

    // A card rewritten (different size), one added, one removed.
    card(2, 'Card two, renamed', 'In Progress')
    card(4, 'Card 4')
    unlinkSync(join(tasks, 'task-3 - Card 3.md'))
    const c = await loadBoard(bot, 'helperbot')
    expect(c.tasks.map(t => [t.title, t.status])).toEqual([['Card 1', 'To Do'], ['Card two, renamed', 'In Progress'], ['Card 4', 'To Do']])
    expect(c.tasks[0]).toBe(a.tasks[0]!)
    expect(cardCacheSize()).toBe(before + 3)
  } finally {
    rmSync(bot, { recursive: true, force: true })
  }
})
