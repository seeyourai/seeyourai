// One schedule, as its detail page shows it (GET /api/schedules/detail): what the file says, when it
// runs, the prompt, and how its recent runs went. Pure: commands/schedules.ts reads the file and
// the transcripts and hands them in.
//
// What a schedule file defines today (docs/SCHEDULES.md): `cron:` (when), `when:` (a check that
// runs first), `when_timeout:` (that check's time limit) and `ack: required` (the
// bot is asked to say it is done), and the body, which is the prompt. A `name:` line appears in the
// docs' example, but the name is the file's name. There is no description key, so none is invented:
// the page shows the prompt's first line as a lead instead. Any other line is shown as it is, and
// said to be unused.

import { frontmatter } from './inspect.ts'
import { computerZone } from '../jobs/local-time.ts'
import { maskSecrets } from '../core/mask-secrets.ts'
import { isPaused, parseAtFrontmatter, parseCountFrontmatter, parseCronFrontmatter, parseEndsFrontmatter, parseMissedFrontmatter, parseRanFrontmatter, parseRepeatFrontmatter, parseRunsFrontmatter, parseStartsFrontmatter, parseUntilFrontmatter, scheduleBody } from './schedule-file.ts'
import { describeTrigger, parseCountValue, parseRunsValue } from './schedule-when.ts'
import type { ScheduleHistory, RunView, Tally } from './schedule-history.ts'
import type { Delivery, LastRun } from './schedule-runs.ts'

/** The most prompt text sent to the page. */
export const MAX_PROMPT_BYTES = 64 * 1024
/** Read past the cap by this much, so a secret that straddles it is masked whole before the cut. */
export const READ_MARGIN = 4096
/** The most recent runs listed. */
export const MAX_RUNS = 50
/** How many coming run times are listed. */
export const NEXT_COUNT = 5
/** The longest lead line. */
const LEAD_CHARS = 160

/** Where a schedule is, relative to its bot's folder. */
export const scheduleFileOf = (name: string): string => `schedules/${name}.md`

/**
 * Could this be the name of a schedule file: no separator, no NUL, not a dot-only name. This is
 * the shape check; that the name is one of the files the reader lists is the real one
 * (commands/schedules.ts), so `..`, `a/b`, `a%2fb` (once decoded) and the like never reach a path.
 */
export function isPlainName(name: string): boolean {
  return name.length > 0 && name.length <= 200 && !/[/\\\0]/.test(name) && !/^\.+$/.test(name)
}

export interface ScheduleSetting {
  /** The line's key as written. */
  key: string
  /** In plain words. */
  label: string
  /** What it is set to, in plain words. */
  text: string
  /** seeyourai reads this line. Others are shown, and said to do nothing. */
  used: boolean
}

export interface ScheduleCheckDetail {
  command: string
  timeoutSec: number
  hash: string
  status: 'pending' | 'approved' | 'declined'
  canApprove?: boolean
}

export interface ScheduleDetail {
  generatedAt: string
  /** The IANA zone of the computer, so a viewer elsewhere can say which clock the times are on. */
  zone: string
  bot: string
  /** Its session is running now. */
  running: boolean
  name: string
  /** Relative to the bot's folder. */
  file: string
  /** The prompt's first line, when the prompt says more than that. */
  lead: string | null
  cron: string | null
  at?: string | null
  ran?: string | null
  missed?: string | null
  starts?: string | null
  ends?: string | null
  count?: number | null
  runCount?: number | null
  ended?: boolean
  invalid?: string | null
  /** `enabled: false` in the file: paused, it does not run by itself. */
  paused: boolean
  human: string
  /** The next few run times, ISO; none while paused. */
  next: string[]
  delivery: Delivery
  check?: ScheduleCheckDetail
  settings: ScheduleSetting[]
  /** The prompt, secrets masked, at most MAX_PROMPT_BYTES. */
  prompt: string
  truncated: boolean
  /** The file's size in bytes. */
  size: number
  lastRun?: LastRun
  /** Not a file: a schedule seeyourai itself runs. `note` says why it is on, off or skipped. */
  builtIn?: { note: string; enabled: boolean }
  /** The days the runs below cover. */
  days: number
  counts: Tally
  lastDay: Tally
  /** Newest first, at most MAX_RUNS. */
  runs: RunView[]
}

/** The first line of a prompt in plain text (a heading's `#` marks dropped), or null. */
export function leadLine(body: string): string | null {
  const first = body.split(/\r?\n/).find(l => l.trim())
  if (!first) return null
  const text = first.trim().replace(/^#{1,6}\s+/, '')
  return text.length > LEAD_CHARS ? `${text.slice(0, LEAD_CHARS - 1).trimEnd()}…` : text
}

/** `text` cut to at most `max` bytes, at a line end when one is near, never inside a character. */
export function clipBytes(text: string, max: number): { text: string; clipped: boolean } {
  const bytes = Buffer.from(text)
  if (bytes.length <= max) return { text, clipped: false }
  const cut = bytes.subarray(0, max).toString('utf8').replace(/�+$/, '')
  const nl = cut.lastIndexOf('\n')
  return { text: (nl > cut.length * 0.75 ? cut.slice(0, nl) : cut).trimEnd(), clipped: true }
}

const KNOWN: Record<string, (value: string) => { label: string; text: string }> = {
  enabled: v => ({
    label: 'Paused',
    text: v.toLowerCase() === 'false' ? 'Yes: it does not run by itself until it is resumed' : `"${v}" does nothing: only "false" is read`,
  }),
  ack: v => ({
    label: 'Says when it is done',
    text: v === 'required'
      ? 'Required: the agent is asked to report back when it finishes (only when the schedule is sent by channel)'
      : `"${v}" does nothing: only "required" is read`,
  }),
  when: v => ({
    label: 'Check before it runs',
    text: `The command "${v}" runs first, in the agent's folder. The agent is woken only when it exits 0.`,
  }),
  when_timeout: v => ({
    label: 'Check time limit',
    text: `${v} seconds. A missing or invalid value is 60. The most is 3600.`,
  }),
}

const TRIGGER_KEYS = new Set(['cron', 'at', 'repeat', 'until', 'ran', 'missed', 'starts', 'ends', 'count', 'runs', 'window_ended'])

/** The lines of the frontmatter other than `cron`/`at`/`ran`/`missed`, each in plain words. */
export function settingsOf(fm: Record<string, string>): ScheduleSetting[] {
  const out: ScheduleSetting[] = []
  for (const [key, value] of Object.entries(fm)) {
    if (TRIGGER_KEYS.has(key)) continue
    const known = KNOWN[key]
    out.push(known ? { key, used: true, ...known(value) } : { key, label: key, text: value, used: false })
  }
  return out
}

export interface DetailInput {
  bot: string
  running: boolean
  name: string
  /** The start of the file: at most MAX_PROMPT_BYTES + READ_MARGIN bytes. */
  text: string
  /** The whole file's size. */
  size: number
  now: Date
  /** The computer's IANA zone (default: this computer's). */
  zone?: string
  delivery: Delivery
  check?: ScheduleCheckDetail
  lastRun?: LastRun
  days: number
  history: ScheduleHistory
}

/** The detail of one schedule. Nothing in it that came from the file is unmasked. */
export function buildScheduleDetail(i: DetailInput): ScheduleDetail {
  const paused = isPaused(i.text)
  const countRaw = parseCountFrontmatter(i.text)
  const t = describeTrigger({
    cron: parseCronFrontmatter(i.text),
    at: parseAtFrontmatter(i.text),
    repeat: parseRepeatFrontmatter(i.text),
    until: parseUntilFrontmatter(i.text),
    ran: parseRanFrontmatter(i.text),
    missed: parseMissedFrontmatter(i.text),
    starts: parseStartsFrontmatter(i.text),
    ends: parseEndsFrontmatter(i.text),
    count: countRaw === null ? null : (parseCountValue(countRaw) ?? Number.NaN),
    runs: parseRunsValue(parseRunsFrontmatter(i.text)),
    paused,
    now: i.now,
    nextCount: NEXT_COUNT,
  })
  const masked = maskSecrets(i.text)
  const body = scheduleBody(masked)
  const prompt = clipBytes(body, MAX_PROMPT_BYTES)
  const lead = leadLine(body)
  return {
    generatedAt: i.now.toISOString(),
    zone: i.zone ?? computerZone(),
    bot: i.bot,
    running: i.running,
    name: i.name,
    file: scheduleFileOf(i.name),
    lead: lead && lead !== body.trim() ? lead : null,
    cron: t.cron,
    ...(t.at ? { at: t.at } : {}),
    ...(t.ran ? { ran: t.ran } : {}),
    ...(t.missed ? { missed: t.missed } : {}),
    ...(t.starts ? { starts: t.starts } : {}),
    ...(t.ends ? { ends: t.ends } : {}),
    ...(t.count !== undefined && t.count !== null ? { count: t.count } : {}),
    ...(t.runs !== undefined && t.runs !== null ? { runCount: t.runs } : {}),
    ...(t.ended ? { ended: true } : {}),
    ...(t.invalid ? { invalid: t.invalid } : {}),
    paused,
    human: t.human,
    next: t.next,
    delivery: i.delivery,
    ...(i.check ? { check: i.check } : {}),
    settings: settingsOf(frontmatter(masked)),
    prompt: prompt.text,
    // Cut by the cap, or the file is longer than what was read.
    truncated: prompt.clipped || i.size > MAX_PROMPT_BYTES + READ_MARGIN,
    size: i.size,
    ...(i.lastRun ? { lastRun: i.lastRun } : {}),
    days: i.days,
    counts: i.history.counts,
    lastDay: i.history.lastDay,
    runs: i.history.recent,
  }
}
