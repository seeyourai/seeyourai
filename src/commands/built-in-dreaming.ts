// Reads what the built-in nightly dreaming run needs (lib/bot/built-in-dreaming.ts): the agent's
// memory/ folder, its schedule files, and the computer's default. The tick and the Schedules page both ask here.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadGlobalConfig } from '../lib/channels/operator.ts'
import { readInstallDefaults } from '../lib/bot/install-defaults.ts'
import { dreamingSlots, dreamingState, ownDreamingSchedule, type DreamingState } from '../lib/bot/built-in-dreaming.ts'

export interface DreamingPlan extends DreamingState {
  /** `M H * * *`, in the 03:00-04:59 window. */
  cron: string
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
    computerDefault: readInstallDefaults(loadGlobalConfig(i.seeyouraiHome)).dreaming,
    hasMemory,
    ownSchedule: ownDreamingSchedule(files),
  })
  const slot = dreamingSlots([...i.roster, i.bot]).get(i.bot)!
  return { ...state, cron: slot.cron }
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
