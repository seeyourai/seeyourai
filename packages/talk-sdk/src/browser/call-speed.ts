// CALL SPEED: how long a Live turn took, from the end of what was said to the first sound of the
// answer, and where that time went. Pure: the marks are times on the SDK's clock (injected), taken
// as the turn goes (live.ts, live-chat.ts, speaker.ts); this file only does the arithmetic.
//
//   quiet ─endpoint─▶ end ─transcribe─▶ heard ─queued─▶ sent ─reply─▶ reply ─voice─▶ ready ─play─▶ playing
//
//   quiet    the speech went quiet (turns.ts: the first quiet reading of the pause that ended it)
//   end      the turn was decided over (the pause ran out; a release, a flush or a cap: no `quiet`)
//   heard    the words are known (transcribed, or the early transcript taken up)
//   sent     the line goes to the bot (after any earlier question it had to wait for: `queued`)
//   reply    the first line of the answer reached the page
//   ready    the first piece of it is rendered (the host voice's audio is here)
//   playing  that audio is playing (the player says so); the browser voice: when it is asked to speak
//
// THE FIGURE is what the person feels: quiet → playing (`heardMs`), which includes waiting for them
// to finish (`felt`). When the quiet moment is missing (a hold let go, a tap, a cap) it falls back
// to end → playing (`totalMs`), and says so. A mark that never came (muted voice: no audio; a turn
// that was talked over) leaves its stages null, and the totals null when playing is missing.

export interface TurnMarks {
  quietAt: number | null
  endAt: number
  heardAt: number | null
  sentAt: number | null
  replyAt: number | null
  readyAt: number | null
  playingAt: number | null
}

export const STAGES = ['endpoint', 'transcribe', 'queued', 'reply', 'voice', 'play'] as const
export type Stage = typeof STAGES[number]

export interface TurnSpeed {
  /** end → first audio playing; null when no audio played. */
  totalMs: number | null
  /** quiet → first audio playing; null when either is unknown. */
  heardMs: number | null
  stages: Record<Stage, number | null>
}

/** The figure a person is shown: from when they went quiet, or (no quiet moment) from the end of the turn; null with no audio. */
export function felt(s: Pick<TurnSpeed, 'totalMs' | 'heardMs'>): { ms: number; from: 'quiet' | 'end' } | null {
  if (s.heardMs !== null) return { ms: s.heardMs, from: 'quiet' }
  if (s.totalMs !== null) return { ms: s.totalMs, from: 'end' }
  return null
}

/** Words for each stage, for a breakdown. */
export const STAGE_WORDS: Record<Stage, string> = {
  endpoint: 'Waiting for you to finish',
  transcribe: 'Turning speech into text',
  queued: 'Waiting for an earlier answer',
  reply: 'The agent answering',
  voice: 'Making its voice',
  play: 'Starting to play',
}

/** `b - a` when both are known and in order; else null. */
const span = (a: number | null, b: number | null): number | null =>
  a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b) && b >= a ? Math.round(b - a) : null

/** The stages of one turn, from its marks (see the top of this file). */
export function turnSpeed(m: TurnMarks): TurnSpeed {
  return {
    totalMs: span(m.endAt, m.playingAt),
    heardMs: span(m.quietAt, m.playingAt),
    stages: {
      endpoint: span(m.quietAt, m.endAt),
      transcribe: span(m.endAt, m.heardAt),
      queued: span(m.heardAt, m.sentAt),
      reply: span(m.sentAt, m.replyAt),
      voice: span(m.replyAt, m.readyAt),
      play: span(m.readyAt, m.playingAt),
    },
  }
}

export interface SpeedSummary {
  /** How many turns it is over. */
  n: number
  medianMs: number
  p90Ms: number
}

/** The value at quantile `q` (nearest rank) of `sorted`, which is in order and not empty. */
const rank = (sorted: readonly number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!

/** Median and 90th percentile (nearest rank) of the times that are there; null when none is. */
export function summarize(times: readonly (number | null | undefined)[]): SpeedSummary | null {
  const t = times.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0).sort((a, b) => a - b)
  if (!t.length) return null
  return { n: t.length, medianMs: rank(t, 0.5), p90Ms: rank(t, 0.9) }
}

/** `0.4 s`, `1.8 s`, `12 s`: one decimal under ten seconds. A missing time is `–`. */
export function seconds(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '–'
  const tenths = Math.round(ms / 100)
  return tenths < 100 ? `${(tenths / 10).toFixed(1)} s` : `${Math.round(ms / 1000)} s`
}

/** One turn as it is kept (the host adds when, and its own version): what a page sends after a turn. */
export interface SpeedRecord extends TurnSpeed {
  /** The first line of the answer (the chat line under which the figure is shown); null when none came. */
  replyId: string | null
  /** Where the call ran: in the See Your AI app's call, or a browser. */
  surface: 'app-call' | 'browser'
}

/** One turn as the host keeps it (src/lib/voice/call-speed-log.ts). */
export interface KeptSpeed extends SpeedRecord {
  /** When it was kept (ISO). */
  ts: string
  /** The host's version then. */
  v: string
}

/** The turns a report lists, and the versions it compares. */
export const REPORT_TURNS = 50
export const REPORT_VERSIONS = 5

export interface SpeedReport {
  /** The newest turns, oldest first (at most REPORT_TURNS). */
  turns: KeptSpeed[]
  /** Over those turns. */
  recent: SpeedSummary | null
  /** Each version's turns (all that are kept), the newest REPORT_VERSIONS versions, in the order they were first seen. */
  versions: (SpeedSummary & { v: string })[]
}

/** What a page shows: the latest turns and the median and p90 of their figure (`felt`), and the same for each version. */
export function speedReport(all: readonly KeptSpeed[], o: { turns?: number; versions?: number } = {}): SpeedReport {
  const turns = all.slice(-(o.turns ?? REPORT_TURNS))
  const byV = new Map<string, (number | undefined)[]>()
  for (const t of all) { const a = byV.get(t.v) ?? []; a.push(felt(t)?.ms); byV.set(t.v, a) }
  const versions: (SpeedSummary & { v: string })[] = []
  for (const [v, times] of byV) { const s = summarize(times); if (s) versions.push({ v, ...s }) }
  return { turns, recent: summarize(turns.map(t => felt(t)?.ms)), versions: versions.slice(-(o.versions ?? REPORT_VERSIONS)) }
}
