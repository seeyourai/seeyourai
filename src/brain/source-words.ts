// Where a learned line came from, in words, from the source a dream cites. Pure: the server and the page say it the same way.

/** A dream's citation ("web:main#a1 2026-12-01", "mail:m7", "telegram:#4 2026-12-02 +2 more") in words: "your web chat, 12-01". */
export function sourceWords(source: string): string {
  const first = source.split(',')[0]!.trim()
  if (!first) return ''
  const day = /(\d{4})-(\d{2})-(\d{2})/.exec(first)
  const kind = first.split(':')[0]
  const what = kind === 'mail' ? 'a mail' : kind === 'telegram' ? 'your Telegram chat' : kind === 'board' ? 'the board' : kind === 'job' ? 'a job' : kind === 'session' ? 'its own work' : first.includes('#') ? 'your web chat' : ''
  if (!what) return ''
  const more = source.includes(',') || / \+\d+ more$/.test(source) ? ' and more' : ''
  return `${what}${day ? `, ${day[2]}-${day[3]}` : ''}${more}`
}
