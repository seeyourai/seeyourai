// One change at a time per board, between processes: the command line runs one process per
// command and the daemon is another, so a queue inside one process (board.ts `serial`) does not
// stop two of them reading the same cards and both writing (ten adds at once gave fewer cards,
// two with one id). Every change that reads the board and then writes it holds this lock.
//
// The lock is the machine lock (lib/system/machine-lock.ts): an OS file lock the kernel drops
// when its holder exits or is killed, so a lock left by a dead process is free at once and
// two waiters can never both get it. Waiting is limited; then the change fails, saying the board is
// busy. Reading the board takes no lock.
//
// Where the file is: beside the board folder, never in it, in a hidden folder that ignores
// itself for git. An agent's own board (`<agent>/backlog/`): `<agent>/.watchdog/board.lock`, in the
// agent's state folder, beside the feed. A board in a space (`<boards root>/<space>/`):
// `<boards root>/.board-locks/<space>.lock`. Beside the board, so a board shared by several agents
// has one lock whoever changes it, and no harness home is needed to find it; not in it, so
// Backlog.md, the board watcher (which looks at the parent only for the board folder's own name)
// and the feed never see it; with `.gitignore` `*`, so an agent's brain sync does not commit it.
//
// Nested: a change made while this async call chain already holds the board's lock runs at once.

import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { withMachineLock } from '../system/machine-lock.ts'
import { BOARD_FOLDER } from './board-spaces.ts'

/** How long a change waits for another process's change to finish before it gives up. */
export const BOARD_LOCK_WAIT_MS = 5_000
/** The folder for the locks of the boards in a space folder. */
export const BOARD_LOCK_FOLDER = '.board-locks'
/** An agent's state folder (lib/bot/board-feed.ts keeps the feed there), for the lock of its own board. */
const STATE_FOLDER = '.watchdog'
export const BOARD_BUSY = 'the board is busy: another change to it is being written right now. Try again in a moment.'

export class BoardBusyError extends Error {
  readonly status = 503
  constructor() { super(BOARD_BUSY) }
}

/** The lock file of the board kept in the folder `board`. */
export function boardLockPath(board: string): string {
  const b = resolve(board)
  return basename(b) === BOARD_FOLDER ? join(dirname(b), STATE_FOLDER, 'board.lock') : join(dirname(b), BOARD_LOCK_FOLDER, `${basename(b)}.lock`)
}

const holding = new AsyncLocalStorage<ReadonlySet<string>>()

/** True when this call chain holds the lock of the board in `board` already. */
export const holdsBoardLock = (board: string): boolean => !!holding.getStore()?.has(boardLockPath(board))

function ensureFolder(lock: string): void {
  const dir = dirname(lock)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const ignore = join(dir, '.gitignore')
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n')
}

/**
 * Run `fn`, which adds to the usage ledger of the board in `board`, one at a time between processes. A lock of its own,
 * beside the board's, so counting usage never holds up a change to a card. When it cannot be had in time `fn` runs
 * anyway: the ledger's reader counts a key once, so a line written twice does no harm and a line never written would.
 */
export async function withUsageLock<T>(board: string, fn: () => Promise<T>, waitMs = BOARD_LOCK_WAIT_MS): Promise<T> {
  const lock = boardLockPath(board).replace(/\.lock$/, '.usage.lock')
  let started = false
  try {
    ensureFolder(lock)
    return await withMachineLock(lock, () => { started = true; return fn() }, waitMs)
  } catch (e) {
    if (started) throw e
    return fn()
  }
}

/**
 * Run `fn` holding the lock of the board that `whereNow()` names (read again once the lock is
 * held: a board that moved meanwhile, as `boards move` does, is locked where it is now).
 * Throws BoardBusyError when another process holds it longer than `waitMs`; `fn` then does not run.
 */
export async function withBoardLock<T>(whereNow: () => string, fn: () => Promise<T>, waitMs = BOARD_LOCK_WAIT_MS): Promise<T> {
  for (let tries = 0; ; tries++) {
    const lock = boardLockPath(whereNow())
    if (holding.getStore()?.has(lock)) return fn()
    ensureFolder(lock)
    let started = false
    let moved = false
    let out: T
    try {
      out = await withMachineLock(lock, async () => {
        if (tries < 3 && boardLockPath(whereNow()) !== lock) { moved = true; return undefined as T }
        started = true
        return holding.run(new Set([...(holding.getStore() ?? []), lock]), fn)
      }, waitMs)
    } catch (e) {
      if (!started && !moved && /held by another process/.test(String(e))) throw new BoardBusyError()
      throw e
    }
    if (!moved) return out
  }
}
