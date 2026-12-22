// What git knows about an agent's notes: what is new since a week ago, who made a note and when, its last changes line by line;
// and saving an owner's change as a commit of its own. Read with no hook, pager, text converter or outside diff program: those
// are set in the brain's own config, which an agent can write. Every call has a time limit.

import { execCapture, type ExecResult } from '../../lib/core/proc.ts'
import { commitScoped, isInsideWorkTree } from '../../lib/core/git.ts'
import type { HistoryChange } from './types.ts'

const run = (dir: string, args: string[], timeoutMs = 5000): Promise<ExecResult> =>
  execCapture(['git', '--literal-pathspecs', '--no-pager', '-C', dir, '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', ...args], {
    timeoutMs, killSignal: 'SIGTERM', env: { ...(process.env as Record<string, string | undefined>), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
  })

export const inGit = (dir: string): Promise<boolean> => isInsideWorkTree(dir)

export interface SinceThen { /** Files memory/ held then. */ had: Set<string>; /** Files that differ from then. */ differs: Set<string> }

/** memory/ as it was at `then` (ms) against now; null when git cannot say (no git, or no commit that old). */
export async function sinceThen(dir: string, then: number): Promise<SinceThen | null> {
  const rev = await run(dir, ['rev-list', '-1', `--before=${new Date(then).toISOString()}`, 'HEAD'])
  if (rev.code !== 0 || !/^[0-9a-f]{40,64}$/.test(rev.stdout)) return null
  const [tree, diff] = await Promise.all([
    run(dir, ['ls-tree', '-z', '--name-only', rev.stdout, 'memory/']),
    run(dir, ['diff', '-z', '--name-only', '--no-renames', '--no-ext-diff', '--relative', rev.stdout, '--', 'memory']),
  ])
  if (tree.code !== 0 || diff.code !== 0) return null
  const names = (s: string): Set<string> => new Set(s.split('\0').filter(p => p.startsWith('memory/')).map(p => p.slice('memory/'.length)))
  return { had: names(tree.stdout), differs: names(diff.stdout) }
}

/** The first commit that has the note: when, and whose name is on it. */
export async function firstSaved(dir: string, file: string): Promise<{ at: string; by: string } | null> {
  const r = await run(dir, ['log', '--follow', '--diff-filter=A', '--format=%aI%x1f%an', '--', `memory/${file}`])
  const [at, by] = (r.code === 0 ? r.stdout.split('\n').filter(Boolean).pop() ?? '' : '').split('\x1f')
  return at && by ? { at, by } : null
}

const LINES = 40
const CHARS = 300

/** The lines a patch takes out and puts in, at most LINES of each. */
function linesOf(patch: string): Pick<HistoryChange, 'before' | 'after' | 'cut'> {
  const out = { before: [] as string[], after: [] as string[], cut: false }
  let inHunk = false
  for (const l of patch.split('\n')) {
    if (l.startsWith('@@')) { inHunk = true; continue }
    if (!inHunk) { if (l.startsWith('Binary files ')) out.cut = true; continue }
    const to = l[0] === '-' ? out.before : l[0] === '+' ? out.after : null
    if (!to) continue
    if (to.length >= LINES) { out.cut = true; continue }
    if (l.length - 1 > CHARS) out.cut = true
    to.push(l.slice(1, 1 + CHARS))
  }
  return out
}

const PATCH = ['--no-color', '--no-ext-diff', '--no-textconv', '--unified=0']

/** The note's changes, newest first: `skip` left out, `limit` given. `withLines` false: only who and when (a very long note). */
export async function changesOf(dir: string, file: string, o: { skip: number; limit: number; withLines: boolean }): Promise<{ changes: HistoryChange[]; more: boolean } | null> {
  const r = await run(dir, ['log', '--follow', `-n${o.skip + o.limit + 1}`, '--format=%x1e%h%x1f%aI%x1f%an%x1f%s%x1f', ...(o.withLines ? ['-p', ...PATCH] : ['--no-patch']), '--', `memory/${file}`], 10_000)
  // A repo with no commit yet has no log: no changes, not a failure.
  if (r.code !== 0) return (await run(dir, ['rev-parse', '--verify', 'HEAD'])).code === 0 ? null : { changes: [], more: false }
  // Split only where a record really starts: a note may hold these characters too.
  const all = r.stdout.split(/\x1e(?=[0-9a-f]{4,64}\x1f)/).slice(1)
  const changes = all.slice(o.skip, o.skip + o.limit).map((rec): HistoryChange => {
    const [id, at, by, what] = rec.split('\x1f', 4) as [string, string, string, string]
    const patch = rec.slice(id.length + at.length + by.length + what.length + 4)
    return { id, at, by, what, ...(o.withLines ? linesOf(patch) : { before: [], after: [], cut: true }) }
  })
  return { changes, more: all.length > o.skip + o.limit }
}

/** What is on disk and not in the last commit, as lines; null when nothing is (or git does not have the note). */
export async function unsavedLines(dir: string, file: string): Promise<Pick<HistoryChange, 'before' | 'after' | 'cut'> | null> {
  const r = await run(dir, ['diff', ...PATCH, 'HEAD', '--', `memory/${file}`])
  return r.code === 0 && r.stdout ? linesOf(r.stdout) : null
}

/** One commit with exactly these files (from the agent's folder), whatever else is staged. False: nothing was committed. */
export async function commitFiles(dir: string, files: readonly string[], message: string): Promise<boolean> {
  // One by one: a file git never had, and that is gone, is an error that must not stop the others.
  for (const f of files) await run(dir, ['add', '-A', '--', f])
  return commitScoped(dir, message, files.map(f => `:(literal)${f}`))
}
