import { lstatSync, readFileSync } from 'node:fs'

/** A memory file's text: a regular file (no link) that is plain text; a binary or still encrypted one reads as empty. */
export function plainText(path: string): string {
  try {
    if (!lstatSync(path).isFile()) return ''
    const text = readFileSync(path, 'utf8')
    return /[\0\uFFFD]/.test(text) ? '' : text
  } catch { return '' }
}
