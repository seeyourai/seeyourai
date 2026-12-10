// Changing a bot's username (lib/bot/bot-username.ts): what people @ and mail it. Nothing else changes, so there
// is no stop and no restart: its ID, folder, mail box, tmux session, service and settings stay as they are.
// The old username is dropped right away (and free for another bot); we only record it in past-usernames.json
// so mail to the old name bounces with a helpful hint. The only edit to the bot is one line, BOT_USERNAME, in
// its declaration.
//
//   seeyourai bot rename-id <bot> <new username> [--dry-run] [--reuse-retired-id]
//   POST /api/bot/<bot>/rename-id   { to, dryRun? }   (full access)

import { readFile, writeFile } from 'node:fs/promises'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { setLiveEnvLine } from '../lib/bot/env-file.ts'
import { readBotNames, recordPastUsername, USERNAME_KEY, usernameError } from '../lib/bot/bot-username.ts'
import { isProvisionedEnv } from '../lib/bot/provision.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'

export class UsernameError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export interface UsernameResult {
  ok: true
  bot: string
  from: string
  to: string
  dryRun: boolean
  /** What changes (or, for a dry run, would): one plain sentence each. */
  changes: string[]
}

export async function renameUsername(home: string, botName: string, to: string, o: { dryRun?: boolean; reuseRetired?: boolean; now?: Date } = {}): Promise<UsernameResult> {
  const names = readBotNames(home)
  const bot = names.find(b => b.name === botName)
  if (!bot) throw new UsernameError(`no such agent: ${botName}`, 404)
  const file = botEnvPath(botsDirOf(home), botName)
  const text = await readFile(file, 'utf8')
  if (isProvisionedEnv(parseEnvFile(text))) throw new UsernameError(`${botName} was made by an app through provisioning; its username is set there`, 409)
  const name = to.trim()
  if (name.toLowerCase() === bot.username.toLowerCase()) throw new UsernameError(`${name} is its username already`)
  const bad = usernameError(home, bot, name, { reuse: o.reuseRetired })
  if (bad) throw new UsernameError(bad)

  const from = bot.username
  const id = bot.id ?? bot.name
  const changes = [
    `Its username changes from ${from} to ${name}: that is what people @ and mail from now on.`,
    ...(from.toLowerCase() === bot.name.toLowerCase()
      ? [`${bot.name} stays its ID here too, so mail and links to its ID keep working.`]
      : [`${from} is dropped and free for another agent; mail to ${from} will bounce.`]),
    `Its ID${bot.id ? ` (${bot.id})` : ''}, folder, mail box, tmux session, service, settings and chat history do not change, and nothing restarts.`,
  ]
  if (o.dryRun) return { ok: true, bot: botName, from, to: name, dryRun: true, changes }

  try {
    // Back to the current name = no BOT_USERNAME line at all.
    await writeFile(file, setLiveEnvLine(text, USERNAME_KEY, name.toLowerCase() === bot.name.toLowerCase() ? null : name))
  } catch (e) {
    throw new UsernameError(`could not change the username, so nothing was changed: ${e instanceof Error ? e.message : String(e)}`, 500)
  }
  if (from.toLowerCase() !== bot.name.toLowerCase()) {
    const until = (o.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z')
    await recordPastUsername(home, from, { id, name: bot.name, until })
  }
  return { ok: true, bot: botName, from, to: name, dryRun: false, changes }
}
