// Why a worker's update failed, in one short line for the owner. The worker makes it from what the update printed; the
// primary cleans it again before keeping or showing it, because it is text from another computer.

import type { ExecResult } from '../lib/core/proc.ts'
import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { oneLine } from '../lib/core/one-line.ts'

/** A reason is never longer than this. */
export const FAILURE_REASON_MAX = 300
/** A longer text is not from a worker that cut its own: it is dropped, not cut, since a cut before the masking could split a secret. Short, because masking hostile text is slow. */
const WIRE_MAX = 1_024

/** Terminal escapes, then control, zero-width and direction characters. Removed, not spaced, so they cannot split a secret in two. */
const ESCAPES = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]/g
const HIDDEN = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\xad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g
const masked = (s: string): string => maskSecrets(s.replace(ESCAPES, '').replace(HIDDEN, ''), { strict: true })

/** `value` as it may be kept and shown: secrets masked, then one line, then cut. Undefined when there is nothing to show. */
export function failureReason(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > WIRE_MAX) return undefined
  return oneLine(masked(value), FAILURE_REASON_MAX) || undefined
}

/** How `seeyourai update` says it did not update (update/update.ts, binary.ts, run.ts), or how a crash names its error. */
const OUTCOME = /^(?:Not updat|UPDATE ROLLED BACK|UPDATE FAILED|error: )/
/** What a crash prints around its error: stack lines, the source with a caret, the runtime's version. */
const NOISE = /^(?:at |\d+ \| |\^|Bun v)/

/** The last useful line a failed update printed. The whole output is masked first: a secret can span lines. */
export function updateFailureReason(done: ExecResult): string {
  const lines = (s: string) => masked(s).split(/[\r\n]+/).map(l => l.trim()).filter(l => l && !NOISE.test(l))
  const out = lines(done.stdout)
  const err = lines(done.stderr)
  const said = [...err, ...out].findLast(l => OUTCOME.test(l)) ?? err.at(-1) ?? out.at(-1)
  return said ? oneLine(said, FAILURE_REASON_MAX) : `the update ended with code ${done.code} and printed nothing`
}
