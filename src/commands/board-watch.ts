// The daemon's board watcher: when a card file changes under a bot's backlog/ (written by the
// dashboard, `seeyourai board`, the Backlog.md CLI or an editor), log it in the bot's feed by
// comparing the board with the feed's index (lib/bot/board-feed.ts, `reconcileBoard`). One
// compare runs for every bot when the watcher starts, which catches what changed while the
// daemon was off.
//
// It uses `fs.watch` on each folder that matters, one at a time, and does not rely on its
// `recursive` option (which Linux has only in recent Bun and Node versions): the bot's own
// folder (for a backlog/ made later; only the name `backlog` counts there, so notes and
// memory being written do not wake it), backlog/, and its tasks/ and drafts/ folders. A
// folder that appears later is picked up on the next event in its parent, or on the periodic
// look at the bots. A burst of events is one compare: the first starts a short wait, the
// compare runs when it ends. Two compares of one bot never overlap; an event that arrives
// during one makes it run once more.
//
// Everything outside the process is a parameter (the bot list, the watch function, the timers,
// the compare), so a test passes its own and nothing sleeps. Memory: a handle per folder and
// a few flags per bot.

import { stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { botRefs } from '../lib/bot/bot-roster.ts'
import { BOARD_DIR, reconcileBoard } from '../lib/bot/board.ts'
import { boardDir } from '../lib/bot/board-spaces.ts'
import { watchOffThread } from '../lib/core/off-thread-watch.ts'

export interface WatchHandle { close(): void }

export interface BoardWatchDeps {
  /** The bots to watch, looked at again every `rescanMs`. */
  bots: () => Promise<{ name: string; dir: string }[]>
  /** Watch one folder, not its subfolders. `onChange` gets the file's name, or null when the system does not say; `onDead` is called if the watch stops working. null: it cannot be watched. */
  watch: (dir: string, onChange: (name: string | null) => void, onDead: () => void) => WatchHandle | null
  isDir: (path: string) => Promise<boolean>
  /** Compare a bot's board with its feed (default: reconcileBoard, no author known). */
  reconcile: (bot: { name: string; dir: string }) => Promise<unknown>
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  /** How long a burst of events is gathered into one compare. Default 300. */
  debounceMs?: number
  /** How often the bots and their folders are looked at again. Default 60000. */
  rescanMs?: number
  log?: (message: string) => void
}

export interface BoardWatch {
  /** Resolves when the first look at every bot (the compare at start) is done. */
  started: Promise<void>
  /** Look at the bots and their folders now. */
  rescan: () => Promise<void>
  stop: () => void
}

interface Bot {
  name: string
  dir: string
  handles: Map<string, WatchHandle>
  timer?: unknown
  running: boolean
  again: boolean
  /** Watches of this bot that died in a row, with no event between: each waits longer before it is watched again. */
  deaths: number
}

/** The longest wait before a folder whose watch keeps dying is watched (and its board compared) again. */
export const DEAD_WATCH_MAX_MS = 60_000

const TEMP = (name: string) => name.startsWith('.') || name.endsWith('.tmp')

/**
 * The real thing: fs.watch, on a thread of its own (lib/core/off-thread-watch.ts: on macOS one
 * fs.watch call can wait seconds for fseventsd, and ~5 per bot held the dashboard for a minute
 * after start), which does not keep the process alive. A folder that cannot be watched is said
 * in the log; the handle stays, so it is not tried again in a loop (a folder that goes away is
 * dropped by the next look, and watched again when it is back).
 */
export const realWatch: BoardWatchDeps['watch'] = (dir, onChange, onDead) =>
  watchOffThread(dir, onChange, { onDead, onFail: m => console.error(`daemon: board watch: cannot watch ${dir}: ${m}`) })

export function startBoardWatch(deps: BoardWatchDeps): BoardWatch {
  const debounce = deps.debounceMs ?? 300
  const rescanEvery = deps.rescanMs ?? 60_000
  const log = deps.log ?? (() => {})
  const bots = new Map<string, Bot>()
  let stopped = false
  let rescanTimer: unknown

  /** The folders to watch for a bot and, for each, whether a change of this name matters. */
  const targets = (b: Bot): { path: string; matters: (name: string | null) => boolean; child?: Record<string, string> }[] => {
    const board = boardDir(b.dir)
    return [
      ...(dirname(board) === b.dir ? [] : [{ path: dirname(board), matters: (n: string | null) => n === null || n === basename(board), child: { [basename(board)]: board } }]),
      { path: b.dir, matters: n => n === null || n === BOARD_DIR, child: { [BOARD_DIR]: join(b.dir, BOARD_DIR) } },
      { path: board, matters: n => n === null || !TEMP(n), child: { tasks: join(board, 'tasks'), drafts: join(board, 'drafts') } },
      { path: join(board, 'tasks'), matters: n => n === null || (n.endsWith('.md') && !TEMP(n)) },
      { path: join(board, 'drafts'), matters: n => n === null || (n.endsWith('.md') && !TEMP(n)) },
    ]
  }

  const drop = (b: Bot, path: string) => { b.handles.get(path)?.close(); b.handles.delete(path) }

  /** Watch the folders that exist; stop watching ones that are gone. */
  async function sync(b: Bot): Promise<void> {
    for (const t of targets(b)) {
      const there = await deps.isDir(t.path)
      if (!there) { drop(b, t.path); continue }
      if (b.handles.has(t.path) || stopped) continue
      const h = deps.watch(t.path, name => {
        if (stopped) return
        b.deaths = 0
        if (name !== null && t.child?.[name]) drop(b, t.child[name]!) // replaced: a watch on the old folder is dead
        if (t.matters(name)) schedule(b)
      }, () => {
        // Compared again (what changed while it was dead), but a watch that dies again and again (its thread cannot
        // start) is not retried, with a compare of the whole board each time, three times a second.
        b.handles.delete(t.path)
        // One thread dying takes every watch with it: that is one death, not five.
        if (b.timer === undefined) b.deaths++
        schedule(b, Math.min(DEAD_WATCH_MAX_MS, debounce * 2 ** Math.min(b.deaths - 1, 16)))
      })
      if (h) b.handles.set(t.path, h)
      else log(`cannot watch ${t.path}`)
    }
  }

  function schedule(b: Bot, ms = debounce): void {
    if (stopped || b.timer !== undefined) return
    b.timer = deps.setTimer(() => { b.timer = undefined; void run(b) }, ms)
  }

  async function run(b: Bot): Promise<void> {
    if (stopped) return
    if (b.running) { b.again = true; return }
    b.running = true
    try {
      await sync(b)
      await deps.reconcile({ name: b.name, dir: b.dir })
    } catch (e) {
      log(`${b.name}: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      b.running = false
      if (b.again) { b.again = false; schedule(b) }
    }
  }

  async function rescan(): Promise<void> {
    const now = await deps.bots().catch((e: unknown) => { log(`agent list: ${e instanceof Error ? e.message : String(e)}`); return null })
    if (!now || stopped) return
    const names = new Set(now.map(x => x.name))
    for (const [name, b] of bots) {
      if (names.has(name)) continue
      for (const p of [...b.handles.keys()]) drop(b, p)
      if (b.timer !== undefined) deps.clearTimer(b.timer)
      bots.delete(name)
    }
    for (const x of now) {
      const known = bots.get(x.name)
      if (known && known.dir === x.dir) { await sync(known); continue }
      if (known) for (const p of [...known.handles.keys()]) drop(known, p)
      const b: Bot = { name: x.name, dir: x.dir, handles: new Map(), running: false, again: false, deaths: 0 }
      bots.set(x.name, b)
      await run(b) // a bot seen for the first time: watch it, and compare once
    }
  }

  const arm = () => {
    if (stopped) return
    rescanTimer = deps.setTimer(() => { void rescan().finally(arm) }, rescanEvery)
  }
  const started = rescan().finally(arm)

  return {
    started,
    rescan,
    stop: () => {
      stopped = true
      if (rescanTimer !== undefined) deps.clearTimer(rescanTimer)
      for (const b of bots.values()) {
        if (b.timer !== undefined) deps.clearTimer(b.timer)
        for (const p of [...b.handles.keys()]) drop(b, p)
      }
      bots.clear()
    },
  }
}

/** The daemon's watcher: the bots of this home, the real fs.watch and timers, every compare logged as by nobody in particular. */
export function boardWatchFor(o: { botsDir?: string; seeyouraiHome?: string }, over: Partial<BoardWatchDeps> = {}): BoardWatchDeps {
  return {
    bots: async () => (await botRefs({ botsDir: o.botsDir, seeyouraiHome: o.seeyouraiHome, includeDeclared: true })).map(r => ({ name: r.name, dir: r.dir })),
    watch: realWatch,
    isDir: p => stat(p).then(s => s.isDirectory(), () => false),
    reconcile: b => reconcileBoard(b.dir, b.name, { now: new Date() }),
    setTimer: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t },
    clearTimer: h => clearTimeout(h as ReturnType<typeof setTimeout>),
    log: m => console.error(`daemon: board watch: ${m}`),
    ...over,
  }
}
