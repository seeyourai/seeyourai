// The lead bot: the one bot on an install that is the owner's main point of contact. Zero or one, chosen by
// the owner and changeable any time. It is one line, LEAD_BOT=<bot id>, in the install-wide config
// (~/.seeyourai/config, lib/channels/operator.ts), so there is one source of truth and no per-bot flag to
// drift. Missing = no lead; a lead that no longer exists is no lead (nothing is cleaned up, naming it
// again or choosing another just works). It is never a gate: every bot can still be talked to directly.
// Part of the dashboard's sources only through the plain `lead` flag on the bot list, so this imports no UI.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { existsSync } from 'node:fs'
import { botEnvPath } from './bot-roster.ts'
import { parseEnvFile, setLiveEnvLine } from './env-file.ts'
import { globalConfigPath, loadGlobalConfig } from '../channels/operator.ts'

export const LEAD_KEY = 'LEAD_BOT'

export class LeadError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/** The lead bot's ID as the config names it ('' = none), whether or not that bot still exists. */
export const leadNamed = (seeyouraiHome: string): string => (loadGlobalConfig(seeyouraiHome)[LEAD_KEY] ?? '').trim()

/** The lead bot's ID, or null: none chosen, or the one named is gone. */
export function leadBot(seeyouraiHome: string, botsDir: string): string | null {
  const id = leadNamed(seeyouraiHome)
  return id && !id.startsWith('.') && !/[/\\@]/.test(id) && existsSync(botEnvPath(botsDir, id)) ? id : null
}

/** Make `id` the lead bot, or (null) clear it. Changes that one line of the config and nothing else. Answers the lead now. */
export async function setLeadBot(seeyouraiHome: string, botsDir: string, id: string | null): Promise<string | null> {
  if (id !== null) {
    if (!id || id.startsWith('.') || /[/\\]/.test(id)) throw new LeadError('invalid bot name', 400)
    if (!existsSync(botEnvPath(botsDir, id))) throw new LeadError(`unknown bot: ${id}`, 404)
  }
  const p = globalConfigPath(seeyouraiHome)
  const text = existsSync(p) ? await readFile(p, 'utf8') : ''
  const next = setLiveEnvLine(text, LEAD_KEY, id)
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, next, { mode: 0o600 })
  return id === null ? null : (parseEnvFile(next)[LEAD_KEY] ?? null)
}
