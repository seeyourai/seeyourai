// Restart each running agent onto the new code once it is idle, after `seeyourai update`.
//
// 1. The update asks every running agent (a mail from `seeyourai`) to finish or pause, write down
//    where it is, and say it is ready. A record of the ask is kept in the agent's state folder.
// 2. Each minute the tick looks at agents with a record: when the pane is idle AND the agent said it
//    is ready (`seeyourai internal ready-to-restart`) or 2 hours passed since the ask, it is restarted.
//    A busy agent is never restarted; after 6 hours the ask is dropped and logged.
// An agent launched with no shell tool cannot run that command: it is not asked to, and is restarted at its
// first quiet moment: nothing running, no mail waiting, and nobody wrote to it for 10 minutes (an agent is idle
// between any two messages of a chat). After the same 2 hours, idle is enough.
// An agent cannot restart itself (the restart refuses inside its own tmux), hence the ready mark.
//
// The owner setting RESTART_AGENTS_AFTER_UPDATE (install-wide config, default on) turns it off.
// Pure of the clock, tmux and the restarter: all are passed in.

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isRestrictedBot } from './restricted.ts'
import { turnOpenNow } from '../claude/turn.ts'
import { paneShowsBackground, paneTypable, whyNotTypable } from './pane-free.ts'
import { hasChannel } from './channel-flags.ts'
import { firstHold, holdOver } from './type-held.ts'

export const RESTART_PENDING_FILE = 'restart-pending.json'
/** Present while a restart is held at a screen with no input box, so that is logged once. */
const RESTART_HELD_FILE = 'restart-held'
export const RESTART_SETTING_KEY = 'RESTART_AGENTS_AFTER_UPDATE'
// Long on purpose: an idle prompt does not mean no work is in flight (background helpers, waits). The agent's
// own ready mark is the normal path; this is the fallback for an agent that never answers.
export const RESTART_GRACE_MS = 2 * 3600_000
export const RESTART_GIVE_UP_MS = 6 * 3600_000
/** How long nobody must have written to an agent with no shell before it is restarted: not in the middle of a chat. */
export const RESTART_QUIET_MS = 10 * 60_000

export interface RestartPending {
  version: string
  askedAt: number
  /** When the agent said it is ready. */
  readyAt?: number
  /** The agent was launched without a shell tool, so it cannot run the ready command: it is restarted at its first quiet moment. */
  noShell?: boolean
}

/** The install-wide setting: on unless it says off. */
export function restartAfterUpdateOn(config: Readonly<Record<string, string | undefined>>): boolean {
  return !/^(0|false|no|off)$/i.test((config[RESTART_SETTING_KEY] ?? '').trim())
}

const shellListed = (list: string) => list.split(',').some(t => t.trim() === 'Bash')

/** BOT_CMD's words, quotes dropped, without leading NAME=value env assignments (`FOO=1 claude ...`). */
function claudeWords(botCmd: string): string[] {
  const t = botCmd.split(/\s+/).map(x => x.replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean)
  let i = 0
  while (i < t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[i]!)) i++
  return t.slice(i)
}

/** Every value given for a flag (`--flag X`, the alternate spelling, or `--flag=X`), in order. */
function flagValues(t: string[], flag: string, alt = flag): string[] {
  const out: string[] = []
  for (let i = 0; i < t.length; i++) {
    if (t[i] === flag || t[i] === alt) out.push(t[i + 1] ?? '')
    else if (t[i]!.startsWith(`${flag}=`)) out.push(t[i]!.slice(flag.length + 1))
  }
  return out
}

const FILE_WRITERS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']

/**
 * True only when the launch command certainly leaves the agent no shell AND no file-writing tool (Write, Edit,
 * MultiEdit, NotebookEdit), for example `--tools Read`: it can neither run the ready command nor write a note,
 * so the update notice is useless to it. Decided on the built-in tools only: an MCP tool that could write is
 * unknowable from here. Anything not certain, including a command we cannot read, is false.
 */
export function launchCanNeitherRunNorWrite(botCmd: string, declared: Readonly<Record<string, string | undefined>> = {}): boolean {
  if (!launchHasNoShell(botCmd, declared)) return false
  const t = claudeWords(botCmd)
  const last = flagValues(t, '--tools').at(-1)
  const names = (v: string) => v.split(',').map(x => x.trim())
  if (last !== undefined && last !== 'default' && !last.startsWith('-')) {
    // A list with spaces (`--tools Read Write`, `--tools "Read, Write"`) was split into words: the rest of it is not in
    // `last`, so only one plain word followed by another flag (or the end) is certain.
    const at = t.findLastIndex(x => x === '--tools' || x.startsWith('--tools='))
    const after = t[at + (t[at] === '--tools' ? 2 : 1)]
    if (!/^[A-Za-z,]*$/.test(last) || (after !== undefined && !after.startsWith('-'))) return false
    return !names(last).some(n => FILE_WRITERS.includes(n))
  }
  // No --tools list: every writer must be disallowed by name.
  const off = flagValues(t, '--disallowedTools', '--disallowed-tools').flatMap(names)
  return FILE_WRITERS.every(w => off.includes(w))
}

/**
 * True only when the launch command certainly leaves the agent no shell: `--tools` names a list without Bash
 * (or an empty one), or `--disallowedTools` names Bash outright, or the agent is locked down (`--restricted`,
 * or a provisioning profile in `declared`) and no `--tools` list gives it Bash: a locked-down agent has no shell.
 * Anything else, including a command we cannot read, is false and keeps the ask.
 */
export function launchHasNoShell(botCmd: string, declared: Readonly<Record<string, string | undefined>> = {}): boolean {
  const lockedDown = isRestrictedBot(declared, botCmd)
  const t = claudeWords(botCmd)
  if (!lockedDown && t[0] !== 'claude' && !/\/claude$/.test(t[0] ?? '')) return false
  const values = (flag: string, alt = flag) => flagValues(t, flag, alt)
  const tools = values('--tools')
  const last = tools.at(-1)
  if (last !== undefined && last !== 'default' && !last.startsWith('-') && !shellListed(last)) return true
  if (values('--disallowedTools', '--disallowed-tools').some(v => shellListed(v))) return true
  // Locked down and no --tools list that names Bash (a list without it returned above): no shell.
  return lockedDown && !(last !== undefined && shellListed(last))
}

/**
 * True when the agent cannot answer the ask: it has no shell (launchHasNoShell), or it is a Claude Code launch
 * that does not load the `mail` channel, so the ask mail is never read and it could never mark itself ready.
 * Such an agent is restarted at its first quiet moment (recorded as `noShell`, which the tick already reads).
 */
export function launchCannotMarkReady(botCmd: string, declared: Readonly<Record<string, string | undefined>> = {}): boolean {
  if (launchHasNoShell(botCmd, declared)) return true
  const w = claudeWords(botCmd)
  const isClaude = w[0] === 'claude' || /\/claude$/.test(w[0] ?? '')
  return isClaude && !hasChannel(botCmd, 'server:mail')
}

/** For an agent with no shell: no command to run; it is restarted when idle. */
export function restartAskTextNoShell(version: string): string {
  return `This computer was updated to seeyourai ${version}. You will be restarted onto the new code once nothing of yours is running, no mail waits for you and nobody has written to you for 10 minutes. Before then, write down where you are (a board note or a handoff note) if you can. There is nothing to run or send back.`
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
    return { version: j.version, askedAt: j.askedAt, ...(typeof j.readyAt === 'number' ? { readyAt: j.readyAt } : {}), ...(j.noShell === true ? { noShell: true } : {}) }
  } catch {
    return null
  }
}

async function writePending(stateDir: string, p: RestartPending): Promise<void> {
  await mkdir(stateDir, { recursive: true })
  await writeFile(pathOf(stateDir), JSON.stringify(p) + '\n')
}

/** Record the ask and mail the agent (unless `noMail`). Returns true when the agent was asked. */
export async function askToRestart(stateDir: string, version: string, now: number, send: (text: string) => Promise<boolean>, opts: { noShell?: boolean, noMail?: boolean } = {}): Promise<boolean> {
  // An ask already pending keeps its earlier clock (releases less than 2 hours apart must not push the fallback
  // out forever) and its ready mark; only the version moves on.
  const before = await readPending(stateDir)
  await writePending(stateDir, {
    version, askedAt: before ? Math.min(before.askedAt, now) : now,
    ...(before?.readyAt !== undefined ? { readyAt: before.readyAt } : {}),
    ...(opts.noShell ? { noShell: true } : {}),
  })
  // An agent that can neither run a command nor write a note gets no mail (it would cost it a turn): not asked.
  if (opts.noMail) return false
  return send(opts.noShell ? restartAskTextNoShell(version) : restartAskText(version)).catch(() => false)
}

/** The agent's own "ready" mark. False when nothing is pending. */
export async function markReady(stateDir: string, now: number): Promise<boolean> {
  const p = await readPending(stateDir)
  if (!p) return false
  await writePending(stateDir, { ...p, readyAt: p.readyAt ?? now })
  return true
}

export type RestartDecision = 'none' | 'wait-not-ready' | 'in-use' | 'busy' | 'blocked' | 'restart' | 'give-up'

/**
 * Pure: what to do with a pending ask right now. `pane` is captured with escapes. Idle means
 * Claude Code's empty input box is on screen (paneTypable): a question, also one in words
 * nobody here knows, or someone's unsent draft holds the restart, which would lose either.
 */
export function decideRestart(p: RestartPending | null, pane: string | null, now: number, inUse = false, claudeCode = true, turnOpen?: boolean): RestartDecision {
  if (!p) return 'none'
  const age = now - p.askedAt
  const t = paneTypable(pane, { claudeCode, turnOpen })
  const idle = t === 'free' && !paneShowsBackground(pane)
  if (!idle) return age >= RESTART_GIVE_UP_MS ? 'give-up' : t === 'blocked' ? 'blocked' : 'busy'
  if (p.noShell) return inUse && age < RESTART_GRACE_MS ? 'in-use' : 'restart'
  if (p.readyAt === undefined && age < RESTART_GRACE_MS) return 'wait-not-ready'
  return 'restart'
}

export interface RestartStepDeps {
  stateDir: string
  now: () => number
  /** The pane text, captured with escapes, or null when it cannot be seen. Only called when a record exists. */
  pane: () => Promise<string | null>
  /** True when mail waits for the agent, or someone wrote to it since this time (ms). Only asked for an agent with no shell; absent or failing = in use. */
  inUseSince?: (sinceMs: number) => Promise<boolean> | boolean
  restart: () => Promise<void>
  log: (m: string) => Promise<void> | void
  /** False: another agent tool (BOT_HARNESS) runs in the pane, which draws no input box. Absent = Claude Code. */
  claudeCode?: boolean
  /** The agent's provider state dir, where the turn hooks note an open turn (turn.ts). Absent = the screen decides alone. */
  turnDir?: string
}

/** One tick's step for one agent. Returns what was decided. */
export async function restartPendingStep(d: RestartStepDeps): Promise<RestartDecision> {
  const p = await readPending(d.stateDir)
  if (!p) return 'none'
  const now = d.now()
  let inUse = false
  if (p.noShell) { try { inUse = d.inUseSince ? await d.inUseSince(now - RESTART_QUIET_MS) : true } catch { inUse = true } }
  const decision = decideRestart(p, await d.pane(), now, inUse, d.claudeCode ?? true, d.turnDir ? turnOpenNow(d.turnDir) : undefined)
  const held = join(d.stateDir, RESTART_HELD_FILE)
  if (decision === 'blocked') {
    if (firstHold(held, 'blocked')) await d.log(`restart onto ${p.version} held: ${whyNotTypable('blocked')}`)
  } else holdOver(held)
  if (decision === 'give-up') {
    await rm(pathOf(d.stateDir), { force: true })
    await d.log(`restart onto ${p.version} given up: still busy, or not at its input box, after ${Math.round(RESTART_GIVE_UP_MS / 3600_000)} hours`)
  } else if (decision === 'restart') {
    // Remove first: a failing restart must not loop every minute.
    await rm(pathOf(d.stateDir), { force: true })
    await d.log(`restarting onto ${p.version} (idle${p.noShell ? ', no shell' : p.readyAt !== undefined ? ', ready' : ', 2 hours passed'})`)
    try {
      await d.restart()
    } catch (e) {
      await d.log(`restart onto ${p.version} FAILED: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return decision
}
