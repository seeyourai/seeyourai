// Claude Code's own auto memory, kept out of the brain. Claude Code writes notes of its own
// ("auto memory") to a folder; by default that folder is shared by every agent in a git repo.
// Here each Claude Code agent gets a private one in its data folder, outside the brain and so
// outside git:
//
//   <seeyourai home>/data/<agent>/claude-memory-inbox/
//
// seeyourai names it in the settings file it passes with `--settings` (autoMemoryDirectory) and
// turns Claude Code's background memory consolidation off (autoDreamEnabled), so nothing rewrites
// or deletes those notes. The brain's own memory/ is not touched. The folder is made at every
// launch, so an agent that already exists gets it at its next restart.
//
// An agent whose BOT_CMD already has its own --settings (a lockdown, or one written by hand)
// keeps that file: a second --settings could replace it.

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentDataDir } from './data-dir.ts'
import { billingSettingsFile, billsKey } from './billing.ts'
import type { EnvRecord } from './env-file.ts'
import { words } from './provider.ts'
import { isRestrictedBot } from './restricted.ts'
import { loadGlobalConfig } from '../channels/operator.ts'
import { creditSettings } from './attribution.ts'

/** `<home>/data/<agent>/claude-memory-inbox`: an absolute path, as Claude Code requires. */
export const memoryInboxDir = (seeyouraiHome: string, bot: string): string => join(agentDataDir(seeyouraiHome, bot), 'claude-memory-inbox')

/** The settings file an agent on its plan launches with (an agent billed to a key has the billing file, which carries the same keys). */
export const agentSettingsFile = (seeyouraiHome: string, bot: string): string => join(agentDataDir(seeyouraiHome, bot), 'claude-settings.json')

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

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const hasSettingsFlag = (cmd: string): boolean => (words(cmd) ?? []).some(w => w.replace(/['"\\]/g, '') === '--settings' || w.replace(/['"\\]/g, '').startsWith('--settings='))

/** Does this launch get the inbox settings: no own --settings, not locked down. */
export const usesMemoryInbox = (raw: EnvRecord, botCmd: string): boolean => !hasSettingsFlag(botCmd) && !isRestrictedBot(raw, botCmd)

/** The launch command with our settings file added, for an agent on its plan. One billed to a key already carries its own (billing.ts). */
export function memoryInboxLaunchCmd(botCmd: string, raw: EnvRecord, seeyouraiHome: string, bot: string): string {
  if (billsKey(raw) || !usesMemoryInbox(raw, botCmd)) return botCmd
  return `${botCmd} --settings ${shq(agentSettingsFile(seeyouraiHome, bot))}`
}

/** Before each launch: make the inbox folder and, for an agent on its plan, write its settings file. Never throws: a launch must not fail for this. */
export function syncMemoryInbox(raw: EnvRecord, launchCmd: string, seeyouraiHome: string, bot: string): void {
  // The launch command may already carry our own flag: take it out before asking whether the agent has one of its own.
  const botCmd = launchCmd.split(` --settings ${shq(agentSettingsFile(seeyouraiHome, bot))}`).join('').split(` --settings ${shq(billingSettingsFile(seeyouraiHome, bot))}`).join('')
  if (!usesMemoryInbox(raw, botCmd)) return
  try {
    const dir = memoryInboxDir(seeyouraiHome, bot)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
    if (billsKey(raw)) return
    const f = agentSettingsFile(seeyouraiHome, bot)
    const text = JSON.stringify({
      $comment: 'Written by seeyourai at each launch: Claude Code auto memory goes to a private inbox folder outside the brain.',
      ...memoryInboxSettings(seeyouraiHome, bot),
    }, null, 2) + '\n'
    if (!(existsSync(f) && readFileSync(f, 'utf8') === text)) writeFileSync(f, text, { mode: 0o600 })
    chmodSync(f, 0o600)
  } catch { /* read-only home: the agent still launches */ }
}
