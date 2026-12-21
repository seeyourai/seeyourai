// Hook delivery: a channel server hands messages to a file inbox that the agent's hooks read.

import { envHas } from './proc.ts'

/** The agent inbox a launch's channel servers hand messages to (hook delivery), or null when
 *  they push channel notifications. From the bot's launch environment (BotContext.childEnv). */
export function hookInboxOf(env: Readonly<Record<string, string | undefined>>): string | null {
  return env.BOT_CHANNEL_DELIVERY === 'hook' && env.BOT_AGENT_INBOX ? env.BOT_AGENT_INBOX : null
}

/** Is an environment (readProcessEnv) that of a hook-delivery server bound to this bot and inbox? Pure. */
export function envBindsHook(envText: string, bot: string, inbox: string): boolean {
  return envHas(envText, 'BOT_NAME', bot) && envHas(envText, 'BOT_CHANNEL_DELIVERY', 'hook') && envHas(envText, 'BOT_AGENT_INBOX', inbox)
}
