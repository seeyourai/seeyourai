// Where you are on the Brain page, as its address: what is typed, chosen and opened is all in it, so Back and a shared link
// return to the same place. Pure: no DOM.

export type BrainView = 'explore' | 'search' | 'waiting'
export type ExploreBy = 'topic' | 'agent' | 'age' | 'links'
export type When = '' | 'week' | 'month' | 'quarter' | 'older'

export interface BrainPlace {
  view: BrainView
  /** Only this agent's notes; '' for every agent. */
  agent: string
  by: ExploreBy
  /** What is picked. Explore: a topic, an agent, an age, or a note (noteKey). Waiting: a proposal's id. '' for the page's own choice. */
  pick: string
  /** Every note of what is picked, not only the newest. */
  all: boolean
  words: string
  kind: string
  when: When
}

export const HOME: BrainPlace = { view: 'explore', agent: '', by: 'topic', pick: '', all: false, words: '', kind: '', when: '' }

const VIEWS: readonly string[] = ['explore', 'search', 'waiting']
const BYS: readonly string[] = ['topic', 'agent', 'age', 'links']
const WHENS: readonly string[] = ['week', 'month', 'quarter', 'older']

/** The place an address's query names; anything it does not know is left at the usual. */
export function placeOf(query: string): BrainPlace {
  const p = new URLSearchParams(query)
  const s = (k: string): string => p.get(k) ?? ''
  const view = s('view'), by = s('by'), when = s('when')
  return {
    view: (VIEWS.includes(view) ? view : 'explore') as BrainView,
    agent: s('agent'),
    by: (BYS.includes(by) ? by : 'topic') as ExploreBy,
    pick: s('pick'), all: s('all') === '1', words: s('words'), kind: s('kind'),
    when: (WHENS.includes(when) ? when : '') as When,
  }
}

/** The address of a place: only what differs from the usual, and only what its view uses (the agent goes with every view). */
export function placeHref(place: Partial<BrainPlace>): string {
  const x = { ...HOME, ...place }
  const p = new URLSearchParams()
  const put = (k: string, v: string, usual = ''): void => { if (v !== usual) p.set(k, v) }
  put('view', x.view, 'explore')
  put('agent', x.agent)
  if (x.view === 'explore') { put('by', x.by, 'topic'); put('pick', x.pick); if (x.all) p.set('all', '1') }
  if (x.view === 'waiting') put('pick', x.pick)
  if (x.view === 'search') { put('words', x.words); put('kind', x.kind); put('when', x.when) }
  const q = p.toString()
  return q ? `/brain?${q}` : '/brain'
}

/** A note, named across agents. An agent's name never holds a slash. */
export const noteKey = (n: { agent: string; id: string }): string => `${n.agent}/${n.id}`
export function keyParts(key: string): { agent: string; id: string } | null {
  const at = key.indexOf('/')
  return at > 0 && at < key.length - 1 ? { agent: key.slice(0, at), id: key.slice(at + 1) } : null
}
export const noteHref = (n: { agent: string; id: string }): string => `/brain/${encodeURIComponent(n.agent)}/${encodeURIComponent(n.id)}`
/** The notes around one note. */
export const linksHref = (n: { agent: string; id: string }): string => placeHref({ by: 'links', pick: noteKey(n) })

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
const DAY = 86_400_000
/** The dates a choice of When asks the search for. */
export function datesOf(when: When, now: number): { since?: string; until?: string } {
  switch (when) {
    case 'week': return { since: day(now - 7 * DAY) }
    case 'month': return { since: day(now - 30 * DAY) }
    case 'quarter': return { since: day(now - 90 * DAY) }
    case 'older': return { until: day(now - 90 * DAY) }
    default: return {}
  }
}

export type AnswerKey = 'accept' | 'change' | 'reject'
const KEYS: Record<string, AnswerKey> = { a: 'accept', e: 'change', r: 'reject' }
/** What a key press answers: A, E or R alone, not held down, and not while typing or with a dialog or menu open. */
export function answerKey(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; repeat?: boolean; typing: boolean; covered: boolean }): AnswerKey | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.typing || e.covered) return null
  return KEYS[e.key.toLowerCase()] ?? null
}
