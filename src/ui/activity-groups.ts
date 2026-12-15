// The watchdog's chatter, as events a person can read. One restart writes about eight lines
// ("restarting its service…", "started session…", "launching: claude …", "auto-accepted the …",
// "rebased …", "push ok"); this folds a bot's run of system lines into ONE event that says what
// happened in plain words ("restarted · all channels connected", "crashed — restarting",
// "telegram failed to connect") and keeps the lines it was made from, for a tap to show.
//
// It also buckets the list by hour, for the chart above it. Pure: the tests compile it.

import type { ActivityEvent } from './activity-rows.ts'

/** Two lines of one bot this close together belong to the same event. */
export const GROUP_GAP_MS = 5 * 60_000
/** And an event spans at most this long, so a bot retrying all afternoon is not one row. */
export const GROUP_SPAN_MS = 15 * 60_000

/** What one watchdog line is a step of. */
type Step =
  | 'restart' | 'start' | 'end' | 'up' | 'running' | 'launch' | 'exit' | 'crash'
  | 'prompt' | 'sync' | 'delivery' | 'channels-ok' | 'channel-fail' | 'recovered' | 'update' | 'schedule' | 'other'

/** The words of commands/launch.ts, restart.ts, watchdog.ts, sync.ts, delivery.ts and
 *  lib/channels/channel-health.ts. First match wins. */
const STEPS: [RegExp, Step][] = [
  [/^restarting its service/, 'restart'],
  [/^started session/, 'start'],
  [/^session '.*' ended/, 'end'],
  [/^session '.*' is back up/, 'up'],
  [/^session '.*' already running/, 'running'],
  [/^launching:/, 'launch'],
  // 0 is a clean exit; 129, 130 and 143 a hang-up, Ctrl-C and SIGTERM: a stop or a restart.
  [/^agent exited with code (?:0|129|130|143)\b/, 'exit'],
  [/^agent exited/, 'crash'],
  [/^(auto-accepted|auto_accept:)/, 'prompt'],
  [/^(rebased|push |non-git|local changes)/, 'sync'],
  [/^delivery: channels work/, 'channels-ok'],
  [/^delivery:/, 'delivery'],
  [/^channel check: .*\brecovered\b/, 'recovered'],
  [/^channel check: .*(never spawned|STILL absent|FAILED|went away mid-session)/, 'channel-fail'],
  [/^harness auto-updated/, 'update'],
  [/^\[scheduled/, 'schedule'],
]

const stepOf = (text: string): Step => STEPS.find(([re]) => re.test(text))?.[1] ?? 'other'

/** "channel check: telegram@claude-plugins-official never spawned …" → "telegram". */
const channelOf = (text: string): string | null => /^channel check: ([^\s@]+)/.exec(text)?.[1] ?? null

/** Steps that, with nothing else, are routine upkeep. */
const UPKEEP = new Set<Step>(['prompt', 'sync', 'delivery', 'update', 'schedule', 'running'])

/** What a run of one bot's watchdog lines (oldest first) adds up to. */
export function summarise(lines: readonly ActivityEvent[]): { text: string; routine: boolean; problem?: string } {
  const steps = lines.map(l => stepOf(l.text))
  const has = (...s: Step[]) => steps.some(x => s.includes(x))
  const problems = lines.filter(l => l.problem)
  const problem = problems.at(-1)?.problem

  // Its life: what happened to the agent itself.
  const lastCrash = steps.lastIndexOf('crash')
  const relaunched = lastCrash >= 0 && steps.slice(lastCrash + 1).some(s => s === 'launch' || s === 'start')
  const life =
    lastCrash >= 0 ? (problem === 'Crash loop' ? 'keeps crashing' : 'crashed') + (relaunched ? ' — restarting' : '')
      : has('restart') || (has('end', 'exit') && has('start', 'launch', 'up')) ? 'restarted'
        : has('start', 'launch', 'up') ? 'started'
          : has('end', 'exit') ? 'stopped'
            : null

  // Its channels.
  const failed = [...new Set(lines.filter((_, i) => steps[i] === 'channel-fail').map(l => channelOf(l.text)).filter((c): c is string => !!c))]
  const channels = failed.length
    ? `${failed.join(', ')} failed to connect${has('recovered') ? ', then came back' : problem === 'Channel gave up' ? ' — gave up retrying' : ''}`
    : has('recovered') ? (life ? 'all channels connected' : 'channels connected again')
      : has('channels-ok') ? 'all channels connected'
        : null

  // Anything else that went wrong, said by its label.
  const other =
    problem === 'Stuck on a prompt' ? 'stuck on a start-up prompt'
      : problem === 'Push failed' ? 'could not sync its memory'
        : problem === 'Restart failed' ? 'restart failed'
          : null

  const parts = [life, channels, other].filter((p): p is string => !!p)
  if (problem && !parts.length) {
    // A problem the words above do not cover: its own line says what (it wraps; nothing is cut).
    return { text: problems.at(-1)!.text, routine: false, problem }
  }
  if (!parts.length) {
    const upkeep = steps.every(s => UPKEEP.has(s))
    const text =
      !upkeep ? lines.at(-1)!.text
        : has('update') ? 'updated seeyourai'
          : has('schedule') ? 'ran a schedule'
            : has('running') ? 'already running'
              : has('prompt') && !has('sync') ? 'answered a start-up prompt'
                : 'synced its memory'
    return { text, routine: upkeep }
  }
  // Routine: came up fine, nothing to look at. A stop, a crash or a channel is never routine.
  const routine = !problem && (life === 'restarted' || life === 'started') && !failed.length && !has('other')
  return { text: parts.join(' · '), routine, ...(problem ? { problem } : {}) }
}

/**
 * The list with each bot's runs of system lines folded into one event: consecutive system lines
 * from one bot, each within GROUP_GAP_MS of the last and the run within GROUP_SPAN_MS. Anything
 * else of that bot's in between (a chat, a mail) ends the run; other bots' events do not, so a
 * fleet restarting at once still gives one row per bot. Every system event comes out as a group,
 * a run of one included, so each one speaks plainly. Chat and mail pass through. Newest first,
 * in and out.
 */
export function groupActivity(events: readonly ActivityEvent[]): ActivityEvent[] {
  // Oldest first. The watchdog stamps whole seconds, and the server keeps a log's own order for
  // lines in the same second, so a stable sort (not a reverse) keeps them in the order written.
  const asc = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.ts < b.e.ts ? -1 : a.e.ts > b.e.ts ? 1 : a.i - b.i))
    .map(x => x.e)
  const out: ActivityEvent[] = []
  const open = new Map<string, ActivityEvent[]>()
  const close = (bot: string) => {
    const run = open.get(bot)
    if (!run) return
    open.delete(bot)
    const last = run.at(-1)!
    const s = summarise(run)
    out.push({
      ts: last.ts,
      bot,
      kind: 'system',
      text: s.text,
      lines: run,
      ...(s.routine ? { routine: true } : {}),
      ...(s.problem ? { problem: s.problem } : {}),
    })
  }
  for (const e of asc) {
    if (e.kind !== 'system') {
      close(e.bot)
      if (e.peer) close(e.peer)
      out.push(e)
      continue
    }
    const run = open.get(e.bot)
    const t = Date.parse(e.ts)
    if (run && (t - Date.parse(run.at(-1)!.ts) > GROUP_GAP_MS || t - Date.parse(run[0]!.ts) > GROUP_SPAN_MS)) close(e.bot)
    const cur = open.get(e.bot)
    if (cur) cur.push(e)
    else open.set(e.bot, [e])
  }
  for (const bot of [...open.keys()]) close(bot)
  // Newest first. A group sits at its last line, so keep the order stable for equal times.
  return out
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.ts < b.e.ts ? 1 : a.e.ts > b.e.ts ? -1 : b.i - a.i))
    .map(x => x.e)
}

// ---- the chart ----

/** A stack in the chart. A problem is counted as a problem, whatever its kind. */
export type Stack = 'chat' | 'mail' | 'system' | 'problem'
export const STACKS: { key: Stack; label: string; tone: string }[] = [
  { key: 'chat', label: 'chat', tone: 'var(--brand)' },
  { key: 'mail', label: 'mail', tone: 'var(--info)' },
  { key: 'system', label: 'system', tone: 'var(--text-faint)' },
  { key: 'problem', label: 'problems', tone: 'var(--err)' },
]
export const stackOf = (e: ActivityEvent): Stack =>
  e.problem ? 'problem' : e.kind === 'chat' || e.kind === 'telegram' ? 'chat' : e.kind === 'mail' ? 'mail' : 'system'

export interface HourBucket {
  /** When the hour starts (ms, on the clock hour, local time). */
  start: number
  counts: Record<Stack, number>
  total: number
}

export const HOUR_MS = 3600_000

/** The clock hour `t` is in, local time. */
export function hourStart(t: number): number {
  const d = new Date(t)
  d.setMinutes(0, 0, 0)
  return d.getTime()
}

/** The last 24 clock hours, the current one last, each with its events by stack. */
export function hourBuckets(events: readonly ActivityEvent[], now: number): HourBucket[] {
  const last = hourStart(now)
  const out: HourBucket[] = Array.from({ length: 24 }, (_, i) => ({
    start: last - (23 - i) * HOUR_MS,
    counts: { chat: 0, mail: 0, system: 0, problem: 0 },
    total: 0,
  }))
  const first = out[0]!.start
  for (const e of events) {
    const t = Date.parse(e.ts)
    if (!(t >= first && t <= now)) continue
    const b = out[Math.min(23, Math.floor((t - first) / HOUR_MS))]
    if (!b) continue
    b.counts[stackOf(e)]++
    b.total++
  }
  return out
}

/** The axis: "12a", "6a", "12p" and "6p" on those hours, "now" on the last. Null elsewhere, and
 *  for a marked hour too close to "now" to fit beside it. */
export function hourTick(buckets: readonly HourBucket[], i: number): string | null {
  if (i === buckets.length - 1) return 'now'
  if (i >= buckets.length - 3) return null
  const h = new Date(buckets[i]!.start).getHours()
  return h === 0 ? '12a' : h === 6 ? '6a' : h === 12 ? '12p' : h === 18 ? '6p' : null
}

/** "3 PM – 4 PM", for an hour picked in the chart. */
export function hourRange(start: number): string {
  const f = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric' })
  return `${f(start)} – ${f(start + HOUR_MS)}`
}
