// The words for where a learned line came from (shared by the Memory & learning tab and the Activity timeline).
// Pure: no React, so the board timeline's rules and the tests can use it.

/** A dream's citation ("web:main#a1 2026-12-01", "mail:m7", "telegram:#4 2026-12-02 +2 more") in words: "your web chat, 12-01". */
export function sourceWords(source: string): string {
  const first = source.split(',')[0]!.trim()
  if (!first) return ''
  const day = /(\d{4})-(\d{2})-(\d{2})/.exec(first)
  const kind = first.split(':')[0]
  const what = kind === 'mail' ? 'a mail' : kind === 'telegram' ? 'your Telegram chat' : kind === 'board' ? 'the board' : kind === 'job' ? 'a job' : first.includes('#') ? 'your web chat' : ''
  if (!what) return ''
  const more = source.includes(',') || / \+\d+ more$/.test(source) ? ' and more' : ''
  return `${what}${day ? `, ${day[2]}-${day[3]}` : ''}${more}`
}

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

/** Who wrote a held change, in plain words, never its text: the agent's own job, one that read something first, or a linked tool. No label counts as outside text. */
export function heldWho(outside: string | null | undefined, what: string): string {
  const linked = linkedWho(outside)
  if (linked) return `${cap(linked)} suggested ${what}`
  if (outside === 'agent') return `A job wrote ${what} for its agent`
  return `A job that read ${outside === 'mail' ? 'a mail' : 'outside text'} first wrote ${what}`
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
    case 'dream-skill': return r.source === 'dream:work' ? 'dreaming, from work your agent kept repeating' : 'dreaming, from your agent\'s own notes'
    case 'job': return `job ${r.source.slice(4)}${r.outside === 'agent' ? ", one of the agent's own jobs" : r.outside ? `, working on outside input (${r.outside})` : ''}`
    default: return r.trigger
  }
}

/** "You taught me with /learn", "My idea, you accepted it", "From your web chat, 12-15": where a learned line came from. */
export function learnedFrom(r: { how?: string; from: string; source?: string }): string {
  const w = sourceWords(r.source ?? '')
  return r.how === 'undone' ? 'An undo'
    : r.from === 'owner:/learn' ? 'You taught me with /learn'
    : r.from === 'agent' ? 'My idea, you accepted it'
    : r.from === 'generalize' ? 'Rewritten as you asked, you accepted it'
    : r.from === 'dream-owner' ? `From ${w || 'your chat'}`
    : r.from === 'dream-outside' ? `From ${w || 'outside input'}, you kept it`
    : r.from === 'dream-skill' ? (r.source === 'dream:work' ? 'A skill made from work I kept repeating, you accepted it' : 'A skill made from my notes, you accepted it')
    : r.from === 'job' ? (r.how === 'promoted' ? 'From a job working on outside input, you kept it' : 'From a job')
    : fromLabel({ trigger: r.from, source: r.source ?? '' })
}
