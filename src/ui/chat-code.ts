// Code in a chat message, shown as a monospace block with a Copy button. A block is
//   - anything between ``` or ~~~ fences (three or more; the closing one is the same mark and at
//     least as long; a fence indented inside a list is taken out of its indent). A fence never
//     closed runs to the end of the message, as it does while a reply is still being written;
//   - consecutive lines that start with `$ ` or `sudo `. Copy drops the `$ `.

import { FENCE_RE } from '../lib/core/plain-words.ts'

export type CodePart = { kind: 'text'; text: string } | { kind: 'code'; code: string; copy: string; lang?: string }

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

// Inline code and the plain words of a message live in lib/core, so the server's previews use the same rules.
export { type InlinePart, splitInlineCode, stripCodeMarks, stripMarkdown } from '../lib/core/plain-words.ts'
