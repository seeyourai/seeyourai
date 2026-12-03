// Code in a chat message, shown as a monospace block with a Copy button. A block is
//   - anything between ``` fences; a fence never closed is NOT a block, so it can't swallow the
//     rest of the message;
//   - consecutive lines that start with `$ ` or `sudo `. Copy drops the `$ `.

export type CodePart = { kind: 'text'; text: string } | { kind: 'code'; code: string; copy: string; lang?: string }

const FENCE_RE = /^\s*```\s*([A-Za-z0-9_+.#-]*)\s*$/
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
      let close = -1
      for (let j = i + 1; j < lines.length; j++) if (/^\s*```\s*$/.test(lines[j]!)) { close = j; break }
      if (close > i) {
        flush()
        const code = lines.slice(i + 1, close).join('\n')
        if (code.trim()) out.push({ kind: 'code', code, copy: code, ...(fence[1] ? { lang: fence[1] } : {}) })
        i = close
        continue
      }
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
