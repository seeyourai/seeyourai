// The daemon's skill-use counting (lib/bot/skill-usage.ts), every 10 minutes. Cheap when nothing changed: a
// folder listing and a stat per transcript, since each file's offset says what was read. A pass reads at most
// 8 MB per agent, streaming, so the daemon's memory stays small. Claude Code agents only; other tools' logs
// are not read yet. One agent's trouble never stops the others.

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { botEnvPath, botRefs, botsDirOf } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { countSkillUsage } from '../lib/bot/skill-usage.ts'

export interface SkillUsageDeps {
  home: string
  botsDir?: string
  now?: () => number
  projectsDir?: string
  maxBytes?: number
  /** Claude Code's home folder for its settings (default the real one). */
  userHome?: string
}

/** Claude Code's `cleanupPeriodDays` from the user settings; 30 when unset. */
async function cleanupDays(userHome: string): Promise<number> {
  try {
    const v = (JSON.parse(await readFile(join(userHome, '.claude', 'settings.json'), 'utf8')) as { cleanupPeriodDays?: unknown }).cleanupPeriodDays
    return typeof v === 'number' && v > 0 ? v : 30
  } catch { return 30 }
}

/** One pass over every Claude Code agent. Returns how many skill uses were counted. */
export async function skillUsageCheck(d: SkillUsageDeps): Promise<number> {
  const botsDir = d.botsDir ?? botsDirOf(d.home)
  let total = 0
  const days = await cleanupDays(d.userHome ?? homedir())
  for (const ref of await botRefs({ botsDir, seeyouraiHome: d.home, includeDeclared: true })) {
    try {
      const kind = harnessOf(parseEnvFile(await readFile(botEnvPath(botsDirOf(d.home), ref.name), 'utf8').catch(() => ''))).harness.kind
      if (kind !== 'claude-code' && kind !== 'claude-agent-sdk') continue
      total += (await countSkillUsage({ home: d.home, bot: ref.name, botDir: ref.dir, projectsDir: d.projectsDir, now: d.now, maxBytes: d.maxBytes, cleanupDays: days })).uses
    } catch { /* this agent is skipped; the next pass tries again */ }
  }
  return total
}
