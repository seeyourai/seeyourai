// How an opened file on the Package page is shown: Rendered (Markdown) or Raw (the exact text). A .md file opens Rendered,
// anything else (.json, ...) opens Raw and has no switch. One choice is kept for the browser session and shared by every
// file: choosing Raw on one note means the next .md opens Raw too. Storage is passed in (the page gives sessionStorage),
// so this is plain text in, text out, and every call survives storage that is missing or refuses.

export type FileViewMode = 'rendered' | 'raw'

export interface ModeStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

const KEY = 'sya:package-file-mode'

/** True for a Markdown file by its name (.md or .markdown, any case). */
export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path)
}

/** The mode a file opens in when nothing was chosen yet: Rendered for Markdown, Raw for everything else. */
export function defaultMode(path: string): FileViewMode {
  return isMarkdownPath(path) ? 'rendered' : 'raw'
}

/** The mode chosen earlier in this session; nothing when none was, or storage cannot be read. */
export function readMode(store: ModeStore | null | undefined): FileViewMode | undefined {
  try {
    const v = store?.getItem(KEY)
    return v === 'rendered' || v === 'raw' ? v : undefined
  } catch { return undefined }
}

/** Remembers the choice for the session; losing it is harmless. */
export function writeMode(store: ModeStore | null | undefined, mode: FileViewMode): void {
  try { store?.setItem(KEY, mode) } catch { /* not remembered */ }
}

/** The mode a file opens in: only Markdown follows the remembered choice; the rest is always Raw. */
export function modeFor(path: string, remembered: FileViewMode | undefined): FileViewMode {
  return isMarkdownPath(path) ? (remembered ?? 'rendered') : 'raw'
}

const FRONT_MATTER = /^﻿?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/

/** The YAML front matter block at the very start of a text (shown as plain text, never as Markdown) and the body after it. */
export function splitFrontMatter(text: string): { front: string | null; body: string } {
  const m = FRONT_MATTER.exec(text)
  if (!m) return { front: null, body: text }
  return { front: m[1] ?? '', body: text.slice(m[0].length) }
}
