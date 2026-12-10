// Every sentence in the product that tells the person to run `seeyourai <words>` names a command that
// exists, with flags that command takes. The table is the CLI's own (src/cli.ts: COMMANDS, BOT_VERBS and
// each command's help lines), not a list kept here. Found by SYA-412: the owner was told commands that
// do not exist. A string that is wrong today is listed in KNOWN_BAD (a ratchet: a new bad string fails
// this test; fixing one while it is still listed fails it too, so the list only shrinks).

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BOT_VERBS, commandFor } from '../src/cli.ts'

const ROOT = resolve(import.meta.dir, '..')

/** Where a person is told to run a command: after "run", "run:", a backtick, "$ ", "Try", "use" or "with". */
const TELLS = /(?:run:? |`|\$ |Try:? |use |with )seeyourai ((?:[a-z][a-z0-9-]*)(?: [a-z][a-z0-9-]*){0,2})((?: -{1,2}[a-zA-Z][\w-]*)*)(?=$|[`'"<\[(.,;:)\s]|\s)/g

export interface Told { words: string[]; flags: string[]; at: string }

/** The `seeyourai ...` commands the shipped text tells someone to run. */
export function told(): Told[] {
  const out: Told[] = []
  for (const f of new Bun.Glob('src/**/*.{ts,tsx}').scanSync(ROOT)) {
    readFileSync(join(ROOT, f), 'utf8').split('\n').forEach((line, i) => {
      for (const m of line.matchAll(TELLS)) out.push({ words: m[1]!.split(' '), flags: m[2]!.trim().split(/\s+/).filter(Boolean), at: `${f}:${i + 1}` })
    })
  }
  return out
}

const helpOf = (name: string): string => (commandFor(name)?.help ?? []).join('\n')
const GLOBAL_FLAGS = new Set(['--help', '-h'])

/** Why this is not a real command line, or null when it is. */
export function problem(t: Told): string | null {
  let [first, ...rest] = t.words as [string, ...string[]]
  // `seeyourai bot <verb>` and `seeyourai agent <verb>` are the verb itself.
  if (first === 'bot' || first === 'agent') {
    if (!rest.length) return null
    const verb = rest.shift()!
    if (!BOT_VERBS.includes(verb)) return `no agent verb '${verb}'`
    first = verb
  }
  if (!commandFor(first)) return `no command '${first}'`
  // Plumbing run by the harness itself (hooks, the watchdog), never typed by a person, and not in the help.
  if (first === 'internal') return null
  // Output ("seeyourai daemon already running at ..."), not an instruction.
  if (t.words.join(' ') === 'daemon already running') return null
  const help = helpOf(first)
  // A second word counts only where the command's help names sub-verbs (`seeyourai auth pin`); else it is an argument.
  const second = rest[0]
  const takesVerbs = new RegExp(`seeyourai (?:agent )?${first} [a-z]`).test(help) || new RegExp(`seeyourai ${first} \\[?[a-z-]+\\|`).test(help)
  if (second && takesVerbs && !new RegExp(`(?:^|[^\\w-])${second}(?![\\w-])`).test(help)) return `'${first}' has no '${second}'`
  for (const flag of t.flags) if (!GLOBAL_FLAGS.has(flag) && !help.includes(flag)) return `'${first}' has no flag ${flag}`
  return null
}

/**
 * Wrong today (SYA-412): shown to the person, but not a command, or not with that flag. Each is
 * `words|flags`. Fix the text (or add the command), then delete the line here.
 */
export const KNOWN_BAD: readonly string[] = []

const key = (t: Told) => `${t.words.join(' ')}${t.flags.length ? '|' + t.flags.join(' ') : ''}`

describe('every `seeyourai ...` the product tells the person to run is real', () => {
  const all = told()
  const bad = all.map(t => ({ t, why: problem(t) })).filter((x): x is { t: Told; why: string } => x.why !== null)

  test('the scan finds the commands the product names', () => {
    expect(all.length).toBeGreaterThan(60)
    expect(all.some(t => key(t) === 'auth pin')).toBe(true)
  })

  test('the checker knows the difference (a made-up command, verb and flag fail)', () => {
    expect(problem({ words: ['frobnicate'], flags: [], at: '' })).toContain('no command')
    expect(problem({ words: ['auth', 'nope'], flags: [], at: '' })).toContain('no')
    expect(problem({ words: ['update'], flags: ['--nope'], at: '' })).toContain('no flag')
    expect(problem({ words: ['agent', 'restart'], flags: ['--all'], at: '' })).toBeNull()
  })

  test('no new string names a command or flag that does not exist', () => {
    const fresh = bad.filter(b => !KNOWN_BAD.includes(key(b.t)))
    expect(fresh.map(b => `${key(b.t)}  (${b.why})  ${b.t.at}`)).toEqual([])
  })

  test('every known-bad entry is still bad (delete it when the text is fixed)', () => {
    const still = new Set(bad.map(b => key(b.t)))
    expect(KNOWN_BAD.filter(k => !still.has(k))).toEqual([])
  })

  // The owner expects one command to bring every agent back after a restart; `agent restart --all` is the only --all there is today.
  test.todo('SYA-407: `seeyourai agent start --all` exists (the help lists it)', () => {})
})
