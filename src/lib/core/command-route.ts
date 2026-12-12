// Noun-first commands: `seeyourai bot restart mybot` is `seeyourai restart mybot`.
// The flat spelling of every command keeps working (cron lines, service files,
// schedules and scripts call it), so a noun only routes to the verb it already had.
// Which verbs the `bot` noun has comes from the CLI's command table (src/cli.ts).

const HELP = new Set(['-h', '--help', 'help'])

/** Nouns whose first word is always a verb, so the word help there is never a real argument. That word first, or
 * --help or -h anywhere after the noun (even after a verb), prints the noun's (or that verb's) part of the help. */
export const VERB_NOUNS: ReadonlySet<string> = new Set(['job', 'worker', 'instance', 'board'])

export type Route =
  /** Run `verb` with `args`. `path` is how help names it, e.g. ['bot', 'restart']. */
  | { kind: 'run'; verb: string; args: string[]; path: string[] }
  /** The help of a noun; `asked` when the user asked for it (exit 0), not when the verb was left out (exit 1). */
  | { kind: 'help'; path: string[]; asked: boolean }
  /** `seeyourai bot <something that is not a bot verb>`. */
  | { kind: 'unknown'; noun: string; verb: string }

/** Where `argv` (the words after the program name) goes. `argv` must not be empty. */
export function routeCommand(argv: readonly string[], botVerbs: readonly string[]): Route {
  const [first = '', ...rest] = argv
  if (first === 'agent' || first === 'bot') {
    const [verb, ...args] = rest
    if (verb === undefined) return { kind: 'help', path: ['agent'], asked: false }
    if (HELP.has(verb)) return { kind: 'help', path: ['agent'], asked: true }
    if (!botVerbs.includes(verb)) return { kind: 'unknown', noun: first, verb }
    return { kind: 'run', verb, args, path: ['agent', verb] }
  }
  if (VERB_NOUNS.has(first) && (rest[0] === 'help' || rest.some(a => a === '--help' || a === '-h'))) {
    const verb = rest[0]
    return { kind: 'help', path: verb && !HELP.has(verb) && !verb.startsWith('-') ? [first, verb] : [first], asked: true }
  }
  // A flat bot verb: the same command, and its help is under the noun.
  if (botVerbs.includes(first)) return { kind: 'run', verb: first, args: rest, path: ['agent', first] }
  return { kind: 'run', verb: first, args: rest, path: [first] }
}

/** How help names the command `words` asks about (`help restart` → ['agent', 'restart']). */
export function helpPath(words: readonly string[], botVerbs: readonly string[]): string[] {
  if (!words.length) return []
  const r = routeCommand(words, botVerbs)
  return r.kind === 'unknown' ? ['agent'] : r.path
}
