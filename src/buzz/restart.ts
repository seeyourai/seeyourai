// Restarts the agents Buzz was just turned on or off for, so the channel loads (or goes) without a
// manual step. One at a time, each only once its session is between turns (a restart ends a turn
// in progress), and with a record of where each stands so the dashboard can say so.

import { lookAt } from '../screen/look.ts'


/** `connecting`: restarted, and the channel has not reported in yet. */
export type RestartPhase = 'waiting' | 'restarting' | 'connecting' | 'failed'

export interface RestartRecord {
  phase: RestartPhase
  /** Why it failed, when it did. */
  error?: string
  /** When `connecting` began. */
  since?: number
}

/** How long a restarted agent has to bring its channel up. */
export const CONNECT_MS = 90_000

/**
 * What to show for an agent, given whether it is now as it should be (`done`): a failure that has
 * since been put right goes, and a restarted agent that is there goes from `connecting` to nothing,
 * or to a failure when it does not come up in time.
 */
export function settledRecord(agent: string, done: boolean, now = Date.now()): RestartRecord | null {
  const rec = records.get(agent)
  if (!rec) return null
  if ((rec.phase === 'connecting' || rec.phase === 'failed') && done) {
    records.delete(agent)
    return null
  }
  if (rec.phase === 'connecting' && now - (rec.since ?? now) > CONNECT_MS) {
    const failed: RestartRecord = { phase: 'failed', error: 'it restarted, but the Buzz channel did not come up: look at the agent\'s log' }
    records.set(agent, failed)
    return failed
  }
  return rec
}

export interface RestartDeps {
  /** Restart the agent: the same path as `seeyourai agent restart`. */
  restart?: (agent: string) => Promise<{ ok: boolean; error?: string }>
  /** The agent's screen, null when it cannot be read. Absent: the agent is taken as idle. */
  paneOf?: (agent: string) => Promise<string | null>
  /** Called just before the restart (Buzz clears its old "channel is live" mark here, so the dashboard does not read it as the new session's). */
  beforeRestart?: (agent: string) => void
  /** Is its session still up? One that went away meanwhile is not started by this. Absent: yes. */
  running?: (agent: string) => Promise<boolean>
  /** How long to wait for a busy agent to finish its turn before giving up (default 10 minutes). */
  idleWaitMs?: number
  /** How often to look again while it is busy (default 3 s). */
  pollMs?: number
  sleep?: (ms: number) => Promise<unknown>
}

const records = new Map<string, RestartRecord>()

/** Where this agent's restart stands, or null when none is going on or failed. */
export const restartRecord = (agent: string): RestartRecord | null => records.get(agent) ?? null

/** Forget a failure once the agent is fine again, or a new attempt starts. */
export const clearRestartRecord = (agent: string): void => {
  records.delete(agent)
}

export interface RestartOutcome {
  agent: string
  ok: boolean
  error?: string
}

/**
 * Restarts these agents in turn. Never throws. An agent already being restarted is left to the
 * restart that has it (and reported as ok).
 */
export async function restartAgents(d: RestartDeps, agents: readonly string[]): Promise<RestartOutcome[]> {
  const out: RestartOutcome[] = []
  if (!d.restart) return agents.map(agent => ({ agent, ok: false, error: 'this cannot restart agents' }))
  const sleep = d.sleep ?? ((ms: number) => new Promise(r => setTimeout(r, ms)))
  // Marked at once, so the dashboard shows all of them as on their way, not only the first.
  const mine = agents.filter(a => records.get(a)?.phase !== 'waiting' && records.get(a)?.phase !== 'restarting')
  for (const a of mine) records.set(a, { phase: 'waiting' })
  for (const agent of agents) {
    if (!mine.includes(agent)) {
      out.push({ agent, ok: true })
      continue
    }
    const fail = (error: string) => {
      records.set(agent, { phase: 'failed', error })
      out.push({ agent, ok: false, error })
    }
    try {
      if (d.running && !(await d.running(agent).catch(() => false))) {
        records.delete(agent)
        out.push({ agent, ok: true })
        continue
      }
      const give = Date.now() + (d.idleWaitMs ?? 10 * 60_000)
      while (d.paneOf && lookAt(await d.paneOf(agent).catch(() => null)).free !== 'free') {
        if (Date.now() >= give) break
        await sleep(d.pollMs ?? 3_000)
      }
      if (d.paneOf && lookAt(await d.paneOf(agent).catch(() => null)).free !== 'free') {
        fail('it is busy; restart it when it is between turns')
        continue
      }
      records.set(agent, { phase: 'restarting' })
      d.beforeRestart?.(agent)
      const r = await d.restart(agent)
      if (r.ok) {
        records.set(agent, { phase: 'connecting', since: Date.now() })
        out.push({ agent, ok: true })
      } else fail(r.error ?? 'the restart failed')
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e))
    }
  }
  return out
}
