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

/** Who wrote a held change, in plain words, never its text: the agent's own job, or one that read something first. No label counts as outside text. */
export function heldWho(outside: string | null | undefined, what: string): string {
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
export function learnedFrom(r: { how?: string; from: string; source?: string; auto?: boolean; upgrade?: boolean }): string {
  const w = sourceWords(r.source ?? '')
  // Saved on its own (apply, then review), by the upgrade to it, or by the owner's tap.
  const ok = r.upgrade ? 'saved by the upgrade' : r.auto ? 'saved on its own' : 'you accepted it'
  return r.how === 'undone' ? 'An undo'
    : r.from === 'owner:/learn' ? 'You taught me with /learn'
    : r.from === 'agent' ? `My idea, ${ok}`
    : r.from === 'generalize' ? `Rewritten as you asked, ${ok}`
    : r.from === 'dream-owner' ? `From ${w || 'your chat'}`
    : r.from === 'dream-outside' ? `From ${w || 'outside input'}, you kept it`
    : r.from === 'dream-skill' ? (r.source === 'dream:work' ? `A skill made from work I kept repeating, ${ok}` : `A skill made from my notes, ${ok}`)
    : r.from === 'job' ? (r.how === 'promoted' ? 'From a job working on outside input, you kept it' : r.auto ? `From a job, ${ok}` : 'From a job')
    : fromLabel({ trigger: r.from, source: r.source ?? '' })
}
