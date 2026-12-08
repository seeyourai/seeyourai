// The board: Backlog.md files in a bot's backlog/ folder, read and written by lib/bot/board.ts.
// The fixtures are real files Backlog.md's own CLI wrote (tests/fixtures/backlog-md/README.md).

import { describe, expect, test } from 'bun:test'
import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assigneeKind, byPosition, changeBoard, compareWaiting, countBlocked, getComments, getCriteria, setCriterion, isDone, loadBoard, parseDoc, parseTask, patchTaskFile, stamp,
  priorityOf, taskKey, waitingOnHuman, writeDoc, yamlScalar, type BoardTask,
} from '../src/lib/bot/board.ts'
import { queueIndex, type QueueStep } from '../src/ui/board-sort.ts'
import { mkdtemp } from './tmp'

const FIX = join(import.meta.dir, 'fixtures', 'backlog-md')
const T741 = 'back-741 - Rename-doc-update-to-doc-edit.md'
const T100 = 'back-100.2 - Create-HTTP-server-module.md'
const NOW = new Date(2026, 11, 5, 10, 30)

async function bot(withFixture = false): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-board-'))
  if (withFixture) await cp(FIX, join(dir, 'backlog'), { recursive: true })
  return dir
}
const text = (dir: string, f: string) => readFile(join(dir, 'backlog', 'tasks', f), 'utf8')
// Sorted: readdir order is the filesystem's (sorted on macOS, not on Linux).
const files = async (dir: string) => (await readdir(join(dir, 'backlog', 'tasks'))).sort()
async function using<T>(withFixture: boolean, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await bot(withFixture)
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}
const lane = (b: { tasks: BoardTask[] }, status: string) => b.tasks.filter(t => t.status === status).map(t => t.title)

describe('reading what Backlog.md wrote', () => {
  test('a task with markers, a list it does not own, and a comment', async () => {
    const t = parseTask(await readFile(join(FIX, 'tasks', T741), 'utf8'))!
    expect(t).toMatchObject({
      id: 'BACK-741', title: 'Rename doc update to doc edit', status: 'To Do', assignee: [], labels: ['enhancement'],
      dependencies: [], created: '2026-10-11 19:09', updated: '2026-10-13 18:47', ordinal: 359000,
    })
    expect(t.description).toStartWith('Tasks are changed with `backlog task edit`')
    expect(t.description).not.toContain('SECTION')
    expect(t.comments).toEqual([{ author: '@alex-agent', created: '2026-10-13 18:47', body: expect.stringContaining('Issue #1101 makes archived documents read-only') }])
  })
  test('an older task: no markers, a dependency, no position', async () => {
    const t = parseTask(await readFile(join(FIX, 'tasks', T100), 'utf8'))!
    expect(t).toMatchObject({ id: 'BACK-100.2', status: 'Done', assignee: [], dependencies: ['task-100.1'], created: '2025-06-22' })
    expect(t.ordinal).toBeUndefined()
    expect(t.description).toStartWith('Implement Bun HTTP server')
    expect(t.description).not.toContain('Implementation Details') // the next section is not the description
  })
  test('the board: config statuses, positioned tasks first', async () => {
    await using(true, async dir => {
      const b = await loadBoard(dir)
      expect(b).toMatchObject({ exists: true, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done' })
      expect(b.tasks.map(t => t.id)).toEqual(['BACK-741', 'BACK-100.2'])
    })
  })
  test('flow lists, bare @assignees and a status the config does not list', () => {
    const t = parseTask("---\nid: task-1\ntitle: 'It''s: odd'\nstatus: Blocked\nassignee: [@human, 'other bot']\nlabels: [a, \"b, c\"]\n---\n")!
    expect(t).toMatchObject({ title: "It's: odd", status: 'Blocked', assignee: ['@human', 'other bot'], labels: ['a', 'b, c'] })
  })
  test('a file that is not a task is skipped, not fatal', async () => {
    await using(false, async dir => {
      await mkdir(join(dir, 'backlog', 'tasks'), { recursive: true })
      await Bun.write(join(dir, 'backlog', 'tasks', 'notes.md'), '# just notes\n')
      await Bun.write(join(dir, 'backlog', 'tasks', 'bad.md'), '---\nno id here: 1\n---\n')
      expect((await loadBoard(dir)).tasks).toEqual([])
    })
  })
})

describe('round trip', () => {
  test('parse then write gives the file back, byte for byte', async () => {
    for (const f of [T741, T100]) {
      const raw = await readFile(join(FIX, 'tasks', f), 'utf8')
      expect(writeDoc(parseDoc(raw)!)).toBe(raw)
    }
  })
  test('a CRLF file stays CRLF', () => {
    const raw = '---\r\nid: task-1\r\ntitle: A\r\n---\r\n\r\nbody\r\n'
    expect(writeDoc(parseDoc(raw)!)).toBe(raw)
    expect(patchTaskFile(raw, { status: 'Done' }, NOW)).toBe('---\r\nid: task-1\r\ntitle: A\r\nstatus: Done\r\nupdated_date: \'2026-12-05 10:30\'\r\n---\r\n\r\nbody\r\n')
  })
  test('a change touches only its own lines: references, acceptance criteria and comments stay', async () => {
    const raw = await readFile(join(FIX, 'tasks', T741), 'utf8')
    const out = patchTaskFile(raw, { status: 'In Progress', assignee: ['@human'], ordinal: 1000 }, NOW)
    const before = raw.split('\n')
    const after = out.split('\n')
    const gone = before.filter(l => !after.includes(l))
    const added = after.filter(l => !before.includes(l))
    expect(gone).toEqual(['status: To Do', 'assignee: []', "updated_date: '2026-10-13 18:47'", 'ordinal: 359000'])
    expect(added).toEqual(['status: In Progress', 'assignee:', "  - '@human'", "updated_date: '2026-12-05 10:30'", 'ordinal: 1000'])
    expect(out).toContain("references:\n  - 'https://github.com/MrLesk/Backlog.md/issues/1065'")
    expect(out.slice(out.indexOf('## Description'))).toBe(raw.slice(raw.indexOf('## Description')))
  })
  test('quoting the way Backlog.md writes it', () => {
    expect(yamlScalar('Plain title')).toBe('Plain title')
    expect(yamlScalar('@human')).toBe("'@human'")
    expect(yamlScalar('2026-12-05 10:30')).toBe("'2026-12-05 10:30'")
    expect(yamlScalar("it's")).toBe("'it''s'")
    expect(yamlScalar('Fix: it')).toBe("'Fix: it'")
    expect(yamlScalar('yes')).toBe("'yes'")
    expect(stamp(NOW)).toBe('2026-12-05 10:30')
  })
})

describe('changing the board', () => {
  test('add: the folder layout and file Backlog.md expects', async () => {
    await using(false, async dir => {
      const a = await changeBoard(dir, { action: 'add', title: 'Book the plumber', description: 'Before Friday.', assignee: ['@human'], labels: ['home'] }, NOW)
      expect(a.summary).toBe('added TASK-1 "Book the plumber" to To Do, assigned to @human')
      expect(await files(dir)).toEqual(['task-1 - Book-the-plumber.md'])
      const written = await text(dir, 'task-1 - Book-the-plumber.md')
      expect(written).toMatch(/^uid: task_[0-9a-f]{32}$/m) // the card's permanent id, next to the key
      expect(written.replace(/^uid: .*\n/m, '')).toBe([
        '---', 'id: TASK-1', 'title: Book the plumber', 'status: To Do', 'assignee:', "  - '@human'", "created_date: '2026-12-05 10:30'",
        'labels:', '  - home', 'dependencies: []', 'ordinal: 1000', '---', '', '## Description', '',
        '<!-- SECTION:DESCRIPTION:BEGIN -->', 'Before Friday.', '<!-- SECTION:DESCRIPTION:END -->', '',
      ].join('\n'))
      expect(await readFile(join(dir, 'backlog', 'config.yml'), 'utf8')).toContain('statuses: ["To Do", "In Progress", "Done"]')
      const b = await changeBoard(dir, { action: 'add', title: 'Second' }, NOW)
      expect(b.board.tasks.map(t => t.id)).toEqual(['TASK-1', 'TASK-2'])
      expect(await files(dir)).toContain('task-2 - Second.md')
    })
  })
  test('add carries on the prefix and numbering of a board the CLI made', async () => {
    await using(true, async dir => {
      const c = await changeBoard(dir, { action: 'add', title: 'After the fixtures', status: 'In Progress' }, NOW)
      expect(c.board.tasks.find(t => t.title === 'After the fixtures')).toMatchObject({ id: 'BACK-742', status: 'In Progress' })
    })
  })
  test('move between lanes, and into a place in a lane', async () => {
    await using(false, async dir => {
      for (const t of ['A', 'B', 'C']) await changeBoard(dir, { action: 'add', title: t }, NOW)
      expect(lane(await loadBoard(dir), 'To Do')).toEqual(['A', 'B', 'C'])
      const m = await changeBoard(dir, { action: 'move', id: 'TASK-3', status: 'To Do', index: 0 }, NOW)
      expect(lane(m.board, 'To Do')).toEqual(['C', 'A', 'B'])
      expect(m.summary).toBe('') // a reorder is not news to the bot
      const n = await changeBoard(dir, { action: 'move', id: 'TASK-1', status: 'In Progress' }, NOW)
      expect(lane(n.board, 'In Progress')).toEqual(['A'])
      expect(n.summary).toBe('moved "A" (TASK-1) from To Do to In Progress')
      const o = await changeBoard(dir, { action: 'move', id: 'TASK-2', status: 'In Progress', index: 0 }, NOW)
      expect(lane(o.board, 'In Progress')).toEqual(['B', 'A'])
      expect(lane(o.board, 'To Do')).toEqual(['C'])
      // updated_date follows a real change (a lane), not a reorder
      expect(await text(dir, 'task-2 - B.md')).toContain("updated_date: '2026-12-05 10:30'")
      expect(await text(dir, 'task-3 - C.md')).not.toContain('updated_date')
    })
  })
  test('ordering: a place between two cards, and a lane renumbered when they leave no room', async () => {
    await using(false, async dir => {
      for (const t of ['A', 'B', 'C']) await changeBoard(dir, { action: 'add', title: t }, NOW)
      await changeBoard(dir, { action: 'move', id: 'TASK-3', status: 'To Do', index: 1 }, NOW)
      const b = await loadBoard(dir)
      expect(b.tasks.map(t => [t.title, t.ordinal])).toEqual([['A', 1000], ['C', 1500], ['B', 2000]])
      // Squeeze in until there is no whole number left: the lane is numbered again, order kept.
      for (let i = 0; i < 12; i++) {
        const cur = await loadBoard(dir)
        const last = cur.tasks.at(-1)!
        await changeBoard(dir, { action: 'move', id: last.id, status: 'To Do', index: 1 }, NOW)
      }
      const c = await loadBoard(dir)
      expect(c.tasks).toHaveLength(3)
      const ords = c.tasks.map(t => t.ordinal!)
      expect(ords).toEqual([...ords].sort((x, y) => x - y))
      expect(new Set(ords).size).toBe(3)
    })
  })
  test('the queue: up one, down one and to the top, from the card sheet, write positions and read back in that order', async () => {
    await using(false, async dir => {
      for (const t of ['A', 'B', 'C', 'D']) await changeBoard(dir, { action: 'add', title: t }, NOW)
      const step = async (id: string, how: QueueStep) => {
        const queue = (await loadBoard(dir)).tasks.filter(t => t.status === 'To Do')
        const index = queueIndex(queue, id, how)
        expect(index).not.toBeNull()
        return lane((await changeBoard(dir, { action: 'move', id, status: 'To Do', index: index! }, NOW)).board, 'To Do')
      }
      expect(await step('TASK-3', 'up')).toEqual(['A', 'C', 'B', 'D'])
      expect(await step('TASK-3', 'up')).toEqual(['C', 'A', 'B', 'D'])
      expect(await step('TASK-1', 'down')).toEqual(['C', 'B', 'A', 'D'])
      expect(await step('TASK-4', 'top')).toEqual(['D', 'C', 'B', 'A'])
      expect(await step('TASK-2', 'top')).toEqual(['B', 'D', 'C', 'A'])
      // the order is in the files' own positions: four different numbers, rising down the lane
      const ords = (await loadBoard(dir)).tasks.map(t => t.ordinal!)
      expect(ords).toEqual([...ords].sort((x, y) => x - y))
      expect(new Set(ords).size).toBe(4)
    })
  })
  test('the same position goes by priority, the way Backlog.md lists it', async () => {
    await using(false, async dir => {
      for (const t of ['A', 'B', 'C']) await changeBoard(dir, { action: 'add', title: t }, NOW)
      const loaded = await loadBoard(dir)
      const one = loaded.tasks.map(t => ({ ...t, ordinal: 1000 }))
      const sorted = [...one.map((t, i) => (i === 2 ? { ...t, priority: 'high' } : t))].sort(byPosition)
      expect(sorted.map(t => t.title)).toEqual(['C', 'A', 'B'])
    })
  })
  test('a lane of cards with no position yet is numbered when one is placed in it', async () => {
    await using(true, async dir => {
      const c = await changeBoard(dir, { action: 'move', id: 'BACK-741', status: 'Done', index: 0 }, NOW)
      expect(lane(c.board, 'Done')).toEqual(['Rename doc update to doc edit', 'Create HTTP server module'])
      expect(c.board.tasks.map(t => t.ordinal)).toEqual([1000, 2000])
    })
  })
  test('done moves a card to the Done lane', async () => {
    await using(false, async dir => {
      await changeBoard(dir, { action: 'add', title: 'A' }, NOW)
      const d = await changeBoard(dir, { action: 'done', id: 'TASK-1' }, NOW)
      expect(d.summary).toBe('marked "A" (TASK-1) done')
      expect(d.board.tasks[0]!.status).toBe('Done')
    })
  })
  test('a long note reaches the bot whole, while the one-line summary stays short', async () => {
    await using(true, async dir => {
      const long = 'word '.repeat(400).trim()
      const big = await changeBoard(dir, { action: 'note', id: 'BACK-741', text: long }, NOW)
      expect(big.message).toContain(long)
      expect(big.summary.length).toBeLessThan(300)
    })
  })
  test('a note is a comment, in the format the CLI reads, and the rest of the file is unchanged', async () => {
    await using(true, async dir => {
      const before = await text(dir, T741)
      const n = await changeBoard(dir, { action: 'note', id: 'BACK-741', text: 'Use the staging box.\n---\nnot a delimiter' }, NOW)
      expect(n.summary).toStartWith('added a note to "Rename doc update to doc edit" (BACK-741): Use the staging box.')
      expect(n.message).toContain('The person wrote to you on the task "Rename doc update to doc edit" (BACK-741):\n\nUse the staging box.')
      const after = await text(dir, T741)
      expect(after).toContain('author: @human\ncreated: 2026-12-05 10:30\n---\nUse the staging box.\n—\nnot a delimiter\n---\n<!-- COMMENTS:END -->')
      expect(getComments(after).map(c => c.author)).toEqual(['@alex-agent', '@human'])
      expect(after.replace(/^updated_date: .*$/m, '')).toContain(before.slice(before.indexOf('## Description'), before.indexOf('<!-- COMMENTS:END -->')))
    })
    await using(true, async dir => {
      // a task with no comments section yet gets one
      await changeBoard(dir, { action: 'note', id: 'BACK-100.2', text: 'Hello' }, NOW)
      const t = await text(dir, T100)
      expect(t).toContain('## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @human')
      expect(parseTask(t)!.comments).toHaveLength(1)
    })
  })
  test('edit: title (the file is renamed), assignee, labels, description', async () => {
    await using(true, async dir => {
      const e = await changeBoard(dir, { action: 'edit', id: 'BACK-741', title: 'Rename: doc update', assignee: ['@human'], labels: ['a', 'b'], description: 'New words.' }, NOW)
      expect(e.summary).toBe('edited "Rename: doc update" (BACK-741): title, description, assignee (now @human), labels')
      expect(await files(dir)).toEqual([T100, 'back-741 - Rename-doc-update.md'])
      const t = parseTask(await text(dir, 'back-741 - Rename-doc-update.md'))!
      expect(t).toMatchObject({ title: 'Rename: doc update', assignee: ['@human'], labels: ['a', 'b'], description: 'New words.' })
      expect((await changeBoard(dir, { action: 'edit', id: 'BACK-741', title: 'Rename: doc update' }, NOW)).summary).toBe('')
    })
  })
  test('what is refused', async () => {
    await using(false, async dir => {
      await changeBoard(dir, { action: 'add', title: 'A' }, NOW)
      const bad = (a: Parameters<typeof changeBoard>[1]) => changeBoard(dir, a, NOW).then(() => 'ok', e => (e as Error).message)
      expect(await bad({ action: 'add', title: '   ' })).toBe('a task needs a title')
      expect(await bad({ action: 'move', id: 'TASK-1', status: 'Nowhere' })).toBe('no lane called Nowhere')
      expect(await bad({ action: 'move', id: '../../x', status: 'Done' })).toBe('no task ../../x')
      expect(await bad({ action: 'note', id: 'TASK-1', text: '' })).toBe('a note needs some text')
      expect(await bad({ action: 'burn' } as never)).toBe('unknown action')
    })
  })
  test('two changes at once both land', async () => {
    await using(false, async dir => {
      await Promise.all(['A', 'B', 'C', 'D'].map(title => changeBoard(dir, { action: 'add', title }, NOW)))
      expect((await loadBoard(dir)).tasks.map(t => t.id).sort()).toEqual(['TASK-1', 'TASK-2', 'TASK-3', 'TASK-4'])
    })
  })
})

describe('who a task is for', () => {
  test('chips', () => {
    expect(assigneeKind('@human', 'helperbot')).toBe('human')
    expect(assigneeKind('Owner', 'helperbot')).toBe('human')
    expect(assigneeKind('@helperbot', 'helperbot')).toBe('self')
    expect(assigneeKind('researchbot', 'helperbot')).toBe('other')
  })
  test('done means the Done lane or the last one', () => {
    expect(isDone('done', ['To Do', 'Done'])).toBe(true)
    expect(isDone('Shipped', ['Idea', 'Doing', 'Shipped'])).toBe(true)
    expect(isDone('Doing', ['Idea', 'Doing', 'Shipped'])).toBe(false)
  })
  test('waiting on you: every unfinished task for the human, across bots', async () => {
    await using(false, async a => {
      await using(false, async b => {
        await changeBoard(a, { action: 'add', title: 'Pick a colour', assignee: ['@human'] }, NOW)
        await changeBoard(a, { action: 'add', title: 'Own task', assignee: ['@helperbot'] }, NOW)
        await changeBoard(a, { action: 'add', title: 'Already done', assignee: ['@human'], status: 'Done' }, NOW)
        await changeBoard(b, { action: 'add', title: 'Approve the plan', assignee: ['researchbot', 'human'] }, NOW)
        const w = waitingOnHuman([{ bot: 'helperbot', board: await loadBoard(a) }, { bot: 'researchbot', board: await loadBoard(b) }, { bot: 'quietbot', board: await loadBoard(await bot()) }])
        expect(w.map(x => [x.bot, x.task.title])).toEqual([['helperbot', 'Pick a colour'], ['researchbot', 'Approve the plan']])
      })
    })
  })
})

describe('the empty state', () => {
  test('a bot with no backlog/ folder has an empty board with the default lanes, and reading makes nothing', async () => {
    await using(false, async dir => {
      expect(await loadBoard(dir)).toEqual({ exists: false, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks: [], ideas: [], prefix: 'TASK', prefixAliases: [] })
      expect(await readdir(dir)).toEqual([])
    })
  })
})

describe('what to do first', () => {
  const T = ['To Do', 'In Progress', 'Done']
  const mk = (id: string, over: Partial<BoardTask> = {}): BoardTask =>
    ({ id, title: id, status: 'To Do', assignee: ['@human'], labels: [], dependencies: [], created: '2026-12-01 09:00', updated: '', description: '', notes: '', comments: [], ...over })
  const order = (tasks: BoardTask[], bot = 'helperbot') =>
    waitingOnHuman([{ bot, board: { exists: true, statuses: T, defaultStatus: 'To Do', doneStatus: 'Done', tasks } }]).map(x => x.task.id)

  test('priority in any case; anything else is none', () => {
    expect(['HIGH', 'Medium', ' low ', 'none', '', undefined, 'urgent'].map(priorityOf)).toEqual(['high', 'medium', 'low', 'none', 'none', 'none', 'none'])
  })
  test('ids as dependencies write them: prefix and case do not count, the number does', () => {
    expect(['task-3', 'TASK-3', '3', ' back-3 '].map(taskKey)).toEqual(['3', '3', '3', '3'])
    expect(taskKey('task-3.1')).toBe('3.1')
    expect(taskKey('task-3.1')).not.toBe(taskKey('task-3'))
    expect(taskKey('Alpha')).toBe('alpha')
  })
  test('blocks counts the OTHER unfinished tasks that depend on it', () => {
    const tasks = [
      mk('TASK-1'),
      mk('TASK-2', { assignee: ['@helperbot'], dependencies: ['task-1'] }),
      mk('TASK-3', { assignee: ['@helperbot'], dependencies: ['1', 'task-9'] }),
      mk('TASK-4', { assignee: ['@helperbot'], dependencies: ['TASK-1'], status: 'Done' }), // finished: nothing waits
      mk('TASK-5', { assignee: ['@helperbot'], dependencies: ['task-1.1'] }), // a subtask is not task 1
      mk('TASK-1', { dependencies: ['task-1'] }), // itself does not count
    ]
    expect(countBlocked(tasks[0]!, tasks, T)).toBe(2)
    expect(waitingOnHuman([{ bot: 'helperbot', board: { exists: true, statuses: T, defaultStatus: 'To Do', doneStatus: 'Done', tasks } }])[0]!.blocks).toBe(2)
  })
  test('priority beats blocks, blocks beats age, then oldest first', () => {
    const blocked = (n: number, id: string) => Array.from({ length: n }, (_, i) => mk(`${id}-${i}`, { assignee: ['@helperbot'], dependencies: [id] }))
    const tasks = [
      mk('A', { created: '2026-11-01 08:00' }), // oldest, nothing else
      mk('B', { created: '2026-12-02 08:00', priority: 'low' }),
      mk('C', { created: '2026-12-03 08:00', priority: 'High' }), // newest but high
      mk('D', { created: '2026-12-04 08:00' }), // newer, blocks two
      mk('E', { created: '2026-12-04 09:00', priority: 'medium' }),
      mk('F', { created: '2026-12-04 10:00', priority: 'high' }),
      ...blocked(2, 'D'), ...blocked(3, 'F'),
    ]
    // high: F (blocks 3) then C; medium: E; low: B; none: D (blocks 2) before the older A
    expect(order(tasks)).toEqual(['F', 'C', 'E', 'B', 'D', 'A'])
  })
  test('missing fields: no priority is none, no created falls back to updated, no date at all is last', () => {
    const tasks = [
      mk('NODATE', { created: '' }),
      mk('UPD', { created: '', updated: '2026-12-02 08:00' }),
      mk('CRE', { created: '2026-12-03 08:00' }),
      mk('ODD', { created: '2026-12-04 08:00', priority: 'urgent' }), // not a priority: none
    ]
    expect(order(tasks)).toEqual(['UPD', 'CRE', 'ODD', 'NODATE'])
  })
  test('ties are steady: by bot, then by id number', () => {
    const items = (bot: string, id: string) => ({ bot, task: mk(id), blocks: 0 })
    const list = [items('zbot', 'TASK-1'), items('abot', 'TASK-10'), items('abot', 'TASK-2')]
    expect(list.sort(compareWaiting).map(x => `${x.bot}/${x.task.id}`)).toEqual(['abot/TASK-2', 'abot/TASK-10', 'zbot/TASK-1'])
  })
  test('blocks are counted per bot: another bot\'s task with the same number is not it', () => {
    const board = (tasks: BoardTask[]) => ({ exists: true, statuses: T, defaultStatus: 'To Do', doneStatus: 'Done', tasks })
    const w = waitingOnHuman([
      { bot: 'helperbot', board: board([mk('TASK-1')]) },
      { bot: 'researchbot', board: board([mk('TASK-1', { created: '2026-12-02 08:00' }), mk('TASK-2', { assignee: ['@researchbot'], dependencies: ['task-1'] })]) },
    ])
    expect(w.map(x => [x.bot, x.blocks])).toEqual([['researchbot', 1], ['helperbot', 0]])
  })
})

describe('setting a priority', () => {
  test('writes the key where Backlog.md puts it, keeps the rest, and none removes it', async () => {
    await using(true, async dir => {
      const before = await text(dir, T741)
      const set = await changeBoard(dir, { action: 'edit', id: 'BACK-741', priority: 'High' }, NOW)
      expect(set.summary).toContain('priority (now high)')
      const raw = await text(dir, T741)
      expect(raw).toContain('\npriority: high\n')
      expect(parseTask(raw)!.priority).toBe('high')
      expect(raw.replace('priority: high\n', '').replace(/updated_date: .*/, '')).toBe(before.replace(/updated_date: .*/, ''))
      // the same priority again, in another case, changes nothing
      expect((await changeBoard(dir, { action: 'edit', id: 'BACK-741', priority: 'HIGH' }, NOW)).summary).toBe('')
      const low = await changeBoard(dir, { action: 'edit', id: 'BACK-741', priority: 'low' }, NOW)
      expect(low.board.tasks.find(t => t.id === 'BACK-741')!.priority).toBe('low')
      const none = await changeBoard(dir, { action: 'edit', id: 'BACK-741', priority: 'none' }, NOW)
      expect(none.summary).toContain('priority (now none)')
      expect(none.board.tasks.find(t => t.id === 'BACK-741')!.priority).toBeUndefined()
      expect(await text(dir, T741)).not.toContain('priority:')
    })
  })
  test('anything but none, low, medium or high is refused and writes nothing', async () => {
    await using(true, async dir => {
      const before = await text(dir, T741)
      await expect(changeBoard(dir, { action: 'edit', id: 'BACK-741', priority: 'urgent' }, NOW)).rejects.toThrow('priority must be')
      expect(await text(dir, T741)).toBe(before)
    })
  })
})

describe('acceptance criteria', () => {
  const body = '\n## Description\n\nDo it.\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 First thing\n- [x] #2 Second `thing`\n<!-- AC:END -->\n\n## Implementation Notes\n\nLater.\n'
  test('read as Backlog.md writes them: number, text, ticked', () => {
    expect(getCriteria(body)).toEqual([{ n: 1, text: 'First thing', checked: false }, { n: 2, text: 'Second `thing`', checked: true }])
    expect(getCriteria('## Description\n\nNone here.')).toEqual([])
  })
  test('a criterion is ticked and unticked in place; nothing else changes', () => {
    const ticked = setCriterion(body, 1, true)!
    expect(ticked).toBe(body.replace('- [ ] #1', '- [x] #1'))
    expect(setCriterion(ticked, 2, false)).toBe(ticked.replace('- [x] #2', '- [ ] #2'))
    expect(setCriterion(body, 7, true)).toBeNull()
    expect(setCriterion('no markers', 1, true)).toBeNull()
  })
})
