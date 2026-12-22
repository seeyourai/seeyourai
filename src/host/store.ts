// Where the Steward is on this install: which declared agent has the role, and the record of the
// one seeyourai made (`<home>/maintainer.json`), so one the owner removed is not made again.

import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { readBotNames } from '../agents/names.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { botEnvPath, botsDirOf, declaredBotDir } from '../lib/core/declared.ts'
import { BOT_NAME_RE } from '../agents/view.ts'
import { isMaintainerEnv } from './role.ts'

export const MAINTAINER_RECORD = 'maintainer.json'

/** The Steward seeyourai made here: its permanent ID and the name it was given. */
export interface MaintainerRecord {
  id: string
  name: string
  /** When it was made (ISO). */
  made: string
  /** When its username was set to `maintainer` by `migrate` (ISO). Once set, it is never done again. */
  usernamed?: string
  /** When `migrate` settled its username after the rename to Steward (ISO): set to `steward`, or found to be the owner's own. Never looked at again. */
  stewarded?: string
}

export const maintainerRecordPath = (home: string): string => join(home, MAINTAINER_RECORD)

/** The record, or null when there is none (or it cannot be read: then nothing is known). */
export function readMaintainerRecord(home: string): MaintainerRecord | null {
  try {
    const v = JSON.parse(readFileSync(maintainerRecordPath(home), 'utf8')) as Partial<MaintainerRecord>
    return typeof v.id === 'string' && v.id && typeof v.name === 'string' ? { id: v.id, name: v.name, made: typeof v.made === 'string' ? v.made : '', ...(typeof v.usernamed === 'string' && v.usernamed ? { usernamed: v.usernamed } : {}), ...(typeof v.stewarded === 'string' && v.stewarded ? { stewarded: v.stewarded } : {}) } : null
  } catch {
    return null
  }
}

export async function writeMaintainerRecord(home: string, rec: MaintainerRecord): Promise<void> {
  await writeFileAtomic(maintainerRecordPath(home), JSON.stringify(rec, null, 2) + '\n')
}

/** The declared Steward of this install (the first, by name, when there were ever two), or null. */
export function maintainerOf(home: string): { name: string; id?: string } | null {
  const b = readBotNames(home).find(x => x.maintainer)
  return b ? { name: b.name, ...(b.id ? { id: b.id } : {}) } : null
}

/**
 * Every name a request can reach the Steward by: its name, ID, username, older usernames, terminal session, and its folder's name (a folder of
 * brains names an agent by its folder, agents/roster.ts) unless another agent is called that. Empty when there is no Steward.
 */
export function maintainerNames(home: string): string[] {
  const all = readBotNames(home)
  const host = all.find(b => b.maintainer)
  if (!host) return []
  let env: Record<string, string> = {}
  try { env = parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), host.name), 'utf8')) } catch { /* gone since: its names only */ }
  const folder = basename(declaredBotDir(home, host.name, env))
  return [host.name, host.id, host.username, ...(host.also ?? []), env.TMUX_SESSION, all.some(b => b !== host && b.name === folder) ? undefined : folder].filter((x): x is string => !!x)
}

/** Is the agent declared under this name this computer's Steward? Read from its .env every time. */
export function isMaintainerBot(home: string, name: string): boolean {
  if (!BOT_NAME_RE.test(name)) return false
  try {
    return isMaintainerEnv(parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), name), 'utf8')))
  } catch {
    return false
  }
}
