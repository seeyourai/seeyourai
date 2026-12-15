// The Chat view's one timeline: the web thread with what the bot did elsewhere (Telegram, Buzz, mail,
// schedules; GET /api/bot/<name>/activity) set in by time. Pure and import-free, so the tests
// compile it (api.ts reads `location`). What is a message and what is background is
// chat-timeline.ts; who each is between, chat-people.ts.

/** One thing a bot did on another channel (lib/claude/channel-activity.ts, by hand: no server import here). */
export interface ChannelItem {
  key: string
  ts: string
  source: 'telegram' | 'buzz' | 'mail' | 'schedule'
  direction: 'in' | 'out'
  from?: string
  to?: string
  subject?: string
  /** Untrusted: shown as plain text. */
  text: string
  /** Names only. */
  files?: string[]
  /** Telegram: files copied into the bot's chat store (shown like web attachments), or noted as gone. */
  media?: { id?: string; name: string; size?: number; kind?: 'image' | 'video' | 'file'; note?: 'missing' | 'skipped' }[]
  /** Telegram: the operator's own direct chat with the bot (decided on the host, from its config). Buzz: the owner's own messages, and the bot's replies to them. */
  operator?: boolean
}

export type ChatRow<L> = { kind: 'line'; line: L } | { kind: 'other'; item: ChannelItem }

export const SOURCE_LABEL: Record<ChannelItem['source'], string> = { telegram: 'Telegram', buzz: 'Buzz', mail: 'Mail', schedule: 'Schedule' }

const msOf = (ts: string) => {
  const t = Date.parse(ts)
  return Number.isFinite(t) ? t : null
}

/**
 * The thread's lines in their own order, each other item before the first line that is later
 * than it. A line with no readable time keeps its place after the one before it; an item with
 * none goes last.
 */
export function interleave<L extends { ts: string }>(lines: readonly L[], others: readonly ChannelItem[]): ChatRow<L>[] {
  const key = (x: ChannelItem) => msOf(x.ts) ?? Number.MAX_VALUE
  const items = [...others].sort((a, b) => key(a) - key(b))
  const out: ChatRow<L>[] = []
  let i = 0
  for (const line of lines) {
    const t = msOf(line.ts)
    if (t !== null) while (i < items.length && key(items[i]!) < t) out.push({ kind: 'other', item: items[i++]! })
    out.push({ kind: 'line', line })
  }
  while (i < items.length) out.push({ kind: 'other', item: items[i++]! })
  return out
}
