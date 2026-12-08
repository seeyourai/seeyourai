// Ideas on the board: Backlog.md's drafts (backlog/drafts/). Accept is its `draft promote`, send
// back its `task demote`, and the files they leave are checked against what its source does
// (src/file-system/operations.ts promoteDraft / demoteTask, src/core/backlog.ts). The fixtures
// are real drafts its CLI wrote (tests/fixtures/backlog-md/README.md). No clock but NOW, no sleeps.

import { describe, expect, test } from 'bun:test'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeBoard, loadBoard, renumberFile, withoutLinksTo } from '../src/lib/bot/board.ts'
import { laneName } from '../src/lib/bot/board-model.ts'
import { mkdtemp } from './tmp'

const FIX = join(import.meta.dir, 'fixtures', 'backlog-md')
const NOW = new Date(2026, 11, 5, 10, 30)

async function using<T>(withFixture: boolean, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-drafts-'))
  if (withFixture) await cp(FIX, join(dir, 'backlog'), { recursive: true })
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}
const ls = async (dir: string, sub: string) => (await readdir(join(dir, 'backlog', sub)).catch(() => [])).sort()
const read = (dir: string, sub: string, f: string) => readFile(join(dir, 'backlog', sub, f), 'utf8')
const D1 = 'draft-1 - Agents-add-board-export-step-to-agent-DoD.md'
const D2 = 'draft-2 - GUI-Implement-GUI-for-Drafts-Docs-Decisions.md'
const D3 = 'draft-3 - Write-it-down-first.md'

describe('reading drafts', () => {
  test('the board has them as ideas, and the tasks are as they were', async () => {
    await using(true, async dir => {
      const b = await loadBoard(dir)
      expect(b.ideas!.map(i => i.id).sort()).toEqual(['DRAFT-1', 'DRAFT-2', 'DRAFT-3'])
      expect(b.tasks.map(t => t.id).sort()).toEqual(['BACK-100.2', 'BACK-741'])
      expect(b.ideas!.find(i => i.id === 'DRAFT-2')).toMatchObject({ title: 'GUI: Implement GUI for Drafts, Docs, Decisions', labels: ['gui', 'feature'] })
      // not lanes: a draft's status (Draft, or an older To Do) never makes one
      expect(b.statuses).toEqual(['To Do', 'In Progress', 'Done'])
    })
  })
  test('a board with no drafts folder has no ideas; reading makes nothing', async () => {
    await using(false, async dir => {
      expect((await loadBoard(dir)).ideas).toEqual([])
      expect(await readdir(dir)).toEqual([])
    })
  })
  test('a folder README and an unreadable file are skipped', async () => {
    await using(true, async dir => {
      await writeFile(join(dir, 'backlog', 'drafts', 'readme.md'), '# Drafts\n\nNo frontmatter here.\n')
      await writeFile(join(dir, 'backlog', 'drafts', 'draft-9 - broken.md'), '---\ntitle: no id\n---\n')
      expect((await loadBoard(dir)).ideas).toHaveLength(3)
    })
  })
})

describe('noting an idea', () => {
  test('writes the file `task create --draft` writes: DRAFT-n, status Draft, no ordinal', async () => {
    await using(false, async dir => {
      const c = await changeBoard(dir, { action: 'idea', title: 'Try a rain sensor', description: 'For the vents.' }, NOW)
      expect(c.summary).toBe('noted an idea DRAFT-1 "Try a rain sensor"')
      expect(await ls(dir, 'drafts')).toEqual(['draft-1 - Try-a-rain-sensor.md'])
      expect((await read(dir, 'drafts', 'draft-1 - Try-a-rain-sensor.md')).replace(/^uid: .*\n/m, '')).toBe([
        '---', 'id: DRAFT-1', 'title: Try a rain sensor', 'status: Draft', 'assignee: []', "created_date: '2026-12-05 10:30'",
        'labels: []', 'dependencies: []', '---', '', '## Description', '',
        '<!-- SECTION:DESCRIPTION:BEGIN -->', 'For the vents.', '<!-- SECTION:DESCRIPTION:END -->', '',
      ].join('\n'))
      expect(c.board.ideas!.map(i => i.id)).toEqual(['DRAFT-1'])
      expect(c.board.tasks).toEqual([])
    })
  })
  test('numbers above the drafts there are, and above archived ones', async () => {
    await using(true, async dir => {
      await mkdir(join(dir, 'backlog', 'archive', 'drafts'), { recursive: true })
      await writeFile(join(dir, 'backlog', 'archive', 'drafts', 'draft-41 - temporary-test-task.md'), '---\nid: DRAFT-41\ntitle: old\nstatus: Draft\n---\n')
      const c = await changeBoard(dir, { action: 'idea', title: 'Next' }, NOW)
      expect(c.summary).toContain('DRAFT-42')
    })
  })
  test('an idea needs a title', async () => {
    await using(false, async dir => {
      await expect(changeBoard(dir, { action: 'idea', title: '  \n ' }, NOW)).rejects.toMatchObject({ status: 400 })
    })
  })
  test('hostile titles stay one title in one file inside drafts/', async () => {
    await using(false, async dir => {
      const titles = ["It's: a 'test' # not a comment", 'a\n---\nstatus: Done', '../../../etc/passwd', '<script>alert(1)</script> & "quotes"', '- [ ] looks like a list', '{ a: b }', 'x'.repeat(500)]
      for (const t of titles) await changeBoard(dir, { action: 'idea', title: t }, NOW)
      const b = await loadBoard(dir)
      expect(b.ideas!.map(i => i.title)).toEqual(titles.map(t => t.replace(/\s+/g, ' ').trim().slice(0, 200)))
      expect(b.ideas!.every(i => i.status === 'Draft')).toBe(true)
      expect(await ls(dir, 'drafts')).toHaveLength(titles.length)
      expect((await ls(dir, 'drafts')).every(f => /^draft-\d+ - [^/\\]+\.md$/.test(f))).toBe(true)
      expect((await readdir(dir)).filter(n => n !== '.watchdog')).toEqual(['backlog']) // the feed's own state folder is the only other thing
      // and each survives being accepted
      for (const i of b.ideas!) await changeBoard(dir, { action: 'accept', id: i.id }, NOW)
      const after = await loadBoard(dir)
      expect(after.tasks.map(t => t.title).sort()).toEqual(b.ideas!.map(i => i.title).sort())
      expect(after.ideas).toEqual([])
    })
  })
})

describe('accept = draft promote', () => {
  test('a new task id, the file moves to tasks/, the draft is gone, the rest of the file is as it was', async () => {
    await using(true, async dir => {
      const before = await read(dir, 'drafts', D2)
      const c = await changeBoard(dir, { action: 'accept', id: 'DRAFT-2' }, NOW)
      expect(c.summary).toBe('accepted the idea DRAFT-2 "GUI: Implement GUI for Drafts, Docs, Decisions" into the queue as BACK-742')
      expect(await ls(dir, 'drafts')).toEqual([D1, D3])
      const made = (await ls(dir, 'tasks')).filter(f => f.startsWith('back-742 - '))
      expect(made).toHaveLength(1)
      const after = await read(dir, 'tasks', made[0]!)
      // id is the only line that differs from the draft, plus the ordinal that puts it last
      expect(after.replace('id: BACK-742', 'id: DRAFT-2').replace(/^ordinal: .*\n/m, '')).toBe(before)
      expect(after).not.toContain('updated_date')
    })
  })
  test('a legacy status (To Do) stays; Draft becomes the default status', async () => {
    await using(true, async dir => {
      const b = (await changeBoard(dir, { action: 'accept', id: 'DRAFT-3' }, NOW)).board
      expect(b.tasks.find(t => t.title === 'Write it down first')).toMatchObject({ status: 'To Do', id: 'BACK-742' })
      const c = (await changeBoard(dir, { action: 'accept', id: 'DRAFT-1' }, NOW)).board
      expect(c.tasks.find(t => t.id === 'BACK-743')).toMatchObject({ status: 'To Do' })
    })
  })
  test('it goes to the END of the queue, in order, after those with a position and those without', async () => {
    await using(true, async dir => {
      await changeBoard(dir, { action: 'accept', id: 'DRAFT-1' }, NOW)
      await changeBoard(dir, { action: 'accept', id: 'DRAFT-2' }, NOW)
      const b = await changeBoard(dir, { action: 'accept', id: 'DRAFT-3' }, NOW)
      expect(b.board.tasks.filter(t => t.status === 'To Do').map(t => t.id)).toEqual(['BACK-741', 'BACK-742', 'BACK-743', 'BACK-744'])
      expect(b.board.tasks.filter(t => t.status === 'To Do').map(t => t.ordinal)).toEqual([359000, 360000, 361000, 362000])
    })
  })
  test('with a queue that has no positions yet, it is still last (the lane is numbered again)', async () => {
    await using(false, async dir => {
      await mkdir(join(dir, 'backlog', 'tasks'), { recursive: true })
      for (const n of [1, 2]) await writeFile(join(dir, 'backlog', 'tasks', `task-${n} - t${n}.md`), `---\nid: task-${n}\ntitle: t${n}\nstatus: To Do\n---\n`)
      await changeBoard(dir, { action: 'idea', title: 'Late' }, NOW)
      const b = (await changeBoard(dir, { action: 'accept', id: 'DRAFT-1' }, NOW)).board
      expect(b.tasks.map(t => [t.id, t.ordinal])).toEqual([['task-1', 1000], ['task-2', 2000], ['TASK-3', 3000]])
    })
  })
  test('an empty queue starts at the first position', async () => {
    await using(false, async dir => {
      await changeBoard(dir, { action: 'idea', title: 'First' }, NOW)
      const b = (await changeBoard(dir, { action: 'accept', id: 'DRAFT-1' }, NOW)).board
      expect(b.tasks.map(t => [t.id, t.status, t.ordinal])).toEqual([['TASK-1', 'To Do', 1000]])
    })
  })
  test('an unknown idea, or a task id, is a 404 and changes nothing', async () => {
    await using(true, async dir => {
      for (const id of ['DRAFT-99', 'BACK-741', '../x']) await expect(changeBoard(dir, { action: 'accept', id }, NOW)).rejects.toMatchObject({ status: 404 })
      expect(await ls(dir, 'drafts')).toEqual([D1, D2, D3])
    })
  })
})

describe('send back = task demote', () => {
  test('a new draft id, the file moves to drafts/, status Draft, the position kept, the task file gone', async () => {
    await using(true, async dir => {
      const before = await read(dir, 'tasks', 'back-741 - Rename-doc-update-to-doc-edit.md')
      const c = await changeBoard(dir, { action: 'sendback', id: 'BACK-741' }, NOW)
      expect(c.summary).toBe('sent "Rename doc update to doc edit" (BACK-741) back to ideas as DRAFT-4')
      expect(await ls(dir, 'tasks')).toEqual(['back-100.2 - Create-HTTP-server-module.md'])
      expect(await ls(dir, 'drafts')).toContain('draft-4 - Rename-doc-update-to-doc-edit.md')
      const after = await read(dir, 'drafts', 'draft-4 - Rename-doc-update-to-doc-edit.md')
      expect(after).toBe(before.replace('id: BACK-741', 'id: DRAFT-4').replace('status: To Do', 'status: Draft'))
      expect(c.board.ideas!.find(i => i.id === 'DRAFT-4')).toMatchObject({ status: 'Draft', ordinal: 359000 })
    })
  })
  test('accept then send back then accept: no two files share an id', async () => {
    await using(true, async dir => {
      const ids: string[] = []
      let b = (await changeBoard(dir, { action: 'accept', id: 'DRAFT-1' }, NOW)).board
      ids.push('BACK-742')
      b = (await changeBoard(dir, { action: 'sendback', id: 'BACK-742' }, NOW)).board
      expect(b.ideas!.map(i => i.id).sort()).toEqual(['DRAFT-2', 'DRAFT-3', 'DRAFT-4'])
      b = (await changeBoard(dir, { action: 'accept', id: 'DRAFT-4' }, NOW)).board
      // BACK-742 is free again (Backlog.md hands a vacated id back); the next one is not a number a live file has
      expect(b.tasks.map(t => t.id).sort()).toEqual(['BACK-100.2', 'BACK-741', 'BACK-742'])
      expect(new Set([...(await ls(dir, 'tasks')), ...(await ls(dir, 'drafts'))].map(f => f.split(' - ')[0])).size).toBe((await ls(dir, 'tasks')).length + (await ls(dir, 'drafts')).length)
    })
  })
  test('a finished or archived task number is never given out again', async () => {
    await using(true, async dir => {
      await mkdir(join(dir, 'backlog', 'completed'), { recursive: true })
      await writeFile(join(dir, 'backlog', 'completed', 'back-900 - old.md'), '---\nid: BACK-900\ntitle: old\nstatus: Done\n---\n')
      const c = await changeBoard(dir, { action: 'accept', id: 'DRAFT-1' }, NOW)
      expect(c.summary).toContain('BACK-901')
      expect((await changeBoard(dir, { action: 'add', title: 'Another' }, NOW)).summary).toContain('BACK-902')
    })
  })
  test('links to the vacated id go: other tasks\' dependencies and the draft\'s own', async () => {
    await using(false, async dir => {
      await changeBoard(dir, { action: 'add', title: 'Base' }, NOW)
      await changeBoard(dir, { action: 'add', title: 'Needs base' }, NOW)
      const f = join(dir, 'backlog', 'tasks', 'task-2 - Needs-base.md')
      await writeFile(f, (await readFile(f, 'utf8')).replace('dependencies: []', 'dependencies:\n  - TASK-1\n  - TASK-7').replace('---\n\n', "references:\n  - TASK-1\n  - https://example.com/TASK-1\n---\n\n"))
      await changeBoard(dir, { action: 'sendback', id: 'TASK-1' }, NOW)
      const after = await readFile(f, 'utf8')
      expect(after).toContain('  - TASK-7')
      expect(after).not.toMatch(/- TASK-1\n/)
      expect(after).toContain('https://example.com/TASK-1')
    })
  })
  test('a draft whose number matches is not a dependency on the task', () => {
    const raw = '---\nid: x\ndependencies:\n  - draft-1\n  - task-1\nreferences: []\n---\n'
    expect(withoutLinksTo(raw, 'TASK-1')).toBe('---\nid: x\ndependencies:\n  - draft-1\nreferences: []\n---\n')
    expect(withoutLinksTo('---\nid: x\ndependencies: []\n---\n', 'TASK-1')).toBeNull()
  })
  test('renumbering touches id and status only, not updated_date', () => {
    const raw = "---\nid: TASK-1\ntitle: T\nstatus: To Do\nupdated_date: '2026-01-01 00:00'\nunknown_key: kept\n---\n\nbody\n"
    expect(renumberFile(raw, 'DRAFT-2', 'Draft')).toBe("---\nid: DRAFT-2\ntitle: T\nstatus: Draft\nupdated_date: '2026-01-01 00:00'\nunknown_key: kept\n---\n\nbody\n")
  })
  test('an unknown task, or an idea id, is a 404', async () => {
    await using(true, async dir => {
      for (const id of ['BACK-9', 'DRAFT-1']) await expect(changeBoard(dir, { action: 'sendback', id }, NOW)).rejects.toMatchObject({ status: 404 })
    })
  })
})

describe('what the page calls the lanes', () => {
  test('the default statuses are Queue, Now and Done; nothing else is renamed', () => {
    const d = ['To Do', 'In Progress', 'Done']
    expect(d.map(s => laneName(s, d))).toEqual(['Queue', 'Now', 'Done'])
    const mine = ['Backlog', 'Doing', 'Done']
    expect(mine.map(s => laneName(s, mine))).toEqual(mine)
    const mixed = ['To Do', 'Review', 'Done']
    expect(mixed.map(s => laneName(s, mixed))).toEqual(mixed)
  })
})
