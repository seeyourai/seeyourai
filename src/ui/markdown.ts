// A small, safe Markdown reader for a card's description and notes: text in, a list of blocks out,
// which components/Markdown.tsx draws as React elements. Nothing here makes HTML, and a link is
// only ever an http, https or mailto address, so a card written by anyone cannot run anything.
// It reads what Backlog.md cards hold: headings, paragraphs, bullet / numbered / checkbox lists,
// fenced code, quotes, rules, and inline code, bold, italic and links (also bare web addresses).
// A nested list is read flat, and anything it does not know is plain text. DOM-free.

export type Inline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'strong'; kids: Inline[] }
  | { t: 'em'; kids: Inline[] }
  | { t: 'link'; href: string; kids: Inline[] }

export interface ListItem { kids: Inline[]; /** A `[ ]` or `[x]` item: whether it is ticked. */ checked?: boolean }

export type Block =
  | { t: 'heading'; level: 1 | 2 | 3 | 4; kids: Inline[] }
  | { t: 'p'; kids: Inline[] }
  | { t: 'list'; ordered: boolean; items: ListItem[] }
  | { t: 'code'; text: string; lang?: string }
  | { t: 'quote'; kids: Inline[] }
  | { t: 'hr' }

/** An address a link may have: http, https or mailto, nothing else (not `javascript:`, not `data:`). Null when it is not one. */
export function safeHref(raw: string): string | null {
  const s = raw.trim()
  if (/^mailto:[^\s<>"]+$/i.test(s)) return s
  try {
    const u = new URL(s)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

// One token of an inline run, tried in this order at each position.
const TOKENS: { re: RegExp; make: (m: RegExpExecArray) => Inline | null }[] = [
  { re: /^`([^`\n]+)`/, make: m => ({ t: 'code', text: m[1]! }) },
  { re: /^\*\*([^*\n]+?)\*\*/, make: m => ({ t: 'strong', kids: inlines(m[1]!) }) },
  { re: /^__([^_\n]+?)__/, make: m => ({ t: 'strong', kids: inlines(m[1]!) }) },
  { re: /^\*([^*\s][^*\n]*?)\*/, make: m => ({ t: 'em', kids: inlines(m[1]!) }) },
  { re: /^\b_([^_\s][^_\n]*?)_\b/, make: m => ({ t: 'em', kids: inlines(m[1]!) }) },
  { re: /^\[([^\]\n]+)\]\(([^)\s]+)\)/, make: m => { const href = safeHref(m[2]!); return href ? { t: 'link', href, kids: inlines(m[1]!) } : { t: 'text', text: m[1]! } } },
  // A bare address stops before the full stop or comma that ends a sentence.
  { re: /^https?:\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?]/, make: m => { const href = safeHref(m[0]); return href ? { t: 'link', href, kids: [{ t: 'text', text: m[0] }] } : null } },
]

/** One line of text as inline parts. Unfinished marks (a lone `*`, an unclosed backtick) stay as the text they are. */
export function inlines(text: string): Inline[] {
  const out: Inline[] = []
  let plain = ''
  const flush = () => { if (plain) { out.push({ t: 'text', text: plain }); plain = '' } }
  let i = 0
  while (i < text.length) {
    const rest = text.slice(i)
    let hit: { len: number; part: Inline } | null = null
    // A mark only opens at the start of a word or after a space: `snake_case_name` is not italic.
    const opens = i === 0 || /[\s(["'>]/.test(text[i - 1]!) || text.startsWith('`', i) || text.startsWith('[', i)
    if (opens) {
      for (const tk of TOKENS) {
        const m = tk.re.exec(rest)
        if (!m) continue
        const part = tk.make(m)
        if (part) { hit = { len: m[0].length, part }; break }
      }
    }
    if (hit) { flush(); out.push(hit.part); i += hit.len } else { plain += text[i]; i++ }
  }
  flush()
  return out
}

const FENCE = /^\s*```\s*([A-Za-z0-9_+.#-]*)\s*$/
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/
const ITEM = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/
const QUOTE = /^\s*>\s?(.*)$/
const TICK = /^\[([ xX])\]\s+(.*)$/
const COMMENT_LINE = /^\s*<!--.*-->\s*$/

/** The blocks of a Markdown text, in order. Empty text is no blocks. */
export function parseMarkdown(text: string): Block[] {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let para: string[] = []
  const endPara = () => { if (para.length) { out.push({ t: 'p', kids: inlines(para.join('\n')) }); para = [] } }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = FENCE.exec(line)
    if (fence) {
      let close = -1
      for (let j = i + 1; j < lines.length; j++) if (/^\s*```\s*$/.test(lines[j]!)) { close = j; break }
      if (close > i) {
        endPara()
        out.push({ t: 'code', text: lines.slice(i + 1, close).join('\n'), ...(fence[1] ? { lang: fence[1] } : {}) })
        i = close
        continue
      }
    }
    if (!line.trim() || COMMENT_LINE.test(line)) { endPara(); continue }
    const h = HEADING.exec(line)
    if (h) { endPara(); out.push({ t: 'heading', level: Math.min(4, h[1]!.length) as 1 | 2 | 3 | 4, kids: inlines(h[2]!) }); continue }
    if (RULE.test(line)) { endPara(); out.push({ t: 'hr' }); continue }
    const q = QUOTE.exec(line)
    if (q) {
      endPara()
      const body = [q[1]!]
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1]!)) body.push(QUOTE.exec(lines[++i]!)![1]!)
      out.push({ t: 'quote', kids: inlines(body.join('\n')) })
      continue
    }
    const it = ITEM.exec(line)
    if (it) {
      endPara()
      const ordered = !!it[2]
      const items: ListItem[] = []
      let cur: RegExpExecArray | null = it
      for (;;) {
        const tick = TICK.exec(cur![3]!)
        items.push(tick ? { kids: inlines(tick[2]!), checked: tick[1] !== ' ' } : { kids: inlines(cur![3]!) })
        const next = lines[i + 1]
        const m: RegExpExecArray | null = next === undefined ? null : ITEM.exec(next)
        if (!m || !!m[2] !== ordered) break
        cur = m
        i++
      }
      out.push({ t: 'list', ordered, items })
      continue
    }
    para.push(line.trim())
  }
  endPara()
  return out
}
