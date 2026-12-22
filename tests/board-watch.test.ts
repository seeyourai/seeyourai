// The daemon's board watcher (board/watch.ts): which folders it watches, that a burst of
// events is one compare, that two compares of a bot never overlap, and that it lets go when told.
// The watch function, the timers and the compare are fakes the test drives: nothing sleeps.
// The last test uses the real fs.watch on a temp folder, with a timer that runs at once.

import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { realWatch, startBoardWatch, type BoardWatchDeps } from '../src/board/watch.ts'
import { loadFeed, reconcileBoard } from '../src/board/store.ts'
import { readFeed } from '../src/board/feed.ts'
import { mkdtemp } from './tmp'

interface Fake {
  deps: BoardWatchDeps
  dirs: Set<string>
  bots: { name: string; dir: string }[]
  calls: string[]
  open: () => string[]
  emit: (path: string, name: string | null) => void
  kill: (path: string) => void
  /** Run the timers that are due within `ms` (the debounce is 300, the look at the bots 60000). */
  run: (ms: number) => Promise<void>
  pending: () => number
  hold: { release?: () => void; on: boolean }
}

function fake(): Fake {
  const dirs = new Set<string>(['/b/alpha', '/b/beta'])
  const bots = [{ name: 'alphabot', dir: '/b/alpha' }]
  const watches = new Map<string, { cb: (n: string | null) => void; dead: () => void; closed: boolean }[]>()
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let next = 0
  const calls: string[] = []
  const hold: Fake['hold'] = { on: false }
  const f: Fake = {
    dirs, bots, calls, hold,
    open: () => [...watches.entries()].flatMap(([p, hs]) => hs.filter(h => !h.closed).map(() => p)).sort(),
    emit: (path, name) => { for (const h of watches.get(path) ?? []) if (!h.closed) h.cb(name) },
    kill: path => { for (const h of watches.get(path) ?? []) { h.closed = true; h.dead() } },
    run: async ms => {
      for (const [id, t] of [...timers]) if (t.ms <= ms) { timers.delete(id); t.fn() }
      await new Promise<void>(r => setImmediate(r)) // let the compare the timer started finish (not a wait for time)
    },
    pending: () => timers.size,
    deps: {
      bots: async () => [...bots],
      watch: (dir, cb, dead) => {
        if (!dirs.has(dir)) return null
        const h = { cb, dead, closed: false }
        watches.set(dir, [...(watches.get(dir) ?? []), h])
        return { close: () => { h.closed = true } }
      },
      isDir: async p => dirs.has(p),
      reconcile: async b => {
        calls.push(b.name)
        if (hold.on) await new Promise<void>(r => { hold.release = r })
      },
      setTimer: (fn, ms) => { const id = ++next; timers.set(id, { fn, ms }); return id },
      clearTimer: h => { timers.delete(h as number) },
    },
  }
  return f
}
const tick = () => new Promise<void>(r => setImmediate(r))

describe('what it watches and when it compares', () => {
  test('at start: every bot is compared once and the folders that exist are watched, no others', async () => {
    const f = fake()
    f.dirs.add('/b/alpha/backlog').add('/b/alpha/backlog/tasks')
    const w = startBoardWatch(f.deps)
    await w.started
    expect(f.calls).toEqual(['alphabot'])
    expect(f.open()).toEqual(['/b/alpha', '/b/alpha/backlog', '/b/alpha/backlog/tasks'])
    w.stop()
  })
  test('a burst of events is one compare, after the wait; names that cannot be a card are ignored', async () => {
    const f = fake()
    f.dirs.add('/b/alpha/backlog').add('/b/alpha/backlog/tasks')
    const w = startBoardWatch(f.deps)
    await w.started
    f.calls.length = 0
    f.emit('/b/alpha', 'memory') // the bot's folder: only `backlog` counts
    f.emit('/b/alpha/backlog/tasks', '.task-1.123.abc.tmp')
    f.emit('/b/alpha/backlog/tasks', 'notes.txt')
    f.emit('/b/alpha/backlog/tasks', '.hidden.md')
    expect(f.pending()).toBe(1) // only the look at the bots
    for (const n of ['task-1 - A.md', 'task-1 - A.md', 'task-2 - B.md']) f.emit('/b/alpha/backlog/tasks', n)
    f.emit('/b/alpha/backlog', 'config.yml')
    expect(f.pending()).toBe(2)
    await f.run(299)
    expect(f.calls).toEqual([])
    await f.run(300)
    expect(f.calls).toEqual(['alphabot'])
    f.emit('/b/alpha/backlog/tasks', 'task-3 - C.md')
    await f.run(300)
    expect(f.calls).toEqual(['alphabot', 'alphabot'])
    w.stop()
  })
  test('a backlog folder made later is picked up, with the folders in it', async () => {
    const f = fake()
    const w = startBoardWatch(f.deps)
    await w.started
    expect(f.open()).toEqual(['/b/alpha'])
    f.calls.length = 0
    f.dirs.add('/b/alpha/backlog').add('/b/alpha/backlog/tasks')
    f.emit('/b/alpha', 'backlog')
    await f.run(300)
    expect(f.calls).toEqual(['alphabot'])
    expect(f.open()).toEqual(['/b/alpha', '/b/alpha/backlog', '/b/alpha/backlog/tasks'])
    // and the tasks folder made after backlog/
    f.dirs.add('/b/alpha/backlog/drafts')
    f.emit('/b/alpha/backlog', 'drafts')
    await f.run(300)
    expect(f.open()).toContain('/b/alpha/backlog/drafts')
    w.stop()
  })
  test('a folder replaced by a new one is watched again; a watch that died is replaced', async () => {
    const f = fake()
    f.dirs.add('/b/alpha/backlog').add('/b/alpha/backlog/tasks')
    const w = startBoardWatch(f.deps)
    await w.started
    f.emit('/b/alpha/backlog', 'tasks') // removed and made again: the old watch follows the old folder
    await f.run(300)
    expect(f.open().filter(p => p.endsWith('/tasks'))).toHaveLength(1)
    f.kill('/b/alpha/backlog/tasks')
    expect(f.open()).toEqual(['/b/alpha', '/b/alpha/backlog'])
    await f.run(300)
    expect(f.open()).toEqual(['/b/alpha', '/b/alpha/backlog', '/b/alpha/backlog/tasks'])
    w.stop()
  })
  test('a watch that keeps dying is tried again later and later (not a compare three times a second); an event resets it', async () => {
    const f = fake()
    f.dirs.add('/b/alpha/backlog').add('/b/alpha/backlog/tasks')
    const w = startBoardWatch(f.deps)
    await w.started
    f.calls.length = 0
    const all = ['/b/alpha', '/b/alpha/backlog', '/b/alpha/backlog/tasks']
    // The watch thread dies: every watch of the bot dies at once, which is one death.
    const dieAll = () => { for (const p of all) f.kill(p) }
    dieAll()
    await f.run(300)
    expect(f.calls).toEqual(['alphabot'])
    expect(f.open()).toEqual(all)
    dieAll()
    await f.run(300)
    expect(f.calls).toEqual(['alphabot']) // the second time it waits longer
    await f.run(600)
    expect(f.calls).toEqual(['alphabot', 'alphabot'])
    for (let i = 0; i < 12; i++) { dieAll(); await f.run(60_000) }
    dieAll()
    await f.run(59_999)
    expect(f.pending()).toBeGreaterThan(0) // capped at a minute, still tried
    await f.run(60_000)
    expect(f.open()).toEqual(all)
    // A change seen again: the next death is answered at the usual pace.
    f.emit('/b/alpha/backlog/tasks', 'x.md')
    await f.run(300)
    f.calls.length = 0
    dieAll()
    await f.run(300)
    expect(f.calls).toEqual(['alphabot'])
    w.stop()
  })
  test('two compares of one bot never overlap: an event during one makes it run once more', async () => {
    const f = fake()
    f.dirs.add('/b/alpha/backlog').add('/b/alpha/backlog/tasks')
    const w = startBoardWatch(f.deps)
    await w.started
    f.calls.length = 0
    f.hold.on = true
    f.emit('/b/alpha/backlog/tasks', 'task-1 - A.md')
    await f.run(300)
    expect(f.calls).toEqual(['alphabot']) // started, not finished
    f.emit('/b/alpha/backlog/tasks', 'task-2 - B.md')
    await f.run(300)
    expect(f.calls).toEqual(['alphabot']) // not started a second one
    f.hold.on = false
    f.hold.release!()
    await tick()
    await f.run(300)
    expect(f.calls).toEqual(['alphabot', 'alphabot'])
    w.stop()
  })
  test('a compare that fails is logged and the next event still works', async () => {
    const f = fake()
    f.dirs.add('/b/alpha/backlog').add('/b/alpha/backlog/tasks')
    const logged: string[] = []
    let boom = true
    const w = startBoardWatch({ ...f.deps, log: m => logged.push(m), reconcile: async b => { f.calls.push(b.name); if (boom) { boom = false; throw new Error('disk full') } } })
    await w.started
    expect(logged).toEqual(['alphabot: disk full'])
    f.emit('/b/alpha/backlog/tasks', 'task-1 - A.md')
    await f.run(300)
    expect(f.calls).toEqual(['alphabot', 'alphabot'])
    w.stop()
  })
})

describe('the bots, and letting go', () => {
  test('the look at the bots finds a new bot (compared once, watched) and drops one that is gone', async () => {
    const f = fake()
    f.dirs.add('/b/beta/backlog')
    const w = startBoardWatch(f.deps)
    await w.started
    f.bots.push({ name: 'betabot', dir: '/b/beta' })
    f.calls.length = 0
    await f.run(60_000)
    await w.rescan()
    expect(f.calls).toEqual(['betabot'])
    expect(f.open()).toEqual(['/b/alpha', '/b/beta', '/b/beta/backlog'])
    f.bots.shift()
    await w.rescan()
    expect(f.open()).toEqual(['/b/beta', '/b/beta/backlog'])
    w.stop()
  })
  test('stop closes every watch and every timer, and nothing runs after it', async () => {
    const f = fake()
    f.dirs.add('/b/alpha/backlog').add('/b/alpha/backlog/tasks')
    const w = startBoardWatch(f.deps)
    await w.started
    f.emit('/b/alpha/backlog/tasks', 'task-1 - A.md')
    expect(f.pending()).toBe(2)
    f.calls.length = 0
    w.stop()
    expect(f.open()).toEqual([])
    expect(f.pending()).toBe(0)
    f.emit('/b/alpha/backlog/tasks', 'task-1 - A.md')
    await f.run(60_000)
    expect(f.calls).toEqual([])
  })
})

describe('the real fs.watch', () => {
  needs('fs-watch').test('a card file written on disk is found, with nothing waited for but the event itself', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-board-watch-'))
    try {
      const bot = join(dir, 'alphabot')
      await mkdir(join(bot, 'backlog', 'tasks'), { recursive: true })
      let found!: () => void
      const seen = new Promise<void>(r => { found = r })
      let started = false
      const logged: string[] = []
      const w = startBoardWatch({
        bots: async () => [{ name: 'alphabot', dir: bot }],
        watch: realWatch,
        isDir: p => stat(p).then(s => s.isDirectory(), () => false),
        reconcile: async b => {
          await reconcileBoard(b.dir, b.name, { now: new Date(2026, 11, 5, 10, 30) })
          // Only a compare that SAW the card counts. A compare set off by an earlier event (the
          // start-up one writes files of its own) can land after `started` but before the card.
          if (started && (await readFeed(b.dir)).length > 0) found()
        },
        setTimer: fn => { queueMicrotask(fn); return 0 }, // no wait: the debounce is not under test here
        clearTimer: () => {},
        rescanMs: 1e9,
        log: m => logged.push(m),
      })
      await w.started
      started = true
      // fs.watch (FSEvents on macOS) can take a while to go live under load, and a write made
      // before that raises no event at all. So write the card again, each write a new event,
      // until a compare has seen it. Each turn is real file I/O, not a sleep; the deadline only
      // turns a watcher that never delivers into a failure that says what it logged.
      const card = join(bot, 'backlog', 'tasks', 'task-1 - Written by hand.md')
      const body = '---\nid: TASK-1\ntitle: Written by hand\nstatus: To Do\n---\n'
      let done = false
      void seen.then(() => { done = true })
      const deadline = Date.now() + 15_000
      while (!done && Date.now() < deadline) {
        await writeFile(card, body)
        for (let j = 0; j < 20 && !done; j++) await new Promise<void>(r => setImmediate(r))
      }
      if (!done) throw new Error(`no compare saw the card: ${JSON.stringify(logged)}`)
      w.stop()
      expect((await readFeed(bot)).map(e => `${e.kind}:${e.id}:${e.by}`)).toEqual(['added:TASK-1:unknown'])
      expect(await loadFeed(bot, 'alphabot', new Date(2026, 11, 5, 11, 0))).toHaveLength(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
