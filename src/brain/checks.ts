// What a check of an agent's folder reports, and what it is given. The checks of the brain (memory-checks.ts,
// note-checks.ts) and the harness's own (brain-care/checks.ts) share these.

import type { HarnessKind } from '../lib/core/harness-kinds.ts'

export type CheckKind = 'shadow' | 'overlap' | 'dead-ref' | 'schedule' | 'machine' | 'unsaved' | 'load' | 'index' | 'fact' | 'unpushed' | 'board' | 'package' | 'portable'

export interface Finding {
  check: CheckKind
  /** The file or skill it is about, relative to the agent's folder. */
  where: string
  text: string
  /** One plain step that fixes it. */
  fix: string
  /** The dashboard tab that shows more (the check links to it). */
  link?: 'package'
  /** Only worth a look, not a warning: shown by the command, left out of the dashboard's warning list. */
  note?: true
}

export interface BuiltInSkill { name: string; description: string }

/** Does the CLI have this command? `verb` is null for a bare `seeyourai <noun>`. Supplied by the CLI table (cli.ts). */
export type KnowsCommand = (noun: string, verb: string | null) => boolean

export interface CheckOpts {
  /** The seeyourai home (`~/.seeyourai`): its `runtime/` is the program's own. */
  home: string
  botDir: string
  harness?: HarnessKind
  /** The built-in skills, read from the runtime's skills folder. */
  builtIn: readonly BuiltInSkill[]
  knows: KnowsCommand
  /** What `~/` means in a note. Default: the user's home. */
  userHome?: string
  /** This computer's host name, for the machine-facts check. Default: the OS's. */
  hostName?: string
  /** The agent is switched off (AGENT_DISABLED): its schedules rest, so none of them missed a run or waits for an OK. */
  off?: boolean
  /** GIT_SYNC of this agent. Unset or `off`: the unpushed-commits check does not run. */
  gitSync?: string
  /** The clock, epoch ms. Default: now. */
  now?: number
  /** The agent's name, when it is not the folder's name. */
  agent?: string
  /** Files the brain sync holds back (paths from the agent's folder): brain-check already lists them, so the working-data check does not say they are synced. */
  held?: readonly string[]
}

// Lines that talk about an example or a history: what they name is not a dead reference.
export const EXAMPLE_LINE = /\be\.g\.|\bfor example\b|\bexamples?\b|\bmy-project\b|\bfoo\b|<dir>|<name>/i
const HISTORY_BEFORE = /\b(?:was|renamed|formerly|used to be|previously|old)\s*(?:to|from|as)?\s*\(?\s*$/i
const HISTORY_WORD = /\b(?:was|renamed|formerly|used to be|previously)\b/i
const DATE = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[-/]\d{1,2}\b/

/** Is the span at `at` in `line` a history note ("was `~/.old`"), not something to follow now? */
export function isHistory(line: string, at: number): boolean {
  if (HISTORY_BEFORE.test(line.slice(Math.max(0, at - 24), at).replace(/`$/, ''))) return true
  const w = HISTORY_WORD.exec(line)
  return w !== null && w.index < at && DATE.test(line)
}
