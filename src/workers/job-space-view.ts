// How much room a computer's job folders take and what is kept, for the pages. Pure (no files, no Node); what measures
// it is job-space.ts.

export interface Sized { n: number; bytes: number }

export interface JobSpace {
  /** The job folders in all (running, kept and other). */
  bytes: number
  /** A walk stopped at its cap: the numbers are "at least". */
  partial: boolean
  /** Folders of jobs that run now. */
  running: Sized
  /** Folders kept because work in them did not reach the main computer. */
  kept: Sized
  /** Anything else there: what an ended job left, and what the program does not recognise. */
  other: Sized
  /** The shared copies of repos (a worker), or the job records (the main computer). */
  copiesBytes?: number
  recordsBytes?: number
  measuredAt: number
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

/** The figures as another computer sent them, or undefined when they are not that. */
export function parseJobSpace(v: unknown): JobSpace | undefined {
  const r = v as Record<string, unknown> | null | undefined
  const sized = (x: unknown): Sized | null => { const s = x as Record<string, unknown> | null; return s && num(s.n) && num(s.bytes) ? { n: s.n, bytes: s.bytes } : null }
  const running = sized(r?.running), kept = sized(r?.kept), other = sized(r?.other)
  if (!r || !num(r.bytes) || !num(r.measuredAt) || !running || !kept || !other) return undefined
  return { bytes: r.bytes, partial: r.partial === true, running, kept, other, measuredAt: r.measuredAt, ...(num(r.copiesBytes) ? { copiesBytes: r.copiesBytes } : {}), ...(num(r.recordsBytes) ? { recordsBytes: r.recordsBytes } : {}) }
}

const size = (b: number): string => b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`

/** One or two plain lines. */
export function jobSpaceLines(s: JobSpace, keptDays = 3): string[] {
  const parts = [
    ...(s.running.n ? [`${size(s.running.bytes)} for ${s.running.n} running ${s.running.n === 1 ? 'job' : 'jobs'}`] : []),
    ...(s.other.n ? [`${size(s.other.bytes)} of other files`] : []),
  ]
  const beside = [
    ...(s.copiesBytes !== undefined ? [`Repo copies: ${size(s.copiesBytes)}.`] : []),
    ...(s.recordsBytes !== undefined ? [`Job records: ${size(s.recordsBytes)}.`] : []),
  ]
  return [
    [`Jobs folder: ${s.partial ? 'at least ' : ''}${size(s.bytes)}${parts.length ? ` (${parts.join(', ')})` : ''}.`, ...beside].join(' '),
    s.kept.n
      ? `Kept: ${s.kept.n} ${s.kept.n === 1 ? 'folder' : 'folders'} (${size(s.kept.bytes)}) with work that did not reach the main computer, for ${keptDays} days.`
      : 'Kept: nothing. A finished job\'s folder is deleted once its work is delivered.',
  ]
}
