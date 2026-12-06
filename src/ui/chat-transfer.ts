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
  const fromFiles = dt?.files ? Array.from(dt.files) : []
  const all = fromFiles.length
    ? fromFiles
    : items.flatMap(it => (it.kind === 'file' ? [it.getAsFile()] : [])).filter((f): f is F => f !== null)
  const files = all.filter(f => !dirNames.has((f as { name?: string }).name ?? ''))
  return { files, folders }
}

/** Is a drag carrying files (as against text or a link)? */
export function dragHasFiles(dt: Pick<TransferLike<unknown>, 'types'> | null | undefined): boolean {
  return !!dt?.types && Array.from(dt.types).includes('Files')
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
