// The History tab's words: the chip a line wears, who it is between, and where a new day starts.
// Pure and import-free, so the tests compile it (components/BotHistory.tsx draws it).

export interface HistoryLineLike {
  ts: string
  source: 'web' | 'telegram' | 'buzz' | 'mail' | 'schedule' | 'session'
  direction: 'in' | 'out'
  kind?: 'tools'
  from?: string
  to?: string
  subject?: string
  thread?: string
  operator?: true
}

export type ChipTone = 'ok' | 'warn' | 'outline'

/** The chip at the start of a line: where it happened. */
export function sourceChip(l: HistoryLineLike): { label: string; tone: ChipTone } {
  switch (l.source) {
    case 'web': return { label: 'Web chat', tone: 'outline' }
    case 'telegram': return { label: 'Telegram', tone: 'outline' }
    case 'buzz': return { label: 'Buzz', tone: 'outline' }
    case 'mail': return { label: 'Mail', tone: 'ok' }
    case 'schedule': return { label: 'Schedule', tone: 'warn' }
    default: return l.kind === 'tools' ? { label: 'Tools', tone: 'outline' } : { label: 'Session', tone: 'outline' }
  }
}

/** Who a line is between, from the agent's side: "you → helperbot", "helperbot → alex", "plant-check". */
export function whoLine(l: HistoryLineLike, agent: string): string {
  if (l.kind === 'tools') return `${agent} used`
  if (l.source === 'schedule') return l.from ? `schedule ${l.from}` : 'a schedule'
  const person = l.source === 'web' || l.source === 'session' || l.operator ? 'you' : undefined
  if (l.direction === 'in') return `${l.from ?? person ?? 'someone'} → ${agent}`
  return `${agent} → ${l.to ?? person ?? 'someone'}`
}

/** The local day of a time, for the day rows ("Sat, Dec 12, 2026"). */
export function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

/** Does line `i` start a new day (the first line always does)? */
export function startsDay(lines: readonly { ts: string }[], i: number): boolean {
  return i === 0 || dayOf(lines[i]!.ts) !== dayOf(lines[i - 1]!.ts)
}
