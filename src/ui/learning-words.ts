// The words for where a learned line came from (shared by the Memory & learning tab and the Activity timeline).
// Pure: no React, so the board timeline's rules and the tests can use it.

import { sourceWords } from '../brain/source-words.ts'
export { sourceWords }

/**
 * A suggestion from a tool linked to the brain (link/brain-link.ts claimLabel): which tool it says it is, always marked
 * unverified, because any program can say it. Older records read `brain link (claude)`. null when it is not one.
 */
export function linkedWho(outside: string | null | undefined): string | null {
  if (!outside) return null
  if (outside.startsWith('brain link, ')) return `a linked tool that ${outside.slice('brain link, '.length)}`
  const old = /^brain link \((.*)\)$/.exec(outside)
  if (!old) return null
  return old[1] === 'another tool' || !old[1] ? 'a linked tool that does not say which tool, unverified' : `a linked tool that says it is ${old[1]}, unverified`
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** Who wrote a held change, in plain words, never its text: the agent's own job, one that read something first, the nightly read, or a linked tool. No label counts as outside text. */
export function heldWho(outside: string | null | undefined, what: string): string {
  const linked = linkedWho(outside)
  if (linked) return `${cap(linked)} suggested ${what}`
  if (outside === 'dream') return `The nightly read wrote ${what}`
  if (outside === 'dream-own') return `The nightly read of its own day wrote ${what}`
  if (outside === 'agent') return `A job wrote ${what} for its agent`
  return `A job that read ${outside === 'mail' ? 'a mail' : 'outside text'} first wrote ${what}`
}

/** The fold of held notes nobody has to decide: "23 notes" + what they are and what becomes of them. Null for none. */
export function lapsingWords(rows: readonly { lapses?: number }[]): { count: string; tail: string } | null {
  const days = Math.max(0, ...rows.map(r => r.lapses ?? 0))
  if (!rows.length || !days) return null
  const one = rows.length === 1
  return {
    count: `${rows.length} ${one ? 'note' : 'notes'}`,
    tail: ` the nightly read set aside: ${one ? 'it' : 'they'} may rest on mail or other people's words. Nothing to do: ${one ? 'it goes by itself' : 'they go by themselves'} within ${days} days`,
  }
}

/** Where a line came from, in words (there is no job page to link to yet, so a job shows as its id). */
export function fromLabel(r: { trigger: string; source: string; outside?: string | null }): string {
  switch (r.trigger) {
    case 'owner:/learn': return 'you, with /learn'
    case 'agent': return 'the agent'
    case 'undo': return 'an undo'
    case 'generalize': return 'a rewrite you asked for'
    case 'dream-owner': return `dreaming, from ${sourceWords(r.source) || 'your chat'}`
    case 'dream-outside': { const w = sourceWords(r.source); return w ? `dreaming, from ${w} (outside input)` : 'dreaming, from outside input' }
    case 'dream-own': { const w = sourceWords(r.source); return `dreaming, from the agent's own day${w ? ` (${w})` : ''}` }
    case 'dream-skill': return r.source === 'dream:work' ? 'dreaming, from work your agent kept repeating' : 'dreaming, from your agent\'s own notes'
    case 'job': return `job ${r.source.slice(4)}${r.outside === 'agent' ? ", one of the agent's own jobs" : r.outside ? `, working on outside input (${r.outside})` : ''}`
    default: return r.trigger
  }
}

/** "You taught me with /learn", "My idea, you accepted it", "From your web chat, 12-15": where a learned line came from. */
export function learnedFrom(r: { how?: string; from: string; source?: string; byAgent?: boolean; auto?: boolean }): string {
  const w = sourceWords(r.source ?? '')
  const [by, id] = (r.source ?? '').split(':')
  return r.how === 'undone' ? 'An undo'
    : r.byAgent && r.from === 'dream-own' ? `Kept by the agent, from its own day${w ? ` (${w})` : ''}`
    : r.byAgent ? `Kept by the agent from its ${by === 'instance' ? 'clone' : 'job'}${id ? ` ${id}` : ''}`
    : r.from === 'owner:/learn' ? 'You taught me with /learn'
    : r.from === 'agent' ? (r.auto ? 'From your own words' : 'My idea, you accepted it')
    : r.from === 'generalize' ? 'Rewritten as you asked, you accepted it'
    : r.from === 'dream-owner' ? `From ${w || 'your chat'}`
    : r.from === 'dream-outside' ? `From ${w || 'outside input'}, you kept it`
    : r.from === 'dream-own' ? `From ${w || 'its own day'}, you kept it`
    : r.from === 'dream-skill' ? (r.source === 'dream:work' ? 'A skill made from work I kept repeating, you accepted it' : 'A skill made from my notes, you accepted it')
    : r.from === 'job' ? (r.how === 'promoted' ? 'From a job working on outside input, you kept it' : 'From a job')
    : fromLabel({ trigger: r.from, source: r.source ?? '' })
}
