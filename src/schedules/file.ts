// What a schedule file (`schedules/<name>.md`) says: its `cron:` or `at:` line, an optional
// `when:` check, and its instructions. The tick, the run and the dashboard all read a schedule
// through these helpers.

import { parseFrontmatterKey, rawFrontmatterKey } from '../lib/core/frontmatter-key.ts'

export { parseFrontmatterKey }

/**
 * A command without the one pair of quotes written around ALL of it. A quote that belongs to the command stays:
 * `awk '{print $4}'` ends with one, and `"$A" = "$B"` starts and ends with two that are not a pair.
 */
function unwrapCommand(s: string): string {
  const pair = /^"((?:[^"\\]|\\.)*)"$/.exec(s) ?? /^'([^']*)'$/.exec(s)
  return pair ? pair[1]! : s
}

/** The `cron:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if there is none. */
export const parseCronFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'cron')

/** The `at:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if there is none. */
export const parseAtFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'at')

/** The `ran:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if there is none. */
export const parseRanFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'ran')

/** The `missed:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if there is none. */
export const parseMissedFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'missed')

/** The `starts:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if there is none. */
export const parseStartsFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'starts')

/** The `ends:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if there is none. */
export const parseEndsFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'ends')

/** The `count:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if there is none. */
export const parseCountFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'count')

/** The `runs:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if there is none. */
export const parseRunsFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'runs')

/** The `repeat:` rule, unquoted, or null. A calendar repeat cron cannot say (src/calendar). */
export const parseRepeatFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'repeat')

/** The `until:` clock (`HH:MM`), unquoted, or null. When the run's window closes. */
export const parseUntilFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'until')

/** The `window_ended:` stamp, unquoted, or null. Set once, when the wrap-up was queued. */
export const parseWindowEndedFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'window_ended')

/** The `window_start:` stamp, unquoted, or null. The last start that was delivered, for the wrap-up. */
export const parseWindowStartFrontmatter = (text: string): string | null => parseFrontmatterKey(text, 'window_start')

/** The `when:` command (one pair of quotes around all of it is dropped), or null when the schedule has no check. Blank is none. */
export function parseWhen(text: string): string | null {
  const value = unwrapCommand(rawFrontmatterKey(text, 'when')?.trim() ?? '').trim()
  return value ? value : null
}

/** How long the check may run, in seconds. Absent or unusable is 60; never more than an hour. */
export function whenTimeoutSec(text: string): number {
  const raw = parseFrontmatterKey(text, 'when_timeout')
  if (raw === null) return 60
  const n = Number(raw.trim())
  if (!Number.isInteger(n) || n < 1) return 60
  return Math.min(n, 3600)
}

/** Does the frontmatter say `enabled: false`: a paused schedule. Absent, or anything else, is on. */
export function isPaused(text: string): boolean {
  return parseFrontmatterKey(text, 'enabled')?.trim().toLowerCase() === 'false'
}

/** The instructions of a schedule: everything after the frontmatter. What a run injects and
 *  what the dashboard shows. */
export function scheduleBody(text: string): string {
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() === '---') {
    const end = lines.indexOf('---', 1)
    if (end !== -1) return lines.slice(end + 1).join('\n').trim()
  }
  return text.trim()
}

