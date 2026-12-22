// After a successful `seeyourai update`: ask each running agent to prepare for a restart onto the
// new code (session/restart-after-update.ts). The tick does the restart once the agent is idle.
// Everything it needs is passed in (no cli/context here), so the same wiring runs in the CLI and in tests.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { declaredBotDir } from '../lib/core/declared.ts'
import { readDeclared } from '../lib/core/declared.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { askToRestart, launchCanNeitherRunNorWrite, launchCannotMarkReady, restartAfterUpdateOn, RESTART_SETTING_KEY } from './restart-after-update.ts'
import { mailAt, noMailFor } from '../mail/index.ts'
import { botsOnThisHarness } from '../update/index.ts'

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Asks every named running agent; returns the lines to print. Nothing happens when the owner setting is off.
 * An agent that cannot be asked does not stop the rest, and is named with the reason.
 */
export async function askRunningAgents(home: string, botsDir: string, bots: string[], version: string, now = Date.now()): Promise<string[]> {
  if (!restartAfterUpdateOn(loadGlobalConfig(home))) return [`${RESTART_SETTING_KEY} is off: agents are not restarted for you.`]
  const declared = (await readDeclared(botsDir, { sort: false, unreadable: 'empty' })) ?? []
  const asked: string[] = []
  const failed: string[] = []
  const quiet: string[] = []
  const noInbox: string[] = []
  const mail = mailAt(home, { botsDir })
  let mailbox: string | null = null
  try {
    await mail.openMailbox('seeyourai')
  } catch (e) {
    mailbox = why(e)
  }
  for (const name of bots) {
    const f = declared.find(x => x.name === name)
    if (!f) { failed.push(`${name} (no declaration in ${botsDir})`); continue }
    try {
      // The folder the tick reads it from: resolveBotContext's stateDir for a declared agent.
      const botDir = declaredBotDir(home, name, f.env)
      if (!existsSync(botDir)) throw new Error(`its folder ${botDir} is not there`)
      let mailWhy: string | null = mailbox
      const none = noMailFor(home, name) !== null
      const noMail = none || launchCanNeitherRunNorWrite(f.env.BOT_CMD ?? '', f.env)
      const ok = await askToRestart(join(botDir, '.watchdog'), version, now, async m => {
        if (mailbox) throw new Error(mailbox)
        try {
          await mail.tellAgent(name, m, { from: 'seeyourai', subject: 'Prepare for a restart' })
        } catch (e) {
          mailWhy = why(e)
          throw e
        }
        return true
      }, { noShell: launchCannotMarkReady(f.env.BOT_CMD ?? '', f.env), noMail })
      if (none) noInbox.push(name)
      else if (noMail) quiet.push(name)
      else if (ok) asked.push(name)
      else failed.push(`${name} (recorded, but the mail was not delivered: ${mailWhy ?? 'unknown'}; restarted when idle in 2 hours)`)
    } catch (e) {
      failed.push(`${name} (${why(e)})`)
    }
  }
  const lines: string[] = []
  if (asked.length) lines.push(`Asked to prepare for a restart (each is restarted when idle): ${asked.join(', ')}.`)
  if (quiet.length) lines.push(`Not mailed (it can neither run a command nor write a note; restarted when quiet): ${quiet.join(', ')}.`)
  if (noInbox.length) lines.push(`Not mailed (it has no mail; restarted when idle in 2 hours): ${noInbox.join(', ')}.`)
  if (failed.length) lines.push(`Could not ask to prepare for a restart: ${failed.join('; ')}. Restart each when it is idle with: seeyourai agent restart <agent>`)
  return lines
}

export interface AgentHookOpts {
  home: string
  botsDir: string
  /** The folder this install runs from (SELF_HARNESS): a checkout, or a binary's <home>/runtime/<build>. */
  harnessDir: string
  hasSession: (session: string) => Promise<boolean>
  now?: () => number
}

/** `runningBots` and `afterUpdate` for runUpdate / runBinaryUpdate, as `seeyourai update` wires them. */
export function updateAgentHooks(o: AgentHookOpts): {
  runningBots: () => Promise<string[]>
  afterUpdate: (bots: string[], version: string) => Promise<string[]>
} {
  return {
    runningBots: () => botsOnThisHarness(o.botsDir, o.harnessDir, o.hasSession, { home: o.home }),
    afterUpdate: (bots, version) => askRunningAgents(o.home, o.botsDir, bots, version, o.now?.()),
  }
}
