// Which NOTE_PICKER mode an agent's RUNNING session uses. The web channel reads the setting when it starts, so a change
// waits for the agent's next restart; the dashboard compares this with the saved setting to say so, also after a reload.
// Read-only: it looks at the environment its web channel server was started with, and returns a mode, never the text.

import { isChannelServerCommand } from '../channels/stale-channel-servers.ts'
import { envHas, readProcessEnv, readProcTable, type ProcRow } from '../system/proc.ts'
import type { PickerMode } from './note-picker.ts'

export interface RunningDeps { rows?: () => Promise<ProcRow[]>; readEnv?: (pid: number) => Promise<string | null> }

/** The mode of this agent's running session, or null: not running, not readable, or more than one that disagree. Never throws. */
export async function runningPickerMode(agent: string, seeyouraiHome: string, d: RunningDeps = {}): Promise<PickerMode | null> {
  const modes = new Set<PickerMode>()
  try {
    for (const row of await (d.rows ?? readProcTable)()) {
      if (row.stat.startsWith('Z') || !isChannelServerCommand(row.command) || /channel mail|\/mail\/server/.test(row.command)) continue
      const env = await (d.readEnv ?? readProcessEnv)(row.pid)
      if (!env || !envHas(env, 'BOT_NAME', agent) || !envHas(env, 'SEEYOURAI_HOME', seeyouraiHome)) continue
      if (/(?:^|[\s\0])SEEYOURAI_INSTANCE=/.test(env)) continue // a clone: it ends on its own
      modes.add(envHas(env, 'NOTE_PICKER', 'show') ? 'show' : envHas(env, 'NOTE_PICKER', 'log') ? 'log' : 'off')
    }
  } catch { return null }
  return modes.size === 1 ? [...modes][0]! : null
}
