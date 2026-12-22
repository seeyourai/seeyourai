// Where your brain lives: the folder that holds what is yours rather than the install's, such as
// the skills library (`<brain>/skills/<name>/SKILL.md`). In this order: SEEYOURAI_BRAIN_ROOT, else
// BRAIN_ROOT in <home>/config, else <home>/brain. One place, so every feature that keeps something
// in the brain agrees on where it is (the boards use the same rule).

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { expandTilde } from '../lib/core/paths.ts'

export function brainRoot(home: string = defaultHarnessHome(), env: Readonly<Record<string, string | undefined>> = process.env): string {
  const set = env.SEEYOURAI_BRAIN_ROOT || loadGlobalConfig(home).BRAIN_ROOT
  return set ? resolve(expandTilde(set)) : join(home, 'brain')
}

/** Has the owner (or the environment) said where the brain lives? The setup's brain step writes it, for the default folder too. */
export const brainRootChosen = (home: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean =>
  !!(env.SEEYOURAI_BRAIN_ROOT || loadGlobalConfig(home).BRAIN_ROOT)

// While a brain is cloned its place is not written yet, and nothing else may settle one or write into the folder. A file, as the
// terminal's setup is another process; one whose process is gone, or that is over an hour old, counts for nothing.
const cloneMark = (home: string): string => join(home, '.brain-cloning')

/** Is a brain being cloned on this computer right now? */
export function brainBeingCloned(home: string, now: number = Date.now()): boolean {
  try {
    if (now - statSync(cloneMark(home)).mtimeMs > 3_600_000) return false
    process.kill(Number(readFileSync(cloneMark(home), 'utf8')) || NaN, 0)
    return true
  } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

/** Says that a brain is being cloned until the function it gives is called; null when one is already. */
export function markCloning(home: string): (() => void) | null {
  if (brainBeingCloned(home)) return null
  mkdirSync(home, { recursive: true })
  // Only a mark just seen to be left over is taken away: one written since belongs to a clone that runs.
  if (existsSync(cloneMark(home)) && !brainBeingCloned(home)) rmSync(cloneMark(home), { force: true })
  try { writeFileSync(cloneMark(home), String(process.pid), { flag: 'wx', mode: 0o600 }) } catch { return null }
  return () => rmSync(cloneMark(home), { force: true })
}

/** Where a new agent's folder goes: `<brain>/agents/<id>`. */
export const agentsDirOf = (brain: string): string => join(brain, 'agents')

/** Where agents' folders were kept before: `<brain>/bots/<id>`. Still read, and still resolves (a link) after the move. */
export const legacyBotsDirOf = (brain: string): string => join(brain, 'bots')

/** The shared memory index a brain keeps for all its agents, from the brain's top folder. */
export const SHARED_MEMORY_INDEX = join('shared', 'memory', 'MEMORY.md')

/**
 * The top of the brain repo `cwd` is in: the git repository's top folder, when it has
 * `shared/memory/MEMORY.md` (agents' folders then sit beside `shared/`, as `<top>/<name>`).
 * null = not in such a repository.
 */
export function brainRepoAt(cwd: string): string | null {
  for (let at = resolve(cwd); ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return existsSync(join(at, SHARED_MEMORY_INDEX)) ? at : null
    if (dirname(at) === at) return null
  }
}

/**
 * The one-repo brain the brain root `brain` is: the repository's top folder, when that top IS the brain root or
 * holds it directly (`<top>/<brain>`), and has `shared/memory/MEMORY.md`. A brain root deeper inside some other
 * repository is not one (brainRepoAt alone would walk up into it), so nothing there is moved out of the brain.
 */
export function brainRepoOf(brain: string): string | null {
  const at = resolve(brain)
  const top = brainRepoAt(at)
  return top && (top === at || top === dirname(at)) ? top : null
}

/** The import line an agent's instructions use for the brain's shared memory, from its own folder; null = that brain has none. */
export function sharedMemoryImport(agentDir: string, brainTop: string): string | null {
  const file = join(brainTop, SHARED_MEMORY_INDEX)
  if (!existsSync(file)) return null
  const rel = relative(resolve(agentDir), file)
  return rel.startsWith('..') ? `@${rel}` : null
}

/** The path a tracked file had before the move, for the brain guard: `agents/<id>` -> `bots/<id>` at the end of a repo-relative folder, else null. */
export function legacyPathOf(prefix: string): string | null {
  const m = /^(.*?)agents\/((?:agent|bot)_[0-9a-f]{32})\/?$/.exec(prefix)
  return m ? `${m[1]}bots/${m[2]}` : null
}
