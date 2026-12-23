// `seeyourai brain <verb>` for the functions: the verb is the function's name with dashes, the first required parameter is
// positional, the others are --flags; --json prints the result record. Help is made from the definitions.

import { parseArgs } from '../lib/core/args.ts'
import { cleanText } from '../link/brain-link.ts'
import { invoke } from './call.ts'
import { FUNCTIONS } from './functions.ts'
import { SOCKET_FUNCTIONS } from './socket.ts'
import type { BrainFn, Caller, Outcome, Param, Value } from './types.ts'

const verbOf = (f: BrainFn): string => f.name.replaceAll('_', '-')
const flagOf = (p: Param): string => p.name.replaceAll('_', '-')

/** The verbs this module answers. `read` is shared with the older `brain read <agent> <note>`: see isApiCall. */
export const BRAIN_API_VERBS: readonly string[] = FUNCTIONS.map(verbOf)

/** The kinds the functions take, to tell `brain read note <id>` from the older `brain read <agent> <note>`. */
const KINDS = ['note', 'rule', 'chat']

/** Whether these arguments are for a function here (and not the older link verbs of the same name). */
export function isApiCall(args: readonly string[]): boolean {
  const [verb, ...rest] = args
  if (!verb || !BRAIN_API_VERBS.includes(verb)) return false
  if (verb !== 'read') return true
  return rest.includes('--agent') || KINDS.includes(rest[0] ?? '')
}

/** The parameters given as words. */
const wordsOf = (f: BrainFn): Param[] => f.positional ? f.params.filter(p => f.positional!.includes(p.name)) : f.params.filter(p => p.required).slice(0, 1)

const usageLine = (f: BrainFn): string => {
  const words = wordsOf(f)
  const parts = [`seeyourai brain ${verbOf(f)}`]
  for (const p of words) parts.push(`<${flagOf(p)}>`)
  for (const p of f.params) if (!words.includes(p)) parts.push(p.required ? `--${flagOf(p)} X` : `[--${flagOf(p)} X]`)
  parts.push('[--json]')
  return parts.join(' ')
}

/** The help, from the definitions. */
export function brainApiHelp(): string {
  return FUNCTIONS.map(f => `${usageLine(f)}\n    ${f.description}\n${f.params.map(p => `      ${wordsOf(f).includes(p) ? p.name : `--${flagOf(p)}`}: ${p.description}${p.required ? '' : ' (optional)'}`).join('\n')}${f.params.length ? '\n' : ''}    who may call: ${f.who}`).join('\n\n')
}

const coerce = (p: Param, raw: string): Value => (p.type === 'number' ? Number(raw) : p.type === 'string[]' ? raw.split(',').map(s => s.trim()).filter(Boolean) : raw)

/**
 * `remote` is how the functions the daemon serves are called (the socket client). It is required for them: with none, they are
 * refused, never run here instead. remember and learn are not served and run in this process.
 */
export async function runBrainApiCli(args: string[], d: { caller: Caller; write: (s: string) => void; remote?: (name: string, raw: Record<string, unknown>) => Promise<Outcome> }): Promise<number> {
  const [verb, ...rest] = args
  const fn = FUNCTIONS.find(f => verbOf(f) === verb)
  if (!fn) { d.write(`${brainApiHelp()}\n`); return 2 }
  const out = (s: string): void => d.write(cleanText(s))
  let p
  try {
    p = parseArgs(rest, { valueFlags: fn.params.map(flagOf), boolFlags: ['json', 'help'] })
  } catch (e) {
    out(`${e instanceof Error ? e.message : String(e)}\n${usageLine(fn)}\n`)
    return 1
  }
  if (p.bools.help) { out(`${usageLine(fn)}\n    ${fn.description}\n`); return 0 }
  const raw: Record<string, unknown> = {}
  const words = wordsOf(fn)
  for (const q of fn.params) {
    const i = words.indexOf(q)
    const v = i >= 0 ? (p.positionals[i] ?? p.values[flagOf(q)]) : p.values[flagOf(q)]
    if (v !== undefined) raw[q.name] = coerce(q, v)
  }
  if (p.positionals.length > words.length) { out(`too many words: ${usageLine(fn)} (quote anything with spaces)\n`); return 1 }
  const served = SOCKET_FUNCTIONS.includes(fn.name)
  const o: Outcome = !served ? await invoke(fn.name, raw, d.caller)
    : d.remote ? await d.remote(fn.name, raw)
      : { ok: false, error: { code: 'no_daemon', message: `${fn.name} is answered by the daemon, and no way to reach it was given`, next: 'run it as: seeyourai brain ' + verbOf(fn) } }
  if (!o.ok) { out(`${o.error.message}\nnext: ${o.error.next}\n`); return 1 }
  out(p.bools.json ? `${JSON.stringify(o.result, null, 2)}\n` : fn.text(o.result))
  return 0
}
