// Where the Maintainer is on this install: which declared agent has the role, and the record of the
// one seeyourai made (`<home>/maintainer.json`), so one the owner removed is not made again.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { readBotNames } from './bot-username.ts'
import { parseEnvFile } from './env-file.ts'
import { botEnvPath, botsDirOf } from './bot-roster.ts'
import { BOT_NAME_RE } from './bot-name.ts'
import { isMaintainerEnv } from './maintainer-role.ts'

export const MAINTAINER_RECORD = 'maintainer.json'

/** The Maintainer seeyourai made here: its permanent ID and the name it was given. */
export interface MaintainerRecord {
  id: string
  name: string
  /** When it was made (ISO). */
  made: string
  /** When its username was set to `maintainer` by `migrate` (ISO). Once set, it is never done again. */
  usernamed?: string
}

export const maintainerRecordPath = (home: string): string => join(home, MAINTAINER_RECORD)

/** The record, or null when there is none (or it cannot be read: then nothing is known). */
export function readMaintainerRecord(home: string): MaintainerRecord | null {
  try {
    const v = JSON.parse(readFileSync(maintainerRecordPath(home), 'utf8')) as Partial<MaintainerRecord>
    return typeof v.id === 'string' && v.id && typeof v.name === 'string' ? { id: v.id, name: v.name, made: typeof v.made === 'string' ? v.made : '', ...(typeof v.usernamed === 'string' && v.usernamed ? { usernamed: v.usernamed } : {}) } : null
  } catch {
    return null
  }
}

export async function writeMaintainerRecord(home: string, rec: MaintainerRecord): Promise<void> {
  await writeFileAtomic(maintainerRecordPath(home), JSON.stringify(rec, null, 2) + '\n')
}

/** The declared Maintainer of this install (the first, by name, when there were ever two), or null. */
export function maintainerOf(home: string): { name: string; id?: string } | null {
  const b = readBotNames(home).find(x => x.maintainer)
  return b ? { name: b.name, ...(b.id ? { id: b.id } : {}) } : null
}

/** Is the agent declared under this name this computer's Maintainer? Read from its .env every time. */
export function isMaintainerBot(home: string, name: string): boolean {
  if (!BOT_NAME_RE.test(name)) return false
  try {
    return isMaintainerEnv(parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), name), 'utf8')))
  } catch {
    return false
  }
}
