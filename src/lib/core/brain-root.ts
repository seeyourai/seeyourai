// Where your brain lives: the folder that holds what is yours rather than the install's, such as
// the skills library (`<brain>/skills/<name>/SKILL.md`). In this order: SEEYOURAI_BRAIN_ROOT, else
// BRAIN_ROOT in <home>/config, else <home>/brain. One place, so every feature that keeps something
// in the brain agrees on where it is (the boards use the same rule).

import { join, resolve } from 'node:path'
import { defaultHarnessHome } from './harness-home.ts'
import { loadGlobalConfig } from '../channels/operator.ts'
import { expandTilde } from './paths.ts'

export function brainRoot(home: string = defaultHarnessHome(), env: Readonly<Record<string, string | undefined>> = process.env): string {
  const set = env.SEEYOURAI_BRAIN_ROOT || loadGlobalConfig(home).BRAIN_ROOT
  return set ? resolve(expandTilde(set)) : join(home, 'brain')
}

/** Where a new agent's folder goes: `<brain>/agents/<id>`. */
export const agentsDirOf = (brain: string): string => join(brain, 'agents')

/** Where agents' folders were kept before: `<brain>/bots/<id>`. Still read, and still resolves (a link) after the move. */
export const legacyBotsDirOf = (brain: string): string => join(brain, 'bots')
