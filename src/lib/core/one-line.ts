// A preview of some text on one line: whitespace collapsed, cut to `max` characters with an
// ellipsis. For the dashboard's lists (the mail graph, the activity timeline).

export function oneLine(s: string, max: number): string {
  const t = String(s).replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}
