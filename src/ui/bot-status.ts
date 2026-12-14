// How a bot is doing, in the words every page uses: Online, Needs you, Starting, Stopped
// (and Offline, for a bot whose computer is not answering). Pure, no DOM. The verdict itself is
// GET /api/bot/<name>/state (commands/bot-ready.ts); this only names it, and turns a stuck
// verdict into the one plain line the Home page's "Needs you" strip shows.

// The shapes it reads are its own (api.ts's BotState and BotBrief fit them): api.ts is browser
// code, and this module is tested without a DOM.

/** What is read of a bot's verdict (api.ts BotState). */
export interface Verdict {
  bot: string
  state: 'none' | 'stopped' | 'starting' | 'ready' | 'stuck' | 'asleep'
  stuck?: string
  /** Disabled: its state is 'stopped'. */
  disabled?: boolean
  detail: string
  channels: readonly { name: string; health: string }[]
}

/** What is read of a bot in a list (api.ts BotBrief). */
export interface ListedBot { running: boolean; disabled?: boolean; remote?: { reachable: boolean }; sleep?: string }

export type BotStatusKind = 'online' | 'needs' | 'starting' | 'stopped' | 'offline' | 'sleeping' | 'limited' | 'disabled'

/** The word, and the colour class (.dot / .tag): green, red, amber, grey. */
export const BOT_STATUS: Record<BotStatusKind, { word: string; tone: 'ok' | 'err' | 'warn' | 'off' }> = {
  online: { word: 'Online', tone: 'ok' },
  needs: { word: 'Needs you', tone: 'err' },
  starting: { word: 'Starting', tone: 'warn' },
  stopped: { word: 'Stopped', tone: 'off' },
  offline: { word: 'Offline', tone: 'off' },
  sleeping: { word: 'Sleeping', tone: 'off' },
  limited: { word: 'Plan limit', tone: 'warn' },
  disabled: { word: 'Disabled', tone: 'off' },
}

/** A verdict, named. */
export function statusOfState(s: Verdict['state'], stuck?: string): BotStatusKind {
  if (s === 'stuck' && stuck === 'usage-limit') return 'limited'
  return s === 'ready' ? 'online' : s === 'stuck' ? 'needs' : s === 'starting' ? 'starting' : s === 'asleep' ? 'sleeping' : 'stopped'
}

/**
 * A bot in a list. A bot here has its verdict once it is read; until then (and for a bot on
 * another computer, which has none) running says Online or Stopped. A computer that is not
 * answering makes its bots Offline, whatever they last said.
 */
export function statusOf(b: ListedBot, state?: Verdict | null): BotStatusKind {
  if (b.remote && !b.remote.reachable) return 'offline'
  if (b.disabled || state?.disabled) return 'disabled'
  if (state) return statusOfState(state.state, state.stuck)
  if (b.running && (b.sleep === 'asleep' || b.sleep === 'sleeping')) return 'sleeping'
  return b.running ? 'online' : 'stopped'
}

/** A channel's name as people know it. */
export const channelLabel = (name: string): string =>
  name === 'telegram' ? 'Telegram' : name === 'buzz' ? 'Buzz' : name === 'mail' ? 'mail' : name === 'web' ? 'the web chat' : name

const list = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`

/** One plain line for a stuck verdict: what is wrong, from the bot's side. */
export function needsYouHeadline(s: Verdict): string {
  const bot = s.bot
  switch (s.stuck) {
    case 'channels': {
      const down = s.channels.filter(c => c.health === 'not-connected').map(c => channelLabel(c.name))
      return down.length ? `${bot} can't hear ${list(down)}` : `${bot}: can't tell if its channels are connected`
    }
    case 'login': return `${bot} is not signed in to Claude`
    case 'usage-limit': return `${bot} reached its Claude plan limit`
    case 'claude-missing': return `${bot} can't find Claude Code`
    case 'exits': return `${bot} keeps stopping`
    case 'first-run': return `${bot} is waiting on Claude Code's first-run questions`
    case 'slow': return `${bot} isn't showing its prompt`
    case 'trust': case 'bypass': case 'dev-channels': case 'mcp-approval': case 'prompt':
      return `${bot} is waiting for an answer`
    default: return `${bot} needs you`
  }
}

/** One line of the "Needs you" strip: the headline, the verdict's own detail, and where Fix goes. */
export interface NeedsYouItem {
  key: string
  tone: 'err' | 'warn'
  title: string
  detail: string
  /** The button: its word and where it goes. */
  action: { label: string; href: string }
}

/** The strip, from the verdicts read so far (a stuck bot first, in name order). */
export function needsYouItems(states: readonly (Verdict | null | undefined)[], settingsHref: (bot: string) => string): NeedsYouItem[] {
  return states
    .filter((s): s is Verdict => !!s && s.state === 'stuck')
    .sort((a, b) => a.bot.localeCompare(b.bot))
    .map(s => ({
      key: `bot:${s.bot}`,
      tone: s.stuck === 'usage-limit' ? 'warn' : 'err',
      title: needsYouHeadline(s),
      detail: s.detail,
      action: s.stuck === 'usage-limit' ? { label: 'View usage', href: '/usage' } : { label: 'Fix', href: settingsHref(s.bot) },
    }))
}
