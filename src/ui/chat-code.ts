// Code in a chat message, shown as a monospace block with a Copy button. A block is
//   - anything between ``` or ~~~ fences (three or more; the closing one is the same mark and at
//     least as long; a fence indented inside a list is taken out of its indent). A fence never
//     closed runs to the end of the message, as it does while a reply is still being written;
//   - consecutive lines that start with `$ ` or `sudo `. Copy drops the `$ `.

export type CodePart = { kind: 'text'; text: string } | { kind: 'code'; code: string; copy: string; lang?: string }

// An opening fence: its indent, the mark, and the first word after it (the language).
const FENCE_RE = /^([ \t]*)(`{3,}|~{3,})[ \t]*([A-Za-z0-9_+.#-]*)[^`\n]*$/
const SHELL_RE = /^\s*(?:\$ |sudo )/

/** Split `text` into plain runs and code blocks, in order. Empty plain runs are dropped. */
export function splitCode(text: string): CodePart[] {
  const lines = String(text ?? '').split('\n')
  const out: CodePart[] = []
  let buf: string[] = []
  const flush = () => {
    const t = buf.join('\n')
    if (t.trim()) out.push({ kind: 'text', text: t.replace(/^\n+|\n+$/g, '') })
    buf = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = FENCE_RE.exec(line)
    if (fence) {
      const mark = fence[2]!
      const closer = new RegExp(`^\\s*${mark[0] === '`' ? '`' : '~'}{${mark.length},}\\s*$`)
      let close = lines.length
      for (let j = i + 1; j < lines.length; j++) if (closer.test(lines[j]!)) { close = j; break }
      const indent = fence[1]!.length
      const code = lines.slice(i + 1, close).map(l => l.slice(Math.min(indent, l.length - l.trimStart().length))).join('\n')
      flush()
      if (code.trim()) out.push({ kind: 'code', code, copy: code, ...(fence[3] ? { lang: fence[3] } : {}) })
      i = close
      continue
    }
    if (SHELL_RE.test(line)) {
      let j = i
      while (j < lines.length && SHELL_RE.test(lines[j]!)) j++
      flush()
      const block = lines.slice(i, j).map(l => l.trim())
      out.push({ kind: 'code', code: block.join('\n'), copy: block.map(l => l.replace(/^\$ /, '')).join('\n') })
      i = j - 1
      continue
    }
    buf.push(line)
  }
  flush()
  // No code at all: the text exactly as it was (nothing trimmed).
  if (!out.some(p => p.kind === 'code')) return String(text ?? '').trim() ? [{ kind: 'text', text: String(text) }] : []
  return out
}

export type InlinePart = { kind: 'text'; text: string } | { kind: 'code'; code: string }

/**
 * `text` as plain runs and `inline code` spans, in order. A span opens with a run of backticks
 * and ends at the next run of the same length on the same line, so ``like `this` `` holds a
 * backtick. One that is never closed stays as the text it is. One space inside each end of a
 * span that has text between is dropped (the way Markdown writes a span that starts with a backtick).
 */
export function splitInlineCode(text: string): InlinePart[] {
  const out: InlinePart[] = []
  let plain = ''
  let i = 0
  while (i < text.length) {
    if (text[i] !== '`') { plain += text[i++]; continue }
    let n = 1
    while (text[i + n] === '`') n++
    const eol = text.indexOf('\n', i)
    const end = eol < 0 ? text.length : eol
    let j = i + n
    let close = -1
    while (j < end) {
      if (text[j] !== '`') { j++; continue }
      let m = 1
      while (text[j + m] === '`') m++
      if (m === n) { close = j; break }
      j += m
    }
    let inner = close > 0 ? text.slice(i + n, close) : ''
    if (close < 0 || !inner.trim()) { plain += text.slice(i, i + n); i += n; continue }
    if (inner.length > 2 && inner.startsWith(' ') && inner.endsWith(' ')) inner = inner.slice(1, -1)
    if (plain) { out.push({ kind: 'text', text: plain }); plain = '' }
    out.push({ kind: 'code', code: inner })
    i = close + n
  }
  if (plain) out.push({ kind: 'text', text: plain })
  return out
}

/** `text` with the marks of code taken off, for a one-line preview: spans lose their backticks, fence lines go. */
export function stripCodeMarks(text: string): string {
  const kept = String(text ?? '').split('\n').filter(l => !FENCE_RE.test(l)).join('\n')
  return splitInlineCode(kept).map(p => (p.kind === 'code' ? p.code : p.text)).join('')
}

/** `text` as plain words for a one-line preview: code marks, headings, emphasis, quote and list markers, and link syntax (kept: the link text) taken off. */
export function stripMarkdown(text: string): string {
  return stripCodeMarks(text).split('\n')
    .map(l => l.replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, '').replace(/^\s*[-*_]{3,}\s*$/, ''))
    .join('\n')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/(?<![\w])__(.+?)__(?![\w])/g, '$1').replace(/\*(?=\S)(.+?)(?<=\S)\*/g, '$1').replace(/(?<![\w])_(?=\S)(.+?)(?<=\S)_(?![\w])/g, '$1').replace(/~~(.+?)~~/g, '$1')
    .replace(/\s*\n\s*/g, ' ').trim()
}
