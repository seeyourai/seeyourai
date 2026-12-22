// What a job's brought-back files are called and how they are shown (workers/job-outputs.ts has the reading and the keeping).
// Pure, no file system: the dashboard draws from it too, so the list of types shown as themselves is the same on both sides.

/** The folder a job puts its files in, inside its working folder. Its `.gitignore` of `*` keeps it out of the job's commits. */
import { maskSecrets } from '../lib/core/mask-secrets.ts'

export const OUTPUT_DIR_NAME = '.seeyourai-files'

/**
 * The caps. 25 MB a file: a few minutes of screen recording, a page of screenshots, a built site zipped. 50 MB a job: the
 * same as its commits (job-bundle.ts BUNDLE_MAX_BYTES), so a job costs the primary's disk at most twice that for two weeks.
 * 20 files: enough for a set of screenshots; more than that wants a zip. What goes over is left out, by name, with the reason.
 */
export const OUTPUT_LIMITS = { fileBytes: 25 * 1024 * 1024, jobBytes: 50 * 1024 * 1024, files: 20 } as const
/** The most left-out lines kept. */
export const MAX_LEFT_OUT = 20

/** Letters, digits, `.`, `_` and `-`, at most 100, starting with a letter or digit: no path, no hidden file, nothing a shell or a URL reads twice. */
export const OUTPUT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
export const checkOutputName = (name: unknown): name is string => typeof name === 'string' && OUTPUT_NAME_RE.test(name) && !name.includes('..')

/** One name on a disk that ignores capitals (a Mac's): A.png and a.png would be one file there. */
export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** A file as it is kept with the job. `type` is decided here from the name, never by the worker or the job. */
export interface JobOutput { name: string; type: string; bytes: number; sha256: string; at: number }
/** A file the job made that did not come back, and why (our words). */
export interface OutputLeftOut { name: string; why: string }

/**
 * The only types shown as themselves in the dashboard (an <img> or a <video>): pictures and videos a browser draws without
 * running anything. SVG is left off on purpose (it can carry script). Everything else is served as a download.
 */
const SHOWN: Record<string, { type: string; kind: 'image' | 'video' }> = {
  png: { type: 'image/png', kind: 'image' }, jpg: { type: 'image/jpeg', kind: 'image' }, jpeg: { type: 'image/jpeg', kind: 'image' },
  gif: { type: 'image/gif', kind: 'image' }, webp: { type: 'image/webp', kind: 'image' },
  mp4: { type: 'video/mp4', kind: 'video' }, webm: { type: 'video/webm', kind: 'video' },
}
/** Types named for the list only (served as application/octet-stream, as a download, whatever they are). */
const NAMED: Record<string, string> = {
  zip: 'application/zip', pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', json: 'application/json', csv: 'text/csv',
  log: 'text/plain', html: 'text/html', htm: 'text/html', svg: 'image/svg+xml', mov: 'video/quicktime', gz: 'application/gzip', tar: 'application/x-tar',
}
const extOf = (name: string): string => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase() ?? ''

/** The type a name stands for (for the list), from its extension; unknown = application/octet-stream. */
export function outputType(name: string): string {
  const e = extOf(name)
  return SHOWN[e]?.type ?? NAMED[e] ?? 'application/octet-stream'
}
/** 'image' or 'video' when the dashboard may show it as itself; null = download only. */
export function shownKind(name: string): 'image' | 'video' | null {
  return SHOWN[extOf(name)]?.kind ?? null
}
/** The content type the dashboard serves a kept file with: its own for the shown list, else an opaque download. */
export function servedType(name: string): string {
  return SHOWN[extOf(name)]?.type ?? 'application/octet-stream'
}

/** "4.2 MB", "380 KB", "12 bytes". */
export function sizeWords(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} byte${n === 1 ? '' : 's'}`
}
export const filesWords = (n: number): string => `${n} file${n === 1 ? '' : 's'}`
export const filesFetchCommand = (id: string, into = '<folder>'): string => `seeyourai job fetch ${id} --files ${into}`

/** One line per file, for `job status` and the card: "demo.mp4  video/mp4  4.2 MB". */
export function outputLines(files: readonly Pick<JobOutput, 'name' | 'type' | 'bytes'>[]): string[] {
  return files.map(f => `${f.name}  ${f.type}  ${sizeWords(f.bytes)}`)
}
/** "2 images, 1 video, 1 other": counts by kind, never names (for the notice, which a chat app may turn into links). */
export function kindsWords(files: readonly Pick<JobOutput, 'name'>[]): string {
  const n = { image: 0, video: 0, other: 0 }
  for (const f of files) n[shownKind(f.name) ?? 'other']++
  const part = (k: number, one: string, many: string) => (k ? [`${k} ${k === 1 ? one : many}`] : [])
  return [...part(n.image, 'image', 'images'), ...part(n.video, 'video', 'videos'), ...part(n.other, 'other', 'others')].join(', ')
}

/** Left-out lines as the worker sent them, cleaned and capped (they came over the wire). */
export function cleanLeftOut(v: unknown): OutputLeftOut[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: OutputLeftOut[] = []
  for (const x of v.slice(0, MAX_LEFT_OUT)) {
    const r = x as { name?: unknown; why?: unknown } | null
    if (!r || typeof r.name !== 'string' || typeof r.why !== 'string') continue
    const name = r.name.replace(/[^\x21-\x7e]/g, '?').slice(0, 100)
    const why = maskSecrets(r.why.slice(0, 4_000)).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
    if (name && why) out.push({ name, why })
  }
  return out.length ? out : undefined
}
