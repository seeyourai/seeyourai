// At each launch: does BOT_CMD load a channel whose plugin is not installed? Claude Code starts
// the bot without it and says nothing, so the bot looks up and never hears a message there. Here
// it is said: in the bot's log on every launch, and to the operator once, until it is fixed.
//
// The channel check after launch (channel-health.ts) relaunches the agent when a declared plugin
// channel does not come up. A relaunch cannot bring up a plugin that is not installed, so that
// check is given BOT_CMD without these channels.

import type { Logger } from '../core/log.ts'
import { channelsOf, setChannel } from '../bot/channel-flags.ts'
import { pluginOfChannel, pluginProblems, type PluginLookup, type PluginProblem } from '../claude/plugins.ts'

/** In the bot's state dir: the fixes the operator was last told about. */
export const PLUGIN_ALERT_LATCH = 'plugin_missing_alerted'

export interface PluginCheckIo {
  log: Logger
  /** Tells the operator (notify). */
  tell: (text: string) => Promise<unknown>
  /** The latch: what was last told, '' for nothing. */
  readLatch: () => Promise<string>
  /** null clears it. */
  writeLatch: (text: string | null) => Promise<void>
}

/** The operator's alert: what is wrong, what it means, and the one command that fixes it. */
export function missingPluginAlert(bot: string, problems: readonly PluginProblem[]): string {
  const names = problems.map(p => p.plugin.replace(/@.*$/, '')).join(', ')
  const said = problems.map(p => `${p.plugin} is ${p.state === 'disabled' ? 'installed but turned off' : 'not installed'}`).join('; ')
  return `🛑 ${bot}: ${names} is on, but its plugin is missing on this machine (${said}). ` +
    `Claude Code started the bot without it, so it cannot receive messages there. ` +
    `Fix: ${problems.map(p => p.fix).join(' && ')} — then: seeyourai bot restart ${bot}. ` +
    `(Or press Install plugin in the Telegram section of the bot's Config page.)`
}

/** Says what is missing, and returns the BOT_CMD the channel check should watch. `plugins` is
 *  read only when BOT_CMD loads a plugin channel. */
export async function checkLaunchPlugins(bot: string, botCmd: string, dir: string, plugins: () => Promise<PluginLookup>, io: PluginCheckIo): Promise<{ problems: PluginProblem[]; watch: string }> {
  const usesPlugin = channelsOf(botCmd).some(c => pluginOfChannel(c) !== null)
  const problems = usesPlugin ? pluginProblems(botCmd, await plugins(), dir) : []
  if (!problems.length) {
    if (await io.readLatch()) await io.writeLatch(null)
    return { problems, watch: botCmd }
  }
  for (const p of problems) {
    await io.log(`channel ${p.spec}: its plugin is ${p.state === 'disabled' ? 'installed but turned off' : 'NOT INSTALLED'}, so Claude Code starts without it and nothing reaches the bot there. Fix: ${p.fix}`)
  }
  const told = problems.map(p => p.fix).sort().join('\n')
  // Latched only once told: a failed send is tried again at the next launch.
  if ((await io.readLatch()) !== told) {
    const sent = await io.tell(missingPluginAlert(bot, problems)).then(() => true, () => false)
    if (sent) await io.writeLatch(told)
  }
  return { problems, watch: problems.reduce((cmd, p) => setChannel(cmd, p.spec, false), botCmd) }
}
