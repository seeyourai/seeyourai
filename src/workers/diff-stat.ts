// What a `--repo` job's commits changed, in numbers: files changed, lines added and removed, and the biggest files
// with their own counts. Never file contents. The WORKER works it out from the commits it packs (job-bundle.ts,
// `git diff --numstat` against the commit the job started from, inside the same sandbox); the primary keeps it on
// the job record after cleaning and capping it again (`cleanDiffStat`): it came over the wire, so it is data.
// Shown by `seeyourai job status`, the job-ended notice and mail (job-notice.ts, job-notice-send.ts) and the card's
// closing note (job-card.ts).

/** One file in the stat: lines added and removed, or null for both when git counts it as binary. */
export interface DiffStatFile { path: string; add: number | null; del: number | null }
export interface DiffStat {
  files: number
  insertions: number
  deletions: number
  /** The biggest changes first, at most DIFF_STAT_TOP. */
  top: DiffStatFile[]
}

export const DIFF_STAT_TOP = 10
/** The most the stat may weigh as JSON: long paths are cut, then files dropped, until it fits. */
export const DIFF_STAT_MAX_BYTES = 2048
const PATH_MAX = 200
const COUNT_MAX = 1e9

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= COUNT_MAX ? v : null)

/** A path as the stat keeps it: one line, no control characters, at most PATH_MAX characters (cut in the middle). */
export function cleanPath(p: string, max = PATH_MAX): string {
  // eslint-disable-next-line no-control-regex
  const t = p.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '?').trim()
  if (t.length <= max) return t
  const half = Math.floor((max - 1) / 2)
  return `${t.slice(0, half)}…${t.slice(t.length - (max - 1 - half))}`
}

const weight = (f: DiffStatFile) => (f.add ?? 0) + (f.del ?? 0)

/** Cut until the JSON is at most DIFF_STAT_MAX_BYTES: paths first (to 80 characters), then the smallest files. Totals stay. */
function cap(s: DiffStat): DiffStat {
  const size = (x: DiffStat) => new TextEncoder().encode(JSON.stringify(x)).length
  let out = s
  if (size(out) > DIFF_STAT_MAX_BYTES) out = { ...out, top: out.top.map(f => ({ ...f, path: cleanPath(f.path, 80) })) }
  while (out.top.length && size(out) > DIFF_STAT_MAX_BYTES) out = { ...out, top: out.top.slice(0, -1) }
  return out
}

/**
 * The stat from `git diff --numstat -z --no-renames <base> <head>`: one `add TAB del TAB path NUL` per file, with `-`
 * for both counts on a binary file. Anything that does not read as that is skipped, never guessed.
 */
export function parseNumstat(out: string): DiffStat {
  const all: DiffStatFile[] = []
  for (const rec of out.split('\0')) {
    const m = /^\n?(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(rec)
    if (!m) continue
    const add = m[1] === '-' ? null : Math.min(Number(m[1]), COUNT_MAX)
    const del = m[2] === '-' ? null : Math.min(Number(m[2]), COUNT_MAX)
    all.push({ path: cleanPath(m[3]!), add, del })
  }
  const insertions = all.reduce((n, f) => n + (f.add ?? 0), 0)
  const deletions = all.reduce((n, f) => n + (f.del ?? 0), 0)
  const top = [...all].sort((a, b) => weight(b) - weight(a) || a.path.localeCompare(b.path)).slice(0, DIFF_STAT_TOP)
  return cap({ files: all.length, insertions, deletions, top })
}

/** The stat as the primary keeps it, from what a worker sent; undefined when it is not one. Counts are checked, paths cleaned, the size capped. */
export function cleanDiffStat(v: unknown): DiffStat | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const files = count(o.files), insertions = count(o.insertions), deletions = count(o.deletions)
  if (files === null || insertions === null || deletions === null || !Array.isArray(o.top)) return undefined
  const top: DiffStatFile[] = []
  for (const f of o.top.slice(0, DIFF_STAT_TOP)) {
    const r = f as Record<string, unknown> | null
    if (!r || typeof r.path !== 'string' || !r.path.trim()) continue
    const add = r.add === null ? null : count(r.add)
    const del = r.del === null ? null : count(r.del)
    if ((add === null) !== (r.add === null) || (del === null) !== (r.del === null)) continue
    top.push({ path: cleanPath(r.path), add, del })
  }
  return cap({ files, insertions, deletions, top })
}

/** "3 files changed, +120 -14". */
export function diffStatSummary(s: DiffStat): string {
  return `${s.files} file${s.files === 1 ? '' : 's'} changed, +${s.insertions} -${s.deletions}`
}

/** One line per top file: "+80 -2  src/app.ts" ("binary" for a binary file), then "and N more files" when some are not listed. */
export function diffStatFileLines(s: DiffStat): string[] {
  const lines = s.top.map(f => `${f.add === null && f.del === null ? 'binary' : `+${f.add ?? 0} -${f.del ?? 0}`}  ${f.path}`)
  const more = s.files - s.top.length
  if (more > 0) lines.push(`and ${more} more file${more === 1 ? '' : 's'}`)
  return lines
}

/** The summary, then the file lines indented: the block the card note, the mail and `job status` show. */
export function diffStatBlock(s: DiffStat, indent = '  '): string {
  return [diffStatSummary(s), ...diffStatFileLines(s).map(l => `${indent}${l}`)].join('\n')
}
