// authKind (ai-setup/auth-kind.ts) over the real files. Reads settings files as text and hands
// them to the pure function; no value is kept or returned.

import { planLeft } from '../plan/index.ts'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { settingsFlag } from '../agent-settings/launch.ts'
import { authKind, type AuthInfo } from './auth-kind.ts'

const readOrNull = (file: string): Promise<string | null> => readFile(file, 'utf8').then(t => t, () => null)

export async function readAuth(o: {
  botDir: string
  botCmd?: string | null
  env?: Record<string, string | undefined>
  /** Claude Code's own folder; default CLAUDE_CONFIG_DIR or ~/.claude. A caller reading for another user (a worker) passes that user's. */
  claudeHome?: string
  /** The seeyourai home, for the saved plan name. */
  home?: string
}): Promise<AuthInfo | null> {
  const claudeHome = o.claudeHome ?? (process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'))
  const flag = settingsFlag(o.botCmd ?? '')
  const flagText = !flag ? null : flag.trimStart().startsWith('{') ? flag
    : await readOrNull(isAbsolute(flag) ? flag : flag.startsWith('~/') ? join(homedir(), flag.slice(2)) : resolve(o.botDir, flag))
  const settingsTexts = await Promise.all([
    readOrNull(join(o.botDir, '.claude', 'settings.local.json')),
    readOrNull(join(o.botDir, '.claude', 'settings.json')),
    readOrNull(join(claudeHome, 'settings.json')),
  ])
  return authKind({ env: o.env, botCmd: o.botCmd, settingsTexts: [flagText, ...settingsTexts], signedInPlan: planLeft.savedName(o.home) })
}
