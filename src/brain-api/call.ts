// Calling a function by name with plain arguments: checks them against the definition, runs it, and turns any failure into an
// error value ({ code, message, next }); nothing here throws for a caller's mistake.

import { FUNCTIONS } from './functions.ts'
import { Fail, type ApiError, type Args, type BrainFn, type Caller, type Outcome, type Param, type Value } from './types.ts'

export const functionNamed = (name: string): BrainFn | undefined => FUNCTIONS.find(f => f.name === name)

const typeOk = (p: Param, v: unknown): boolean =>
  p.type === 'string' ? typeof v === 'string'
    : p.type === 'number' ? typeof v === 'number' && Number.isFinite(v)
      : p.type === 'boolean' ? typeof v === 'boolean'
        : Array.isArray(v) && v.every(x => typeof x === 'string')

/** The arguments as the function takes them, or why not. Unknown names are refused, not ignored. */
export function checkArgs(fn: BrainFn, raw: Record<string, unknown>): { args: Args } | { error: ApiError } {
  const bad = (message: string): { error: ApiError } => ({ error: { code: 'bad_args', message, next: `see the parameters of ${fn.name}: ${fn.params.map(p => p.name).join(', ') || '(none)'}` } })
  const args: Args = {}
  for (const k of Object.keys(raw)) if (!fn.params.some(p => p.name === k)) return bad(`${fn.name} has no parameter '${k.slice(0, 40)}'`)
  for (const p of fn.params) {
    const v = raw[p.name]
    if (v === undefined || v === null) {
      if (p.required) return bad(`${p.name} is needed`)
      continue
    }
    if (!typeOk(p, v)) return bad(`${p.name} must be a ${p.type}`)
    args[p.name] = v as Value
  }
  return { args }
}

/** Runs one function. `caller` says who is asking (the environment decides who may). */
export async function invoke(name: string, raw: Record<string, unknown>, caller: Caller): Promise<Outcome> {
  const fn = functionNamed(name)
  if (!fn) return { ok: false, error: { code: 'no_function', message: `no brain function '${name.slice(0, 40)}'`, next: `use one of: ${FUNCTIONS.map(f => f.name).join(', ')}` } }
  const checked = checkArgs(fn, raw)
  if ('error' in checked) return { ok: false, error: checked.error }
  try {
    return { ok: true, result: await fn.run(checked.args, caller) }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, error: { code: e.code, message: e.message, next: e.next } }
    return { ok: false, error: { code: 'failed', message: e instanceof Error ? e.message : String(e), next: 'try again; if it keeps failing, tell the agent\'s owner' } }
  }
}
