// Which runs of a chat message name a board card ("HELP-12"). Pure, no DOM.
//
// Only an id under a prefix of THIS bot's board counts (its current prefix, or an earlier one it
// kept as an alias), so "COVID-19" and "ISO-8601" stay text. The id must stand alone: not inside a
// longer word, path or address ("a/HELP-12", "HELP-12abc"), and a sentence's full stop after it is
// not part of it ("see HELP-12." links HELP-12). Web addresses are split off first (chat-links.ts),
// so an id inside one never reaches this.

import { canonicalId, findCard } from '../lib/core/board-model.ts'

export type CardPart = { kind: 'text'; text: string } | { kind: 'card'; text: string; id: string }

/** What the matcher needs from a bot's board. `ids` (when known) are the cards that exist. */
export interface CardIds { prefix: string; aliases?: string[]; ids?: readonly string[] }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Split `text` into plain runs and card ids, in order. Joined back, the parts' text is `text` exactly. */
export function splitCardIds(text: string, cards: CardIds | undefined): CardPart[] {
  const s = String(text ?? '')
  if (!cards?.prefix) return s ? [{ kind: 'text', text: s }] : []
  const prefixes = [...new Set([cards.prefix, ...(cards.aliases ?? [])].filter(Boolean).map(escapeRe))]
  const re = new RegExp(`(?<![A-Za-z0-9_./:#@\`-])(${prefixes.join('|')})-(\\d+(?:\\.\\d+)*)(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`, 'gi')
  const known = cards.ids ? cards.ids.map(i => ({ id: i })) : null
  const out: CardPart[] = []
  let at = 0
  const pushText = (t: string) => {
    if (!t) return
    const prev = out[out.length - 1]
    if (prev && prev.kind === 'text') prev.text += t
    else out.push({ kind: 'text', text: t })
  }
  for (const m of s.matchAll(re)) {
    const id = canonicalId(m[0], cards.prefix, cards.aliases)
    if (known && !findCard(known, id, cards.prefix, cards.aliases)) continue
    pushText(s.slice(at, m.index!))
    out.push({ kind: 'card', text: m[0], id })
    at = m.index! + m[0].length
  }
  pushText(s.slice(at))
  return out
}
