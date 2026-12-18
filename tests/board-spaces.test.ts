// Boards in spaces (lib/bot/board-spaces.ts) and `seeyourai boards move` (commands/boards-move.ts):
// nothing is lost, the old folder is never changed, and a bot not yet moved still reads its own board.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { moveBoards } from '../src/commands/boards-move.ts'
import { runBoard } from '../src/commands/board-cli.ts'
import { BoardError, changeBoard, loadBoard } from '../src/lib/bot/board.ts'
import { renameBoardPrefix } from '../src/lib/bot/board-prefix.ts'
import { loadSpaces, workByBot } from '../src/lib/bot/board-all.ts'
import { boardDir, boardsRootOf, forgetBots, setBoardsRoot } from '../src/lib/bot/board-spaces.ts'
import { botRefs } from '../src/lib/bot/bot-roster.ts'
import { brainRoot } from '../src/lib/core/brain-root.ts'
import { MIGRATIONS } from '../src/migrations/index.ts'
import { mkdtemp } from './tmp'

beforeEach(() => { setBoardsRoot(null); forgetBots() })
afterEach(() => setBoardsRoot(null))

const NOW = new Date(2026, 11, 5, 10, 30)
const card = (id: string, title: string, status: string, assignee = '[]') =>
  ['---', `id: ${id}`, `title: ${title}`, `status: ${status}`, `assignee: ${assignee}`, "created_date: '2026-12-01 10:00'", 'labels: []', '---', '', '## Description', '', 'Plain.', ''].join('\n')
const config = (prefix: string) => `project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ntask_prefix: "${prefix}"\n`

interface Rig { home: string; dirs: Record<string, string>; root: string }
/** A throwaway home with the bots helperbot (HELP) and gardenbot (GARD), each with a board of old-style cards. */
async function rig(fn: (r: Rig) => Promise<void>, prefixes: Record<string, string> = { helperbot: 'help', gardenbot: 'gard' }): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'syai-spaces-'))
  try {
    await mkdir(join(home, 'bots'), { recursive: true })
    const dirs: Record<string, string> = {}
    for (const [bot, prefix] of Object.entries(prefixes)) {
      dirs[bot] = join(home, 'folders', bot)
      await mkdir(join(dirs[bot]!, 'backlog', 'tasks'), { recursive: true })
      await writeFile(join(home, 'bots', `${bot}.env`), `BOT_DIR=${dirs[bot]}\nBOT_CMD=true\n`)
      await writeFile(join(dirs[bot]!, 'backlog', 'config.yml'), config(prefix))
      await writeFile(join(dirs[bot]!, 'backlog', 'tasks', `${prefix}-1 - First.md`), card(`${prefix.toUpperCase()}-1`, 'First', 'To Do'))
      await writeFile(join(dirs[bot]!, 'backlog', 'tasks', `${prefix}-2 - Second.md`), card(`${prefix.toUpperCase()}-2`, 'Second', 'In Progress'))
    }
    await fn({ home, dirs, root: boardsRootOf(home, {}) })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

const tree = async (dir: string, base = dir): Promise<string[]> => {
  const out: string[] = []
  for (const e of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, e.name)
    out.push(...(e.isDirectory() ? await tree(p, base) : [`${p.slice(base.length)}:${createHash('sha256').update(await readFile(p)).digest('hex')}`]))
  }
  return out
}
/** Like tree(), with the uid line a move adds to each card left out. */
const treeNoUid = async (dir: string): Promise<string[]> => {
  const out: string[] = []
  const walk = async (d: string) => {
    for (const e of (await readdir(d, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else out.push(`${p.slice(dir.length)}:${createHash('sha256').update((await readFile(p, 'utf8')).replace(/^uid: .*\n/m, '')).digest('hex')}`)
    }
  }
  await walk(dir)
  return out
}
const exists = (p: string) => stat(p).then(() => true, () => false)

describe('boards move', () => {
  test('a dry run changes nothing', async () => {
    await rig(async ({ home, root }) => {
      const before = await tree(home)
      const r = await moveBoards({ home, dryRun: true, env: {} })
      expect(r.code).toBe(0)
      expect(r.text).toContain('would copy 3 files')
      expect(await tree(home)).toEqual(before)
      expect(await exists(root)).toBe(false)
    })
  })

  test('it copies, verifies every file, leaves the old folder with only a MOVED.md added, and a re-run is a no-op', async () => {
    await rig(async ({ home, dirs, root }) => {
      const old = await tree(join(dirs.helperbot!, 'backlog'))
      const r = await moveBoards({ home, env: {} })
      expect(r.code).toBe(0)
      expect(await treeNoUid(join(root, 'helperbot'))).toEqual(await treeNoUid(join(dirs.helperbot!, 'backlog')).then(t => t.filter(f => !f.startsWith('/MOVED.md'))))
      expect(await readFile(join(root, 'helperbot', 'tasks', 'help-1 - First.md'), 'utf8')).toMatch(/^uid: task_[0-9a-f]{32}$/m)
      expect(await tree(join(root, 'gardenbot'))).toHaveLength(3)
      const after = await tree(join(dirs.helperbot!, 'backlog'))
      expect(after.filter(f => !f.startsWith('/MOVED.md'))).toEqual(old)
      expect(after.some(f => f.startsWith('/MOVED.md'))).toBe(true)
      const once = await tree(home)
      const again = await moveBoards({ home, env: {} })
      expect(again.code).toBe(0)
      expect(again.text).toContain('already moved')
      expect(await tree(home)).toEqual(once)
    })
  })

  test('a hash mismatch aborts without marking and leaves no space behind', async () => {
    await rig(async ({ home, dirs, root }) => {
      const before = await tree(dirs.helperbot!)
      const r = await moveBoards({ home, bot: 'helperbot', env: {}, copyFile: async (from, to) => { await copyFile(from, to); if (to.endsWith('config.yml')) await writeFile(to, 'damaged') } })
      expect(r.code).toBe(1)
      expect(r.text).toContain('NOT moved')
      expect((await tree(dirs.helperbot!)).filter(f => !f.startsWith('/.watchdog/'))).toEqual(before) // the board's lock is kept there
      expect(await exists(join(root, 'helperbot'))).toBe(false)
      expect((await readdir(root)).filter(n => n.startsWith('.moving'))).toEqual([])
    })
  })

  test('two boards with one prefix stop the move before anything is copied', async () => {
    await rig(async ({ home, root }) => {
      const r = await moveBoards({ home, env: {} })
      expect(r.code).toBe(1)
      expect(r.text).toContain('both use prefix TASK')
      expect(await exists(root)).toBe(false)
    }, { helperbot: 'task', gardenbot: 'task' })
  })
})

describe('a card keeps a permanent uid', () => {
  test('written on creation, and still there after edits, notes, moves and a prefix rename', async () => {
    await rig(async ({ dirs }) => {
      const dir = dirs.helperbot!
      await changeBoard(dir, { action: 'add', title: 'Plant beans' }, NOW, '@helperbot', { bot: 'helperbot' })
      const file = async () => (await readFile(join(dir, 'backlog', 'tasks', (await readdir(join(dir, 'backlog', 'tasks'))).find(n => /plant.beans/i.test(n))!), 'utf8'))
      const uid = /^uid: (.+)$/m.exec(await file())![1]!
      expect(uid).toMatch(/^task_[0-9a-f]{32}$/)
      const id = (await loadBoard(dir)).tasks.find(t => t.title === 'Plant beans')!.id
      await changeBoard(dir, { action: 'note', id, text: 'watered' }, NOW, '@helperbot', { bot: 'helperbot' })
      await changeBoard(dir, { action: 'edit', id, priority: 'high' }, NOW, '@helperbot', { bot: 'helperbot' })
      await changeBoard(dir, { action: 'move', id, status: 'Done' }, NOW, '@helperbot', { bot: 'helperbot' })
      await renameBoardPrefix(dir, 'BEAN')
      const names = await readdir(join(dir, 'backlog', 'tasks'))
      const now = await readFile(join(dir, 'backlog', 'tasks', names.find(n => /plant.beans/i.test(n))!), 'utf8')
      expect(now).toContain(`uid: ${uid}`)
      expect(now).toContain('id: BEAN-3')
    })
  })
  test('a move gives old cards a uid and a second run adds no second one', async () => {
    await rig(async ({ home, root }) => {
      await moveBoards({ home, env: {} })
      const f = join(root, 'gardenbot', 'tasks', 'gard-1 - First.md')
      const first = await readFile(f, 'utf8')
      await moveBoards({ home, env: {} })
      expect(await readFile(f, 'utf8')).toBe(first)
      expect(first.match(/^uid:/gm)).toHaveLength(1)
    })
  })
})

describe('reading', () => {
  test('a bot not moved yet is read from its old folder; once moved, from its space; the page shape is the same', async () => {
    await rig(async ({ home, dirs, root }) => {
      setBoardsRoot(root)
      await mkdir(root, { recursive: true })
      const refs = await botRefs({ seeyouraiHome: home, includeDeclared: true })
      expect(boardDir(dirs.helperbot!)).toBe(join(dirs.helperbot!, 'backlog'))
      const old = await loadBoard(dirs.helperbot!, 'helperbot')
      expect(old.tasks.map(t => t.id)).toEqual(['HELP-1', 'HELP-2'])
      await moveBoards({ home, bot: 'helperbot', env: {} })
      expect(boardDir(dirs.helperbot!)).toBe(join(root, 'helperbot'))
      expect(boardDir(dirs.gardenbot!)).toBe(join(dirs.gardenbot!, 'backlog'))
      expect(await loadBoard(dirs.helperbot!, 'helperbot')).toEqual(old)
      const work = await workByBot(refs)
      expect(work.map(w => [w.bot, w.counts.now, w.counts.queue])).toEqual([['gardenbot', 1, 1], ['helperbot', 1, 1]])
    })
  })

  test('a bot with no board joins the default space, prefix TASK', async () => {
    await rig(async ({ home, root, dirs }) => {
      setBoardsRoot(root)
      await mkdir(root, { recursive: true })
      const newbot = join(home, 'folders', 'newbot')
      await mkdir(newbot, { recursive: true })
      await changeBoard(newbot, { action: 'add', title: 'Water the ferns' }, NOW, '@newbot', { bot: 'newbot' })
      expect((await loadBoard(newbot, 'newbot')).tasks[0]!.id).toBe('TASK-1')
      expect(boardDir(newbot)).toBe(join(root, 'default'))
      expect(await exists(join(newbot, 'backlog'))).toBe(false)
      expect(await exists(dirs.helperbot!)).toBe(true)
    })
  })
})

describe('prefixes are unique across the install', () => {
  test('renaming to a prefix another board has is refused, with a suggestion', async () => {
    await rig(async ({ home, dirs, root }) => {
      setBoardsRoot(root)
      await botRefs({ seeyouraiHome: home, includeDeclared: true })
      const err = await renameBoardPrefix(dirs.helperbot!, 'GARD').catch(e => e)
      expect(err).toBeInstanceOf(BoardError)
      expect(String(err.message)).toContain('already used')
      expect(String(err.message)).toContain('try GARD2')
      expect((await loadBoard(dirs.helperbot!)).prefix).toBe('HELP')
      expect((await renameBoardPrefix(dirs.helperbot!, 'HELPER')).changed).toBe(true)
    })
  })

  test('the default space is refused while another board already has TASK', async () => {
    await rig(async ({ home, root }) => {
      setBoardsRoot(root)
      await mkdir(root, { recursive: true })
      await botRefs({ seeyouraiHome: home, includeDeclared: true })
      const newbot = join(home, 'folders', 'newbot')
      await mkdir(newbot, { recursive: true })
      const err = await changeBoard(newbot, { action: 'add', title: 'x' }, NOW, '@newbot', { bot: 'newbot' }).catch(e => e)
      expect(err).toBeInstanceOf(BoardError)
      expect(String(err.message)).toContain('TASK')
    }, { helperbot: 'task', gardenbot: 'gard' })
  })
})

describe('assignment across spaces', () => {
  test('a card in any space assigned to a bot is that bot\'s work; @human stays with the board it is on', async () => {
    await rig(async ({ home, dirs, root }) => {
      setBoardsRoot(root)
      await botRefs({ seeyouraiHome: home, includeDeclared: true })
      await writeFile(join(dirs.helperbot!, 'backlog', 'tasks', 'help-3 - For the gardener.md'), card('HELP-3', 'For the gardener', 'In Progress', "['@gardenbot']"))
      await writeFile(join(dirs.gardenbot!, 'backlog', 'tasks', 'gard-3 - Needs Alex.md'), card('GARD-3', 'Needs Alex', 'To Do', "['@human']"))
      const refs = await botRefs({ seeyouraiHome: home, includeDeclared: true })
      const work = Object.fromEntries((await workByBot(refs)).map(w => [w.bot, w]))
      expect(work.gardenbot!.now.map(c => c.id).sort()).toEqual(['GARD-2', 'HELP-3'])
      expect(work.gardenbot!.queue.map(c => c.id).sort()).toEqual(['GARD-1', 'GARD-3'])
      expect(work.gardenbot!.queue.find(c => c.id === 'GARD-3')!.waiting).toBe(true)
      expect(work.helperbot!.now.map(c => c.id)).toEqual(['HELP-2'])
      // and the CLI's --mine list reads the same
      const r = await runBoard(['list', '--mine', '--bot', 'gardenbot'], { home, env: {}, cwd: home, now: () => NOW })
      expect(r.text).toContain('HELP-3')
      expect(r.text).toContain('GARD-3')
      expect((await loadSpaces(refs)).map(s => s.label)).toEqual(['gardenbot', 'helperbot'])
    })
  })
})

describe('the migration and the brain root', () => {
  test('no migration moves boards by itself; MOVED.md says the folder is no longer read', async () => {
    expect(MIGRATIONS.map(m => m.id).filter(id => /board/i.test(id))).toEqual([])
    await rig(async ({ home, dirs, root }) => {
      await moveBoards({ home })
      expect(await readFile(join(dirs.helperbot!, 'backlog', 'MOVED.md'), 'utf8')).toContain('no longer read')
      expect(await exists(root)).toBe(true)
    })
  })

  test('the brain root: env, then BRAIN_ROOT in config, then <home>/brain', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-brainroot-'))
    try {
      expect(brainRoot(home, {})).toBe(join(home, 'brain'))
      await writeFile(join(home, 'config'), `BRAIN_ROOT=${join(home, 'mine')}\n`)
      expect(brainRoot(home, {})).toBe(join(home, 'mine'))
      expect(brainRoot(home, { SEEYOURAI_BRAIN_ROOT: join(home, 'env') })).toBe(join(home, 'env'))
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
