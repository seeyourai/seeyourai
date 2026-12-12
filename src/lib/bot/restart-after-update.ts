// Restart each running agent onto the new code once it is idle, after `seeyourai update`.
//
// 1. The update asks every running agent (a mail from `seeyourai`) to finish or pause, write down
//    where it is, and say it is ready. A record of the ask is kept in the agent's state folder.
// 2. Each minute the tick looks at agents with a record: when the pane is idle AND the agent said it
//    is ready (`seeyourai internal ready-to-restart`) or 2 hours passed since the ask, it is restarted.
//    A busy agent is never restarted; after 6 hours the ask is dropped and logged.
// An agent cannot restart itself (the restart refuses inside its own tmux), hence the ready mark.
//
// The owner setting RESTART_AGENTS_AFTER_UPDATE (install-wide config, default on) turns it off.
// Pure of the clock, tmux and the restarter: all are passed in.

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { paneFree, paneShowsBackground } from './pane-free.ts'

export const RESTART_PENDING_FILE = 'restart-pending.json'
export const RESTART_SETTING_KEY = 'RESTART_AGENTS_AFTER_UPDATE'
// Long on purpose: an idle prompt does not mean no work is in flight (background helpers, waits). The agent's
// own ready mark is the normal path; this is the fallback for an agent that never answers.
export const RESTART_GRACE_MS = 2 * 3600_000
export const RESTART_GIVE_UP_MS = 6 * 3600_000

export interface RestartPending {
  version: string
  askedAt: number
  /** When the agent said it is ready. */
  readyAt?: number
}

/** The install-wide setting: on unless it says off. */
export function restartAfterUpdateOn(config: Readonly<Record<string, string | undefined>>): boolean {
  return !/^(0|false|no|off)$/i.test((config[RESTART_SETTING_KEY] ?? '').trim())
}

/** For the agent. */
export function restartAskText(version: string): string {
  return `This computer was updated to seeyourai ${version}. When you reach a good stopping point and nothing of yours is still running in the background, write down where you are (a board note or a handoff note), then run \`seeyourai internal ready-to-restart\`. You will be restarted onto the new code once you are idle. If you never mark yourself ready, you are restarted when idle 2 hours from now.`
}

const pathOf = (stateDir: string) => join(stateDir, RESTART_PENDING_FILE)

export async function readPending(stateDir: string): Promise<RestartPending | null> {
  try {
    const j = JSON.parse(await readFile(pathOf(stateDir), 'utf8')) as Partial<RestartPending>
    if (typeof j.version !== 'string' || typeof j.askedAt !== 'number') return null
    return { version: j.version, askedAt: j.askedAt, ...(typeof j.readyAt === 'number' ? { readyAt: j.readyAt } : {}) }
  } catch {
    return null
  }
}

async function writePending(stateDir: string, p: RestartPending): Promise<void> {
  await mkdir(stateDir, { recursive: true })
  await writeFile(pathOf(stateDir), JSON.stringify(p) + '\n')
}

/** Record the ask and mail the agent. Returns true when the agent was asked. */
export async function askToRestart(stateDir: string, version: string, now: number, send: (text: string) => Promise<boolean>): Promise<boolean> {
  await writePending(stateDir, { version, askedAt: now })
  return send(restartAskText(version)).catch(() => false)
}

/** The agent's own "ready" mark. False when nothing is pending. */
export async function markReady(stateDir: string, now: number): Promise<boolean> {
  const p = await readPending(stateDir)
  if (!p) return false
  await writePending(stateDir, { ...p, readyAt: p.readyAt ?? now })
  return true
}

export type RestartDecision = 'none' | 'wait-not-ready' | 'busy' | 'restart' | 'give-up'

/** Pure: what to do with a pending ask right now. */
export function decideRestart(p: RestartPending | null, pane: string | null, now: number): RestartDecision {
  if (!p) return 'none'
  const age = now - p.askedAt
  const idle = paneFree(pane) === 'free' && !paneShowsBackground(pane)
  if (!idle) return age >= RESTART_GIVE_UP_MS ? 'give-up' : 'busy'
  if (p.readyAt === undefined && age < RESTART_GRACE_MS) return 'wait-not-ready'
  return 'restart'
}

export interface RestartStepDeps {
  stateDir: string
  now: () => number
  /** The pane text, or null when it cannot be seen. Only called when a record exists. */
  pane: () => Promise<string | null>
  restart: () => Promise<void>
  log: (m: string) => Promise<void> | void
}

/** One tick's step for one agent. Returns what was decided. */
export async function restartPendingStep(d: RestartStepDeps): Promise<RestartDecision> {
  const p = await readPending(d.stateDir)
  if (!p) return 'none'
  const now = d.now()
  const decision = decideRestart(p, await d.pane(), now)
  if (decision === 'give-up') {
    await rm(pathOf(d.stateDir), { force: true })
    await d.log(`restart onto ${p.version} given up: still busy after ${Math.round(RESTART_GIVE_UP_MS / 3600_000)} hours`)
  } else if (decision === 'restart') {
    // Remove first: a failing restart must not loop every minute.
    await rm(pathOf(d.stateDir), { force: true })
    await d.log(`restarting onto ${p.version} (idle${p.readyAt !== undefined ? ', ready' : ', 2 hours passed'})`)
    try {
      await d.restart()
    } catch (e) {
      await d.log(`restart onto ${p.version} FAILED: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return decision
}
