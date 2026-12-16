// Renaming a board's prefix (lib/bot/board-prefix.ts): every file, id and reference moves together, old ids keep
// working, the feed finds both, and what cannot be done is refused before anything is written.

import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeBoard, loadBoard, loadFeed, parseTask, reconcileBoard } from '../src/lib/bot/board.ts'
import { renameBoardPrefix } from '../src/lib/bot/board-prefix.ts'
import { forgetBots, setBoardsRoot } from '../src/lib/bot/board-spaces.ts'
import { canonicalId, defaultPrefix, findCard, idVariants, prefixProblem } from '../src/lib/bot/board-model.ts'
import { mkdtemp } from './tmp'

// Other boards on the install decide which prefixes are taken: start each test with none known, whatever ran before.
beforeEach(() => { setBoardsRoot(null); forgetBots() })

const NOW = new Date(2026, 11, 5, 10, 30)
const at = (n: number) => new Date(NOW.getTime() + n * 60_000)

const card = (id: string, title: string, status: string, extra: string[] = [], body = 'Plain.') =>
  ['---', `id: ${id}`, `title: ${title}`, `status: ${status}`, 'assignee: []', "created_date: '2026-12-01 10:00'", 'labels: []', ...extra, '---', '', '## Description', '', '<!-- SECTION:DESCRIPTION:BEGIN -->', body, '<!-- SECTION:DESCRIPTION:END -->', ''].join('\n')

const CONFIG = 'project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ndefinition_of_done: ["tests pass", "docs updated"]\ndate_format: yyyy-mm-dd hh:mm\ntask_prefix: "task"\n'

/** A board with the prefix `task`: live, done, archived, a subtask, an idea and a card that points at others. */
async function withBoard<T>(fn: (dir: string) => Promise<T>, config = CONFIG): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-board-prefix-'))
  const b = (...p: string[]) => join(dir, 'backlog', ...p)
  try {
    for (const d of ['tasks', 'completed', 'archive/tasks', 'drafts']) await mkdir(b(d), { recursive: true })
    await writeFile(b('config.yml'), config)
    await writeFile(b('tasks', 'task-1 - First card.md'), card('TASK-1', 'First card', 'To Do', ['dependencies: []'], 'Needs TASK-2 to be done, see task-2.'))
    await writeFile(b('tasks', 'task-2 - Second card.md'), card('TASK-2', 'Second card', 'In Progress', ['dependencies:', '  - task-1', '  - 4', '  - TASK-9', 'references:', '  - TASK-1', '  - https://example.com/TASK-1', '  - docs/TASK-1.md', "  - 'https://example.com/a'"]))
    await writeFile(b('tasks', 'task-3 - Parent.md'), card('TASK-3', 'Parent', 'To Do', ['subtasks:', '  - TASK-3.1']))
    await writeFile(b('tasks', 'task-3.1 - Child.md'), card('TASK-3.1', 'Child', 'To Do', ['parent_task_id: TASK-3']))
    await writeFile(b('completed', 'task-4 - Shipped.md'), card('TASK-4', 'Shipped', 'Done'))
    await writeFile(b('archive', 'tasks', 'task-5 - Old work.md'), card('TASK-5', 'Old work', 'Done', ['dependencies: [TASK-4]']))
    await writeFile(b('drafts', 'draft-1 - An idea.md'), card('DRAFT-1', 'An idea', 'Draft', ['dependencies:', '  - TASK-2']))
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
const read = (dir: string, ...p: string[]) => readFile(join(dir, 'backlog', ...p), 'utf8')
const names = async (dir: string, d: string) => (await readdir(join(dir, 'backlog', d)).catch(() => [])).sort()

describe('the prefix a name gives', () => {
  test('examples', () => {
    const got = Object.fromEntries(['helperbot', 'researchbot', 'demo-bot', 'kid-1a2b3c4d', 'gardenbot', 'a'].map(n => [n, defaultPrefix(n)]))
    expect(got).toEqual({ helperbot: 'HELP', researchbot: 'RSRCH', 'demo-bot': 'DEMO', 'kid-1a2b3c4d': 'KID1A', gardenbot: 'GARD', a: 'ABOT' })
  })
  test('more names: words, long names, odd characters', () => {
    expect(defaultPrefix('weather-report-helper')).toBe('WRH')
    expect(defaultPrefix('gardenplannerbot')).toBe('GRDNP')
    expect(defaultPrefix('notesbot')).toBe('NOTE')
    expect(defaultPrefix('Family Helper')).toBe('FAMHE')
    expect(defaultPrefix('robot')).toBe('ROBO')
    expect(defaultPrefix('bot')).toBe('BOT')
    expect(defaultPrefix('3dprinterbot')).toBe('B3DPR')
    expect(defaultPrefix('')).toBe('BOT')
    expect(defaultPrefix('!!!')).toBe('BOT')
  })
  test('always valid: a letter first, 2 to 5 characters, never TASK or DRAFT; the same name gives the same prefix', () => {
    for (const n of ['task', 'taskbot', 'draft', 'draftbot', 'x', 'xbot', '9', '1-2-3', 'a-b', 'UPPER-bot', 'under_score_bot', 'very-long-name-with-many-words-in-it', 'qwertyuiopasdfghjkl']) {
      const p = defaultPrefix(n)
      expect(p).toMatch(/^[A-Z][A-Z0-9]{1,4}$/)
      expect(prefixProblem(p)).toBeNull()
      expect(['TASK', 'DRAFT']).not.toContain(p)
      expect(defaultPrefix(n)).toBe(p)
    }
  })
  test('what a person may pick', () => {
    for (const ok of ['HELP', 'help', 'M1', 'Ab12cd34']) expect(prefixProblem(ok)).toBeNull()
    for (const bad of ['', 'A', '1AB', 'AB-1', 'ABCDEFGHI', 'A B', 'draft', 'DRAFT']) expect(prefixProblem(bad)).not.toBeNull()
  })
})

describe('ids under an earlier prefix', () => {
  test('canonicalId, findCard and idVariants', () => {
    expect(canonicalId('task-88', 'HELP', ['task'])).toBe('HELP-88')
    expect(canonicalId('TASK-3.1', 'help', ['TASK'])).toBe('HELP-3.1')
    expect(canonicalId('help-4', 'HELP', [])).toBe('HELP-4')
    expect(canonicalId('OTHER-4', 'HELP', ['task'])).toBe('OTHER-4')
    expect(canonicalId('DRAFT-2', 'HELP', ['task'])).toBe('DRAFT-2')
    expect(canonicalId('88', 'HELP', ['task'])).toBe('88')
    expect(findCard([{ id: 'HELP-88' }, { id: 'HELP-9' }], 'task-88', 'HELP', ['task'])).toEqual({ id: 'HELP-88' })
    expect(findCard([{ id: 'HELP-88' }], 'task-89', 'HELP', ['task'])).toBeUndefined()
    expect(idVariants('HELP-88', 'HELP', ['task', 'aaa'])).toEqual(['HELP-88', 'TASK-88', 'AAA-88'])
    expect(idVariants('task-88', 'HELP', ['task'])).toEqual(['HELP-88', 'TASK-88'])
    expect(idVariants('DRAFT-1', 'HELP', ['task'])).toEqual(['DRAFT-1'])
  })
})

describe('renaming', () => {
  test('a dry run says what would change and changes nothing', async () => {
    await withBoard(async dir => {
      const before = [await names(dir, 'tasks'), await read(dir, 'config.yml'), await read(dir, 'tasks', 'task-2 - Second card.md')]
      const r = await renameBoardPrefix(dir, 'HELP', { dryRun: true })
      expect(r).toMatchObject({ changed: true, dryRun: true, from: 'TASK', to: 'HELP', aliases: ['task'] })
      expect(r.renamed.length).toBe(6)
      expect(r.perFolder).toEqual({ tasks: 4, completed: 1, 'archive/tasks': 1 })
      expect(r.edited).toBe(1) // the idea that names TASK-2
      expect([await names(dir, 'tasks'), await read(dir, 'config.yml'), await read(dir, 'tasks', 'task-2 - Second card.md')]).toEqual(before)
    })
  })

  test('cards, done and archived cards, ids named in other cards and an idea, config and the file names move; the text of cards does not', async () => {
    await withBoard(async dir => {
      const r = await renameBoardPrefix(dir, 'help')
      expect(r).toMatchObject({ changed: true, dryRun: false, to: 'HELP' })
      expect(await names(dir, 'tasks')).toEqual(['help-1 - First card.md', 'help-2 - Second card.md', 'help-3 - Parent.md', 'help-3.1 - Child.md'])
      expect(await names(dir, 'completed')).toEqual(['help-4 - Shipped.md'])
      expect(await names(dir, 'archive/tasks')).toEqual(['help-5 - Old work.md'])
      expect(await names(dir, 'drafts')).toEqual(['draft-1 - An idea.md'])
      const second = await read(dir, 'tasks', 'help-2 - Second card.md')
      expect(parseTask(second)).toMatchObject({ id: 'HELP-2', dependencies: ['help-1', '4', 'HELP-9'], title: 'Second card' })
      // references: ids named exactly are renamed; a URL or a path that contains one is not
      expect(second).toContain("references:\n  - HELP-1\n  - https://example.com/TASK-1\n  - docs/TASK-1.md\n  - 'https://example.com/a'\n")
      expect(await read(dir, 'tasks', 'help-3 - Parent.md')).toContain('subtasks:\n  - HELP-3.1\n')
      expect(await read(dir, 'tasks', 'help-3.1 - Child.md')).toContain('id: HELP-3.1\n')
      expect(await read(dir, 'tasks', 'help-3.1 - Child.md')).toContain('parent_task_id: HELP-3\n')
      expect(parseTask(await read(dir, 'completed', 'help-4 - Shipped.md'))).toMatchObject({ id: 'HELP-4', status: 'Done' })
      expect(parseTask(await read(dir, 'archive', 'tasks', 'help-5 - Old work.md'))!.dependencies).toEqual(['HELP-4'])
      expect(await read(dir, 'drafts', 'draft-1 - An idea.md')).toContain('dependencies:\n  - HELP-2\n')
      // history is not rewritten, and nothing else in a file moves
      expect(await read(dir, 'tasks', 'help-1 - First card.md')).toContain('Needs TASK-2 to be done, see task-2.')
      expect(await read(dir, 'tasks', 'help-1 - First card.md')).toContain("created_date: '2026-12-01 10:00'")
      expect(await read(dir, 'tasks', 'help-1 - First card.md')).not.toContain('updated_date')
      // the config: new prefix, the old one as an alias, every other line as it was
      expect(await read(dir, 'config.yml')).toBe(CONFIG.replace('task_prefix: "task"', 'task_prefix: "help"') + 'prefix_aliases: ["task"]\n')
      const b = await loadBoard(dir)
      expect(b).toMatchObject({ prefix: 'HELP', prefixAliases: ['TASK'] })
      expect(b.tasks.map(t => t.id).sort()).toEqual(['HELP-1', 'HELP-2', 'HELP-3', 'HELP-3.1'])
    })
  })

  test('the same prefix again is no change; a board with nothing to rename says so', async () => {
    await withBoard(async dir => {
      expect((await renameBoardPrefix(dir, 'TASK')).changed).toBe(false)
      await renameBoardPrefix(dir, 'HELP')
      expect((await renameBoardPrefix(dir, 'HELP')).changed).toBe(false)
    })
  })

  test('refused, with nothing written: a bad prefix, two cards with one id, a file name taken, a board that is not there', async () => {
    await withBoard(async dir => {
      const snapshot = async () => [await names(dir, 'tasks'), await read(dir, 'config.yml')]
      const before = await snapshot()
      for (const bad of ['', 'x', '9ab', 'ab-1', 'DRAFT', 'draft', 'toolongprefix']) await expect(renameBoardPrefix(dir, bad)).rejects.toThrow()
      // a card that already has the id the rename would give another
      await writeFile(join(dir, 'backlog', 'tasks', 'help-2 - In the way.md'), card('HELP-2', 'In the way', 'To Do'))
      await expect(renameBoardPrefix(dir, 'HELP')).rejects.toThrow(/two cards would both be HELP-2|already exists/)
      await rm(join(dir, 'backlog', 'tasks', 'help-2 - In the way.md'))
      // the same file name would be taken, with a different id inside
      await writeFile(join(dir, 'backlog', 'tasks', 'help-1 - First card.md'), card('OTHER-1', 'First card', 'To Do'))
      await expect(renameBoardPrefix(dir, 'HELP')).rejects.toThrow(/already exists/)
      await rm(join(dir, 'backlog', 'tasks', 'help-1 - First card.md'))
      expect(await snapshot()).toEqual(before)
    })
    const empty = await mkdtemp(join(tmpdir(), 'syai-board-prefix-none-'))
    try { await expect(renameBoardPrefix(empty, 'HELP')).rejects.toThrow(/no board/) } finally { await rm(empty, { recursive: true, force: true }) }
  })

  test('a second rename keeps both earlier prefixes working, and renaming back drops the alias it came from', async () => {
    await withBoard(async dir => {
      await renameBoardPrefix(dir, 'AAA')
      await renameBoardPrefix(dir, 'BBB')
      expect(await read(dir, 'config.yml')).toContain('task_prefix: "bbb"\nprefix_aliases: ["aaa", "task"]\n')
      expect(await names(dir, 'tasks')).toEqual(['bbb-1 - First card.md', 'bbb-2 - Second card.md', 'bbb-3 - Parent.md', 'bbb-3.1 - Child.md'])
      const b = await loadBoard(dir)
      expect(b).toMatchObject({ prefix: 'BBB', prefixAliases: ['AAA', 'TASK'] })
      for (const id of ['task-2', 'TASK-2', 'AAA-2', 'aaa-2', 'BBB-2']) expect((await changeBoard(dir, { action: 'note', id, text: `via ${id}` }, NOW)).board.tasks.find(t => t.id === 'BBB-2')!.comments.at(-1)!.body).toBe(`via ${id}`)
      await expect(changeBoard(dir, { action: 'note', id: 'OTHER-2', text: 'x' }, NOW)).rejects.toThrow(/no task/)
      await renameBoardPrefix(dir, 'TASK')
      expect(await read(dir, 'config.yml')).toContain('task_prefix: "task"\nprefix_aliases: ["bbb", "aaa"]\n')
      expect((await loadBoard(dir)).tasks.map(t => t.id).sort()).toEqual(['TASK-1', 'TASK-2', 'TASK-3', 'TASK-3.1'])
    })
  })

  test('a rename that was stopped part way is finished by running it again', async () => {
    await withBoard(async dir => {
      // as left by a crash after the config and the first card: the config names the new prefix with the old as an alias
      await writeFile(join(dir, 'backlog', 'config.yml'), CONFIG.replace('task_prefix: "task"', 'task_prefix: "help"') + 'prefix_aliases: ["task"]\n')
      const r = await renameBoardPrefix(dir, 'HELP')
      expect(r.changed).toBe(true)
      expect(await names(dir, 'tasks')).toEqual(['help-1 - First card.md', 'help-2 - Second card.md', 'help-3 - Parent.md', 'help-3.1 - Child.md'])
      expect(await read(dir, 'config.yml')).toContain('prefix_aliases: ["task"]')
    })
  })

  test('a card that changed after the plan was made stops the rename instead of being overwritten', async () => {
    await withBoard(async dir => {
      const f = join(dir, 'backlog', 'tasks', 'task-2 - Second card.md')
      const edit = async () => { await writeFile(f, `${await readFile(f, 'utf8')}\nAdded by a bot meanwhile.\n`) }
      await expect(renameBoardPrefix(dir, 'HELP', { afterPlan: edit })).rejects.toThrow(/changed while the prefix was being renamed/)
      // what was written before it stopped is consistent: the config has the alias, so every id still resolves
      expect(await read(dir, 'tasks', 'task-2 - Second card.md')).toContain('Added by a bot meanwhile.')
      expect((await loadBoard(dir)).prefixAliases).toEqual(['TASK'])
      // and running it again finishes the job
      await renameBoardPrefix(dir, 'HELP')
      expect(await read(dir, 'tasks', 'help-2 - Second card.md')).toContain('Added by a bot meanwhile.')
      expect(await names(dir, 'tasks')).toEqual(['help-1 - First card.md', 'help-2 - Second card.md', 'help-3 - Parent.md', 'help-3.1 - Child.md'])
    })
  })

  test('new cards get the new prefix and the next number; an idea accepted too', async () => {
    await withBoard(async dir => {
      await renameBoardPrefix(dir, 'HELP')
      const added = await changeBoard(dir, { action: 'add', title: 'After the rename' }, NOW, '@helperbot', { bot: 'helperbot' })
      expect(added.board.tasks.map(t => t.id)).toContain('HELP-6') // 5 is archived: its number is not reused
      expect(await names(dir, 'tasks')).toContain('help-6 - After-the-rename.md')
      const accepted = await changeBoard(dir, { action: 'accept', id: 'DRAFT-1' }, NOW, '@helperbot', { bot: 'helperbot' })
      expect(accepted.board.tasks.map(t => t.id)).toContain('HELP-7')
      // dependencies given under the old prefix are written under the new one
      const edited = await changeBoard(dir, { action: 'edit', id: 'task-6', dependencies: ['TASK-1', 'HELP-2'] }, NOW, '@helperbot', { bot: 'helperbot' })
      expect(edited.board.tasks.find(t => t.id === 'HELP-6')!.dependencies).toEqual(['HELP-1', 'HELP-2'])
    })
  })

  test('a board with no config yet starts with the prefix of its bot; one with cards and no config keeps task', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-board-prefix-new-'))
    try {
      const a = await changeBoard(dir, { action: 'add', title: 'First' }, NOW, '@helperbot', { bot: 'researchbot' })
      expect(a.board.tasks.map(t => t.id)).toEqual(['RSRCH-1'])
      expect(await read(dir, 'config.yml')).toContain('task_prefix: "rsrch"')
      expect((await loadBoard(dir)).prefix).toBe('RSRCH')
    } finally { await rm(dir, { recursive: true, force: true }) }
    const old = await mkdtemp(join(tmpdir(), 'syai-board-prefix-old-'))
    try {
      await mkdir(join(old, 'backlog', 'tasks'), { recursive: true })
      await writeFile(join(old, 'backlog', 'tasks', 'task-1 - Had cards.md'), card('task-1', 'Had cards', 'To Do'))
      expect((await loadBoard(old, 'helperbot')).prefix).toBe('TASK')
      expect((await changeBoard(old, { action: 'add', title: 'Next' }, NOW, '@helperbot', { bot: 'helperbot' })).board.tasks.map(t => t.id).sort()).toEqual(['TASK-2', 'task-1'])
      const empty = await mkdtemp(join(tmpdir(), 'syai-board-prefix-empty-'))
      try { expect((await loadBoard(empty, 'helperbot')).prefix).toBe('HELP'); expect((await loadBoard(empty)).prefix).toBe('TASK') } finally { await rm(empty, { recursive: true, force: true }) }
    } finally { await rm(old, { recursive: true, force: true }) }
  })
})

describe('the feed across a rename', () => {
  test('no spurious lines; old lines stay as written and are found under either prefix', async () => {
    await withBoard(async dir => {
      const o = { bot: 'helperbot', by: 'bot' as const }
      await reconcileBoard(dir, 'helperbot', { now: at(0), seed: true })
      await changeBoard(dir, { action: 'note', id: 'TASK-1', text: 'before the rename' }, at(1), '@helperbot', o)
      await renameBoardPrefix(dir, 'HELP')
      // the compare after the rename finds nothing to log
      expect(await reconcileBoard(dir, 'helperbot', { now: at(2) })).toEqual([])
      await changeBoard(dir, { action: 'note', id: 'TASK-1', text: 'after, by the old id' }, at(3), '@helperbot', o)
      const all = await loadFeed(dir, 'helperbot', at(4), { limit: 50 })
      expect(all.map(e => [e.id, e.kind, e.text ?? ''])).toEqual([['HELP-1', 'note', '@helperbot: after, by the old id'], ['TASK-1', 'note', '@helperbot: before the rename']])
      for (const id of ['HELP-1', 'TASK-1', 'task-1']) expect((await loadFeed(dir, 'helperbot', at(5), { id })).map(e => e.text)).toEqual(['@helperbot: after, by the old id', '@helperbot: before the rename'])
      expect(await loadFeed(dir, 'helperbot', at(5), { id: 'HELP-2' })).toEqual([])
    })
  })
})
