// Which default memory notes go first: by relevance to the job, a pure function (no model, no disk).
// A note scores one point for each distinct word its name, description and index line share with the job's
// text (the brief plus the card's title and description). Words are lower-case, at least 3 letters or digits,
// and not a common stop word. A feedback note (a standing rule) gets a small boost. Ties keep index order.

export interface RelevanceNote {
  slug: string
  name?: string
  description?: string
  /** The note's line in MEMORY.md, if any. */
  indexLine?: string
  /** The note's front matter `type`. */
  type?: string
  /** Extra points from the caller (a topic index whose name or title matches the job). */
  boost?: number
}

export const FEEDBACK_BOOST = 1.5

const STOP = new Set((
  'the and for are but not you all any can had her was one our out has his how its may new now old see two way who ' +
  'did get let say she too use that this with have from they will would there their what about which when your ' +
  'been were than then them these those into onto over also just only some such very more most must should could ' +
  'does done each here where while after before because other another'
).split(' '))

/** The set of words in `text`: lower-case, 3+ characters, not a stop word. */
export function tokenize(text: string): Set<string> {
  const out = new Set<string>()
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w.length >= 3 && !STOP.has(w)) out.add(w)
  return out
}

/** How relevant one note is to the job text (higher is more). */
export function relevanceScore(note: RelevanceNote, jobWords: ReadonlySet<string>): number {
  let score = 0
  for (const w of tokenize([note.name, note.slug.replace(/[-_.]/g, ' '), note.description, note.indexLine].filter(Boolean).join(' '))) if (jobWords.has(w)) score++
  if ((note.type ?? '').trim().toLowerCase() === 'feedback') score += FEEDBACK_BOOST
  score += note.boost ?? 0
  return score
}

/** The slugs of `notes` (given in index order), most relevant first; equal scores keep the order given. */
export function rankByRelevance(notes: readonly RelevanceNote[], jobText: string): string[] {
  const words = tokenize(jobText)
  return notes
    .map((n, i) => ({ slug: n.slug, i, s: relevanceScore(n, words) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map(x => x.slug)
}
