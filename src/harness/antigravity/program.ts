// A bot on Google's Antigravity CLI (`agy`), the pure half: what goes into its folder, what its
// hooks answer, whether it is on a turn, and when to wake it. Experimental (docs/AGENT-TOOLS.md#antigravity).
//
// How a message reaches it. agy has no channel notifications, so the mail and web servers run in
// "hook" delivery (channels/agent-inbox.ts): each message becomes one file in the bot's agent
// inbox, `.watchdog/agent-inbox/`. agy's own lifecycle hooks take them from there:
//   PreInvocation  before every model call: any waiting message is added as a user message
//   Stop           when it is about to stop: a waiting message keeps it going (decision continue)
// So nothing typed into its screen carries a message. A message that lands while it is idle
// waits until something starts a turn: the watchdog types one fixed line (WAKE_LINE) when the
// hooks say it is idle and messages wait (decideWake), and PreInvocation then hands them over.
//
// Busy or idle comes from the same hooks, not the screen: PreInvocation writes `busy`, Stop
// writes `idle` (fullyIdle: no background task left) or `waiting` (one still runs).

import { AGENT_INBOX, type Pending, envelope } from '../shared/agent-inbox.ts'
import type { HookAnswer } from '../shared/hook.ts'
import type { McpServerEntry } from '../../lib/core/mcp-toml.ts'
import type { TurnState, TurnStateName } from '../shared/turn-state.ts'

export const PLUGIN = 'seeyourai'
/** Where the plugin lives in the bot's folder (agy finds `.agents/plugins/<name>/`). */
export const PLUGIN_DIR = `.agents/plugins/${PLUGIN}`
export const AGY_STATE = 'agy-state.json'
/** The channel servers an Antigravity bot replies through (its plugin's mcp_config.json). Telegram joins them when the agent has a token (harness/shared/hook-telegram.ts). */
export const AGY_CHANNELS = ['mail', 'web'] as const
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

function stateOf(name: TurnStateName, payload: Record<string, unknown>, now: number): TurnState {
  const s: TurnState = { state: name, at: now }
  const conversationId = str(payload.conversationId)
  const transcriptPath = str(payload.transcriptPath)
  const model = str(payload.modelName)
  if (conversationId) s.conversationId = conversationId
  if (transcriptPath) s.transcriptPath = transcriptPath
  if (model) s.model = model
  return s
}

/** What one hook call answers, given what waits in the inbox. Pure. */
export function decideAgyHook(event: string, payload: Record<string, unknown>, pending: Pending[], now: number): HookAnswer {
  if (event === 'PreInvocation') {
    return {
      out: pending.length ? { injectSteps: pending.map(p => ({ userMessage: envelope(p) })) } : {},
      state: stateOf('busy', payload, now),
      take: pending.map(p => p.name),
    }
  }
  if (event === 'Stop') {
    if (pending.length) {
      return {
        out: { decision: 'continue', reason: pending.map(envelope).join('\n\n') },
        state: stateOf('busy', payload, now),
        take: pending.map(p => p.name),
      }
    }
    return { out: {}, state: stateOf(payload.fullyIdle === false ? 'waiting' : 'idle', payload, now), take: [] }
  }
  return { out: {}, take: [] }
}

/**
 * agy's own screens that wait for a person: trusting the folder, its terms, signing in. A line
 * typed then answers the screen instead (Enter takes the highlighted choice, which on the trust
 * screen is "Yes, I trust this folder"), so nothing is typed while one shows. seeyourai never
 * answers them: the owner does, in its terminal. The text is agy's own (1.5.25).
 */
export type AgyScreen = 'trust' | 'terms' | 'login'
const AGY_SCREENS: Array<[AgyScreen, RegExp]> = [
  ['trust', /Do you trust the contents of this project\?/],
  ['terms', /Terms of Service & Data Use/],
  ['login', /Select login method:/],
]

/** Which of agy's own screens the bot's screen shows, if any. */
export function agyScreenOf(screen: string | null | undefined): AgyScreen | null {
  if (!screen) return null
  for (const [name, re] of AGY_SCREENS) if (re.test(screen)) return name
  return null
}

/** What each screen asks of the owner, in one sentence. */
export const AGY_SCREEN_SAYS: Record<AgyScreen, string> = {
  trust: 'Antigravity is asking whether to trust this agent\'s folder. Choose “Yes, I trust this folder” in its terminal.',
  terms: 'Antigravity is showing its Terms of Service & Data Use screen.',
  login: 'Antigravity is asking to sign in.',
}

/** The files of the bot's seeyourai plugin, relative to its folder: hooks, and the channel servers that reply. */
export function renderAgyPlugin(o: { launcher: string; botDir: string; servers: Record<string, McpServerEntry> }): Record<string, string> {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  const hook = (event: string) => ({ type: 'command', command: `${q(o.launcher)} internal agy-hook ${event} ${q(o.botDir)}`, timeout: 10 })
  const hooks = { [PLUGIN]: { PreInvocation: [hook('PreInvocation')], Stop: [hook('Stop')] } }
  return {
    [`${PLUGIN_DIR}/plugin.json`]: `${JSON.stringify({ name: PLUGIN }, null, 2)}\n`,
    [`${PLUGIN_DIR}/hooks.json`]: `${JSON.stringify(hooks, null, 2)}\n`,
    [`${PLUGIN_DIR}/mcp_config.json`]: `${JSON.stringify({ mcpServers: o.servers }, null, 2)}\n`,
  }
}

/** What agy is started with; its plugin's channel servers inherit it: hook delivery, and no self-update under a running bot. */
export function applyAgyEnv(env: Record<string, string>, stateDir: string): void {
  // agy updates itself in the background; a bot's tool changing under it is how a working bot breaks for no reason.
  env.AGY_CLI_DISABLE_AUTO_UPDATE = '1'
  env.BOT_CHANNEL_DELIVERY = 'hook'
  env.BOT_AGENT_INBOX = `${stateDir}/${AGENT_INBOX}`
  // Its channels are its plugin's servers; Telegram is not one of them yet.
  delete env.TELEGRAM_BOT_TOKEN
  delete env.TELEGRAM_CHAT_ID
}
