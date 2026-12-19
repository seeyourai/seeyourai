// A board shows every card file it has, and says so when it leaves one out (it used to drop all past the 500th by file name).

import { expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadBoard, newTaskFile } from '../src/lib/bot/board.ts'
import { agentChecks } from '../src/lib/bot/skill-checks.ts'

const make = () => {
  const bot = mkdtempSync(join(tmpdir(), 'syai-cap-'))
  const tasks = join(bot, 'backlog', 'tasks')
  mkdirSync(tasks, { recursive: true })
  return { bot, tasks }
}
const card = (tasks: string, n: number) =>
  writeFileSync(join(tasks, `task-${n} - Card ${n}.md`), newTaskFile({ id: `TASK-${n}`, title: `Invented card ${n}`, status: 'To Do', assignee: [], labels: [], ordinal: n * 1000, description: '' }, new Date(Date.UTC(2026, 0, 1))))

test('more than 500 cards, ids crossing the string-sort boundary: all are read', async () => {
  const { bot, tasks } = make()
  try {
    for (let n = 1; n <= 620; n++) card(tasks, n)
    const b = await loadBoard(bot, 'helperbot')
    expect(b.tasks.length).toBe(620)
    expect(b.tasks.some(t => t.id === 'TASK-620')).toBe(true)
    expect(b.tasks.some(t => t.id === 'TASK-559')).toBe(true)
    expect(b.warnings).toBeUndefined()
  } finally { rmSync(bot, { recursive: true, force: true }) }
})

test('an unreadable and an oversized card file are named in warnings and in brain-check', async () => {
  const { bot, tasks } = make()
  try {
    card(tasks, 1)
    writeFileSync(join(tasks, 'task-2 - Broken.md'), 'no front matter here')
    writeFileSync(join(tasks, 'task-3 - Huge.md'), 'x'.repeat(300 * 1024))
    const b = await loadBoard(bot, 'helperbot')
    expect(b.tasks.map(t => t.id)).toEqual(['TASK-1'])
    expect(b.warnings?.some(w => w.includes('task-2 - Broken.md'))).toBe(true)
    expect(b.warnings?.some(w => w.includes('task-3 - Huge.md') && w.includes('larger'))).toBe(true)
    const found = await agentChecks({ home: bot, botDir: bot, builtIn: [], knows: () => true, gitSync: 'off' })
    const named = found.filter(f => f.check === 'board').map(f => f.where)
    expect(named).toContain('backlog/tasks/task-2 - Broken.md')
    expect(named).toContain('backlog/tasks/task-3 - Huge.md')
  } finally { rmSync(bot, { recursive: true, force: true }) }
})
