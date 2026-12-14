// Files that arrive in the composer by paste or drag-and-drop. Pure: the page hands over what a
// ClipboardEvent / DragEvent's `clipboardData` / `dataTransfer` holds, and gets files back.

/** The part of a DataTransfer this needs (so a test can pass a plain object). */
export interface TransferLike<F> {
  files?: ArrayLike<F> | null
  items?: ArrayLike<{
    kind: string
    getAsFile(): F | null
    webkitGetAsEntry?: () => { isDirectory: boolean; name: string } | null
  }> | null
  types?: ArrayLike<string> | Iterable<string> | null
}

export interface Transferred<F> {
  files: F[]
  /** Names of folders that came along: a folder cannot be sent. */
  folders: string[]
}

const sig = (f: unknown): string => { const x = f as { name?: string; size?: number; type?: string }; return `${x.name ?? ''}|${x.size ?? 0}|${x.type ?? ''}` }

/** The files in a paste or a drop. A clipboard screenshot is one image file; a copied file is a file. */
export function filesFromTransfer<F>(dt: TransferLike<F> | null | undefined): Transferred<F> {
  const folders: string[] = []
  const items = dt?.items ? Array.from(dt.items) : []
  // A folder shows up in `files` as an empty file with no type; the entry says what it is.
  const dirNames = new Set<string>()
  for (const it of items) {
    if (it.kind !== 'file') continue
    const entry = it.webkitGetAsEntry?.()
    if (entry?.isDirectory) { dirNames.add(entry.name); folders.push(entry.name) }
  }
  // `files` can be empty or short while `items` holds the image (a Chrome screenshot copy, an image
  // copied from a page, the macOS screenshot thumbnail dragged in), so read both and drop repeats.
  const all: F[] = dt?.files ? Array.from(dt.files) : []
  const seen = new Set(all.map(sig))
  for (const it of items) {
    if (it.kind !== 'file') continue
    const file = it.getAsFile()
    if (file === null || seen.has(sig(file))) continue
    seen.add(sig(file))
    all.push(file)
  }
  const files = all.filter(f => !dirNames.has((f as { name?: string }).name ?? ''))
  return { files, folders }
}

/** Is a drag carrying files (as against text or a link)? */
export function dragHasFiles(dt: Pick<TransferLike<unknown>, 'types' | 'items'> | null | undefined): boolean {
  if (dt?.types && Array.from(dt.types).includes('Files')) return true
  // Some drags (a screenshot thumbnail) list the file only as an item.
  return !!dt?.items && Array.from(dt.items).some(it => it.kind === 'file')
}

/**
 * The count of drag-enters not yet matched by a leave. Moving over a child fires leave on the
 * parent after enter on the child, so the highlight is on while this is above 0.
 */
export function dragDepth(depth: number, ev: 'enter' | 'leave' | 'drop'): number {
  if (ev === 'enter') return depth + 1
  if (ev === 'drop') return 0
  return Math.max(0, depth - 1)
}
