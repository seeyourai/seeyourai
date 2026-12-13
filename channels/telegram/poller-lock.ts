/**
 * PATCH(seeyourai): exactly one poller per bot token.
 *
 * Telegram hands each update to ONE getUpdates caller. A second process polling the same
 * token steals messages from the first, and both see 409 Conflict on and off: the bot looks
 * up and is deaf. Upstream guards this with a pid file in the state dir, which only sees a
 * second copy of the SAME bot. This lock is keyed by the token itself (a hash of it, never
 * the token), in one folder for the machine, so it also catches two bots given one token.
 *
 * The lock is a file created with O_EXCL. A holder that is gone, or whose pid now belongs to
 * something that is not a Telegram channel server, is stale and is taken over.
 */
import { createHash } from 'crypto'
import { execFileSync } from 'child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'

export interface LockHolder {
  pid: number
  /** The holder's TELEGRAM_STATE_DIR: which bot it is. */
  stateDir?: string
  /** When it took the lock (ms). */
  since?: number
}

/** How a process is looked at; a test passes its own. */
export interface ProcessProbe {
  alive(pid: number): boolean
  /** Its command line, '' when unknown. */
  command(pid: number): string
  kill(pid: number, signal: NodeJS.Signals): void
}

export const realProbe: ProcessProbe = {
  alive(pid) {
    try {
      process.kill(pid, 0)
      return true
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EPERM'
    }
  },
  command(pid) {
    try {
      return execFileSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch {
      return ''
    }
  },
  kill(pid, signal) {
    process.kill(pid, signal)
  },
}

/** Is this command line a Telegram channel server: ours from a checkout or a binary, or
 *  upstream's plugin (`bun server.ts` in its plugin folder)? */
export function isTelegramServerCommand(cmd: string): boolean {
  // PATCH(seeyourai): the service's sleep watch also polls for an asleep agent, for the length of one poll (src/lib/channels/telegram-sleep-watch.ts).
  return /\/channels\/telegram\/server\.ts\b/.test(cmd) || /(^|\s)internal channel telegram(\s|$)/.test(cmd) || /\bserver\.ts\b/.test(cmd) || /(^|\s)internal daemon(\s|$)/.test(cmd)
}

/** PATCH(seeyourai): the service's sleep watch, which holds the lock only for one short poll while the agent sleeps. */
export function isServiceWatchCommand(cmd: string): boolean {
  return /(^|\s)internal daemon(\s|$)/.test(cmd)
}

/** Upstream's plugin: a `server.ts` that is not ours (ours is run from `channels/telegram/` or as `internal channel telegram`). */
export function isTelegramPluginCommand(cmd: string): boolean {
  return /\bserver\.ts\b/.test(cmd) && !/\/channels\/telegram\/server\.ts\b/.test(cmd) && !/(^|\s)internal channel telegram(\s|$)/.test(cmd)
}

/** The lock file for a token. The name is a hash, so the token is never written anywhere new. */
export function tokenLockPath(lockDir: string, token: string): string {
  return join(lockDir, `${createHash('sha256').update(token).digest('hex').slice(0, 16)}.lock`)
}

export type LockResult = { ok: true } | { ok: false; holder: LockHolder }

function readHolder(path: string): LockHolder | null {
  try {
    const h = JSON.parse(readFileSync(path, 'utf8'))
    return Number.isSafeInteger(h?.pid) ? h : null
  } catch {
    return null
  }
}

/** Take the lock, or say who has it. Never waits. */
export function tryTokenLock(path: string, me: LockHolder, probe: ProcessProbe = realProbe): LockResult {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 })
      writeFileSync(path, JSON.stringify(me) + '\n', { flag: 'wx', mode: 0o600 })
      return { ok: true }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    const holder = readHolder(path)
    if (holder?.pid === me.pid) return { ok: true }
    const live = holder !== null && holder.pid > 1 && probe.alive(holder.pid) && isTelegramServerCommand(probe.command(holder.pid))
    if (live) return { ok: false, holder }
    // Stale (gone, recycled pid, or unreadable): remove and try once more. If two starters
    // race here, O_EXCL lets exactly one of them win.
    rmSync(path, { force: true })
  }
  return { ok: false, holder: readHolder(path) ?? { pid: 0 } }
}

/** Give the lock back, only if it is still ours. */
export function releaseTokenLock(path: string, pid: number): void {
  if (readHolder(path)?.pid === pid) rmSync(path, { force: true })
}
