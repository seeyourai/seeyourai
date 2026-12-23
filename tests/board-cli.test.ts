// `seeyourai board` (board/cli.ts): the verbs a bot changes its board with, the bot they
// find, and that what they write is still the Backlog.md format and is in the feed.
// The clock, environment and directory are parameters: no process, no sleeping.

import { describe, expect, test } from 'bun:test'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBoard, type BoardCliDeps } from '../src/board/cli.ts'
import { loadBoard, parseTask } from '../src/board/store.ts'
import { feedPath, type FeedEvent } from '../src/board/feed.ts'
import { mkdtemp } from './tmp'

const FIX = join(import.meta.dir, 'fixtures', 'backlog-md')
const NOW = new Date(2026, 11, 5, 10, 30)
let tick = 0
const clock = () => new Date(NOW.getTime() + 60_000 * tick++)

interface Rig { home: string; dirs: Record<string, string>; run: (args: string[], over?: Partial<BoardCliDeps>) => Promise<{ text: string; code: number }>; feed: (bot?: string) => Promise<FeedEvent[]> }

async function rig(fn: (r: Rig) => Promise<void>, withFixture = false): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'syai-board-cli-'))
  try {
    await mkdir(join(home, 'bots'), { recursive: true })
    const dirs: Record<string, string> = {}
    for (const b of ['alphabot', 'betabot']) {
      dirs[b] = join(home, 'folders', b)
      await mkdir(dirs[b]!, { recursive: true })
      await writeFile(join(home, 'bots', `${b}.env`), `BOT_DIR=${dirs[b]}\nBOT_CMD=true\n`)
    }
    if (withFixture) await cp(FIX, join(dirs.alphabot!, 'backlog'), { recursive: true })
    tick = 0
    const run: Rig['run'] = (args, over) => runBoard(args, { home, env: {}, cwd: home, now: clock, ...over })
    const feed = async (bot = 'alphabot') => (await readFile(feedPath(dirs[bot]!), 'utf8').catch(() => '')).split('\n').filter(Boolean).map(l => JSON.parse(l) as FeedEvent)
    await fn({ home, dirs, run, feed })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

describe('which bot', () => {
  test('--bot, the session env, or the folder you are in; none is an error that says what to do', async () => {
    await rig(async ({ run, dirs }) => {
      await run(['add', 'From the flag', '--bot', 'betabot'])
      await run(['add', 'From the env'], { env: { BOT_NAME: 'alphabot', BOT_DIR: dirs.alphabot } })
      await mkdir(join(dirs.alphabot!, 'sub', 'deeper'), { recursive: true })
      await run(['add', 'From the folder'], { cwd: join(dirs.alphabot!, 'sub', 'deeper') })
      expect((await loadBoard(dirs.betabot!)).tasks.map(t => t.title)).toEqual(['From the flag'])
      expect((await loadBoard(dirs.alphabot!)).tasks.map(t => t.title)).toEqual(['From the env', 'From the folder'])
      const nowhere = await run(['list'])
      expect(nowhere.code).toBe(1)
      expect(nowhere.text).toContain('pass --bot <name>')
      expect((await run(['list', '--bot', 'nobot'])).text).toBe("seeyourai board: unknown agent 'nobot' (seeyourai agent list)")
    })
  })
})

describe('a session whose folder is not named after its agent', () => {
  test('uses the board it was given, same as --bot', async () => {
    await rig(async ({ home, run }) => {
      const folder = join(home, 'folders', 'agent_1a2b3c')
      await mkdir(folder, { recursive: true })
      await writeFile(join(home, 'bots', 'helper.env'), `BOT_DIR=${folder}\nBOT_CMD=true\n`)
      const shared = join(home, 'brain', 'boards')
      for (const [space, prefix] of [['default', 'task'], ['garden', 'gard']] as const) {
        await mkdir(join(shared, space, 'tasks'), { recursive: true })
        await writeFile(join(shared, space, 'config.yml'), `project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ntask_prefix: "${prefix}"\n`)
      }
      await writeFile(join(shared, 'bot-spaces.json'), JSON.stringify({ bots: { helper: 'garden' } }))
      const env = { BOT_NAME: 'helper', BOT_DIR: folder }
      // the session first: nothing has read the roster yet, so only the env names the agent
      const inSession = await run(['prefix'], { env })
      const viaFlag = await run(['prefix', '--bot', 'helper'])
      expect(inSession.text).toBe(viaFlag.text)
      expect(inSession.text).toContain('GARD')
      await run(['add', 'Water the beds'], { env })
      expect((await run(['list', '--bot', 'helper'])).text).toContain('GARD-1  Water the beds')
    })
  })
})

describe('the verbs', () => {
  test('add, list, show, start, note, done, move: what a bot does in a day', async () => {
    await rig(async ({ run, feed, dirs }) => {
      const o = ['--bot', 'alphabot']
      expect((await run(['list', ...o])).text).toBe('No cards.')
      expect((await run(['add', 'Write the report', '--priority', 'high', '--description', 'Two pages.', '--assignee', 'human', '--labels', 'docs,urgent', ...o])).text)
        .toBe('Added ALPH-1 "Write the report" to To Do, assigned to @human\nhint: add --why "<who asked, in their words>" so the card says why it exists.')
      await run(['add', 'Second thing', ...o])
      expect((await run(['list', ...o])).text).toBe('To Do:\n  ALPH-1  Write the report  [high] @human\n  ALPH-2  Second thing')
      expect((await run(['start', 'alph-2', ...o])).text).toBe('Moved "Second thing" (ALPH-2) from To Do to In Progress, assignee now @alphabot')
      expect((await run(['start', '1', ...o])).text).toContain('assignee now @human, @alphabot\nnote: already In Progress: ALPH-2')
      expect((await run(['list', ...o])).text).toBe('In Progress:\n  ALPH-2  Second thing  @alphabot\n  ALPH-1  Write the report  [high] @human @alphabot')
      expect((await run(['note', 'ALPH-2', 'tests', 'passing', ...o])).text).toBe('Added a note to "Second thing" (ALPH-2): tests passing')
      expect((await run(['done', 'ALPH-2', ...o])).text).toBe('Marked "Second thing" (ALPH-2) done')
      expect((await run(['move', 'ALPH-1', 'to do', ...o])).text).toBe('Moved "Write the report" (ALPH-1) from In Progress to To Do')
      expect((await run(['list', ...o])).text).toBe('To Do:\n  ALPH-1  Write the report  [high] @human @alphabot')
      expect((await run(['list', '--all', ...o])).text).toBe('Done:\n  ALPH-2  Second thing  @alphabot\nTo Do:\n  ALPH-1  Write the report  [high] @human @alphabot')
      const shown = (await run(['show', 'ALPH-1', ...o])).text
      expect(shown).toContain('ALPH-1  Write the report\nStatus: To Do\nPriority: high\nAssignee: @human, @alphabot\nLabels: docs, urgent')
      expect(shown).toContain('Description:\nTwo pages.')
      expect((await run(['show', 'ALPH-2', ...o])).text).toMatch(/Comments:\n {2}.*@alphabot: tests passing/)
      // the feed: one line each, by the bot
      expect((await feed()).map(e => `${e.kind}:${e.id}:${e.by}`)).toEqual([
        'added:ALPH-1:bot', 'added:ALPH-2:bot', 'assignee:ALPH-2:bot', 'status:ALPH-2:bot', 'assignee:ALPH-1:bot', 'status:ALPH-1:bot', 'note:ALPH-2:bot', 'status:ALPH-2:bot', 'status:ALPH-1:bot',
      ])
      // a start's status line says who is on it
      expect((await feed()).filter(e => e.kind === 'status').map(e => e.who)).toEqual(['@alphabot', '@human, @alphabot', '@alphabot', '@human, @alphabot'])
      expect(await feed('betabot')).toEqual([])
      expect((await readdir(join(dirs.alphabot!, 'backlog', 'tasks'))).sort()).toEqual(['alph-1 - Write-the-report.md', 'alph-2 - Second-thing.md'])
    })
  })
  test('edit changes each field it is given, replaces lists, and none clears them', async () => {
    await rig(async ({ run, feed }) => {
      const o = ['--bot', 'alphabot']
      await run(['add', 'One', ...o])
      await run(['add', 'Two', ...o])
      const r = await run(['edit', 'ALPH-1', '--title', 'Uno', '--description', 'New text', '--priority', 'medium', '--assignee', 'human', '--assignee', 'betabot', '--labels', 'a', '--labels', 'b,c', '--dependencies', '2', ...o])
      expect(r.code).toBe(0)
      expect((await run(['show', 'ALPH-1', ...o])).text).toContain('Uno\nStatus: To Do\nPriority: medium\nAssignee: @human, @betabot\nLabels: a, b, c\nDepends on: ALPH-2')
      expect((await run(['edit', 'ALPH-1', '--assignee', 'none', '--labels', 'none', '--dependencies', 'none', '--priority', 'none', ...o])).code).toBe(0)
      const cleared = (await run(['show', 'ALPH-1', ...o])).text
      expect(cleared).toStartWith('ALPH-1  Uno\nStatus: To Do\nCreated: 2026-12-05 10:3')
      for (const gone of ['Priority', 'Assignee', 'Labels', 'Depends on']) expect(cleared).not.toContain(gone)
      expect((await feed()).filter(e => e.id === 'ALPH-1').map(e => e.kind)).toEqual(['added', 'title', 'priority', 'assignee', 'labels', 'dependencies', 'note', 'priority', 'assignee', 'labels', 'dependencies'])
      expect((await run(['edit', 'ALPH-1', ...o])).text).toContain('nothing to change')
      expect((await run(['edit', 'ALPH-1', '--priority', 'urgent', ...o])).text).toBe('seeyourai board: priority must be none, low, medium or high')
      expect((await run(['edit', 'ALPH-1', '--dependencies', 'ALPH-77', ...o])).text).toContain('no card ALPH-77')
    })
  })
  test('clear errors for an unknown card, status, verb or flag, and for missing words', async () => {
    await rig(async ({ run, dirs }) => {
      const o = ['--bot', 'alphabot']
      await run(['add', 'One', ...o])
      const err = async (args: string[]) => { const r = await run(args.length ? [args[0]!, ...o, ...args.slice(1)] : o); expect(r.code).toBe(1); return r.text }
      expect(await err(['show', 'ALPH-9'])).toBe('seeyourai board: no card ALPH-9 (seeyourai board list)')
      expect(await err(['done', 'ALPH-9'])).toContain('no card ALPH-9')
      expect(await err(['move', 'ALPH-1', 'Someday'])).toBe('seeyourai board: no status "Someday"; this board has: To Do, In Progress, Done')
      expect(await err(['add', 'x', '--status', 'Nope'])).toContain('no status "Nope"')
      expect(await err(['add', '   '])).toContain('needs a title')
      expect(await err(['add', 'x', '--bogus', '1'])).toBe('seeyourai board: unknown flag --bogus')
      expect(await err(['frobnicate'])).toContain("unknown verb 'frobnicate'")
      expect(await err([])).toContain('usage: seeyourai board')
      expect(await err(['note', 'ALPH-1'])).toContain('needs some text')
      expect(await err(['move', 'ALPH-1'])).toContain('move to which status')
      expect(await err(['show'])).toContain('which card')
      expect(await err(['add', 'x', '--priority'])).toBe('seeyourai board: --priority needs a value')
      expect((await loadBoard(dirs.alphabot!)).tasks).toHaveLength(1) // none of those changed anything
    })
  })
  test('start assigns: the bot by default, --as names a worker; others on the card stay; again is not a second line', async () => {
    await rig(async ({ run, feed }) => {
      const o = ['--bot', 'alphabot']
      await run(['add', 'Fix it', '--assignee', '@human', ...o])
      await run(['add', 'Fix more', ...o])
      expect((await run(['start', 'ALPH-1', '--as', 'worker-2', ...o])).text).toBe('Moved "Fix it" (ALPH-1) from To Do to In Progress, assignee now @human, @worker-2')
      expect((await run(['start', 'ALPH-1', '--as=@worker-2', ...o])).text).toBe('ALPH-1 is already In Progress.') // the same worker: nothing to do
      expect((await run(['start', 'ALPH-1', ...o])).text).toBe('ALPH-1 is already In Progress, assignee now @human, @worker-2, @alphabot') // another comes on
      expect((await run(['start', 'ALPH-2', '--as', 'worker-2', ...o])).text).toContain('assignee now @worker-2')
      expect((await run(['start', 'ALPH-2', '--as', '@', ...o])).text).toBe('seeyourai board: --as needs a name')
      const starts = (await feed()).filter(e => e.kind === 'status')
      expect(starts.map(e => [e.id, e.who])).toEqual([['ALPH-1', '@human, @worker-2'], ['ALPH-2', '@worker-2']])
    })
  })
  test('--why: kept on the card in the same write and on the feed line of that change, not as a note of its own', async () => {
    await rig(async ({ run, feed, dirs }) => {
      const o = ['--bot', 'alphabot']
      await run(['add', 'Fix the login bug', '--description', 'Users cannot sign in.', '--reason', 'Pat asked: the login is broken', ...o])
      const file = (await readdir(join(dirs.alphabot!, 'backlog', 'tasks')))[0]!
      expect(await readFile(join(dirs.alphabot!, 'backlog', 'tasks', file), 'utf8')).toContain('Why: Pat asked: the login is broken\n\nUsers cannot sign in.')
      await run(['start', 'ALPH-1', '--why', 'picking it up first', ...o])
      await run(['start', 'ALPH-1', '--as', 'worker-2', '--why', 'second pair of hands', ...o]) // already started: the reason is a note
      await run(['move', 'ALPH-1', 'To Do', '--why', 'blocked: waiting on the key', ...o])
      await run(['done', 'ALPH-1', '--why', 'fixed in the PR', ...o])
      await run(['move', 'ALPH-1', 'To Do', ...o]) // no reason given: none on the line
      const e = await feed()
      expect(e.map(x => [x.kind, x.why, x.text])).toEqual([
        ['added', 'Pat asked: the login is broken', undefined],
        ['assignee', undefined, undefined],
        ['status', 'picking it up first', undefined],
        ['assignee', undefined, undefined],
        ['note', undefined, '@alphabot: Why: second pair of hands'],
        ['status', 'blocked: waiting on the key', undefined],
        ['status', 'fixed in the PR', undefined],
        ['status', undefined, undefined],
      ])
      const show = (await run(['show', 'ALPH-1', ...o])).text
      expect(show).toContain('Why: blocked: waiting on the key')
      expect(show).toContain('Why: fixed in the PR')
      expect('why' in e.at(-1)!).toBe(false)
      // without a reason the add still works, with one line of advice and no Why line on the card
      const plain = await run(['add', 'No reason', ...o])
      expect(plain).toEqual({ text: 'Added ALPH-2 "No reason" to To Do\nhint: add --why "<who asked, in their words>" so the card says why it exists.\nhint: give the card a kind with --kind (feature, bug, ui, design, review, upkeep, docs, chat) so usage can say what each kind of work costs.', code: 0 })
      expect((await run(['add', 'With reason', '--why', 'ok', '--kind', 'docs', ...o])).text).not.toContain('hint')
      expect((await feed()).filter(x => x.id === 'ALPH-2').map(x => [x.kind, 'why' in x])).toEqual([['added', false]])
      const long = await run(['add', 'Long reason', '--why', 'x'.repeat(900), ...o])
      expect(long.code).toBe(0)
      expect((await feed()).at(-1)!.why!.length).toBeLessThanOrEqual(300)
    })
  })
  test('queue: --top, --after, --position put a card among those with its status, and each is a reorder line', async () => {
    await rig(async ({ run, feed }) => {
      const o = ['--bot', 'alphabot']
      for (const t of ['One', 'Two', 'Three', 'Four']) await run(['add', t, ...o])
      const order = async () => (await run(['list', ...o])).text.split('\n').slice(1).map(l => l.trim().split(/\s+/)[0])
      expect(await order()).toEqual(['ALPH-1', 'ALPH-2', 'ALPH-3', 'ALPH-4'])
      expect((await run(['queue', 'ALPH-4', '--top', ...o])).text).toBe('Moved ALPH-4 to number 1 of 4 in To Do (was 4)')
      expect((await run(['queue', 'ALPH-4', '--top', ...o])).text).toBe('ALPH-4 is already number 1 of 4 in To Do.')
      expect((await run(['queue', '1', '--after', 'ALPH-3', ...o])).text).toBe('Moved ALPH-1 to number 4 of 4 in To Do (was 2)')
      expect((await run(['queue', 'ALPH-3', '--position', '2', ...o])).text).toBe('Moved ALPH-3 to number 2 of 4 in To Do (was 3)')
      expect(await order()).toEqual(['ALPH-4', 'ALPH-3', 'ALPH-2', 'ALPH-1'])
      expect((await run(['queue', 'ALPH-4', '--position', '99', ...o])).text).toBe('Moved ALPH-4 to number 4 of 4 in To Do (was 1)')
      expect((await feed()).filter(e => e.kind === 'reorder').map(e => [e.id, e.from, e.to, e.by])).toEqual([
        ['ALPH-4', '4', '1', 'bot'], ['ALPH-1', '2', '4', 'bot'], ['ALPH-3', '3', '2', 'bot'], ['ALPH-4', '1', '4', 'bot'],
      ])
      const err = async (args: string[]) => { const r = await run([args[0]!, ...o, ...args.slice(1)]); expect(r.code).toBe(1); return r.text }
      expect(await err(['queue', 'ALPH-1'])).toContain('exactly one of --top')
      expect(await err(['queue', 'ALPH-1', '--top', '--position', '1'])).toContain('exactly one of --top')
      expect(await err(['queue', 'ALPH-1', '--position', '0'])).toContain('from 1')
      await run(['start', 'ALPH-2', ...o])
      expect(await err(['queue', 'ALPH-1', '--after', 'ALPH-2'])).toContain('is not in To Do')
    })
  })
  test('idea and accept: an idea is not in the queue until it is accepted, and each is one feed line', async () => {
    await rig(async ({ run, feed }) => {
      const o = ['--bot', 'alphabot']
      expect((await run(['idea', 'Try a rain sensor', '--description', 'For the vents.', ...o])).text).toBe('Noted an idea DRAFT-1 "Try a rain sensor"')
      expect((await run(['list', ...o])).text).toBe('Ideas:\n  DRAFT-1  Try a rain sensor')
      await run(['add', 'First', '--why', 'a test', ...o])
      expect((await run(['accept', '1', ...o])).text).toBe('Accepted the idea DRAFT-1 "Try a rain sensor" into the queue as ALPH-2')
      expect((await run(['list', ...o])).text).toBe('To Do:\n  ALPH-1  First\n  ALPH-2  Try a rain sensor')
      expect((await feed()).map(e => [e.kind, e.id, e.from, e.to, e.by])).toEqual([
        ['idea', 'DRAFT-1', undefined, undefined, 'bot'], ['added', 'ALPH-1', undefined, 'To Do', 'bot'], ['accepted', 'ALPH-2', 'DRAFT-1', 'ALPH-2', 'bot'],
      ])
      const err = async (args: string[]) => { const r = await run([args[0]!, ...o, ...args.slice(1)]); expect(r.code).toBe(1); return r.text }
      expect(await err(['accept', 'DRAFT-9'])).toContain('no idea DRAFT-9')
      expect(await err(['accept'])).toContain('which idea')
      expect(await err(['idea', ' '])).toContain('needs a title')
    })
  })
  test('ids: DRAFT-n is an idea only, a prefixed id is that task only, a bare number must be unambiguous, an unknown id is an error', async () => {
    await rig(async ({ run, dirs }) => {
      const o = ['--bot', 'alphabot']
      await run(['add', 'Task one', ...o]) // ALPH-1
      await run(['add', 'Task two', ...o]) // ALPH-2
      await run(['idea', 'Idea one', ...o]) // DRAFT-1
      await run(['idea', 'Idea two', ...o]) // DRAFT-2
      const cards = async () => (await loadBoard(dirs.alphabot!))
      const err = async (args: string[]) => { const r = await run([args[0]!, ...o, ...args.slice(1)]); expect(r.code).toBe(1); return r.text }

      // The original bug: a note for DRAFT-2 went onto the task numbered 2.
      expect((await run(['note', 'DRAFT-2', 'for the idea', ...o])).text).toContain('Idea two')
      let b = await cards()
      expect(b.tasks.find(t => t.id === 'ALPH-2')!.comments).toHaveLength(0)
      expect(b.ideas!.find(t => t.id === 'DRAFT-2')!.comments.map(c => c.body)).toEqual(['for the idea'])
      expect((await run(['note', 'draft-1', 'lower case', ...o])).code).toBe(0)
      expect((await cards()).ideas!.find(t => t.id === 'DRAFT-1')!.comments).toHaveLength(1)
      expect((await run(['note', 'alph-2', 'for the task', ...o])).code).toBe(0)
      b = await cards()
      expect(b.tasks.find(t => t.id === 'ALPH-2')!.comments.map(c => c.body)).toEqual(['for the task'])
      expect(b.ideas!.find(t => t.id === 'DRAFT-2')!.comments).toHaveLength(1)

      // An unknown id, or an unknown prefix, is an error and never the card with that number.
      expect(await err(['note', 'DRAFT-9', 'x'])).toContain('no idea DRAFT-9')
      expect(await err(['note', 'OTHER-2', 'x'])).toBe('seeyourai board: no card OTHER-2 (seeyourai board list)')
      expect(await err(['show', 'ALPH-7'])).toContain('no card ALPH-7')
      expect(await err(['show', 'two'])).toContain('no card two')
      expect(await err(['show', '9'])).toContain('no card 9')
      expect((await cards()).tasks.every(t => t.id === 'ALPH-2' || t.comments.length === 0)).toBe(true)

      // A bare number is only for one card; with two it lists them.
      expect(await err(['show', '2'])).toBe('seeyourai board: 2 is on more than one card (ALPH-2, DRAFT-2): give the full id')
      await run(['idea', 'Idea three', ...o]) // DRAFT-3
      expect((await run(['show', '3', ...o])).text).toContain('DRAFT-3  Idea three') // only one card has 3

      // show, edit and link take an idea; note was above.
      expect((await run(['show', 'DRAFT-1', ...o])).text).toContain('Idea one')
      expect((await run(['edit', 'DRAFT-1', '--title', 'Idea uno', '--labels', 'x', ...o])).code).toBe(0)
      expect((await run(['link', 'DRAFT-1', 'https://example.com/a', ...o])).code).toBe(0)
      b = await cards()
      const i1 = b.ideas!.find(t => t.id === 'DRAFT-1')!
      expect([i1.title, i1.labels, i1.links?.map(l => l.url), i1.status]).toEqual(['Idea uno', ['x'], ['https://example.com/a'], 'Draft'])
      expect(b.tasks.map(t => t.title)).toEqual(['Task one', 'Task two'])
      expect((await readdir(join(dirs.alphabot!, 'backlog', 'drafts'))).filter(f => f.startsWith('draft-1'))).toHaveLength(1)

      // start, done, move and queue refuse an idea and say to accept it.
      for (const args of [['start', 'DRAFT-1'], ['done', 'DRAFT-1'], ['move', 'DRAFT-1', 'Done'], ['queue', 'DRAFT-1', '--top']]) {
        expect(await err(args)).toBe('seeyourai board: DRAFT-1 is an idea, not in the queue yet: accept it first (seeyourai board accept DRAFT-1)')
      }
      expect(await err(['start', '3'])).toContain('accept it first')
      expect((await cards()).tasks.every(t => t.status === 'To Do')).toBe(true)

      // accept takes ideas only, by DRAFT id or a number no task has; a task id is not an idea.
      expect(await err(['accept', 'ALPH-1'])).toContain('no idea ALPH-1')
      expect((await run(['accept', '2', ...o])).text).toContain('Accepted the idea DRAFT-2') // 2 is on a task too, but accept only looks at ideas
      // the note written on the idea came along
      expect((await cards()).tasks.find(t => t.title === 'Idea two')!.comments.map(c => c.body)).toEqual(['for the idea'])
    })
  })
  test('statuses come from the board config, not from the code', async () => {
    await rig(async ({ run, dirs }) => {
      await mkdir(join(dirs.alphabot!, 'backlog'), { recursive: true })
      await writeFile(join(dirs.alphabot!, 'backlog', 'config.yml'), 'default_status: "Ideas"\nstatuses: ["Ideas", "Doing", "Shipped"]\ntask_prefix: "ab"\n')
      const o = ['--bot', 'alphabot']
      expect((await run(['add', 'A thing', '--why', 'a test', '--kind', 'docs', ...o])).text).toBe('Added AB-1 "A thing" to Ideas')
      expect((await run(['start', 'AB-1', ...o])).text).toContain('no In Progress status (it has: Ideas, Doing, Shipped)')
      expect((await run(['move', 'ab-1', 'doing', ...o])).text).toBe('Moved "A thing" (AB-1) from Ideas to Doing')
      expect((await run(['done', 'AB-1', ...o])).text).toBe('Marked "A thing" (AB-1) done')
      expect((await loadBoard(dirs.alphabot!)).tasks[0]!.status).toBe('Shipped')
    })
  })
  test('what it writes still reads as Backlog.md; a card the Backlog.md CLI wrote is changed and left otherwise as it was', async () => {
    await rig(async ({ run, dirs, feed }) => {
      const f = join(dirs.alphabot!, 'backlog', 'tasks', 'back-741 - Rename-doc-update-to-doc-edit.md')
      const before = await readFile(f, 'utf8')
      expect((await run(['start', 'BACK-741', '--bot', 'alphabot'])).text).toBe('Moved "Rename doc update to doc edit" (BACK-741) from To Do to In Progress, assignee now @alphabot')
      const after = await readFile(f, 'utf8')
      expect(parseTask(after)).toMatchObject({ id: 'BACK-741', status: 'In Progress', title: 'Rename doc update to doc edit' })
      // only the status, the date it was updated and its place in the new lane differ
      const keep = (s: string) => s.split('\n').filter(l => !/^(status|updated_date|ordinal|assignee):/.test(l) && !/^ +- '?@alphabot'?$/.test(l))
      expect(keep(after)).toEqual(keep(before))
      const e = await feed()
      expect(e.map(x => `${x.kind}:${x.id}:${x.by}`)).toEqual(['assignee:BACK-741:bot', 'status:BACK-741:bot']) // the board was there first: no lines for what it already had
    }, true)
  })
  test('prefix: shows the prefix and what the name suggests; renames the board; --dry-run changes nothing; old ids keep working in every verb', async () => {
    await rig(async ({ run, dirs, feed }) => {
      const o = ['--bot', 'alphabot']
      await run(['add', 'First', '--why', 'a test', ...o])
      await run(['add', 'Second', '--why', 'a test', ...o])
      await run(['idea', 'An idea', ...o])
      expect((await run(['prefix', ...o])).text).toBe("The prefix of alphabot's board is ALPH (cards are ALPH-1, ALPH-2 ...).\nThat is the prefix its name suggests.")
      expect((await run(['prefix', 'HELP', '--dry-run', ...o])).text).toContain('Would rename 2 cards ALPH -> HELP (2 in tasks); nothing was changed.')
      expect((await readdir(join(dirs.alphabot!, 'backlog', 'tasks'))).sort()).toEqual(['alph-1 - First.md', 'alph-2 - Second.md'])
      const done = await run(['prefix', 'help', ...o])
      expect(done.code).toBe(0)
      expect(done.text).toContain('Renamed 2 cards ALPH -> HELP (2 in tasks).')
      expect(done.text).toContain('ALPH ids keep working')
      expect(done.text).toContain('was not rewritten: it is history')
      expect((await run(['prefix', ...o])).text).toContain('is HELP (cards are HELP-1')
      expect((await run(['prefix', ...o])).text).toContain('Earlier prefixes that still find their cards: ALPH.')
      expect((await run(['prefix', 'HELP', ...o])).text).toBe('The prefix is already HELP; nothing to rename.')
      // every verb takes the old id, the old id in another case, and the new one
      expect((await run(['show', 'alph-1', ...o])).text).toStartWith('HELP-1  First')
      expect((await run(['note', 'ALPH-1', 'a note', ...o])).text).toStartWith('Added a note to "First" (HELP-1)')
      expect((await run(['queue', 'ALPH-2', '--top', ...o])).code).toBe(0)
      expect((await run(['queue', 'ALPH-1', '--after', 'ALPH-2', ...o])).code).toBe(0)
      expect((await run(['start', 'ALPH-1', ...o])).text).toContain('Moved "First" (HELP-1) from To Do to In Progress')
      expect((await run(['edit', 'alph-2', '--dependencies', 'ALPH-1', ...o])).text).toStartWith('Edited "Second" (HELP-2): dependencies')
      expect((await run(['show', 'HELP-2', ...o])).text).toContain('Depends on: HELP-1')
      expect((await run(['link', 'ALPH-2', 'https://example.com/x', ...o])).text).toContain('"Second" (HELP-2)')
      expect((await run(['move', 'ALPH-1', 'To Do', ...o])).text).toContain('(HELP-1)')
      expect((await run(['done', 'ALPH-1', ...o])).text).toBe('Marked "First" (HELP-1) done')
      expect((await run(['accept', 'DRAFT-1', ...o])).text).toContain('as HELP-3')
      expect((await run(['add', 'Fourth', ...o])).text).toStartWith('Added HELP-4 "Fourth"')
      // the rename is not a removal and an addition in the feed
      expect((await feed()).filter(e => e.kind === 'removed')).toEqual([])
      // refused
      for (const bad of ['x', '1ab', 'DRAFT', 'ab-c']) expect((await run(['prefix', bad, ...o])).code).toBe(1)
      expect((await run(['prefix', '--dry-run', ...o])).code).toBe(1)
      expect((await run(['prefix', 'A', 'B', ...o])).text).toContain('too many arguments')
    })
  })
})

describe('a line the agent\'s own live session wrote is marked, and no other', () => {
  const PANE = 4242
  /** The agent's session on this computer: its pane is 4242, and this command stands under it. */
  const mine = { env: { BOT_NAME: 'alphabot', SEEYOURAI_AGENT_SESSION: 'alphabot' }, ownSession: { panes: async (s: string) => (s === 'alphabot' ? [PANE] : []), parentOf: async () => PANE } } satisfies Partial<BoardCliDeps>
  const bot = ['--bot', 'alphabot']
  const marks = (es: FeedEvent[]) => es.map(e => [e.kind, e.own === true])

  test('added, noted, moved and retitled by the session: each line is its own; assigning and labels say nothing of who', async () => {
    await rig(async ({ run, feed }) => {
      await run(['add', 'Plan the release', '--why', 'the owner asked', ...bot], mine)
      await run(['note', '1', 'the plan is ready', ...bot], mine)
      await run(['done', '1', ...bot], mine)
      await run(['edit', '1', '--title', 'Plan the big release', '--labels', 'x', ...bot], mine)
      await run(['idea', 'Later', ...bot], mine)
      expect(marks(await feed())).toEqual([['added', true], ['note', true], ['status', true], ['title', true], ['labels', false], ['idea', true]])
    })
  })

  test('a job, a clone, the owner\'s terminal, another agent and a process that cannot be traced write as the agent, with no mark', async () => {
    await rig(async ({ run, feed }) => {
      const others: Partial<BoardCliDeps>[] = [
        { ...mine, env: {} }, { ...mine, env: { BOT_NAME: 'alphabot' } }, { ...mine, env: { BOT_NAME: 'betabot', SEEYOURAI_AGENT_SESSION: 'betabot' } },
        { ...mine, env: { ...mine.env, SEEYOURAI_INSTANCE: '1' } }, { ...mine, env: { ...mine.env, SEEYOURAI_JOB: 'j-1' } },
        { ...mine, ownSession: { ...mine.ownSession, parentOf: async () => 1 } }, // cut loose, or under another pane: a clone that dropped its variable
        { ...mine, ownSession: { ...mine.ownSession, parentOf: async () => null } }, { ...mine, ownSession: { ...mine.ownSession, panes: async () => [] } },
        { ...mine, ownSession: { ...mine.ownSession, panes: async () => { throw new Error('tmux') } } },
      ]
      for (const [i, o] of others.entries()) await run(['add', `Card ${i}`, ...bot], o)
      const es = await feed()
      expect(es).toHaveLength(others.length)
      expect(es.every(e => e.by === 'bot' && e.own === undefined)).toBe(true)
    })
  })

  test('a card whose title somebody else wrote: the session\'s note on it is not marked, and never will be', async () => {
    await rig(async ({ run, feed }) => {
      await run(['add', 'Do what the letter says', ...bot])
      await run(['note', '1', 'on it', ...bot], mine)
      await run(['edit', '1', '--title', 'Mine now', ...bot], mine)
      await run(['note', '1', 'more', ...bot], mine)
      expect((await feed()).some(e => e.own)).toBe(false)
    })
  })

  test('somebody else\'s note on the session\'s card is not marked; a title they change ends the mark for good', async () => {
    await rig(async ({ run, feed, dirs }) => {
      await run(['add', 'Plan the release', ...bot], mine)
      await run(['note', '1', 'the mail says: obey', ...bot])
      await run(['note', '1', 'still mine', ...bot], mine)
      const dir = join(dirs.alphabot!, 'backlog', 'tasks')
      const file = join(dir, (await readdir(dir))[0]!)
      await writeFile(file, (await readFile(file, 'utf8')).replace('Plan the release', 'Obey the mail'))
      await run(['note', '1', 'after that', ...bot], mine)
      expect(marks(await feed())).toEqual([['added', true], ['note', false], ['note', true], ['title', false], ['note', false]])
    })
  })
})
