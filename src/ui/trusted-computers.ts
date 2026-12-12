// The install-wide list of trusted computers (GET/POST /api/jobs/trusted-computers): the list after one card's switch moves.
// The server normalises and validates; the page sends the whole list.

/** The list with `name` marked trusted (`on`) or not, each name once. */
export const withTrust = (list: readonly string[], name: string, on: boolean): string[] =>
  on ? (list.includes(name) ? [...list] : [...list, name]) : list.filter(n => n !== name)
