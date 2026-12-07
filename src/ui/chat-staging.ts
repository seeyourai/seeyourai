// Files staged in the chat composer (picked, pasted or dropped). Send uploads them and the caption
// TOGETHER as one message (POST …/attach). A picture is staged with a thumbnail, any other file
// as a chip (name and size). No DOM: the component passes URL.createObjectURL and revokes each url
// when its item leaves the list.

/** What staging needs from a File. */
export interface StageFile { name: string; size: number; type: string }

export interface Staged<F extends StageFile = StageFile> {
  key: string
  file: F
  /** 'image' has a thumbnail; 'video' and 'file' are shown as chips (a video can be played full size). */
  kind: 'image' | 'video' | 'file'
  /** Object URL for a picture or video (revoked when it leaves the list); '' for a file. */
  url: string
}

/** Is this a picture the page can draw a thumbnail of? */
export const isStagedImage = (f: StageFile): boolean => String(f.type || '').startsWith('image/')

/** Is this a video the viewer can play? */
export const isStagedVideo = (f: StageFile): boolean => String(f.type || '').startsWith('video/')

/** The staged pictures and videos as viewer items, in order (so the viewer can step between them). */
export function stagedViewerItems(list: readonly Staged[]): { key: string; url: string; kind: 'image' | 'video'; name: string }[] {
  return list.flatMap(x => (x.kind === 'file' || !x.url ? [] : [{ key: x.key, url: x.url, kind: x.kind, name: x.file.name }]))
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

/** Add picked files, of any type. What would break the count or size cap is named in `error`,
 *  never silently dropped. `makeUrl` is called for pictures only. */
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
    if (out.length >= maxFiles) { refused.push(`${f.name} (max ${maxFiles} per message)`); continue }
    if (total + (f.size || 0) > maxBytes) { refused.push(`${f.name} (over ${Math.round(maxBytes / 1e6)}MB in total)`); continue }
    total += f.size || 0
    const kind = isStagedImage(f) ? 'image' : isStagedVideo(f) ? 'video' : 'file'
    out.push({ key: `s${++seq}`, file: f, kind, url: kind === 'file' ? '' : makeUrl(f) })
  }
  return { list: out, error: refused.length ? `Not added: ${refused.join(', ')}` : '' }
}

/** Add what a paste or a drop held (chat-transfer.ts): its files, and a note for each folder, which cannot be sent. */
export function addTransferred<F extends StageFile>(
  list: Staged<F>[],
  got: { files: F[]; folders: string[] },
  makeUrl: (f: F) => string,
  limits: { maxFiles?: number; maxBytes?: number } = {},
): StageResult<F> {
  const r = addStaged(list, got.files, makeUrl, limits)
  if (!got.folders.length) return r
  const folders = got.folders.map(n => `${n} (a folder)`).join(', ')
  return { list: r.list, error: r.error ? `${r.error}, ${folders}` : `Not added: ${folders}` }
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
