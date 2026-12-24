// What the Brain page says, in words. Pure.

import { searchWords } from '../../brain/note-rank.ts'
import type { BotStatusKind } from '../bot-status.ts'
import type { BrainCounts, HistoryChange, NoteHistory, NoteView, Picked, Proposal, WhyMatched } from '../../brain-api/owner/types.ts'

export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** "412 notes, 4 agents, 14 new this week". One agent: no count of agents. */
export const totalsLine = (c: BrainCounts & { agents?: number }): string =>
  [count(c.notes, 'note'), ...(c.agents === undefined ? [] : [count(c.agents, 'agent')]), `${c.new_this_week.toLocaleString('en-US')} new this week`].join(', ')

/** `2026-12-20` (or an ISO time) as this device writes a date; the day is the text's own, whatever the time zone. */
export const dateWords = (at: string): string =>
  new Date(`${at.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })

/** What became of a proposal that was opened by its link and does not wait. The day is this device's own. */
export function pickedWords({ state, at }: Pick<Picked, 'state' | 'at'>): string {
  const on = at ? ` on ${new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''
  switch (state) {
    case 'accepted': return `This one was already accepted${on}.`
    case 'declined': return `This one was declined${on}.`
    case 'withdrawn': return `This one was withdrawn${on}, so there is nothing to answer.`
    case 'out-of-date': return 'This one is out of date, so it is no longer waiting.'
    case 'not-waiting': return 'This one is not waiting for your answer.'
    default: return 'No proposal with this link here.'
  }
}

/** A list in a sentence: "a, b and c". */
export const listWords = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

const KIND_WORDS: Record<string, string> = { user: 'About you', feedback: 'Your feedback', project: 'Project', reference: 'Reference', 'no type': 'No kind' }
/** A note's kind as a person reads it; a kind of the agent's own is shown as it is. */
export const kindWords = (type: string): string => KIND_WORDS[type] ?? (type.charAt(0).toUpperCase() + type.slice(1))

const WHERE: Record<WhyMatched['where'], string> = { title: 'in the title', line: 'in the summary', text: 'in the text' }
/** Why a result matched: "“frost” in the title; “lemon” in the text". */
export const whyWords = (why: readonly WhyMatched[]): string => why.map(w => `${listWords(w.words.map(x => `“${x}”`))} ${WHERE[w.where]}`).join('; ')

/** A text in pieces, the searched words marked the way the search compares them ("deploys" for "deploy"). */
export function marked(text: string, words: readonly string[]): { text: string; hit: boolean }[] {
  const wanted = new Set(words.flatMap(searchWords))
  const out: { text: string; hit: boolean }[] = []
  const put = (t: string, hit: boolean): void => { const last = out.at(-1); if (!t) return; if (last && last.hit === hit) last.text += t; else out.push({ text: t, hit }) }
  let at = 0
  for (const m of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
    put(text.slice(at, m.index), false)
    put(m[0], wanted.has(searchWords(m[0])[0] ?? ''))
    at = m.index + m[0].length
  }
  put(text.slice(at), false)
  return out
}

/** How often a note changed after it was written, from the newest page of its history. */
export function timesChanged(h: Pick<NoteHistory, 'kept' | 'changes' | 'next_cursor'>): string | null {
  if (h.kept === 'none' || !h.changes.length) return null
  if (h.next_cursor) return `changed more than ${h.changes.length - 1} times`
  // The oldest is the note being written.
  const n = h.changes.length - 1
  return n === 0 ? 'never changed' : n === 1 ? 'changed once' : `changed ${n} times`
}

/** "2 days ago"; "today" and "just now" are said as they are. */
export const agoWords = (age: string): string => (age === 'today' || age === 'just now' ? age : `${age} ago`)

/** A note's id as a name, for one that has no title of its own: "lemon-tree" is "Lemon tree". */
export const nameWords = (id: string): string => { const w = id.replace(/[-_]+/g, ' ').trim(); return w.charAt(0).toUpperCase() + w.slice(1) }

/** "Written by the agent on 5 Jan 2026, changed 3 times, last 2 days ago". */
export function storyLine(n: Pick<NoteView, 'written_by' | 'made' | 'age'>, history: Parameters<typeof timesChanged>[0] | null): string {
  const by = n.written_by.note ?? n.written_by.git
  const times = history && timesChanged(history)
  const written = `Written${by ? ` by ${by}` : ''}${n.made ? ` on ${dateWords(n.made)}` : ''}`
  return [written, ...(times ? [times] : []), ...(times === 'never changed' ? [] : [`last ${times ? '' : 'changed '}${agoWords(n.age)}`])].join(', ')
}

/** One change of a note's history: "5 Jan 2026 · Demo Sync". */
export const changeWords = (c: Pick<HistoryChange, 'at' | 'by'>): string => [dateWords(c.at), ...(c.by ? [c.by] : [])].join(' · ')

const WHAT: Record<Proposal['kind'], string> = { note: 'note', rule: 'rule', skill: 'skill' }
/** What a proposal is: "New note", "Change to a rule", "Remove a skill". */
export const proposalWords = (p: Pick<Proposal, 'kind' | 'action'>): string =>
  (p.action === 'add' ? `New ${WHAT[p.kind]}` : p.action === 'change' ? `Change to a ${WHAT[p.kind]}` : `Remove a ${WHAT[p.kind]}`)

/** Where a proposal came from: "dreaming, from your own words · your web chat, 12-01". Who made it stays said when the agent wrote a new version. */
export const fromWords = (p: Pick<Proposal, 'from' | 'chat'> & Partial<Pick<Proposal, 'revised'>>): string =>
  [p.from, ...(p.chat && p.chat !== p.from ? [p.chat] : []), ...(p.revised ? ['new version by the agent'] : [])].join(' · ')

/** What happens to a message to an agent that is not up; null when there is nothing to say. */
export function hearsWords(name: string, state: BotStatusKind | null): string | null {
  switch (state) {
    case 'sleeping': return `${name} is asleep. Your message wakes it.`
    case 'stopped': return `${name} is stopped. It reads your message once you start it.`
    case 'disabled': return `${name} is turned off. It reads your message once you enable it.`
    case 'limited': return `${name} has reached its plan limit, so the new version can take a while.`
    default: return null
  }
}

export interface Line { text: string; changed: boolean }
/** Two texts line by line, each line marked when the other text does not have it at that place. */
export function lineChanges(before: string, after: string): { before: Line[]; after: Line[] } {
  const a = before.replace(/\n$/, '').split('\n'), b = after.replace(/\n$/, '').split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const n = a.length - start - end, m = b.length - start - end
  const keepA = new Set<number>(), keepB = new Set<number>()
  // The longest run of lines both have, in order. Over this size the whole middle counts as changed.
  if (n * m <= 1_000_000) {
    const len = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i]![j] = a[start + i] === b[start + j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!)
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[start + i] === b[start + j]) { keepA.add(start + i++); keepB.add(start + j++) } else if (len[i + 1]![j]! >= len[i]![j + 1]!) i++
      else j++
    }
  }
  const lines = (xs: string[], keep: Set<number>): Line[] => xs.map((text, i) => ({ text, changed: i >= start && i < xs.length - end && !keep.has(i) }))
  return { before: lines(a, keepA), after: lines(b, keepB) }
}
