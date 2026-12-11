// Mailbox OWNERSHIP: who is draining this bot's inbox?
//
// A dead session's mail child can survive, reparented to launchd, and keep draining the
// inbox: `inbox/ -> seen/` is the receipt, so it destroys mail that looks delivered. Counting
// processes can't see it, and its argv is a bare `bun server.ts`. The invariant that can:
//
//     mail/<bot>/presence.json must name a pid that is a live descendant of
//     that bot's own tmux session.
//
// Except for a tool without channel notifications (Codex, Antigravity, Grok, the Agent SDK). Its
// mail server runs in hook delivery: it hands each record to the agent's own inbox folder
// (BOT_AGENT_INBOX) before claiming it, and the agent's hooks take it from there. Where that
// server runs does not matter, and for Codex it is never under the pane: the Codex TUI talks to
// a shared app-server daemon (reparented to launchd), and the daemon starts the MCP servers. So
// such a reader is owned when its own environment binds it to this bot and to this agent's
// inbox: BOT_NAME, BOT_CHANNEL_DELIVERY=hook and BOT_AGENT_INBOX, as provisioned now.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { envHas, isDescendantOf, processParents, readProcessEnv } from '../system/proc.ts'

export interface Presence {
  ts?: string
  pid?: number
  host?: string
}

export type OwnershipVerdict =
  /** presence names a live descendant of the bot's own session, or (hook delivery) a live
   *  server whose environment binds it to this bot's agent inbox — correct. */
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
  /** Hook delivery: the reader's environment binds it to this bot's agent inbox. */
  ownedByHook?: boolean
  /** Hook delivery is expected, and the reader's environment could not be read. */
  hookUnknown?: boolean
  /** Hook delivery is expected: the agent inbox it must hand mail to. */
  hookInbox?: string
}): { verdict: OwnershipVerdict; detail: string } {
  const freshMs = o.freshMs ?? 90_000

  if (!o.hasPresence || o.pid == null) {
    return { verdict: 'no-presence', detail: 'no presence.json — no channel reader has ever announced itself for this mailbox' }
  }
  if (!o.readerAlive) {
    const age = o.ageMs == null ? 'unknown age' : `last heartbeat ${(o.ageMs / 1000).toFixed(0)}s ago`
    return { verdict: 'dead-reader', detail: `presence names pid ${o.pid}, which is not running (${age}) — nothing is draining this inbox` }
  }
  if (o.ownedByHook) {
    if (o.ageMs != null && o.ageMs > freshMs) {
      return { verdict: 'undetermined', detail: `pid ${o.pid} hands this agent's mail to its inbox, but the heartbeat is stale (${(o.ageMs / 1000).toFixed(0)}s) — reader may be wedged` }
    }
    return { verdict: 'owned', detail: `mailbox owned by pid ${o.pid}, which hands each record to this agent's inbox (${o.hookInbox}) before claiming it` }
  }
  if (o.hookUnknown) {
    return { verdict: 'undetermined', detail: `presence names live pid ${o.pid}, outside this agent's session, and its environment could not be read — ownership unproven` }
  }
  if (!o.sessionKnown) {
    return { verdict: 'undetermined', detail: `presence names live pid ${o.pid}, but this agent's session process tree could not be read — ownership unproven` }
  }
  if (!o.ownedBySession && o.hookInbox) {
    return {
      verdict: 'foreign',
      detail:
        `MAILBOX HIJACKED: live pid ${o.pid} is draining this inbox but does NOT hand mail to this agent's inbox (${o.hookInbox}). ` +
        `It claims mail (inbox -> seen, which IS the delivered receipt) and delivers it somewhere this agent does not read — mail is being silently DESTROYED. ` +
        `Usually a channel server left from an earlier launch with other settings (another tool, another folder), kept alive by a daemon. ` +
        `Confirm with: ps eww -o pid,ppid,lstart,command -p ${o.pid} ; then stop it, or restart the agent.`,
    }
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

/** The agent inbox a launch's channel servers hand messages to (hook delivery), or null when
 *  they push channel notifications. From the bot's launch environment (BotContext.childEnv). */
export function hookInboxOf(env: Readonly<Record<string, string | undefined>>): string | null {
  return env.BOT_CHANNEL_DELIVERY === 'hook' && env.BOT_AGENT_INBOX ? env.BOT_AGENT_INBOX : null
}

/** Is an environment (readProcessEnv) that of a hook-delivery server bound to this bot and inbox? Pure. */
export function envBindsHook(envText: string, bot: string, inbox: string): boolean {
  return envHas(envText, 'BOT_NAME', bot) && envHas(envText, 'BOT_CHANNEL_DELIVERY', 'hook') && envHas(envText, 'BOT_AGENT_INBOX', inbox)
}

export interface OwnershipOpts {
  parents?: Map<number, number>
  /** Hook delivery (hookInboxOf): the agent inbox the reader must hand mail to. */
  hookInbox?: string | null
  /** Read a process's environment (default readProcessEnv). */
  readEnv?: (pid: number) => Promise<string | null>
}

/** Check one bot's mailbox. `sessionPids` are its tmux pane pids, empty when unknown. A
 *  descendant, not equality: the chain is pane -> watchdog -> claude -> server. With hook
 *  delivery a reader outside the session (the Codex app-server daemon's) is owned when its
 *  environment binds it to this bot's agent inbox. */
export async function checkOwnership(
  mailDir: string,
  bot: string,
  sessionPids: number[],
  optsOrParents: OwnershipOpts | Map<number, number> = {},
): Promise<OwnershipResult> {
  const opts: OwnershipOpts = optsOrParents instanceof Map ? { parents: optsOrParents } : optsOrParents
  const parents = opts.parents
  const pres = readPresence(mailDir, bot)
  const pid = typeof pres?.pid === 'number' ? pres.pid : null
  const ts = pres?.ts ? Date.parse(pres.ts) : NaN
  const ageMs = Number.isFinite(ts) ? Date.now() - ts : null

  const parentMap = parents ?? (await processParents())
  const readerAlive = pid != null && parentMap.has(pid)
  const sessionKnown = sessionPids.length > 0
  const ownedBySession = pid != null && sessionKnown && isDescendantOf(pid, new Set(sessionPids), parentMap)
  const hookInbox = opts.hookInbox ?? undefined
  let ownedByHook = false
  let hookUnknown = false
  if (hookInbox && pid != null && readerAlive && !ownedBySession) {
    const env = await (opts.readEnv ?? readProcessEnv)(pid)
    if (env == null) hookUnknown = true
    else ownedByHook = envBindsHook(env, bot, hookInbox)
  }

  const { verdict, detail } = classifyOwnership({
    ownedByHook,
    hookUnknown,
    hookInbox,
    hasPresence: pres != null,
    pid,
    readerAlive,
    sessionKnown,
    ownedBySession,
    ageMs,
  })
  return { bot, verdict, pid, ageMs, detail }
}
