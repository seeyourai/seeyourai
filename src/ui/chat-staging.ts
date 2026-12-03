// Pictures staged in the chat composer. Send uploads them and the caption TOGETHER as one
// message (POST …/attach). No DOM: the component passes URL.createObjectURL and revokes each url
// when its item leaves the list.

/** What staging needs from a File. */
export interface StageFile { name: string; size: number; type: string }

export interface Staged<F extends StageFile = StageFile> {
  key: string
  file: F
  /** Thumbnail URL (an object URL in the browser). */
  url: string
}

/** Same cap as the daemon's /attach (MAX_BYTES in commands/chat-routes.ts). */
const STAGE_MAX_BYTES = 25 * 1024 * 1024
const STAGE_MAX_FILES = 10

export interface StageResult<F extends StageFile> {
  list: Staged<F>[]
  /** Why some picked files were not staged ('' = all were). */
  error: string
}

let seq = 0

/** Add picked files. Non-images and what would break the count or size cap are named in
 *  `error`, never silently dropped. */
export function addStaged<F extends StageFile>(
  list: Staged<F>[],
  files: Iterable<F>,
  makeUrl: (f: F) => string,
  limits: { maxFiles?: number; maxBytes?: number } = {},
): StageResult<F> {
  const maxFiles = limits.maxFiles ?? STAGE_MAX_FILES
  const maxBytes = limits.maxBytes ?? STAGE_MAX_BYTES
  const out = [...list]
  let total = out.reduce((n, s) => n + (s.file.size || 0), 0)
  const refused: string[] = []
  for (const f of files) {
    if (!String(f.type || '').startsWith('image/')) { refused.push(`${f.name} (not a picture)`); continue }
    if (out.length >= maxFiles) { refused.push(`${f.name} (max ${maxFiles} per message)`); continue }
    if (total + (f.size || 0) > maxBytes) { refused.push(`${f.name} (over ${Math.round(maxBytes / 1e6)}MB in total)`); continue }
    total += f.size || 0
    out.push({ key: `s${++seq}`, file: f, url: makeUrl(f) })
  }
  return { list: out, error: refused.length ? `Not added: ${refused.join(', ')}` : '' }
}

/** The list without `key`, and the removed item (so its url can be revoked). */
export function removeStaged<F extends StageFile>(list: Staged<F>[], key: string): { list: Staged<F>[]; removed: Staged<F> | null } {
  const removed = list.find(s => s.key === key) ?? null
  return { list: removed ? list.filter(s => s.key !== key) : list, removed }
}

/** What Send does with the composer's state. */
export function sendPlan(draft: string, staged: readonly Staged[]): { kind: 'none' } | { kind: 'text'; text: string } | { kind: 'attach'; caption: string } {
  const text = draft.trim()
  if (staged.length) return { kind: 'attach', caption: text }
  return text ? { kind: 'text', text } : { kind: 'none' }
}
