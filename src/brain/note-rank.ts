// How a search ranks an agent's notes: ONE rule, for `brain find`, the brain link's search and the owner's view of a brain.
// BM25 (bm25.ts: rare words count more, long notes are normalised), the name and description counting HEAD_WEIGHT times the
// text, a mild boost for a recent note, and a note marked `outdated` after every note that is not.

import { frontmatter } from '../lib/core/frontmatter.ts'
import { bm25Scores, countTerms, tokens, type CountedTerms } from './bm25.ts'

/** Name and description count this many times their words, against the text once. */
const HEAD_WEIGHT = 3
/** A note changed today scores up to this much more (a share), halving every RECENT_HALF_LIFE_DAYS. Mild: wording still decides. */
const RECENT_BOOST = 0.25
const RECENT_HALF_LIFE_DAYS = 30
const DAY_MS = 86_400_000

/** `integrations` and `integration` are one word to a search. English plurals only, on purpose: nothing cleverer. */
const single = (w: string): string => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)
/** The words of a text as a search compares them. */
export const searchWords = (s: string): string[] => tokens(s).map(single)

/** The text of a note without its front matter. */
export const noteBody = (text: string): string => text.replace(/^\uFEFF?---[^\n]*\n(?:[\s\S]*?\n)?---[^\n]*(?:\n|$)/, '')

/** The front matter's `outdated` value (a date, usually), or null: the owner said this note no longer holds. */
export function outdatedMark(text: string): string | null {
  const v = (frontmatter(text.replace(/^\uFEFF/, '')).outdated ?? '').replace(/(^|\s)#.*$/, '').trim()
  return /^(?:|false|no|off|0|null|~)$/i.test(v) ? null : v.slice(0, 40)
}

/** What a search needs of one note, worked out once from its text. */
export interface RankableNote extends CountedTerms {
  name: string
  /** When the note last changed, ms. */
  changed: number
  outdated: boolean
  /** The words of its name and description. */
  head: Pick<ReadonlySet<string>, 'has'>
}

/**
 * The text a search counts. Narrower than noteBody on purpose: a header with Windows line ends is counted as text, as it always
 * was, so agents' searches rank as they did.
 */
const countedText = (text: string): string => text.replace(/^---\n[\s\S]*?\n---\n?/, '')

export function rankable(n: { name: string; description: string; text: string; changed: number }): RankableNote & { tf: ReadonlyMap<string, number>; head: ReadonlySet<string> } {
  const fmName = frontmatter(n.text).name ?? ''
  const head = searchWords(`${n.name.replace(/[-_.]/g, ' ')} ${fmName} ${n.description}`)
  const terms: string[] = []
  for (let i = 0; i < HEAD_WEIGHT; i++) terms.push(...head)
  for (const w of searchWords(countedText(n.text))) terms.push(w)
  return { name: n.name, changed: n.changed, outdated: outdatedMark(n.text) !== null, head: new Set(head), ...countTerms(terms) }
}

export interface Ranked<T> { note: T; score: number; /** Words found in the name or description. */ inHead: string[]; /** Words found only in the text. */ inBody: string[] }

/** The notes that hold any of the words, best first. No words worth searching for = none. */
export function rankNotes<T extends RankableNote>(notes: readonly T[], words: string, now: number): Ranked<T>[] {
  const want = [...new Set(searchWords(words))]
  const scores = bm25Scores(notes, want.join(' '))
  const hits: Ranked<T>[] = []
  notes.forEach((note, i) => {
    const base = scores[i]!
    if (base <= 0) return
    const ageDays = Math.max(0, (now - note.changed) / DAY_MS)
    hits.push({
      note, score: base * (1 + RECENT_BOOST * 0.5 ** (ageDays / RECENT_HALF_LIFE_DAYS)),
      inHead: want.filter(w => note.head.has(w)), inBody: want.filter(w => !note.head.has(w) && note.tf.has(w)),
    })
  })
  return hits.sort((a, b) => Number(a.note.outdated) - Number(b.note.outdated) || b.score - a.score || b.note.changed - a.note.changed || a.note.name.localeCompare(b.note.name))
}
