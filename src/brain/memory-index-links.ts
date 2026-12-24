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

/** The names the nightly read gives its notes (dream-extract.ts `noteName`): a hash, so nothing a person can read. */
export const READ_NAME = /^dream-(?:decision|fact|preference|open)-[0-9a-f]{10}$/

/** `s` in at most `max` characters, never cut inside a word (one longer than that is); `…` where something is left out. */
export function cutAtWord(s: string, max: number): string {
  if (s.length <= max) return s
  const cut = s.slice(0, max)
  const at = cut.lastIndexOf(' ')
  return `${(at > 0 ? cut.slice(0, at) : cut.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')).replace(/[\s,;:–—-]+$/, '')}…`
}

/** Longest title of a line that has only its sentence to show. */
const TITLE_CHARS = 70
/** Longest index line, a little under what brain-check calls an essay (memory-checks.ts). */
const LINE_CHARS = 199

/**
 * The index line of a note. A name that says something is the link's words; for a note of the nightly read they are the start of
 * its sentence, and the rest follows the link. `hidden`: git keeps the note private, so the line says nothing of it.
 */
export function indexLineOf(name: string, description: string, hidden = false): string {
  const words = description.replace(/[[\]<>`|\\]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (hidden || !READ_NAME.test(name) || !words) {
    const head = `- [${name}](${name}.md) — `
    return head + cutAtWord(hidden ? 'private note' : description, Math.max(1, LINE_CHARS - head.length))
  }
  const title = cutAtWord(words, TITLE_CHARS).replace(/…$/, '')
  const rest = words.slice(title.length).replace(/^[\s,;:–—-]+/, '')
  const head = `- [${title}](${name}.md)`
  return rest ? `${head} … ${cutAtWord(rest, LINE_CHARS - head.length - 3)}` : head
}

/** By its name, a list of notes and not a note. */
export const INDEX_NAME = /^(?:memory\.md|index-.*\.md|.*-index\.md)$/i

/** The name of an index file, as a folder lists it: never a path. */
export const isIndexName = (file: string): boolean => INDEX_NAME.test(file) && !/[/\\\0-\x1f]/.test(file) && !file.startsWith('.')

// After `.md` one bounded run up to the `)`, whatever it holds: two in a row (an anchor, then the rest) were tried in every split.
const NOTE_LINK = /\]\(\s*<?(?:\.\/)?(?:memory\/)?([^()\s<>#?/]{1,200})\.md[^)]{0,400}\)|\[\[(?:memory\/)?([^\]|#/[\n]{1,200})(?:[#|][^\]\n]{0,200})?\]\]/g

/** The notes a line links, by id, with where the first link starts. `spans`: where each was found (a `](…)` without the words before it). */
export function linksOf(line: string): { ids: string[]; at: number; spans: [from: number, to: number][] } {
  if (!line.includes('](') && !line.includes('[[')) return { ids: [], at: 0, spans: [] }
  const ids: string[] = []
  const spans: [number, number][] = []
  let at = 0
  for (const m of line.matchAll(NOTE_LINK)) {
    let id = (m[1] ?? m[2]!).trim().replace(/\.md$/, '')
    if (m[1]?.includes('%')) try { id = decodeURIComponent(id) } catch { /* as written */ }
    if (!ids.length) at = m[1] === undefined ? m.index : line.lastIndexOf('[', m.index)
    ids.push(id)
    spans.push([m.index, m.index + m[0].length])
  }
  return { ids, at, spans }
}

/** Index lines that are a list entry for this note alone: they go when it is forgotten or flagged. */
export const isOnlyEntryOf = (line: string, id: string): boolean => {
  // As accepting a note writes it (brain-changes.ts indexNote): its own, whatever its summary links to.
  if (line.startsWith(`- [${id}](${id}.md) — `)) return true
  const { ids } = linksOf(line)
  return /^\s*[-*+]\s/.test(line) && ids.length > 0 && ids.every(x => x === id)
}

/** A link's `](target "title")` where the title may hold a `)`. */
const TITLED = /\]\(\s*[^\s"'()]+\s+(?:"[^"]*"|'[^']*')\s*\)/y

/** How far before a link its words may begin. */
const WORDS = 500

/**
 * An index line without the note `id`: null when it is the note's own entry (a list item that starts with its link and names
 * no other note); else only the links to it are cut out, words and all, and what a person wrote around them stays.
 */
export function withoutNote(line: string, id: string): string | null {
  const { ids, spans } = linksOf(line)
  if (!ids.includes(id)) return line
  const cuts: [from: number, to: number][] = []
  for (const [i, [at, end]] of spans.entries()) {
    if (ids[i] !== id) continue
    let from = at, to = end
    if (line[from] === ']') {
      TITLED.lastIndex = from
      if (TITLED.test(line)) to = Math.max(to, TITLED.lastIndex)
      // Back to the bracket that opens the words, over any pair inside them.
      let start = from - 1
      for (let deep = 0; start >= 0 && start > at - WORDS; start--) {
        if (line[start] === ']') deep++
        else if (line[start] === '[' && deep-- === 0) break
      }
      if (line[start] === '[') from = start
      if (line[from - 1] === '!') from--
    }
    // A link in a link's words: one cut.
    while (cuts.length && cuts.at(-1)![1] > from) { const inner = cuts.pop()!; from = Math.min(from, inner[0]); to = Math.max(to, inner[1]) }
    cuts.push([from, to])
  }
  const own = line.startsWith(`- [${id}](${id}.md) — `) || (ids.every(x => x === id) && /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?[*_~]*$/.test(line.slice(0, cuts[0]![0])))
  if (own) return null
  let out = line
  for (const [from, to] of cuts.reverse()) out = out.slice(0, from) + out.slice(to)
  return out
}
