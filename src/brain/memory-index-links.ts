// The notes a memory index (MEMORY.md) links, in index order, each marked retired or current. Shared by the agent
// package (retired notes do not take default slots) and brain-check (retired notes in the first slots).

// What marks a note retired: the 🗄️ sign on its line, its link struck through, or a marker word said OF the note.
// Upper-case words only: a lower-case 'retired' or a 🛑 is often a current note ABOUT something retired or a warning.
// A marker word is about the note at the start of the line, of the title or of the text after the link, or right after
// a dash, colon or opening bracket in the title ("Old plan (SUPERSEDED)", "Price watch — DEAD, found"). Anywhere else
// it is about something the note mentions ("the board; the old server RETIRED"), and the note is current.
const SIGN = '🗄️'
const WORD = String.raw`(?:SUPERSEDED|RETIRED|DEAD)\b`
const LEADS = new RegExp(String.raw`^[^\p{L}\p{N}(\[]*(?:${WORD}|\(${WORD}|\([Hh]istorical\))`, 'u')
const IN_TITLE = new RegExp(String.raw`(?:\s[—–-]|:|\()[^\p{L}\p{N}(]*${WORD}|\([Hh]istorical\)`, 'u')
const saidOf = (title: string, before: string, after: string): boolean => LEADS.test(before) || LEADS.test(title) || IN_TITLE.test(title) || LEADS.test(after)
const HEADING_RETIRED = /^#{1,6}\s.*(historical|archive)/i
const LINK_RE = /\[([^\]]*)\]\(([^)#?\s]+?)\.md\)|\[\[([^\]|#]+)\]\]/g

export interface IndexLink { slug: string; retired: boolean; /** Retired only by the heading above it ("## Historical"): nothing on its own line says so, so it may be a live note in the wrong place. */ byHeading?: true; /** The first index line that links it. */ line: string }

/** Linked slugs in first-seen order. A note is retired only if every place the index links it marks it retired. */
export function indexLinks(index: string): IndexLink[] {
  const found = new Map<string, boolean>()
  const lines = new Map<string, string>()
  const saidItself = new Set<string>()
  let inRetiredSection = false
  for (const line of index.split('\n')) {
    if (/^#{1,6}\s/.test(line)) inRetiredSection = HEADING_RETIRED.test(line)
    const signed = line.includes(SIGN)
    for (const m of line.matchAll(LINK_RE)) {
      const raw = m[2] ?? m[3] ?? ''
      const slug = raw.split('/').pop() ?? ''
      if (!slug) continue
      const struck = m[1] !== undefined && /^\s*~~[\s\S]*~~\s*$/.test(m[1])
      const after = line.slice(m.index + m[0].length).replace(/^~~/, '')
      const itself = signed || struck || saidOf(m[1] ?? '', line.slice(0, m.index), after)
      if (itself) saidItself.add(slug)
      const retired = inRetiredSection || itself
      found.set(slug, (found.get(slug) ?? true) && retired)
      if (!lines.has(slug)) lines.set(slug, line)
    }
  }
  return [...found].map(([slug, retired]) => ({ slug, retired, ...(retired && !saidItself.has(slug) ? { byHeading: true as const } : {}), line: lines.get(slug) ?? '' }))
}
