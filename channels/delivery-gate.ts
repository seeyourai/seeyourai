/**
 * When may a channel server push inbound into the session? Shared by the web
 * and mail channel servers.
 *
 * Two gates, both of which exist because a delivery that happens at the wrong
 * moment is marked "delivered" on disk and then goes nowhere:
 *
 * 1. CLIENT READY. Both servers used to drain their backlog the instant
 *    `mcp.connect()` returned. That is BEFORE Claude Code has finished the MCP
 *    handshake, and a channel notification sent then is silently dropped —
 *    while the server has already advanced its read cursor (web) or renamed the
 *    record into seen/ (mail). Measured 2026-11-29 on Claude Code 2.1.332: a web
 *    line queued before launch was marked processed and never reached the
 *    session; a line sent after startup was delivered. So every message that
 *    arrived while a bot was down (restart, crash, idle-stop sleep) was lost.
 *    Now nothing is delivered until the client's `notifications/initialized`
 *    arrives, plus a short settle.
 *
 * 2. GOING TO SLEEP. While the harness is putting the bot to sleep (idle-stop
 *    state `sleeping`, between "decided to sleep" and "process gone"), a drain
 *    would hand a message to a session that is about to exit. Leaving it on
 *    disk means the next launch delivers it instead.
 *
 * Both gates fail OPEN on anything unexpected (unreadable state file, a client
 * that never sends `initialized`): a channel that refuses to deliver forever is
 * a deaf bot, which is worse than the race it guards against.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

/** Settle after `initialized` before the first delivery. */
export const READY_SETTLE_MS = Number(process.env.CHANNEL_READY_SETTLE_MS ?? '') || 1500
/** If the client never sends `initialized`, open the gate anyway after this. */
export const READY_FALLBACK_MS = 20_000

interface Initializable {
  oninitialized?: () => void
}

/**
 * Call `onReady` once, after the client has initialized (+ settle), or after the
 * fallback timeout. MUST be called before `mcp.connect()` so the initialized
 * notification cannot slip past it.
 */
export function whenClientReady(
  mcp: Initializable,
  onReady: (how: 'initialized' | 'fallback') => void,
  opts: { settleMs?: number; fallbackMs?: number } = {},
): void {
  let fired = false
  const fire = (how: 'initialized' | 'fallback') => {
    if (fired) return
    fired = true
    clearTimeout(fallback)
    onReady(how)
  }
  const fallback = setTimeout(() => fire('fallback'), opts.fallbackMs ?? READY_FALLBACK_MS)
  fallback.unref?.()
  const prev = mcp.oninitialized
  mcp.oninitialized = () => {
    prev?.()
    setTimeout(() => fire('initialized'), opts.settleMs ?? READY_SETTLE_MS)
  }
}

/**
 * True while the harness is putting this bot to sleep (see
 * src/commands/idle-sleep.ts). Reads `<BOT_DIR>/.watchdog/idle-state.json`; any
 * failure → false (deliver).
 */
export function goingToSleep(botDir = process.env.BOT_DIR): boolean {
  if (!botDir) return false
  try {
    const s = JSON.parse(readFileSync(join(botDir, '.watchdog', 'idle-state.json'), 'utf8'))
    return s?.state === 'sleeping'
  } catch {
    return false
  }
}
