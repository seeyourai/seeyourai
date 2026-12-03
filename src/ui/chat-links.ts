// Which runs of a chat message are a web address to show as a link. Pure, no DOM.
//
// http:// or https:// only, scheme required. The address runs to the next space (or < > " `),
// then loses the sentence around it:
//   - trailing . , ! ? : ; ' * and …
//   - a trailing ) ] or } with no partner inside the address; a balanced one stays, as in
//     http://example.com/wiki/Foo_(bar).
// What is left must parse as an http(s) URL with a host; the href is the parsed URL, so it can
// never be javascript:, data: or file:. Code blocks are split off BEFORE this (chat-code.ts).

export type LinkPart = { kind: 'text'; text: string } | { kind: 'link'; text: string; href: string }

/** Where an address may start (not inside a word: "xhttp://…" is not one). */
const LINK_RE = /(?<![A-Za-z0-9+.-])https?:\/\/[^\s<>"`]+/gi

const TRAIL_PUNCT = new Set(['.', ',', '!', '?', ':', ';', "'", '*', '…'])
const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

const count = (s: string, ch: string) => s.split(ch).length - 1

/** Drop the sentence punctuation from the end of a candidate address. */
export function trimTrailing(url: string): string {
  let u = url
  for (;;) {
    const last = u.slice(-1)
    if (TRAIL_PUNCT.has(last)) { u = u.slice(0, -1); continue }
    const open = PAIRS[last]
    if (open && count(u, last) > count(u, open)) { u = u.slice(0, -1); continue }
    return u
  }
}

/** The href for `url` when it is a web address we will link to, else null. */
export function safeHref(url: string): string | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (!/[A-Za-z0-9]/.test(u.hostname)) return null
  return u.href
}

/** Split `text` into plain runs and links, in order. Joined back, the parts' text is `text` exactly. */
export function splitLinks(text: string): LinkPart[] {
  const s = String(text ?? '')
  const out: LinkPart[] = []
  let at = 0
  const pushText = (t: string) => {
    if (!t) return
    const prev = out[out.length - 1]
    if (prev && prev.kind === 'text') prev.text += t
    else out.push({ kind: 'text', text: t })
  }
  for (const m of s.matchAll(LINK_RE)) {
    const start = m.index!
    const url = trimTrailing(m[0])
    const href = safeHref(url)
    if (!href) continue
    pushText(s.slice(at, start))
    out.push({ kind: 'link', text: url, href })
    at = start + url.length
  }
  pushText(s.slice(at))
  return out
}
