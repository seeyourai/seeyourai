// Home's feed in words, with no React and no clock of its own: which rows a filter keeps, how they group by day, what a
// row says and where it leads, a day's counts, its quiet agents and missed dreams, and the lines of "What we learned
// today". components/HomeFeed.tsx draws it; the tests import this file directly. The rows come from
// GET /api/brain-changes/feed (lib/jobs/home-feed.ts).

import type { DreamMiss, HomeFeedRow } from '../lib/jobs/home-feed-types.ts'
import type { LearningDigest, ReviewRow } from '../lib/jobs/learning-review-types.ts'
import { fromLabel, learnedFrom, heldWho } from './learning-words.ts'
import { botTabHref, taskHref } from './bot-tabs.ts'

export type FeedKindFilter = 'all' | 'learned' | 'tasks'
export interface FeedFilter { agent: string | null; kind: FeedKindFilter }
export const NO_FEED_FILTER: FeedFilter = { agent: null, kind: 'all' }

/** Rows a day shows before "Show N more". */
export const DAY_SHOWN = 8
/** Days drawn open; older ones are one folded line until opened. */
export const OPEN_DAYS = 2

const isTask = (r: Pick<HomeFeedRow, 'kind'>): boolean => r.kind === 'task'

export function filterFeed(rows: readonly HomeFeedRow[], f: FeedFilter): HomeFeedRow[] {
  return rows.filter(r => (!f.agent || r.agent === f.agent) && (f.kind === 'all' || (f.kind === 'tasks') === isTask(r)))
}

/** The local day, YYYY-MM-DD. */
export const dayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export interface FeedDay { day: string; rows: HomeFeedRow[]; missed: DreamMiss[] }

/** The days given (newest first) that have a row or a missed dream, each with its rows newest first. */
export function feedDays(rows: readonly HomeFeedRow[], days: readonly string[], missed: readonly DreamMiss[] = []): FeedDay[] {
  const by = new Map<string, HomeFeedRow[]>()
  for (const r of [...rows].sort((a, b) => b.at - a.at)) { const d = dayOf(r.at); by.set(d, [...(by.get(d) ?? []), r]) }
  return days.map(day => ({ day, rows: by.get(day) ?? [], missed: missed.filter(m => m.day === day) })).filter(d => d.rows.length > 0 || d.missed.length > 0)
}

/** Saved on that day: what it learned (not taken back, not an undo) and what it wrote itself (not undone, not a removal). */
export const isSaved = (r: HomeFeedRow): boolean =>
  !r.taken && (r.change === 'learned' || r.change === 'auto' || r.change === 'kept' || r.change === 'added' || r.change === 'changed')

/** "7 saved · 2 rules · 2 started · 3 finished". */
export function dayCounts(rows: readonly HomeFeedRow[]): string {
  const saved = rows.filter(isSaved)
  const rules = saved.filter(r => r.kind === 'rule').length
  const back = rows.filter(r => r.taken).length
  const started = rows.filter(r => r.change === 'started').length
  const finished = rows.filter(r => r.change === 'finished').length
  return [saved.length ? `${saved.length} saved` : '', rules ? `${rules} rule${rules === 1 ? '' : 's'}` : '', back ? `${back} taken back` : '', started ? `${started} started` : '', finished ? `${finished} finished` : '']
    .filter(Boolean).join(' · ')
}

/** The agents with nothing on that day, when some other agent had something (one muted line, so a thin day explains itself). */
export function quietAgents(rows: readonly HomeFeedRow[], agents: readonly string[]): string[] {
  const busy = new Set(rows.map(r => r.agent))
  return busy.size === 0 ? [] : agents.filter(a => !busy.has(a))
}

/** What became of a missed dream, after the agent's name (the page puts the name first): "missed its nightly dream; …". */
export function missLine(m: DreamMiss): string {
  return m.outcome === 'missed' ? 'missed its nightly dream; nothing is lost, it reads the day next time.'
    : m.outcome === 'failed' ? 'had a nightly dream that did not finish.'
      : 'had its nightly dream put off.'
}

const OP: Record<string, string> = { added: 'Added', changed: 'Changed', removed: 'Removed' }
const WHAT: Record<string, string> = { note: 'the note ', soul: '', instructions: '', schedule: 'the schedule ' }
const KIND_WORD: Record<string, string> = { rule: 'a rule', note: 'a note', skill: 'a skill' }

export interface RowWords {
  /** A short bold word before the text ("Finished", "Waiting on you"); empty for a plain learned line. */
  lead: string
  /** The row's one line: for a learning row, its title ("New rule: ask before paid bookings"). */
  text: string
  /** A learning row's full text, shown when the row is opened; empty when the line says it all. */
  detail: string
  /** The proposer gave the title: the first clause of what the change really says, shown with the title. */
  says?: string
  /** Where it came from, or why: the muted line under it. */
  meta: string
  /** The small square before the row: its letter and tone. */
  chip: { mark: string; tone: 'rule' | 'note' | 'start' | 'done' | 'edit' | 'dream' | 'warn' }
}

/** What one row says. Held text is never shown: it is outside input, and the digest card is where the owner reads it. */
export function rowWords(r: HomeFeedRow): RowWords {
  const w = rowWordsOf(r)
  // A learning row with a title: the title is the line, its text the detail (unless they say the same).
  if (!r.title || !LEARNING.has(r.change)) return { ...w, detail: '' }
  return { ...w, text: r.title, detail: r.text && r.text !== r.title ? r.text : '', ...(r.says ? { says: r.says } : {}) }
}

const LEARNING = new Set<HomeFeedRow['change']>(['proposed', 'held', 'learned', 'auto', 'kept', 'undone', 'declined', 'asked'])

function rowWordsOf(r: HomeFeedRow): Omit<RowWords, 'detail'> {
  const how = r.change === 'undone' ? 'undone' : r.change === 'kept' ? 'promoted' : 'accepted'
  const learnedChip = r.kind === 'rule' ? { mark: 'R', tone: 'rule' as const } : { mark: r.kind === 'skill' ? 'S' : 'N', tone: 'note' as const }
  switch (r.change) {
    case 'started': return { lead: 'Started', text: r.text, meta: r.why ?? '', chip: { mark: '▶', tone: 'start' } }
    case 'finished': return { lead: 'Finished', text: r.text, meta: r.why ?? '', chip: { mark: '✓', tone: 'done' } }
    case 'held': return { lead: 'Waiting for your yes', text: `${heldWho(r.outside, KIND_WORD[r.kind] ?? 'a note')}. Keep it or drop it?`, meta: 'Read it in What we learned today first', chip: { mark: '!', tone: 'warn' } }
    case 'proposed': return {
      lead: r.kind === 'skill' && r.from === 'dream-skill' ? 'New skill proposed' : 'Waiting on you',
      text: r.text, meta: [r.from ? `From ${fromLabel({ trigger: r.from, source: r.source ?? '' })}` : '', r.why ? `Why: ${r.why}` : '', r.waits ? `Waiting: ${r.waits}` : ''].filter(Boolean).join(' · '), chip: learnedChip,
    }
    case 'declined': return { lead: 'Declined', text: r.text, meta: r.why ? `You said: ${r.why}` : '', chip: learnedChip }
    case 'asked': return { lead: 'Changes requested', text: r.text, meta: r.why ? `You said: ${r.why}` : '', chip: learnedChip }
    case 'added': case 'changed': case 'removed':
      return { lead: '', text: `${OP[r.change]} ${WHAT[r.kind] ?? ''}${r.name ?? ''}${r.text ? `: ${r.text}` : ''}`, meta: r.taken ? 'You undid this' : 'On its own, in its own brain', chip: { mark: '✎', tone: 'edit' } }
    case 'dream': return { lead: 'Nightly dream', text: r.text || 'It tidied its memory.', meta: '', chip: { mark: '☾', tone: 'dream' } }
    case 'dream-failed': return { lead: 'Nightly dream', text: 'It did not finish.', meta: '', chip: { mark: '☾', tone: 'warn' } }
    case 'dream-deferred': return { lead: 'Nightly dream', text: 'It was put off.', meta: '', chip: { mark: '☾', tone: 'dream' } }
    default: return {
      lead: '', text: r.text,
      meta: r.taken ? 'You took this back' : [learnedFrom({ how, from: r.from ?? '', source: r.source, auto: r.change === 'auto', upgrade: !!r.upgrade }), r.why].filter(Boolean).join(' · '),
      chip: learnedChip,
    }
  }
}

/** Where a row leads: a card opens its page; anything learned opens the agent's Memory & learning. */
export const rowHref = (r: Pick<HomeFeedRow, 'agent' | 'kind' | 'card'>): string =>
  r.kind === 'task' && r.card ? taskHref(r.agent, r.card) : botTabHref(r.agent, 'memory')

/** Days back that count as "recent" for opening Home on the Feed. */
export const RECENT_FEED_DAYS = 3

/** Has the feed anything worth opening Home on: something waiting on the owner, or a row in the last few days. */
export function feedHasRecent(feed: { rows: readonly Pick<HomeFeedRow, 'at'>[]; waiting: readonly unknown[] }, now: number, days = RECENT_FEED_DAYS): boolean {
  return feed.waiting.length > 0 || feed.rows.some(r => r.at >= now - days * 86_400_000)
}

/** Nothing at all to show: no row and nothing waiting (a new install). Home then keeps its agent list under the Feed. */
export const feedIsEmpty = (feed: { rows: readonly unknown[]; waiting: readonly unknown[] }): boolean => feed.rows.length === 0 && feed.waiting.length === 0

export interface TodayStats { saved: number; rules: number; need: number; sorting: number }

type Waiting = Pick<ReviewRow, 'kind' | 'state'>
/** Only the owner can decide it: held text (an agent cannot keep it) or a proposed rule. Queued notes and skills the agent can accept itself. */
export const needsOwner = (w: Waiting): boolean => w.state === 'quarantined' || w.kind === 'instructions'

/** "Need you" counts what only the owner can decide; the rest the agents can sort themselves. A plain number counts all as need. */
export function todayStats(rows: readonly HomeFeedRow[], waiting: number | readonly Waiting[], today: string): TodayStats {
  const saved = rows.filter(r => dayOf(r.at) === today && isSaved(r))
  const need = typeof waiting === 'number' ? waiting : waiting.filter(needsOwner).length
  return { saved: saved.length, rules: saved.filter(r => r.kind === 'rule').length, need, sorting: typeof waiting === 'number' ? 0 : waiting.length - need }
}

/** The held rows of each agent, one group per agent (order of first appearance), newest first within it. */
export function heldGroups<T extends Waiting & { agent: string }>(waiting: readonly T[]): { agent: string; rows: T[] }[] {
  const by = new Map<string, T[]>()
  for (const w of waiting) if (w.state === 'quarantined') by.set(w.agent, [...(by.get(w.agent) ?? []), w])
  return [...by].map(([agent, rows]) => ({ agent, rows }))
}

/** The words around an agent's name for a group of held rows: "12 notes" + "jobs are waiting". Never carries their text. */
export function heldGroupWords(rows: readonly Pick<ReviewRow, 'kind' | 'outside'>[]): { count: string; tail: string } {
  const n = rows.length
  const kinds = new Set(rows.map(r => r.kind))
  const noun = kinds.size === 1 ? (kinds.has('skill') ? 'skill' : kinds.has('note') ? 'note' : 'rule') : 'thing'
  const own = rows.every(r => r.outside === 'agent')
  return { count: `${n} ${noun}${n === 1 ? '' : 's'}`, tail: `${own ? (n === 1 ? ' job' : ' jobs') : (n === 1 ? ' job that read outside text' : ' jobs that read outside text')} ${n === 1 ? 'is' : 'are'} waiting` }
}

const noPeriod = (t: string): string => t.trim().replace(/[.\s]+$/, '')
const short = (t: string, max = 70): string => {
  const s = noPeriod(t.split('\n')[0] ?? '')
  if (s.length <= max) return s
  const cut = s.slice(0, max)
  const at = cut.lastIndexOf(' ')
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/, '')}…`
}

/** One agent's part of "What we learned today": its own message when it wrote one, else what it saved, in the page's words. */
export interface DigestLine { agent: string; text: string; own: boolean }

export function digestLines(rows: readonly HomeFeedRow[], digests: readonly (LearningDigest & { agent: string })[], agents: readonly string[], today: string): DigestLine[] {
  const out: DigestLine[] = []
  for (const agent of agents) {
    const d = digests.find(x => x.agent === agent && x.day === today)
    if (d) { out.push({ agent, text: d.text, own: true }); continue }
    const saved = rows.filter(r => r.agent === agent && dayOf(r.at) === today && isSaved(r))
    if (!saved.length) continue
    const first = saved.slice(0, 2).map(r => short(r.change === 'added' || r.change === 'changed' ? `${r.name ?? ''}${r.text ? `: ${r.text}` : ''}` : r.text))
    const rest = saved.length - first.length
    out.push({ agent, text: `saved ${saved.length} ${saved.length === 1 ? 'thing' : 'things'}: ${first.join('; ')}${rest > 0 ? `; and ${rest} more` : ''}.`, own: false })
  }
  return out
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** "Today", "Yesterday", or "Mon 12-14". */
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Today'
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number]
  if (dayOf(new Date(ty, tm - 1, td - 1, 12).getTime()) === day) return 'Yesterday'
  return `${WEEKDAYS[new Date(y, m - 1, d).getDay()]} ${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** A folded day in one line: what was finished, then the first things saved. */
export function dayGist(rows: readonly HomeFeedRow[]): string {
  const done = rows.filter(r => r.change === 'finished').map(r => short(r.text, 32))
  const saved = rows.filter(isSaved).map(r => short(r.text || r.name || '', 32))
  const parts = [...(done.length ? [`Finished ${done.slice(0, 2).join(', ')}`] : []), ...saved.slice(0, 2)]
  const shown = Math.min(done.length, 2) + Math.min(saved.length, 2)
  const more = rows.length - shown
  return parts.join(' · ') + (more > 0 ? ` +${more} more` : '')
}
