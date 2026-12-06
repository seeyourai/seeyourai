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
