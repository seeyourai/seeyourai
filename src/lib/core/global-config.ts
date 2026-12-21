// The harness home's own settings file, `<home>/config`: KEY=value lines, read like a bot's .env.

import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnvFile } from './env-file.ts'

/** Harness-global config file: non-git local settings shared by every bot. */
export function globalConfigPath(seeyouraiHome: string): string {
  return join(seeyouraiHome, 'config')
}

export function loadGlobalConfig(seeyouraiHome: string): Record<string, string> {
  const p = globalConfigPath(seeyouraiHome)
  try {
    if (existsSync(p)) return parseEnvFile(readFileSync(p, 'utf8'))
  } catch {
    // unreadable/malformed global config → treat as empty; the caller fails loud
    // downstream if that leaves the operator id unset.
  }
  return {}
}
