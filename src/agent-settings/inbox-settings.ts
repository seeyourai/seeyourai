// The keys every Claude Code agent's own settings file carries: its private auto-memory inbox (brain-care/inbox.ts) and the
// owner's install choices. Both settings files hold them: the plan's (brain-care/inbox.ts) and the API key's (billing.ts).

import { join } from 'node:path'
import { agentDataDir } from '../lib/core/data-dir.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { creditSettings } from '../lib/bot/attribution.ts'

/** `<home>/data/<agent>/claude-memory-inbox`: an absolute path, as Claude Code requires. */
export const memoryInboxDir = (seeyouraiHome: string, bot: string): string => join(agentDataDir(seeyouraiHome, bot), 'claude-memory-inbox')

/** The install setting (DEFAULT_STOP_ACCOUNT_SYNC=on, in the install config) that stops the claude.ai skills and plugins syncing into every agent. Off unless the owner turns it on. */
export const STOP_ACCOUNT_SYNC_KEY = 'DEFAULT_STOP_ACCOUNT_SYNC'
export const stopsAccountSync = (seeyouraiHome: string): boolean => (loadGlobalConfig(seeyouraiHome)[STOP_ACCOUNT_SYNC_KEY] ?? '').trim().toLowerCase() === 'on'

/**
 * The settings keys that point Claude Code's auto memory at the inbox. With the install setting on they also turn
 * off the claude.ai skills and plugins sync. Only ever in the per-agent file: in the user's own settings a `false`
 * would also remove plugins already synced.
 */
export function memoryInboxSettings(seeyouraiHome: string, bot: string): Record<string, unknown> {
  return {
    autoMemoryDirectory: memoryInboxDir(seeyouraiHome, bot),
    autoDreamEnabled: false,
    ...(stopsAccountSync(seeyouraiHome) ? { syncClaudeAiSkills: false, syncClaudeAiPlugins: false } : {}),
    // The owner's choice not to credit the AI in commits (lib/bot/attribution.ts).
    ...creditSettings(seeyouraiHome),
  }
}

