// What a schedule file (`schedules/<name>.md`) says: its `cron:` or `at:` line and its instructions.
// The tick, the run and the dashboard all read a schedule through these helpers.

/** A leading and a trailing double quote, each on its own (not as a pair), then the same for single quotes. */
function stripQuotes(s: string): string {
  let out = s.replace(/^"/, '').replace(/"$/, '')
  out = out.replace(/^'/, '').replace(/'$/, '')
  return out
}

/** The first `key:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if absent. */
export function parseFrontmatterKey(text: string, key: string): string | null {
  const prefix = `${key}:`
  let fenceCount = 0
  for (const line of text.split(/\r?\n/)) {
    if (line === '---') {
      fenceCount++
      continue
    }
    if (fenceCount === 1 && line.startsWith(prefix)) {
      const value = line.slice(prefix.length).replace(/^\s+/, '')
      return stripQuotes(value)
    }
  }
  return null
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

/** The local minute a run was due, as its header line says it: `2026-01-07 09:00`. */
export function tickStamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
