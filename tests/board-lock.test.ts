// One change at a time per board between processes (lib/bot/board-lock.ts): real separate bun
// processes change one board at once, as `seeyourai board` commands and the daemon do.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeBoard, loadBoard } from '../src/lib/bot/board.ts'
import { machineLockFree } from '../src/lib/system/machine-lock.ts'
import { boardLockPath, withBoardLock } from '../src/lib/bot/board-lock.ts'
import { mkdtemp } from './tmp'

const SRC = join(import.meta.dir, '..', 'src', 'lib', 'bot')

// The child: one board change, run when the shared start time comes, so they all go at once.
const SCRIPT = `
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { changeBoard } from ${JSON.stringify(join(SRC, 'board.ts'))}
import { withBoardLock } from ${JSON.stringify(join(SRC, 'board-lock.ts'))}
const [mode, dir, startAt, a = '', b = '', c = ''] = process.argv.slice(2)
const wait = Number(startAt) - Date.now()
if (wait > 0) await new Promise(r => setTimeout(r, wait))
const now = new Date(2026, 11, 5, 10, 30)
try {
  if (mode === 'add') await changeBoard(dir, { action: 'add', title: a }, now, '@helperbot', { bot: 'helperbot', by: 'bot' })
  else if (mode === 'note') await changeBoard(dir, { action: 'note', id: a, text: b }, now, '@helperbot', { bot: 'helperbot', by: 'bot' })
  else if (mode === 'move') await changeBoard(dir, { action: 'move', id: a, status: b, why: c }, now, '@helperbot', { bot: 'helperbot', by: 'bot' })
  else if (mode === 'busy') await changeBoard(dir, { action: 'add', title: a }, now, '@helperbot', { bot: 'helperbot', by: 'bot', lockWaitMs: Number(b) })
  else if (mode === 'hold') await withBoardLock(() => join(dir, 'backlog'), async () => { writeFileSync(a, 'held'); await new Promise(() => {}) })
  else if (mode === 'inside') await withBoardLock(() => join(dir, 'backlog'), async () => {
    appendFileSync(a, 'in\\n'); await new Promise(r => setTimeout(r, 40)); appendFileSync(a, 'out\\n')
  })
  process.stdout.write('ok')
} catch (e) {
  process.stdout.write('error: ' + (e instanceof Error ? e.message : String(e)))
  process.exitCode = 1
}
`

async function board(): Promise<{ dir: string; script: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-board-lock-'))
  await mkdir(join(dir, 'backlog', 'tasks'), { recursive: true })
  await writeFile(join(dir, 'backlog', 'config.yml'), 'project_name: "Board"\ndefault_status: "To Do"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: []\ntask_prefix: "task"\n')
  const script = join(dir, 'child.ts')
  await writeFile(script, SCRIPT)
  return { dir, script }
}

const run = (script: string, args: string[]) => Bun.spawn([process.execPath, script, ...args], { stdout: 'pipe', stderr: 'pipe' })
const outOf = async (p: ReturnType<typeof run>) => ({ code: await p.exited, out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text() })
/** Start them all, at one moment a little after the slowest has loaded. */
const together = async (script: string, dir: string, each: string[][]) => {
  const at = String(Date.now() + 1500)
  return Promise.all(each.map(a => outOf(run(script, [a[0]!, dir, at, ...a.slice(1)]))))
}

describe('the board lock between processes', () => {
  test('ten adds at once: ten cards, ten different ids', async () => {
    const { dir, script } = await board()
    const res = await together(script, dir, Array.from({ length: 10 }, (_, i) => ['add', `Card ${i}`]))
    for (const r of res) expect(r.out).toBe('ok')
    const b = await loadBoard(dir)
    expect(b.tasks.length).toBe(10)
    expect(new Set(b.tasks.map(t => t.id)).size).toBe(10)
    expect(new Set(b.tasks.map(t => t.title)).size).toBe(10)
    // The lock is beside the board, not in it: in the agent's state folder, which git ignores.
    expect((await readdir(join(dir, 'backlog'))).sort()).toEqual(['config.yml', 'tasks'])
    expect(await readFile(join(dir, '.watchdog', '.gitignore'), 'utf8')).toBe('*\n')
    expect(boardLockPath(join(dir, 'backlog'))).toBe(join(dir, '.watchdog', 'board.lock'))
    // A board in a space: its lock is beside the space, in a hidden folder.
    expect(boardLockPath(join(dir, 'boards', 'demo'))).toBe(join(dir, 'boards', '.board-locks', 'demo.lock'))
  }, 30_000)

  test('notes and moves on one card at once all survive', async () => {
    const { dir, script } = await board()
    expect((await outOf(run(script, ['add', dir, '0', 'The card']))).out).toBe('ok')
    const id = (await loadBoard(dir)).tasks[0]!.id
    const notes = Array.from({ length: 6 }, (_, i) => ['note', id, `note number ${i}`])
    const moves = Array.from({ length: 3 }, (_, i) => ['move', id, 'In Progress', `move number ${i}`])
    const res = await together(script, dir, [...notes, ...moves])
    for (const r of res) expect(r.out).toBe('ok')
    const t = (await loadBoard(dir)).tasks.find(x => x.id === id)!
    expect(t.status).toBe('In Progress')
    const bodies = t.comments.map(c => c.body).join('\n')
    for (let i = 0; i < 6; i++) expect(bodies).toContain(`note number ${i}`)
    for (let i = 0; i < 3; i++) expect(bodies).toContain(`move number ${i}`)
  }, 30_000)

  test('a lock left by a killed process is taken over, by one waiter at a time', async () => {
    const { dir, script } = await board()
    const marker = join(dir, 'held')
    const holder = run(script, ['hold', dir, '0', marker])
    for (let i = 0; i < 200 && !(await readFile(marker, 'utf8').catch(() => '')); i++) await new Promise(r => setTimeout(r, 25))
    expect(await readFile(marker, 'utf8')).toBe('held')
    holder.kill('SIGKILL')
    await holder.exited
    const log = join(dir, 'inside.log')
    const res = await together(script, dir, [
      ...Array.from({ length: 4 }, (_, i) => ['add', `After ${i}`]),
      ...Array.from({ length: 4 }, () => ['inside', log]),
    ])
    for (const r of res) expect(r.out).toBe('ok')
    const b = await loadBoard(dir)
    expect(b.tasks.length).toBe(4)
    expect(new Set(b.tasks.map(t => t.id)).size).toBe(4)
    // Never two inside at once.
    expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual(Array.from({ length: 4 }, () => ['in', 'out']).flat())
  }, 30_000)

  test('a lock held by a live process: the change gives up after its limit, and writes nothing', async () => {
    const { dir, script } = await board()
    const marker = join(dir, 'held')
    const holder = run(script, ['hold', dir, '0', marker])
    try {
      for (let i = 0; i < 200 && !(await readFile(marker, 'utf8').catch(() => '')); i++) await new Promise(r => setTimeout(r, 25))
      const started = Date.now()
      const r = await outOf(run(script, ['busy', dir, '0', 'Never written', '300']))
      expect(r.code).toBe(1)
      expect(r.out).toBe('error: the board is busy: another change to it is being written right now. Try again in a moment.')
      expect(Date.now() - started).toBeLessThan(10_000)
      expect((await loadBoard(dir)).tasks.length).toBe(0)
    } finally {
      holder.kill('SIGKILL')
      await holder.exited
    }
  }, 30_000)
})

describe('the board lock in one process', () => {
  test('a change inside a change does not wait for itself', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-board-lock-'))
    const at = join(dir, 'backlog')
    const got = await withBoardLock(() => at, () => withBoardLock(() => at, async () => 'inner ran'), 200)
    expect(got).toBe('inner ran')
  })

  test('an error from the change is its own, not "busy"', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-board-lock-'))
    await expect(withBoardLock(() => join(dir, 'backlog'), async () => { throw new Error('its own') }, 200)).rejects.toThrow('its own')
    // and the lock was let go
    expect(await withBoardLock(() => join(dir, 'backlog'), async () => 'again', 200)).toBe('again')
  })

  test('done: the pull request check runs with the board free, and checks the card as it is after', async () => {
    const { dir } = await board()
    const now = new Date(2026, 11, 5, 10, 30)
    const pr = (n: number) => `https://github.com/example-org/example-repo/pull/${n}`
    await changeBoard(dir, { action: 'add', title: 'With a PR', links: [pr(1)] }, now)
    const id = (await loadBoard(dir)).tasks[0]!.id
    const asked: string[] = []
    const lockFree: boolean[] = []
    const gh = async (args: string[]) => {
      lockFree.push(machineLockFree(boardLockPath(join(dir, 'backlog'))))
      asked.push(args.find(a => a.startsWith('https://')) ?? '')
      // Another change lands while GitHub is asked: the card gets a second pull request.
      if (asked.length === 1) await changeBoard(dir, { action: 'link', id, url: pr(2) }, now)
      return { ok: true, out: JSON.stringify({ state: 'MERGED', statusCheckRollup: [] }) }
    }
    await changeBoard(dir, { action: 'done', id }, now, undefined, { prChecks: { gh, cache: new Map() } })
    expect(lockFree.every(Boolean)).toBe(true)
    expect(asked).toContain(pr(2)) // read again after the check: the link added meanwhile was checked too
    expect((await loadBoard(dir)).tasks[0]!.status).toBe('Done')
  })
})
