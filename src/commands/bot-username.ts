// Changing a bot's username (lib/bot/bot-username.ts): what people @ and mail it. Nothing else changes, so there
// is no stop and no restart: its ID, folder, mail box, tmux session, service and settings stay as they are.
// The old username is added to bot-forwards.json (old username → the bot), so mail to it still arrives, and a
// link or @ that used it still finds the bot. The only edit to the bot is one line, BOT_USERNAME, in its
// declaration; if that cannot be written the forward is taken back out, so it is all or nothing.
//
//   seeyourai bot rename-id <bot> <new username> [--dry-run] [--reuse-retired-id]
//   POST /api/bot/<bot>/rename-id   { to, dryRun? }   (full access)

import { readFile, writeFile } from 'node:fs/promises'
import { addForward, dropForward, readForwards } from '../lib/bot/bot-forwards.ts'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { setLiveEnvLine } from '../lib/bot/env-file.ts'
import { readBotNames, USERNAME_KEY, usernameError } from '../lib/bot/bot-username.ts'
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

export async function renameUsername(home: string, botName: string, to: string, o: { dryRun?: boolean; reuseRetired?: boolean } = {}): Promise<UsernameResult> {
  const names = readBotNames(home)
  const bot = names.find(b => b.name === botName)
  if (!bot) throw new UsernameError(`no such bot: ${botName}`, 404)
  const file = botEnvPath(botsDirOf(home), botName)
  const text = await readFile(file, 'utf8')
  if (isProvisionedEnv(parseEnvFile(text))) throw new UsernameError(`${botName} was made by an app through provisioning; its username is set there`, 409)
  const name = to.trim()
  if (name.toLowerCase() === bot.username.toLowerCase()) throw new UsernameError(`${name} is its username already`)
  const bad = usernameError(home, bot, name, { reuse: o.reuseRetired })
  if (bad) throw new UsernameError(bad)

  const from = bot.username
  const target = bot.id ?? bot.name
  const changes = [
    `Its username changes from ${from} to ${name}: that is what people @ and mail from now on.`,
    ...(from.toLowerCase() === bot.name.toLowerCase() ? [`${bot.name} stays its name here too, so mail and links to it keep working.`] : [`Mail and links that use ${from} still arrive: it is forwarded to this bot.`]),
    `Its ID${bot.id ? ` (${bot.id})` : ''}, folder, mail box, tmux session, service, settings and chat history do not change, and nothing restarts.`,
  ]
  if (o.dryRun) return { ok: true, bot: botName, from, to: name, dryRun: true, changes }

  const forwards = readForwards(home)
  const hadForward = name.toLowerCase() in forwards
  if (from.toLowerCase() !== bot.name.toLowerCase()) await addForward(home, from, target)
  try {
    // Back to the current name = no BOT_USERNAME line at all.
    await writeFile(file, setLiveEnvLine(text, USERNAME_KEY, name.toLowerCase() === bot.name.toLowerCase() ? null : name))
  } catch (e) {
    if (from.toLowerCase() !== bot.name.toLowerCase()) await dropForward(home, from).catch(() => {})
    throw new UsernameError(`could not change the username, so nothing was changed: ${e instanceof Error ? e.message : String(e)}`, 500)
  }
  if (hadForward) await dropForward(home, name) // the name is the bot's own again
  return { ok: true, bot: botName, from, to: name, dryRun: false, changes }
}
