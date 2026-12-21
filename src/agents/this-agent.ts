// Which agent a command is about: --bot, the session's own env, or the folder you are in. Many commands ask this, the board's among them.

import { realpath } from 'node:fs/promises'
import { sep } from 'node:path'
import { boardSpaces } from '../board/index.ts'
import { botRefs, resolveBotRef, type BotRef } from './roster.ts'

/** A command-line mistake: its message is the whole answer. */
export class CliError extends Error {}

/** What finding the agent needs to know. */
export interface ThisBotDeps {
  /** The harness home: where agents are declared. */
  home: string
  env: Record<string, string | undefined>
  cwd: string
}

async function real(p: string): Promise<string> {
  return realpath(p).catch(() => p)
}

/** The agent a command is about: --bot, the session's own env, or the folder you are in. */
export async function thisBot(flag: string | undefined, d: ThisBotDeps): Promise<BotRef> {
  const roster = { seeyouraiHome: d.home, includeDeclared: true as const }
  if (flag) {
    return (await resolveBotRef(flag, roster)) ?? (() => { throw new CliError(`unknown agent '${flag}' (seeyourai agent list)`) })()
  }
  if (d.env.BOT_NAME && d.env.BOT_DIR) {
    // The roster is not read on this path, so tell the board lookup whose folder this is: a folder not named after its agent would miss the space it was given.
    boardSpaces.noteBot(d.env.BOT_DIR, d.env.BOT_NAME)
    return { name: d.env.BOT_NAME, dir: d.env.BOT_DIR, session: d.env.BOT_NAME }
  }
  const here = await real(d.cwd)
  let best: BotRef | undefined
  let bestDir = ''
  for (const r of await botRefs(roster)) {
    const dir = await real(r.dir)
    if ((here === dir || here.startsWith(dir + sep)) && dir.length > bestDir.length) { best = r; bestDir = dir }
  }
  return best ?? (() => { throw new CliError('which agent? Run this from the agent\'s folder, or pass --bot <name>') })()
}
