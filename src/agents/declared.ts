// One agent as its declaration (~/.seeyourai/bots/<name>.env) describes it.

import { readFile } from 'node:fs/promises'
import { harnessOf, launchCmdOf } from '../harness/which.ts'
import { botEnvPath, botsDirOf, declaredBotDir } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { sessionOf } from './roster.ts'
import { ENV_MARKER, isProvisionedEnv } from './provisioned.ts'

export interface DeclaredBot {
  name: string
  envPath: string
  dir: string
  session: string
  botCmd: string
  raw: Record<string, string>
  /** Made by `seeyourai provision add`; that command manages it. */
  provisioned: boolean
}

/** A declared bot by name, or null when there is no declaration. */
export async function declaredBot(seeyouraiHome: string, name: string, botsDir = botsDirOf(seeyouraiHome)): Promise<DeclaredBot | null> {
  if (!name || name.startsWith('.') || /[\/\\\x00]/.test(name)) return null // a file name, not a path
  const envPath = botEnvPath(botsDir, name)
  const text = await readFile(envPath, 'utf8').catch(() => null)
  if (text === null) return null
  const raw = parseEnvFile(text) as Record<string, string>
  return {
    name,
    envPath,
    dir: declaredBotDir(seeyouraiHome, name, raw),
    session: sessionOf(name, raw),
    botCmd: launchCmdOf(raw, harnessOf(raw).harness).cmd,
    raw,
    provisioned: Boolean(raw[ENV_MARKER]) || isProvisionedEnv(raw),
  }
}

/** Why this bot is not managed here, or null. */
export function managedElsewhere(bot: DeclaredBot): string | null {
  return bot.provisioned ? `${bot.name} was made by an app through provisioning. It is managed there, or with: seeyourai provision remove --bot ${bot.name}` : null
}
