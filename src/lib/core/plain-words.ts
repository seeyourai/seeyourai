// A message's words without its Markdown, for where only plain text shows: a notification, a list's
// preview line. Text that only looks like Markdown (2 * 3 * 4, a file_name_here, src/*.ts) stays.

/** An opening code fence: its indent, the mark, and the first word after it (the language). */
export const FENCE_RE = /^([ \t]*)(`{3,}|~{3,})[ \t]*([A-Za-z0-9_+.#-]*)[^`\n]*$/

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

const BLOCK_MARK = /^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d{1,9}[.)]\s+)/
const RULE = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/
// A link's address, which may hold one pair of brackets of its own.
const ADDRESS = String.raw`\((?:[^()\n]|\([^()\n]*\))*\)`
const IMAGE = new RegExp(String.raw`!\[([^\]]*)\]` + ADDRESS, 'g')
const LINK = new RegExp(String.raw`\[([^\]]+)\]` + ADDRESS, 'g')
// Emphasis: the marks hug the words inside and are not part of a word or a path outside. It may run over a line break, not a blank line.
const INSIDE = String.raw`((?:(?!\n\s*\n)[\s\S])+?)`
const emphasis = (mark: string, before: string, after: string): RegExp =>
  new RegExp(`(?<!${before})${mark}(?=[^\\s*])${INSIDE}(?<=[^\\s*/])${mark}(?!${after})`, 'g')
const EMPHASIS = [
  emphasis(String.raw`\*\*\*`, String.raw`[\w*/]`, String.raw`[\w*]`),
  emphasis(String.raw`\*\*`, String.raw`[\w*/]`, String.raw`[\w*]`),
  emphasis('__', String.raw`[\w/]`, String.raw`\w|\.\w`),
  emphasis(String.raw`\*`, String.raw`[\w*/.]`, String.raw`[\w*]`),
  emphasis('_', String.raw`[\w/]`, String.raw`\w|\.\w`),
  emphasis('~~', '~', '~'),
]

/** Every reader shows a short line, and some patterns below take far longer on a long text of unclosed marks: only this much is read. */
const READ_CHARS = 4_000

/** `text` (its first READ_CHARS) without its Markdown, its lines kept: code marks, headings, emphasis, quote and list markers, and link syntax (kept: the link text). */
export function plainWords(text: string): string {
  // Code and escaped characters are set aside first, so nothing below reads them as marks.
  const kept: string[] = []
  const keep = (s: string): string => `\0${kept.push(s) - 1}\0`
  const lines: string[] = []
  let fence = ''
  for (const line of String(text ?? '').slice(0, READ_CHARS).replace(/\0/g, '').replace(/\r\n?/g, '\n').split('\n')) {
    const mark = FENCE_RE.exec(line)?.[2]
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = ''
      else lines.push(keep(line))
      continue
    }
    if (mark) { fence = mark; continue }
    let l = splitInlineCode(line).map(p => (p.kind === 'code' ? keep(p.code) : p.text)).join('')
    l = l.replace(/\\([\\`*_{}\[\]()#+\-.!~>|])/g, (_, c: string) => keep(c))
    if (RULE.test(l)) continue
    while (BLOCK_MARK.test(l)) l = l.replace(BLOCK_MARK, '')
    lines.push(l)
  }
  let out = lines.join('\n').replace(IMAGE, '$1').replace(LINK, '$1')
  for (const re of EMPHASIS) out = out.replace(re, '$1')
  return out.replace(/\0(\d+)\0/g, (_, i: string) => kept[Number(i)] ?? '').trim()
}

/** `text` as plain words on one line. */
export function stripMarkdown(text: string): string {
  return plainWords(text).replace(/\s*\n\s*/g, ' ').trim()
}
