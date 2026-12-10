// Which agents may use a board: `agents: [..]` in a board's config.yml. Open when absent; a restricted board refuses an
// agent session that is not listed (read and write); the owner is never limited; only the owner edits the list.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBoard } from '../src/commands/board-cli.ts'
import { gatherSummary } from '../src/commands/board-summary.ts'
import { runBoardsManage } from '../src/commands/boards-manage.ts'
import { boardsRoutes } from '../src/commands/boards-routes.ts'
import { readConfig } from '../src/lib/bot/board.ts'
import { boardsRootOf, setBoardsRoot } from '../src/lib/bot/board-spaces.ts'
import { mkdtemp } from './tmp'

afterEach(() => setBoardsRoot(null))
const NOW = new Date(2026, 11, 5, 10, 30)

interface Rig { home: string; root: string; dir: (b: string) => string }
/** A throwaway home with helperbot and gardenbot, the shared default board, and a board "garden" restricted to gardenbot. */
async function rig(fn: (r: Rig) => Promise<void>, o: { restrict?: string } = {}): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'syai-board-agents-'))
  try {
    const dir = (b: string) => join(home, 'folders', b)
    await mkdir(join(home, 'bots'), { recursive: true })
    for (const b of ['helperbot', 'gardenbot']) {
      await mkdir(dir(b), { recursive: true })
      await writeFile(join(home, 'bots', `${b}.env`), `BOT_DIR=${dir(b)}\nBOT_CMD=true\n`)
    }
    const root = boardsRootOf(home, {})
    const cfg = (prefix: string, extra = '') => `project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ntask_prefix: "${prefix}"\n${extra}`
    await mkdir(join(root, 'default', 'tasks'), { recursive: true })
    await writeFile(join(root, 'default', 'config.yml'), cfg('task'))
    await mkdir(join(root, 'garden', 'tasks'), { recursive: true })
    await writeFile(join(root, 'garden', 'config.yml'), cfg('gard', o.restrict ?? 'agents: [gardenbot]\n'))
    await writeFile(join(root, 'bot-spaces.json'), JSON.stringify({ bots: { gardenbot: 'garden', helperbot: 'garden' } }))
    await fn({ home, root, dir })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

/** `seeyourai board ...` as the owner (no BOT_NAME) or from inside `as`'s session. */
const board = (r: Rig, args: string[], as?: string) =>
  runBoard(args, { home: r.home, env: as ? { BOT_NAME: as, BOT_DIR: r.dir(as) } : {}, cwd: tmpdir(), now: () => NOW })
const ownerBoard = (r: Rig, bot: string, args: string[]) => board(r, [...args, '--bot', bot])
const manage = (r: Rig, verb: string, args: string[], env: Record<string, string | undefined> = {}) => runBoardsManage(verb, args, { home: r.home, env, cwd: tmpdir() })

describe('the agents list in config.yml', () => {
  test('is read, lower-cased and de-duplicated; absent or empty means open', () => {
    expect(readConfig('task_prefix: "t"\nagents: [Helper, "@reviewer", helper]\n').agents).toEqual(['helper', 'reviewer'])
    expect(readConfig('task_prefix: "t"\n').agents).toEqual([])
    expect(readConfig('task_prefix: "t"\nagents: []\n').agents).toEqual([])
  })
})

describe('an agent session and a board with no list', () => {
  test('open by default: every agent may read and write it', async () => {
    await rig(async r => {
      await manage(r, 'agents', ['garden', 'open'])
      for (const who of ['helperbot', 'gardenbot']) {
        expect((await board(r, ['add', 'Water the beds', '--why', 'asked'], who)).code).toBe(0)
        expect((await board(r, ['list'], who)).code).toBe(0)
      }
    })
  })
})

describe('a restricted board', () => {
  test('an agent that is listed may read and write', async () => {
    await rig(async r => {
      expect((await board(r, ['add', 'Water the beds', '--why', 'asked'], 'gardenbot')).code).toBe(0)
      expect((await board(r, ['list'], 'gardenbot')).text).toContain('Water the beds')
    })
  })
  test('an agent that is not listed is refused, for a write and for a read, with a clear message', async () => {
    await rig(async r => {
      const w = await board(r, ['add', 'Sneak in'], 'helperbot')
      expect(w.code).toBe(1)
      expect(w.text).toContain('restricted to gardenbot')
      expect(w.text).toContain('helperbot is not on its list')
      expect((await board(r, ['list'], 'helperbot')).code).toBe(1)
      expect((await board(r, ['show', 'GARD-1'], 'helperbot')).code).toBe(1)
      // and nothing was written
      expect((await board(r, ['list'], 'gardenbot')).text).not.toContain('Sneak in')
    })
  })
  test('naming another agent with --bot does not get round it: the caller is the session', async () => {
    await rig(async r => {
      const x = await runBoard(['add', 'Sneak in', '--bot', 'gardenbot'], { home: r.home, env: { BOT_NAME: 'helperbot', BOT_DIR: r.dir('helperbot') }, cwd: tmpdir(), now: () => NOW })
      expect(x.code).toBe(1)
      expect(x.text).toContain('restricted')
    })
  })
  test('the owner (no agent session) may always read and write', async () => {
    await rig(async r => {
      expect((await ownerBoard(r, 'helperbot', ['add', 'Owner card', '--why', 'me'])).code).toBe(0)
      expect((await ownerBoard(r, 'helperbot', ['list'])).text).toContain('Owner card')
    })
  })
  test('list --mine and summary leave a restricted board out for an agent that is not on it, and keep it for the owner', async () => {
    await rig(async r => {
      await board(r, ['add', 'Garden secret', '--why', 'x', '--assignee', 'helperbot'], 'gardenbot')
      // helperbot works on the shared board for this part
      await manage(r, 'use', ['helperbot', 'default'])
      const mine = await board(r, ['list', '--mine'], 'helperbot')
      expect(mine.code).toBe(0)
      expect(mine.text).not.toContain('Garden secret')
      expect((await ownerBoard(r, 'helperbot', ['list', '--mine'])).text).toContain('Garden secret')
      setBoardsRoot(boardsRootOf(r.home, {}))
      const sum = (asAgent?: string) => gatherSummary({ home: r.home, now: () => NOW, asAgent })
      const flat = async (asAgent?: string) => JSON.stringify(await sum(asAgent))
      await board(r, ['start', 'GARD-1'], 'gardenbot')
      expect(await flat('helperbot')).not.toContain('Garden secret')
      expect(await flat()).toContain('Garden secret')
    })
  })
})

describe('seeyourai boards mine', () => {
  test('lists the boards the agent may use and marks its home board', async () => {
    await rig(async r => {
      const g = await manage(r, 'mine', [], { BOT_NAME: 'gardenbot', BOT_DIR: r.dir('gardenbot') })
      expect(g.code).toBe(0)
      expect(g.text).toContain('garden [home]')
      expect(g.text).toContain('only gardenbot')
      expect(g.text).toContain('default (shared)')
      expect(g.text).toContain('open to every agent')
      await manage(r, 'use', ['helperbot', 'default'])
      const h = await manage(r, 'mine', [], { BOT_NAME: 'helperbot', BOT_DIR: r.dir('helperbot') })
      expect(h.text).toContain('default (shared) [home]')
      expect(h.text).not.toContain('garden ')
      expect(h.text).not.toContain('only gardenbot')
    })
  })
  test('says so when the home board is one the agent is not listed on', async () => {
    await rig(async r => {
      const h = await manage(r, 'mine', [], { BOT_NAME: 'helperbot', BOT_DIR: r.dir('helperbot') })
      expect(h.text).toContain('garden [home]')
      expect(h.text).toContain('restricted: ask the owner')
    })
  })
  test('without an agent it asks which one; --bot names one for the owner', async () => {
    await rig(async r => {
      expect((await manage(r, 'mine', [])).code).toBe(1)
      expect((await manage(r, 'mine', ['--bot', 'gardenbot'])).text).toContain('garden [home]')
    })
  })
})

describe('without BOT_NAME the check does not apply (deliberate)', () => {
  test('the owner path has no session name, so a restricted board is open to it; this is a coordination guard, not a lock', async () => {
    await rig(async r => {
      const x = await runBoard(['list', '--bot', 'gardenbot'], { home: r.home, env: {}, cwd: tmpdir(), now: () => NOW })
      expect(x.code).toBe(0)
      const y = await runBoard(['list', '--bot', 'gardenbot'], { home: r.home, env: { BOT_NAME: '  ' }, cwd: tmpdir(), now: () => NOW })
      expect(y.code).toBe(0)
    })
  })
})

describe('editing the list', () => {
  test('the owner sets and clears it; other config lines stay as they were', async () => {
    await rig(async r => {
      const file = join(r.root, 'garden', 'config.yml')
      const set = await manage(r, 'agents', ['garden', 'gardenbot,helperbot'])
      expect(set.code).toBe(0)
      expect(set.text).toContain('restricted to gardenbot, helperbot')
      const text = await readFile(file, 'utf8')
      expect(text).toContain('agents: ["gardenbot", "helperbot"]')
      expect(text).toContain('task_prefix: "gard"')
      expect(text).toContain('statuses: ["To Do", "In Progress", "Done"]')
      expect((await manage(r, 'list', [])).text).toContain('restricted to: gardenbot, helperbot')
      expect((await manage(r, 'agents', ['garden', 'open'])).text).toContain('open to every agent')
      expect(await readFile(file, 'utf8')).not.toContain('agents')
      expect(await readFile(file, 'utf8')).toContain('task_prefix: "gard"')
    })
  })
  test('adding a list to a board that had none, and a board that does not exist or an agent that does not', async () => {
    await rig(async r => {
      expect((await manage(r, 'agents', ['default', 'helperbot'])).code).toBe(0)
      expect(await readFile(join(r.root, 'default', 'config.yml'), 'utf8')).toContain('agents: ["helperbot"]')
      expect((await manage(r, 'agents', ['nowhere', 'helperbot'])).code).toBe(1)
      const bad = await manage(r, 'agents', ['garden', 'ghostbot'])
      expect(bad.code).toBe(1)
      expect(bad.text).toContain('unknown agent')
    })
  })
  test('refused from inside an agent session, even for an agent that is already on the list', async () => {
    await rig(async r => {
      for (const who of ['gardenbot', 'helperbot']) {
        const x = await manage(r, 'agents', ['garden', 'gardenbot,helperbot'], { BOT_NAME: who, BOT_DIR: r.dir(who) })
        expect(x.code).toBe(1)
        expect(x.text).toContain('only the owner')
      }
      expect(await readFile(join(r.root, 'garden', 'config.yml'), 'utf8')).toContain('agents: [gardenbot]')
    })
  })
})

describe('the dashboard route', () => {
  const post = (r: Rig, body: unknown, ctx: object) => {
    const req = new Request('http://x/api/boards', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    return boardsRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: r.home, botsDir: join(r.home, 'bots') }).then(x => x!)
  }
  const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
  test('a signed-in Full or Owner session may set the list; the answer carries every board with its agents', async () => {
    await rig(async r => {
      setBoardsRoot(boardsRootOf(r.home, {}))
      for (const scope of ['owner', 'full']) {
        const res = await post(r, { action: 'agents', space: 'garden', agents: scope === 'owner' ? ['helperbot'] : ['gardenbot', 'helperbot'] }, { ...owner, scope })
        expect(res.status).toBe(200)
        const b = await res.json() as { agents: string[]; spaces: { space: string; agents: string[] }[] }
        expect(b.spaces.find(s => s.space === 'garden')!.agents).toEqual(b.agents)
      }
      const req = new Request('http://x/api/boards/garden/board')
      const one = await (await boardsRoutes(req, new URL(req.url), { access: 'full' } as never, { seeyouraiHome: r.home, botsDir: join(r.home, 'bots') }))!.json() as { agents: string[] }
      expect(one.agents).toEqual(['gardenbot', 'helperbot'])
    })
  })
  test('refused for a lower scope, for the loopback or the network alone, and for a non-session; the list is untouched', async () => {
    await rig(async r => {
      setBoardsRoot(boardsRootOf(r.home, {}))
      const body = { action: 'agents', space: 'garden', agents: ['helperbot'] }
      for (const ctx of [{ ...owner, scope: 'chat' }, { ...owner, scope: 'no-terminal' }, { access: 'full', via: 'loopback' }, { access: 'full', via: 'perimeter' }, { access: 'host' }, {}]) {
        expect((await post(r, body, ctx)).status).toBeGreaterThanOrEqual(401)
      }
      expect(await readFile(join(r.root, 'garden', 'config.yml'), 'utf8')).toContain('agents: [gardenbot]')
    })
  })
  test('a bad body is a 400 and an unknown agent a 404', async () => {
    await rig(async r => {
      setBoardsRoot(boardsRootOf(r.home, {}))
      expect((await post(r, { action: 'agents', space: 'garden', agents: 'helperbot' }, owner)).status).toBe(400)
      expect((await post(r, { action: 'agents', space: 'garden', agents: ['ghostbot'] }, owner)).status).toBe(404)
      expect((await post(r, { action: 'agents', space: 'nope', agents: [] }, owner)).status).toBe(404)
    })
  })
})
