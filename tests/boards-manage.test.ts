// Managing boards: `boards list | new | use`, the routes, a bot working on the board it was given, and the Boards page drawn.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { runBoardsManage } from '../src/commands/boards-manage.ts'
import { boardsRoutes } from '../src/commands/boards-routes.ts'
import { changeBoard, loadBoard } from '../src/lib/bot/board.ts'
import { boardDir, boardsRootOf, setBoardsRoot } from '../src/lib/bot/board-spaces.ts'
import { botRefs } from '../src/lib/bot/bot-roster.ts'
import { botChoices, countsLine, spaceLabel } from '../src/ui/board-choice.ts'
import { mkdtemp } from './tmp'

// The page is browser code (src/ui/tsconfig), so it is loaded the way the other render tests do.
const ui = (f: string) => import(`../src/ui/${f}`)
type PanelProps = { manage?: boolean; data: { spaces: object[]; unmoved: string[] }; err?: string | null; onMake: (n: string, p?: string) => Promise<void>; onUse: (b: string, s: string) => Promise<void>; onAgents: (s: string, a: string[]) => Promise<void> }
const { BoardsPanel } = (await ui('views/BoardsView.tsx')) as { BoardsPanel: (p: PanelProps) => ReactElement }

afterEach(() => setBoardsRoot(null))

const NOW = new Date(2026, 11, 5, 10, 30)
interface Rig { home: string; root: string; dir: (b: string) => string }
/** A throwaway home with the bots helperbot and gardenbot, and a boards folder holding the shared default board (prefix TASK). */
async function rig(fn: (r: Rig) => Promise<void>, o: { withDefault?: boolean } = {}): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'syai-boards-manage-'))
  try {
    const dir = (b: string) => join(home, 'folders', b)
    await mkdir(join(home, 'bots'), { recursive: true })
    for (const b of ['helperbot', 'gardenbot']) {
      await mkdir(dir(b), { recursive: true })
      await writeFile(join(home, 'bots', `${b}.env`), `BOT_DIR=${dir(b)}\nBOT_CMD=true\n`)
    }
    const root = boardsRootOf(home, {})
    if (o.withDefault !== false) {
      await mkdir(join(root, 'default', 'tasks'), { recursive: true })
      await writeFile(join(root, 'default', 'config.yml'), 'project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ntask_prefix: "task"\n')
    }
    await fn({ home, root, dir })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
const run = (home: string, verb: string, ...args: string[]) => runBoardsManage(verb, args, { home, env: {} })
const refOf = async (home: string, name: string) => (await botRefs({ seeyouraiHome: home, includeDeclared: true })).find(r => r.name === name)!

describe('seeyourai boards new', () => {
  test('makes a Backlog.md project with its own prefix', async () => {
    await rig(async ({ home, root }) => {
      const r = await run(home, 'new', 'garden', '--prefix', 'gard')
      expect(r.code).toBe(0)
      expect(r.text).toContain('prefix GARD')
      expect((await readdir(join(root, 'garden'))).sort()).toEqual(['config.yml', 'drafts', 'tasks'])
      expect(await readFile(join(root, 'garden', 'config.yml'), 'utf8')).toContain('task_prefix: "gard"')
    })
  })
  test('with no prefix it makes one from the name that nothing else uses', async () => {
    await rig(async ({ home, root }) => {
      await run(home, 'new', 'garden')
      await run(home, 'new', 'garage')
      const a = await readFile(join(root, 'garden', 'config.yml'), 'utf8')
      const b = await readFile(join(root, 'garage', 'config.yml'), 'utf8')
      const p = (t: string) => /task_prefix: "(\w+)"/.exec(t)![1]
      expect(p(a)).not.toBe(p(b))
    })
  })
  test('a prefix another board uses is refused, and so is TASK (the shared board\'s), and nothing is made', async () => {
    await rig(async ({ home, root }) => {
      await run(home, 'new', 'garden', '--prefix', 'GARD')
      for (const [name, prefix] of [['yard', 'gard'], ['yard', 'TASK']] as const) {
        const r = await run(home, 'new', name, '--prefix', prefix)
        expect(r.code).toBe(1)
        expect(r.text).toContain('already used')
      }
      expect((await readdir(root)).sort()).toEqual(['default', 'garden'])
    })
  })
  test('TASK is kept for the shared board even before it exists', async () => {
    await rig(async ({ home }) => {
      const r = await run(home, 'new', 'garden', '--prefix', 'TASK')
      expect(r.code).toBe(1)
      expect(r.text).toContain('shared default board')
    }, { withDefault: false })
  })
  test('refuses a name already taken (any case), a bad name and a bad prefix', async () => {
    await rig(async ({ home }) => {
      await run(home, 'new', 'garden')
      expect((await run(home, 'new', 'GARDEN')).code).toBe(1)
      expect((await run(home, 'new', '../x')).code).toBe(1)
      expect((await run(home, 'new', 'yard', '--prefix', 'draft')).code).toBe(1)
      expect((await run(home, 'new', 'yard', '--prefix', '1')).code).toBe(1)
    })
  })
})

describe('seeyourai boards use', () => {
  test('a bot with no choice works on the shared default board', async () => {
    await rig(async ({ home, root }) => {
      await run(home, 'list')
      expect(boardDir((await refOf(home, 'helperbot')).dir)).toBe(join(root, 'default'))
    })
  })
  test('boardDir follows the choice, cards are written there, and going back leaves them', async () => {
    await rig(async ({ home, root }) => {
      await run(home, 'new', 'garden', '--prefix', 'GARD')
      expect((await run(home, 'use', 'helperbot', 'garden')).code).toBe(0)
      const helper = await refOf(home, 'helperbot')
      expect(boardDir(helper.dir)).toBe(join(root, 'garden'))
      const c = await changeBoard(helper.dir, { action: 'add', title: 'Plant beans' }, NOW)
      expect(c.board.tasks[0]!.id).toBe('GARD-1')
      // the other bot is not moved
      expect(boardDir((await refOf(home, 'gardenbot')).dir)).toBe(join(root, 'default'))
      expect(JSON.parse(await readFile(join(root, 'bot-spaces.json'), 'utf8'))).toEqual({ bots: { helperbot: 'garden' } })

      expect((await run(home, 'use', 'helperbot', 'default')).code).toBe(0)
      expect(boardDir(helper.dir)).toBe(join(root, 'default'))
      expect((await loadBoard(helper.dir, 'helperbot')).tasks).toEqual([])
      expect(await readdir(join(root, 'garden', 'tasks'))).toHaveLength(1)
    })
  })
  test('an unknown board or bot is refused and writes nothing', async () => {
    await rig(async ({ home, root }) => {
      expect((await run(home, 'use', 'helperbot', 'nope')).code).toBe(1)
      expect((await run(home, 'use', 'ghostbot', 'default')).code).toBe(1)
      expect(await readdir(root)).toEqual(['default'])
    })
  })
  test('a damaged choice file is ignored, not fatal', async () => {
    await rig(async ({ home, root }) => {
      setBoardsRoot(root)
      await writeFile(join(root, 'bot-spaces.json'), '{not json')
      expect(boardDir((await refOf(home, 'helperbot')).dir)).toBe(join(root, 'default'))
    })
  })
})

describe('seeyourai boards list', () => {
  test('each board with prefix, counts and its bots', async () => {
    await rig(async ({ home }) => {
      await run(home, 'new', 'garden', '--prefix', 'GARD')
      await run(home, 'use', 'gardenbot', 'garden')
      await changeBoard((await refOf(home, 'helperbot')).dir, { action: 'add', title: 'Sweep' }, NOW)
      const r = await run(home, 'list')
      expect(r.code).toBe(0)
      const lines = r.text.split('\n')
      expect(lines[0]).toBe('default (shared)  TASK  1 open, 0 done, 0 ideas  agents: helperbot')
      expect(lines[1]).toBe('garden  GARD  0 open, 0 done, 0 ideas  agents: gardenbot')
    })
  })
})

describe('the boards routes', () => {
  const call = (home: string, method: string, body?: unknown, access: string = 'full') => {
    const req = new Request('http://x/api/boards', { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
    return boardsRoutes(req, new URL(req.url), { access: access as never }, { seeyouraiHome: home, botsDir: join(home, 'bots') }).then(r => r ?? new Response('not mine', { status: 599 }))
  }
  test('list, new, use; each answer is the whole list', async () => {
    await rig(async ({ home }) => {
      setBoardsRoot(boardsRootOf(home, {}))
      const made = await (await call(home, 'POST', { action: 'new', name: 'garden', prefix: 'GARD' })).json() as { ok: boolean; spaces: { space: string }[] }
      expect(made.ok).toBe(true)
      expect(made.spaces.map(s => s.space)).toEqual(['default', 'garden'])
      const used = await (await call(home, 'POST', { action: 'use', bot: 'helperbot', space: 'garden' })).json() as { spaces: { space: string; bots: string[] }[] }
      expect(used.spaces.find(s => s.space === 'garden')!.bots).toEqual(['helperbot'])
      const list = await (await call(home, 'GET')).json() as { spaces: unknown[]; unmoved: string[] }
      expect(list.unmoved).toEqual([])
    })
  })
  test('one board with its bots and prefix; an unknown board is a 404', async () => {
    await rig(async ({ home }) => {
      setBoardsRoot(boardsRootOf(home, {}))
      await call(home, 'POST', { action: 'new', name: 'garden', prefix: 'GARD' })
      const get = (space: string) => {
        const req = new Request(`http://x/api/boards/${space}/board`)
        return boardsRoutes(req, new URL(req.url), { access: 'full' }, { seeyouraiHome: home, botsDir: join(home, 'bots') })
      }
      const ok = await (await get('garden'))!.json() as { space: string; bots: string[]; board: { prefix: string } }
      expect([ok.space, ok.bots, ok.board.prefix]).toEqual(['garden', [], 'GARD'])
      expect((await get('default'))!.status).toBe(200)
      expect((await get('nope'))!.status).toBe(404)
    })
  })
  test('a clash is a 409, a bad action a 400, an unknown bot a 404, and only full access may ask', async () => {
    await rig(async ({ home }) => {
      setBoardsRoot(boardsRootOf(home, {}))
      expect((await call(home, 'POST', { action: 'new', name: 'garden', prefix: 'TASK' })).status).toBe(409)
      expect((await call(home, 'POST', { action: 'burn' })).status).toBe(400)
      expect((await call(home, 'POST', { action: 'use', bot: 'ghostbot', space: 'default' })).status).toBe(404)
      expect((await call(home, 'GET', undefined, 'host')).status).toBeGreaterThanOrEqual(401)
      expect((await call(home, 'DELETE')).status).toBe(405)
    })
  })
})

describe('the Boards page', () => {
  const data = {
    spaces: [
      { space: 'default', prefix: 'TASK', open: 4, done: 12, ideas: 2, todo: 3, doing: 1, needsYou: 1, bots: ['helperbot'], exists: true },
      { space: 'garden', prefix: 'GARD', open: 1, done: 0, ideas: 0, todo: 1, doing: 0, needsYou: 0, bots: ['gardenbot'], exists: true },
    ],
    old: [{ bot: 'oldbot', prefix: 'OLD', todo: 2, doing: 0, needsYou: 0 }],
    unmoved: ['oldbot'],
  }
  test('words and choices', () => {
    expect(botChoices(data.spaces, data.unmoved)).toEqual([{ bot: 'gardenbot', value: 'garden' }, { bot: 'helperbot', value: 'default' }, { bot: 'oldbot', value: 'own' }])
    expect(countsLine(data.spaces[0]!)).toBe('4 open · 12 done · 2 ideas')
    expect(spaceLabel('default')).toBe('Shared (default)')
  })
  test('lists every board with prefix, counts and bots, the new-board form and a select per bot', () => {
    const html = renderToStaticMarkup(createElement(BoardsPanel, { data, manage: true, onMake: async () => {}, onUse: async () => {}, onAgents: async () => {} }))
    for (const words of ['Shared', 'TASK-', 'GARD-', 'Agents: gardenbot', 'New board', 'Make the board', 'Board for helperbot', 'Board for oldbot']) expect(html).toContain(words)
  })
})
