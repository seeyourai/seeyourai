// Mailbox OWNERSHIP: who is draining this bot's inbox?
//
// A dead session's mail child can survive, reparented to launchd, and keep draining the
// inbox: `inbox/ -> seen/` is the receipt, so it destroys mail that looks delivered. Counting
// processes can't see it, and its argv is a bare `bun server.ts`. The invariant that can:
//
//     mail/<bot>/presence.json must name a pid that is a live descendant of
//     that bot's own tmux session.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDescendantOf, processParents } from '../system/proc.ts'

export interface Presence {
  ts?: string
  pid?: number
  host?: string
}

export type OwnershipVerdict =
  /** presence names a live descendant of the bot's own session — correct. */
  | 'owned'
  /** a live process owns the mailbox but does NOT belong to this bot's session.
   *  This is the mail-destroying case: it drains and claims, delivering nowhere. */
  | 'foreign'
  /** presence names a pid that is gone — nothing is draining right now. */
  | 'dead-reader'
  /** no presence.json at all (never started, or pre-presence code). */
  | 'no-presence'
  /** could not establish the session's process tree, so ownership is unproven. */
  | 'undetermined'

export interface OwnershipResult {
  bot: string
  verdict: OwnershipVerdict
  /** pid recorded in presence.json */
  pid: number | null
  /** how stale the heartbeat is, ms */
  ageMs: number | null
  detail: string
}

function readPresence(mailDir: string, bot: string): Presence | null {
  try {
    return JSON.parse(readFileSync(join(mailDir, bot, 'presence.json'), 'utf8')) as Presence
  } catch {
    return null
  }
}

/** The verdict. Without the session's pane pids it is `undetermined`: `foreign` must always
 *  be unambiguous. */
export function classifyOwnership(o: {
  hasPresence: boolean
  pid: number | null
  readerAlive: boolean
  sessionKnown: boolean
  ownedBySession: boolean
  ageMs: number | null
  freshMs?: number
}): { verdict: OwnershipVerdict; detail: string } {
  const freshMs = o.freshMs ?? 90_000

  if (!o.hasPresence || o.pid == null) {
    return { verdict: 'no-presence', detail: 'no presence.json — no channel reader has ever announced itself for this mailbox' }
  }
  if (!o.readerAlive) {
    const age = o.ageMs == null ? 'unknown age' : `last heartbeat ${(o.ageMs / 1000).toFixed(0)}s ago`
    return { verdict: 'dead-reader', detail: `presence names pid ${o.pid}, which is not running (${age}) — nothing is draining this inbox` }
  }
  if (!o.sessionKnown) {
    return { verdict: 'undetermined', detail: `presence names live pid ${o.pid}, but this agent's session process tree could not be read — ownership unproven` }
  }
  if (!o.ownedBySession) {
    return {
      verdict: 'foreign',
      detail:
        `MAILBOX HIJACKED: live pid ${o.pid} is draining this inbox but is NOT part of this agent's session. ` +
        `It claims mail (inbox -> seen, which IS the delivered receipt) and delivers it nowhere — mail is being silently DESTROYED. ` +
        `Almost always an orphaned mail server from a dead session, reparented to launchd. ` +
        `Confirm with: ps -o pid,ppid,lstart= -p ${o.pid} ; then kill it.`,
    }
  }
  if (o.ageMs != null && o.ageMs > freshMs) {
    return { verdict: 'undetermined', detail: `owned by this session (pid ${o.pid}) but the heartbeat is stale (${(o.ageMs / 1000).toFixed(0)}s) — reader may be wedged` }
  }
  return { verdict: 'owned', detail: `mailbox owned by pid ${o.pid}, a live process in this agent's own session` }
}

/** Check one bot's mailbox. `sessionPids` are its tmux pane pids, empty when unknown. A
 *  descendant, not equality: the chain is pane -> watchdog -> claude -> server. */
export async function checkOwnership(
  mailDir: string,
  bot: string,
  sessionPids: number[],
  parents?: Map<number, number>,
): Promise<OwnershipResult> {
  const pres = readPresence(mailDir, bot)
  const pid = typeof pres?.pid === 'number' ? pres.pid : null
  const ts = pres?.ts ? Date.parse(pres.ts) : NaN
  const ageMs = Number.isFinite(ts) ? Date.now() - ts : null

  const parentMap = parents ?? (await processParents())
  const readerAlive = pid != null && parentMap.has(pid)
  const sessionKnown = sessionPids.length > 0
  const ownedBySession = pid != null && sessionKnown && isDescendantOf(pid, new Set(sessionPids), parentMap)

  const { verdict, detail } = classifyOwnership({
    hasPresence: pres != null,
    pid,
    readerAlive,
    sessionKnown,
    ownedBySession,
    ageMs,
  })
  return { bot, verdict, pid, ageMs, detail }
}
