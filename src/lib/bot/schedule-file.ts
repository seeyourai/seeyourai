// What a schedule file (`schedules/<name>.md`) says: its `cron:` line and its instructions.
// The tick, the run and the dashboard all read a schedule through these two.

/** A leading and a trailing double quote, each on its own (not as a pair), then the same for single quotes. */
function stripQuotes(s: string): string {
  let out = s.replace(/^"/, '').replace(/"$/, '')
  out = out.replace(/^'/, '').replace(/'$/, '')
  return out
}

/** The `cron:` field of the FIRST `---`-delimited frontmatter block, unquoted; null if there is none. */
export function parseCronFrontmatter(text: string): string | null {
  const lines = text.split(/\r?\n/)
  let fenceCount = 0
  for (const line of lines) {
    if (line === '---') {
      fenceCount++
      continue
    }
    if (fenceCount === 1 && line.startsWith('cron:')) {
      const value = line.slice('cron:'.length).replace(/^\s+/, '')
      return stripQuotes(value)
    }
  }
  return null
}

/** Does the frontmatter say `enabled: false`: a paused schedule. Absent, or anything else, is on. */
export function isPaused(text: string): boolean {
  let fenceCount = 0
  for (const line of text.split(/\r?\n/)) {
    if (line === '---') {
      fenceCount++
      continue
    }
    if (fenceCount === 1 && line.startsWith('enabled:')) return stripQuotes(line.slice('enabled:'.length).trim()).toLowerCase() === 'false'
  }
  return false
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
