// Manages a bot's Telegram access.json (dmPolicy, allowFrom, groups, pending) in its OWN
// state dir. The stock /telegram:access skill hardcodes the global
// ~/.claude/channels/telegram path, so it can't approve a pairing for an isolated bot.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { telegramStateDirOf } from '../lib/bot/config.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'

export const DM_POLICIES = ['pairing', 'allowlist', 'disabled'] as const
export type DmPolicy = (typeof DM_POLICIES)[number]

/** access.json as the Telegram plugin reads it. Keys this file does not know (ackReaction,
 *  mentionPatterns, …) are kept as they are, so a write never drops the plugin's settings. */
export interface AccessState {
  [k: string]: unknown
  dmPolicy: DmPolicy
  allowFrom: string[]
  groups: Record<string, unknown>
  pending: Record<string, PendingEntry>
}

/** A pairing the plugin is waiting on: someone DMed the bot and was sent `code`. Times are ms. */
export interface PendingEntry {
  [k: string]: unknown
  senderId: string
  chatId?: string
  createdAt?: number
  expiresAt?: number
}

// Not config.ts's resolveBotContext: that needs a selfHarnessDir and makes folders. Only the
// bot's .env is read, as before: not the environment of whoever runs the command.
export async function botStateDir(seeyouraiHome: string, botsDir: string, botName: string): Promise<string> {
  const file = Bun.file(join(botsDir, `${botName}.env`))
  return telegramStateDirOf(seeyouraiHome, botName, (await file.exists()) ? parseEnvFile(await file.text()) : {})
}

/** The access.json of a bot's state dir. */
export const accessFileOf = (stateDir: string): string => join(stateDir, 'access.json')

/** A missing or unreadable file reads as the plugin's own default: pairing, nobody allowed. */
export async function readAccessState(accessFile: string): Promise<AccessState> {
  let d: Partial<AccessState> = {}
  try {
    d = JSON.parse(await readFile(accessFile, 'utf8'))
  } catch {
    d = {}
  }
  return {
    ...d,
    dmPolicy: d.dmPolicy ?? 'pairing',
    allowFrom: d.allowFrom ?? [],
    groups: d.groups ?? {},
    pending: d.pending ?? {},
  }
}

async function writeAccessState(accessFile: string, state: AccessState): Promise<void> {
  await mkdir(dirname(accessFile), { recursive: true })
  await writeFile(accessFile, JSON.stringify(state, null, 2))
}

export interface Paired {
  senderId: string
  /** Where the plugin talks to them: for a DM, the same as senderId. */
  chatId: string
}

/**
 * Approve a pending pairing code, as the plugin's own /telegram:access skill does: refuse an
 * unknown or expired code, add the sender to allowFrom, clear the code, and drop
 * `approved/<senderId>` (holding the chat id) beside access.json. The channel polls that folder
 * and tells the person "Paired!", then removes the file.
 */
export async function pairCode(accessFile: string, code: string, now: number = Date.now()): Promise<Paired> {
  const d = await readAccessState(accessFile)
  const entry = d.pending[code]
  if (!entry) throw new Error(`no pending code '${code}' in ${accessFile} — DM the bot for a fresh code`)
  if (typeof entry.expiresAt === 'number' && entry.expiresAt < now) throw new Error(`code '${code}' has expired — DM the bot again for a fresh one`)
  delete d.pending[code]
  const senderId = String(entry.senderId)
  if (!d.allowFrom.includes(senderId)) d.allowFrom.push(senderId)
  await writeAccessState(accessFile, d)
  const chatId = String(entry.chatId ?? senderId)
  // The id is a file name: only a plain number is used as one.
  if (/^\d+$/.test(senderId)) {
    const approved = join(dirname(accessFile), 'approved')
    await mkdir(approved, { recursive: true })
    await writeFile(join(approved, senderId), chatId)
  }
  return { senderId, chatId }
}

export type AccessSub = 'list' | 'pair' | 'deny' | 'add' | 'remove' | 'policy'

export async function accessBot(accessFile: string, sub: AccessSub, arg: string): Promise<string> {
  const d = await readAccessState(accessFile)

  switch (sub) {
    case 'list': {
      const lines = [
        `state  : ${accessFile}`,
        `policy : ${d.dmPolicy}`,
        `allow  : ${d.allowFrom.join(', ') || '(none)'}`,
        `pending: ${Object.keys(d.pending).join(', ') || '(none)'}`,
        `groups : ${Object.keys(d.groups).join(', ') || '(none)'}`,
      ]
      return lines.join('\n')
    }
    case 'pair': {
      const { senderId } = await pairCode(accessFile, arg)
      return `paired: ${senderId} added to allowFrom; code '${arg}' cleared`
    }
    case 'deny': {
      if (!(arg in d.pending)) throw new Error(`no pending code '${arg}'`)
      delete d.pending[arg]
      await writeAccessState(accessFile, d)
      return `denied + cleared code '${arg}'`
    }
    case 'add': {
      if (!d.allowFrom.includes(arg)) d.allowFrom.push(arg)
      await writeAccessState(accessFile, d)
      return `added ${arg} to allowFrom`
    }
    case 'remove': {
      d.allowFrom = d.allowFrom.filter(x => x !== arg)
      await writeAccessState(accessFile, d)
      return `removed ${arg} from allowFrom`
    }
    case 'policy': {
      if (!(DM_POLICIES as readonly string[]).includes(arg)) {
        throw new Error('policy must be: pairing | allowlist | disabled')
      }
      d.dmPolicy = arg as DmPolicy
      await writeAccessState(accessFile, d)
      return `dmPolicy = ${arg}`
    }
  }
}
