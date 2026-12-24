// Which runs of a chat message are a web address to show as a link. Pure, no DOM.
//
// Web addresses require http:// or https://. Where enabled, clone chat, report and proposal paths link inside the dashboard.
// A web address runs to the next space (or < > " `),
// then loses the sentence around it:
//   - trailing . , ! ? : ; ' * and …
//   - a trailing ) ] or } with no partner inside the address; a balanced one stays, as in
//     http://example.com/wiki/Foo_(bar).
// What is left must parse as an http(s) URL with a host; the href is the parsed URL, so it can
// never be javascript:, data: or file:. Code blocks are split off BEFORE this (chat-code.ts).

import { PROPOSAL_PATH } from '../lib/core/proposal-link.ts'

export type LinkPart = { kind: 'text'; text: string } | { kind: 'link'; text: string; href: string }

/** Where an address may start (not inside a word: "xhttp://…" is not one). */
const LINK_RE = /(?<![A-Za-z0-9+.-])https?:\/\/[^\s<>"`]+/gi
/** One report's own page (reports/view.ts reportHref): the link an agent gives its owner. */
const REPORT_PATH_RE = /(?<![^\s(<\["'`])\/reports\/(?:[\w.-]|%[a-f0-9]{2}){1,200}\/\d{4}-\d{2}-\d{2}-[\w.-]{0,120}[\w-](?![\w./%-]{0,200}[\w/%-])/
/** One proposed change (lib/core/proposal-link.ts): the link `seeyourai learn` prints. */
const PROPOSAL_PATH_RE = new RegExp(`${/(?<![^\s(<\["'`])/.source}${PROPOSAL_PATH}${/(?=$|[\s)\]}>,"'`;:!?…*]|\.(?![\w./]))/.source}`)
/** An agent's Memory page: the link it gives with a rule that is in force, where the Undo is (brain-care/learn-cli.ts). */
const MEMORY_PATH_RE = /(?<![^\s(<\["'`])\/bot\/(?:[\w.@-]|%[a-f0-9]{2})+\/memory(?=$|[\s)\]}>,"'`;!?…]|\.(?![\w./]))/
const WITH_CLONES_RE = new RegExp(
  `${LINK_RE.source}|${/(?<![^\s(<\["'`])\/bot\/(?:[\w.@-]|%[a-f0-9]{2})+\/clone\/i-[a-f0-9]{8}(?=$|[\s)\]}>,"'`;!?…]|\.(?![\w./]))/.source}|${REPORT_PATH_RE.source}|${PROPOSAL_PATH_RE.source}|${MEMORY_PATH_RE.source}`, 'gi',
)

/** A fixed list of public suffixes a bare host name may end in. Left out on purpose: those that are also file extensions or common words (md, sh, py, rs, ts, pl, in, is, it, to, me, so). */
const BARE_TLDS = 'com|org|net|gov|edu|io|ai|dev|app|co|us|uk|ca|au|de|fr|nl|eu|jp|info|biz|xyz|tech|cloud|mil|int|page|site|online|store'
/** A bare host (example.com, docs.example.org, a.co.uk) with an optional port and path. Not inside a word, an address, an email, a version or a file name. */
const BARE_RE = new RegExp(
  `(?<![A-Za-z0-9@./:_%+-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\\.)+(?:${BARE_TLDS})(?![A-Za-z0-9@_-]|\\.[A-Za-z0-9_@-])(?::\\d{1,5})?(?:[/?#][^\\s<>"\`]*)?`, 'gi',
)
const WITH_BARE_RE = new RegExp(`${LINK_RE.source}|${BARE_RE.source}`, 'gi')
const WITH_CLONES_BARE_RE = new RegExp(`${WITH_CLONES_RE.source}|${BARE_RE.source}`, 'gi')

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
export function splitLinks(text: string, cloneLinks = false, bare = false): LinkPart[] {
  const s = String(text ?? '')
  const out: LinkPart[] = []
  let at = 0
  const pushText = (t: string) => {
    if (!t) return
    const prev = out[out.length - 1]
    if (prev && prev.kind === 'text') prev.text += t
    else out.push({ kind: 'text', text: t })
  }
  for (const m of s.matchAll(cloneLinks ? (bare ? WITH_CLONES_BARE_RE : WITH_CLONES_RE) : (bare ? WITH_BARE_RE : LINK_RE))) {
    const start = m.index!
    const url = trimTrailing(m[0])
    if (url.startsWith('/')) {
      // The router decodes the agent segment. Keep invalid UTF-8 escapes as plain text.
      try { decodeURIComponent(url) } catch { continue }
    }
    const href = url.startsWith('/') ? url : safeHref(/^https?:/i.test(url) ? url : `https://${url}`)
    if (!href) continue
    pushText(s.slice(at, start))
    out.push({ kind: 'link', text: url, href })
    at = start + url.length
  }
  pushText(s.slice(at))
  return out
}
