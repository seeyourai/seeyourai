// Channel servers of this agent left by an earlier launch, that would lose its messages.
//
// Codex does not start its MCP servers itself: its TUI talks to a shared app-server daemon
// (reparented to launchd, long-lived), and the daemon starts them. A server it started for an
// earlier session can outlive that session, and the orphan reaper (channels/follow.ts) cannot see
// it, because its parent, the daemon, is still alive. One bound to this agent's inbox as it is
// provisioned now is harmless: it hands each message to that inbox before claiming it, and the
// current session's hooks deliver it. One bound to anything else (another inbox after a folder
// move, or channel notifications from a launch on another tool) claims mail into seen/ and hands
// it to no one. Those are stopped before a launch, so the mailbox belongs to the current one.

import type { ProcRow } from '../lib/core/proc.ts'
import { descendantPids, envHas, readProcessEnv, readProcTable } from '../lib/core/proc.ts'
import { envBindsHook } from '../lib/core/hook-inbox.ts'

/** A seeyourai mail or web channel server, compiled or from a checkout. Pure. */
export function isChannelServerCommand(command: string): boolean {
  return /\binternal channel (?:mail|web)(?:\s|$)|\/channels\/(?:mail|web)\/server\.ts(?:\s|$)/.test(command)
}

export interface AgentBinding {
  bot: string
  seeyouraiHome: string
  botMailDir: string
  /** The agent inbox this launch's servers hand messages to. */
  hookInbox: string
}

/**
 * Is a channel server with this environment one of THIS agent's, bound to something other than
 * its inbox now? Only an environment that names the agent (BOT_NAME) on this seeyourai (its home
 * or its mail folder) counts: an unreadable one, or another agent's, is never touched. Pure.
 */
export function isStaleServerEnv(envText: string | null, b: AgentBinding): boolean {
  if (!envText) return false
  if (!envHas(envText, 'BOT_NAME', b.bot)) return false
  if (!envHas(envText, 'SEEYOURAI_HOME', b.seeyouraiHome) && !envHas(envText, 'BOT_MAIL_DIR', b.botMailDir)) return false
  return !envBindsHook(envText, b.bot, b.hookInbox)
}

export interface StaleDeps {
  rows?: () => Promise<ProcRow[]>
  readEnv?: (pid: number) => Promise<string | null>
  kill?: (pid: number) => void
  /** This process: what it started is never stale. */
  selfPid?: number
}

/** Stop this agent's stale channel servers; returns the pids stopped. Never throws. */
export async function stopStaleChannelServers(b: AgentBinding, say: (line: string) => Promise<void> | void, d: StaleDeps = {}): Promise<number[]> {
  const stopped: number[] = []
  try {
    const rows = await (d.rows ?? readProcTable)()
    const self = d.selfPid ?? process.pid
    const mine = descendantPids(self, rows)
    for (const row of rows) {
      if (row.pid === self || mine.has(row.pid) || row.stat.startsWith('Z') || !isChannelServerCommand(row.command)) continue
      if (!isStaleServerEnv(await (d.readEnv ?? readProcessEnv)(row.pid), b)) continue
      try {
        ;(d.kill ?? (pid => process.kill(pid, 'SIGTERM')))(row.pid)
        stopped.push(row.pid)
        await say(`channels: stopped pid ${row.pid} (${row.command.slice(0, 80)}), a channel server of ${b.bot} from an earlier launch that does not hand messages to ${b.hookInbox}, so it would claim them for no one`)
      } catch {
        /* gone already, or not ours */
      }
    }
  } catch {
    /* best effort: the tick's ownership check still reports it */
  }
  return stopped
}
