// Whose a tmux session is. Sessions are named after bots, and two harness homes on one
// tmux server can each have a bot of the same name.

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { othersServiceFiles } from '../../service/index.ts'
import { sessionEnv } from './tmux.ts'

/** The harness home a session was started with, or null when it does not say. */
export async function sessionHome(session: string, env: typeof sessionEnv = sessionEnv): Promise<string | null> {
  const said = await env(session, 'SEEYOURAI_HOME')
  if (said) return said
  // Started by an older version: <home>/bots/<bot>.env
  const file = await env(session, 'BOT_ENV')
  return file && basename(dirname(file)) === 'bots' ? dirname(dirname(file)) : null
}

function real(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

export interface OurHome {
  seeyouraiHome: string
  /** Where `~` is. */
  home?: string
  serviceDir?: string
  platform?: NodeJS.Platform
  sessionHome?: (session: string) => Promise<string | null>
}

/** Throws when ending this session could end another home's bot. */
export async function assertSessionOurs(session: string, bot: string, o: OurHome): Promise<void> {
  const said = await (o.sessionHome ?? sessionHome)(session)
  if (said !== null) {
    if (real(said) === real(o.seeyouraiHome)) return
    throw new Error(`the session '${session}' is of the agent in ${said}, not of this one. Nothing was done.`)
  }
  // It does not say, so it is ours as long as nothing else could have started it.
  const mac = (o.platform ?? process.platform) === 'darwin'
  const dir = o.serviceDir ?? join(homedir(), ...(mac ? ['Library', 'LaunchAgents'] : ['.config', 'systemd', 'user']))
  const others = await othersServiceFiles(bot, dir, mac ? '.plist' : '.service', { seeyouraiHome: o.seeyouraiHome, home: o.home })
  if (others.length) throw new Error(`the session '${session}' does not say which harness home it is of, and ${others.join(', ')} starts another home's '${bot}'. Nothing was done. If it is this one:  tmux kill-session -t '=${session}'`)
}
