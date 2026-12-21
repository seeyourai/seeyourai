// What a permission question shows of the tool's input. Used by the card on the dashboard and by the message in chat.

/** C0/C1 controls (not tab or newline), zero-width and joiner characters, bidi embeddings, overrides and isolates, BOM. */
const HIDDEN_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB]/g

/** Text fit to show: every hidden or direction-changing character becomes a visible ⍰. */
export function displayText(s: string): string {
  return s.replace(/\r\n?/g, '\n').replace(HIDDEN_RE, '⍰')
}

/** The tool's input as an object, when the preview parses as one. */
export function parseInput(preview: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(preview)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

export const TARGETS = [['command', 'Command'], ['file_path', 'File'], ['notebook_path', 'File'], ['path', 'Path'], ['url', 'URL'], ['pattern', 'Pattern'], ['query', 'Query']] as const

/** What the card shows first (the command, the file, the URL…), and the whole input for See more. */
export function inputParts(preview: string): { label: string; main: string; full: string; more: boolean } {
  const input = parseInput(preview)
  const full = input ? JSON.stringify(input, null, 2) : preview
  if (input) {
    for (const [key, label] of TARGETS) {
      const v = input[key]
      if (typeof v === 'string' && v) return { label, main: v, full, more: Object.keys(input).length > 1 }
    }
    return { label: 'Input', main: full, full, more: false }
  }
  return { label: 'Input', main: preview, full, more: false }
}
