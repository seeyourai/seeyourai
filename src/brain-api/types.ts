// What one brain function is: written once here, and the CLI verb, its help and the MCP tool schema are all made from it.

export type ParamType = 'string' | 'number' | 'boolean' | 'string[]'
export type Value = string | number | boolean | string[]
/** What a function returns: a plain record of primitives (and lists and records of them), ready for JSON. */
export type Rec = { [k: string]: Json }
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json }

export interface Param { name: string; type: ParamType; required: boolean; description: string }

/** Who calls: where the call comes from, as the environment says it. The same guards as the brain link apply (callerRefusal). */
export interface Caller {
  home: string
  env: Readonly<Record<string, string | undefined>>
  now?: number
  /** The agent whose session this call was VERIFIED to come from (a valid session token). Set only by the daemon, never by a request. */
  session?: string
}

/** An error is a value: what went wrong, and what the caller should do about it. */
export interface ApiError { code: string; message: string; next: string }

export type Outcome = { ok: true; result: Rec } | { ok: false; error: ApiError }

/** Thrown inside an implementation, turned into an ApiError value at the door. */
export class Fail extends Error {
  constructor(readonly code: string, message: string, readonly next: string) { super(message) }
}

export type Args = Record<string, Value | undefined>

export interface BrainFn {
  /** snake_case; the CLI verb is the same with dashes. */
  name: string
  description: string
  params: readonly Param[]
  /** The parameters the CLI takes as words, in order, instead of --flags; default: the first required one. */
  positional?: readonly string[]
  /** Who may call, in words (shown in the help and the docs). */
  who: string
  run: (args: Args, caller: Caller) => Promise<Rec>
  /** The plain-text form of a result, for the CLI. */
  text: (result: Rec) => string
}
