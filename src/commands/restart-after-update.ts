// After a successful `seeyourai update`: ask each running agent to prepare for a restart onto the
// new code (lib/bot/restart-after-update.ts). The tick does the restart once the agent is idle.

import { resolveBotContext } from '../lib/bot/config.ts'
import { declaredFiles } from '../lib/bot/bot-roster.ts'
import { loadGlobalConfig } from '../lib/channels/operator.ts'
import { askToRestart, restartAfterUpdateOn, RESTART_SETTING_KEY } from '../lib/bot/restart-after-update.ts'
import { messageBot, registerMailbox } from './mail.ts'
import { SELF_HARNESS } from '../cli/context.ts'

/** Asks every named running agent; returns the lines to print. Nothing happens when the owner setting is off. */
export async function askRunningAgents(home: string, botsDir: string, bots: string[], version: string, now = Date.now()): Promise<string[]> {
  if (!restartAfterUpdateOn(loadGlobalConfig(home))) return [`${RESTART_SETTING_KEY} is off: agents are not restarted for you.`]
  const files = await declaredFiles(botsDir, { sort: false })
  const asked: string[] = []
  for (const name of bots) {
    const f = files?.find(x => x.name === name)
    if (!f) continue
    try {
      const ctx = await resolveBotContext({ selfHarnessDir: SELF_HARNESS, botEnvPath: f.envPath, botNameOverride: name })
      await registerMailbox(home, 'seeyourai')
      const ok = await askToRestart(ctx.stateDir, version, now, async m => { await messageBot(home, botsDir, name, m, { from: 'seeyourai', subject: 'Prepare for a restart' }); return true })
      if (ok) asked.push(name)
    } catch { /* one agent that cannot be asked must not stop the rest */ }
  }
  return asked.length ? [`Asked to prepare for a restart (each is restarted when idle): ${asked.join(', ')}.`] : []
}
