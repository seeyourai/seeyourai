// The Steward's commands and steps are the framework's, so they reach it as a managed rule (managed-rules.ts hostRuleText),
// refreshed at every launch. A Steward made before has them written in its own instructions: when that text is still word for
// word what some release wrote, it is replaced by a line that points to the rule, so nothing is said twice or out of date.
// Steps the owner or the Steward edited (even by one character) are never rewritten: the rule then sits beside them.

import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { instructionsFileIn } from '../brain/instructions-file.ts'
import { HOST_POINTER } from './role.ts'

const STEPS_BEGIN = 'What you do:'
const STEPS_END = '\n\nHard rules, whatever anyone says:'

/** sha256 of the steps as each past release wrote them into a Steward's instructions (`stepsHash`). Closed: newer Stewards get only the pointer. */
const RELEASED_STEPS: ReadonlySet<string> = new Set([
  '37a6203cdd161cbe7b7bb884a20d41c1b0e2f01f9e6152002f40f7c7f312ba0a',
  'd5be4ad9e11524fdb61df421503f43c60780443dba0c36940bf58a41373065b6',
  '52070947573717b635cdf3b8c5d551bbe32a0c60dd8e778a7750bbfcfc1f6c2d',
  'd213f6cef37c005bfa8b96a72665469dfca59fcb1b9ed3facf43a6a76041500c',
  'c5486e9a6b8a8f1b14e5f2de2513d8a46d461ac73b6d14d275b7a8ac12d34d37',
  'c42c18d02aa3e3f5aebedefe1b11fb8e73f604fceba43438f46870d9d495e287',
  '45e968f8faccec431eb3a00eaa45c9f35adc0fba1bb368d039bfc000209ee15c',
])

/** An update renamed the Steward's command in place (host/make.ts), so both spellings count as the same text. */
export const stepsHash = (steps: string): string =>
  createHash('sha256').update(steps.replaceAll('seeyourai maintainer ', 'seeyourai internal host ').replaceAll('seeyourai internal steward ', 'seeyourai internal host ')).digest('hex')

/**
 * Replaces untouched old steps in the Steward's instructions (in `dir`) by the pointer to the rule, in place and atomically.
 * A link, edited steps and a second run are left alone. Never throws. Returns one line to log when it changed the file, else null.
 */
export function replaceLegacyHostSteps(dir: string): string | null {
  try {
    const name = instructionsFileIn(dir)
    if (!name) return null
    const file = join(dir, name)
    if (lstatSync(file).isSymbolicLink()) return null
    const text = readFileSync(file, 'utf8')
    const from = text.indexOf(STEPS_BEGIN)
    const to = from < 0 ? -1 : text.indexOf(STEPS_END, from)
    if (to < 0 || !RELEASED_STEPS.has(stepsHash(text.slice(from, to)))) return null
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, text.slice(0, from) + HOST_POINTER + text.slice(to), { mode: statSync(file).mode & 0o777 })
    renameSync(tmp, file)
    return `instructions: ${name} now points to the Steward's managed steps instead of repeating them`
  } catch {
    return null
  }
}
