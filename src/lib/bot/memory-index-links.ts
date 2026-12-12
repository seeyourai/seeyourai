// The notes a memory index (MEMORY.md) links, in index order, each marked retired or current. Shared by the agent
// package (retired notes do not take default slots) and brain-check (retired notes in the first slots).

/** A line is retired when it carries a retired marker; a link when its own text is struck through. */
// Upper-case words only: a lower-case 'retired' or a 🛑 is often a current note ABOUT something retired or a warning.
const LINE_RETIRED = /🗄️|\b(?:SUPERSEDED|RETIRED|DEAD)\b|\([Hh]istorical\)/
const HEADING_RETIRED = /^#{1,6}\s.*(historical|archive)/i
const LINK_RE = /\[([^\]]*)\]\(([^)#?\s]+?)\.md\)|\[\[([^\]|#]+)\]\]/g

export interface IndexLink { slug: string; retired: boolean; /** The first index line that links it. */ line: string }

/** Linked slugs in first-seen order. A note is retired only if every place the index links it marks it retired. */
export function indexLinks(index: string): IndexLink[] {
  const found = new Map<string, boolean>()
  const lines = new Map<string, string>()
  let inRetiredSection = false
  for (const line of index.split('\n')) {
    if (/^#{1,6}\s/.test(line)) inRetiredSection = HEADING_RETIRED.test(line)
    const lineRetired = inRetiredSection || LINE_RETIRED.test(line)
    for (const m of line.matchAll(LINK_RE)) {
      const raw = m[2] ?? m[3] ?? ''
      const slug = raw.split('/').pop() ?? ''
      if (!slug) continue
      const struck = m[1] !== undefined && /^\s*~~[\s\S]*~~\s*$/.test(m[1])
      const retired = lineRetired || struck
      found.set(slug, (found.get(slug) ?? true) && retired)
      if (!lines.has(slug)) lines.set(slug, line)
    }
  }
  return [...found].map(([slug, retired]) => ({ slug, retired, line: lines.get(slug) ?? '' }))
}
