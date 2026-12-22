// Reads what the built-in nightly dreaming run needs (schedules/dreaming.ts): the agent's
// memory/ folder, its schedule files, and the computer's default. The tick and the Schedules page both ask here.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDefaults } from '../agent-settings/defaults.ts'
import { parseFrontmatterKey } from './file.ts'
import { memoryInboxDir } from '../brain-care/inbox.ts'
import { newCheckId, upsertCheck } from './check.ts'
import { DREAMING_NAME, dreamingNeeded, dreamingSlots, dreamingState, ownDreamingSchedule, type DreamingState } from './dreaming.ts'

export interface DreamingPlan extends DreamingState {
  /** `M H * * *`, in the 03:00-04:59 window. */
  cron: string
  /** The cron of the agent's own dreaming schedule, when it has one that says so. */
  ownCron?: string
}

export function dreamingPlan(i: {
  seeyouraiHome: string
  bot: string
  botDir: string
  /** The agent's declaration (its .env). */
  raw: Readonly<Record<string, string | undefined>>
  botCmd: string
  /** Every declared agent, so no two share a minute. */
  roster: readonly string[]
}): DreamingPlan {
  const memory = join(i.botDir, 'memory')
  const hasMemory = existsSync(memory) && statSync(memory).isDirectory()
  const dir = join(i.botDir, 'schedules')
  const files: { name: string; text: string }[] = []
  try {
    for (const f of readdirSync(dir)) if (f.endsWith('.md')) files.push({ name: f.slice(0, -3), text: readFileSync(join(dir, f), 'utf8') })
  } catch {
    // no schedules folder: none of its own
  }
  const state = dreamingState({
    raw: i.raw,
    botCmd: i.botCmd,
    computerDefault: readDefaults(i.seeyouraiHome).dreaming,
    hasMemory,
    ownSchedule: ownDreamingSchedule(files),
  })
  const slot = dreamingSlots([...i.roster, i.bot]).get(i.bot)!
  const plan: DreamingPlan = { ...state, cron: slot.cron }
  // An agent with its own dreaming schedule keeps its own minute for the nightly read of the day.
  const own = files.find(f => f.name === state.ownSchedule)
  const ownCron = own ? parseFrontmatterKey(own.text, 'cron')?.trim() : undefined
  if (ownCron) plan.ownCron = ownCron
  return plan
}

const sincePath = (home: string, bot: string) => join(home, 'scheduler', bot, 'dreaming-since')

/** The first minute the built-in run was on for this agent: slots before it are not "missed". Written once. */
export function noteDreamingSince(home: string, bot: string, now: number): void {
  const p = sincePath(home, bot)
  if (existsSync(p)) return
  mkdirSync(join(p, '..'), { recursive: true, mode: 0o700 })
  writeFileSync(p, String(now), { mode: 0o600 })
}

/** When the built-in run first came on for this agent, or null when it never has. */
export function dreamingSince(home: string, bot: string): number | null {
  try {
    const n = Number(readFileSync(sincePath(home, bot), 'utf8'))
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

const lastPassPath = (home: string, bot: string) => join(home, 'scheduler', bot, 'dreaming-last')

/** Note that a pass was handed over at this time. Never throws: a record that cannot be written must not stop a pass. */
export function noteDreamingPass(home: string, bot: string, at: number): void {
  try {
    const p = lastPassPath(home, bot)
    mkdirSync(join(p, '..'), { recursive: true, mode: 0o700 })
    writeFileSync(p, String(at), { mode: 0o600 })
  } catch {
    // the next night runs, which is the safe side
  }
}

/** When the last pass was handed over, or null when there is no record. */
export function lastDreamingPass(home: string, bot: string): number | null {
  try {
    const n = Number(readFileSync(lastPassPath(home, bot), 'utf8'))
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

/** A pass that was handed over but dropped before the agent got it: it is not the last pass, or the next night could skip, and the Schedules tab says why. Never throws. */
export function dreamingPassDropped(home: string, bot: string, why: string, now: number): void {
  try {
    rmSync(lastPassPath(home, bot), { force: true })
    const reason = `not delivered: ${why}`
    upsertCheck(home, bot, { id: newCheckId(now), schedule: DREAMING_NAME, due: now, startedAt: now, finishedAt: now, state: 'error', error: reason, reason }, now)
  } catch {
    // only a record: the drop itself is logged and told
  }
}

/** The commits that touch memory/ (commit time in ms, subject), or null when there is no git or it fails. */
export function memoryCommits(botDir: string): { at: number; subject: string }[] | null {
  const r = spawnSync('git', ['log', '-n', '200', '--format=%ct%x09%s', '--', 'memory'], { cwd: botDir, encoding: 'utf8', timeout: 10_000 })
  if (r.error) return null
  if (r.status !== 0) return /does not have any commits yet/.test(r.stderr) ? [] : null
  return r.stdout.split('\n').filter(Boolean).map(line => {
    const tab = line.indexOf('\t')
    return { at: Number(line.slice(0, tab)) * 1000, subject: line.slice(tab + 1) }
  })
}

/** The newest file in the auto-memory inbox (ms), or null when it is empty or missing. */
export function inboxNewest(home: string, bot: string): number | null {
  let newest: number | null = null
  try {
    for (const f of readdirSync(memoryInboxDir(home, bot))) {
      if (f.startsWith('.')) continue
      const m = statSync(join(memoryInboxDir(home, bot), f)).mtimeMs
      if (newest === null || m > newest) newest = m
    }
  } catch {
    return null
  }
  return newest
}

/** The built-in `when:` check for tonight: no model, no shell command, so nothing to approve. */
export function dreamingCheck(i: { home: string; bot: string; botDir: string; now: Date }) {
  return dreamingNeeded({
    now: i.now,
    lastPass: lastDreamingPass(i.home, i.bot),
    commits: memoryCommits(i.botDir),
    inboxNewest: inboxNewest(i.home, i.bot),
  })
}
