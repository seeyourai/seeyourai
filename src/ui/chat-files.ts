// How a file shows in the chat: its icon, and the name it is saved under (its size is format.ts's `bytes`). Pure.

import { markerName } from '../lib/channels/chat-markers.ts'

/** An icon for a file name, by its extension: a hint at a glance, never a promise about the contents. */
export function fileIcon(name: string): string {
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(String(name ?? ''))?.[1]?.toLowerCase() ?? ''
  if (ext === 'pdf') return '📕'
  if (['doc', 'docx', 'odt', 'rtf', 'pages'].includes(ext)) return '📝'
  if (['xls', 'xlsx', 'ods', 'csv', 'tsv', 'numbers'].includes(ext)) return '📊'
  if (['ppt', 'pptx', 'odp', 'key'].includes(ext)) return '📽'
  if (['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar'].includes(ext)) return '🗜'
  if (['txt', 'md', 'log'].includes(ext)) return '📄'
  if (['json', 'xml', 'yaml', 'yml', 'toml', 'html', 'css', 'js', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'sh', 'sql'].includes(ext)) return '🧾'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'avif', 'bmp', 'svg'].includes(ext)) return '🖼'
  if (['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'weba'].includes(ext)) return '🎵'
  if (['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi'].includes(ext)) return '🎞'
  return '📎'
}

/** The extension in capitals ("PDF"), for a file whose size is not known; '' for none. */
export function extLabel(name: string): string {
  return /\.([A-Za-z0-9]{1,8})$/.exec(String(name ?? ''))?.[1]?.toUpperCase() ?? ''
}

/**
 * The name to put in a `download` attribute: the person's own name for the file, made safe for a
 * file system (no path, control or bidi character, none of `: * ? " < >`, no leading dot), or
 * `fallback`'s when nothing usable is left. The name is untrusted text. Render it as text, and
 * only ever here as an attribute value, never as HTML.
 */
export function safeDownloadName(name: string | undefined, fallback = 'file'): string {
  const clean = (s: string) => markerName(s).replace(/[:*?"<>~]/g, '_').replace(/^[.\s]+/, '').replace(/[.\s]+$/, '')
  return clean(String(name ?? '')) || clean(fallback) || 'file'
}

/**
 * The attachment URL with `?name=<label>` when the marker gave a display name, so the server
 * sends `Content-Disposition: attachment` with that name instead of the stored id.
 */
export function attachmentDownloadUrl(url: string, label?: string): string {
  if (!label) return url
  const clean = safeDownloadName(label, '')
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}name=${encodeURIComponent(clean)}`
}

// ---- previewing a text file inline

/** The most of a text file the chat fetches and shows: the first 64 KB, then it says so. */
export const PREVIEW_MAX_BYTES = 64 * 1024
/** Lines shown while a preview is collapsed. */
export const PREVIEW_COLLAPSED_LINES = 8
/** The most characters a collapsed preview shows. */
const PREVIEW_COLLAPSED_CHARS = 800

export type PreviewKind = 'markdown' | 'text' | 'code'

const CODE_LANG: Record<string, string> = {
  json: 'json', xml: 'xml', yaml: 'yaml', yml: 'yaml', toml: 'toml', html: 'xml', htm: 'xml', css: 'css', js: 'javascript', mjs: 'javascript',
  cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', rb: 'ruby', go: 'go', rs: 'rust',
  java: 'java', kt: 'kotlin', swift: 'swift', c: 'c', h: 'c', cpp: 'cpp', sh: 'bash', bash: 'bash', zsh: 'bash', sql: 'sql', diff: 'diff', patch: 'diff',
}

const extOf = (name: string) => /\.([A-Za-z0-9]{1,8})$/.exec(String(name ?? ''))?.[1]?.toLowerCase() ?? ''

/** What a file name's extension says about showing it as text; null for anything else (a picture, a PDF, an archive). */
export function previewKind(name: string): PreviewKind | null {
  const ext = extOf(name)
  if (ext === 'md' || ext === 'markdown') return 'markdown'
  if (ext === 'txt' || ext === 'log') return 'text'
  return ext in CODE_LANG ? 'code' : null
}

/** The language label for a code file's block ('' for a name with none). */
export function codeLang(name: string): string {
  return CODE_LANG[extOf(name)] ?? ''
}

/** The decoded text of at most `max` bytes of `bytes`; `cut` when there were more (or the server sent more than it was asked for). A multi-byte character cut in half at the end is dropped. */
export function capText(bytes: Uint8Array, max = PREVIEW_MAX_BYTES, knownMore = false): { text: string; cut: boolean } {
  const cut = knownMore || bytes.byteLength > max
  const text = new TextDecoder('utf-8').decode(bytes.subarray(0, max))
  return { text: cut ? text.replace(/\uFFFD$/, '') : text, cut }
}

/** The first lines of `text` for a collapsed preview (also at most 800 characters), and whether there is more than is shown. */
export function collapsedText(text: string, lines = PREVIEW_COLLAPSED_LINES): { text: string; more: boolean } {
  const head = text.split('\n').slice(0, lines).join('\n').slice(0, PREVIEW_COLLAPSED_CHARS)
  return { text: head, more: head.length < text.length }
}

/** Whether the start of a file is not text: a NUL byte, or mostly characters that did not decode. Looks at the first ~1 KB. */
export function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 1024)
  if (head.includes(0)) return true
  if (!head.length) return false
  const text = new TextDecoder('utf-8').decode(head)
  let bad = 0
  for (const ch of text) if (ch === '\uFFFD') bad++
  return bad / Math.max(1, text.length) > 0.3
}
