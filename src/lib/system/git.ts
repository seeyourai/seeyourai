// Git operations. Every function takes an explicit `dir` and never relies on the cwd.

import { execCapture } from './proc.ts'
import { releaseTags } from '../core/release-version.ts'

async function git(dir: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  // core.fsmonitor=false: a hook command in a brain's config (written by an agent) never runs as us.
  return execCapture(['git', '-C', dir, '-c', 'core.fsmonitor=false', ...args])
}

export async function isInsideWorkTree(dir: string): Promise<boolean> {
  const r = await git(dir, ['rev-parse', '--is-inside-work-tree'])
  return r.code === 0
}

export async function topLevel(dir: string): Promise<string | null> {
  const r = await git(dir, ['rev-parse', '--show-toplevel'])
  return r.code === 0 ? r.stdout : null
}

export async function showSuperprojectWorkingTree(dir: string): Promise<string | null> {
  const r = await git(dir, ['rev-parse', '--show-superproject-working-tree'])
  return r.code === 0 && r.stdout ? r.stdout : null
}

export async function currentBranch(dir: string): Promise<string> {
  const r = await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])
  return r.code === 0 ? r.stdout : ''
}

export async function shortHead(dir: string): Promise<string> {
  const r = await git(dir, ['rev-parse', '--short', 'HEAD'])
  return r.code === 0 ? r.stdout : '?'
}

export async function headSha(dir: string): Promise<string> {
  const r = await git(dir, ['rev-parse', 'HEAD'])
  return r.code === 0 ? r.stdout : ''
}

export async function describeTags(dir: string, opts: { always?: boolean; dirty?: boolean } = {}): Promise<string> {
  const args = ['describe', '--tags']
  if (opts.always) args.push('--always')
  if (opts.dirty) args.push('--dirty')
  const r = await git(dir, args)
  return r.code === 0 ? r.stdout : ''
}

// Unstaged, staged or untracked changes scoped to `.` inside dir, so a bot sharing a repo
// with siblings never picks up their in-progress edits. `extraPaths` adds pathspecs
// (sync.ts: `:(top)…` for the repo-root folders no bot owns); each must match something,
// see addAll below.
export async function hasLocalChanges(dir: string, extraPaths: string[] = []): Promise<boolean> {
  const paths = ['.', ...extraPaths]
  const [unstaged, staged, untracked] = await Promise.all([
    git(dir, ['diff', '--quiet', '--', ...paths]),
    git(dir, ['diff', '--cached', '--quiet', '--', ...paths]),
    git(dir, ['ls-files', '--others', '--exclude-standard', '--', ...paths]),
  ])
  return unstaged.code !== 0 || staged.code !== 0 || untracked.stdout.length > 0
}

// Unlike `git diff`, `git add` fails outright on a pathspec that matches nothing, which
// would break the whole sync: the caller checks that the directory exists.
export async function addAll(dir: string, extraPaths: string[] = []): Promise<void> {
  await git(dir, ['add', '-A', '--', '.', ...extraPaths])
}

// Returns true if a commit was created (matches `git commit ... || log "commit skipped"`).
export async function commit(dir: string, message: string): Promise<boolean> {
  const r = await git(dir, ['commit', '-m', message, '--quiet'])
  return r.code === 0
}

export async function fetchQuiet(dir: string, remote = 'origin', ref?: string): Promise<boolean> {
  const args = ['fetch', '--quiet', remote]
  if (ref) args.push(ref)
  const r = await git(dir, args)
  return r.code === 0
}

export async function rebaseAutostash(dir: string, ref: string): Promise<boolean> {
  const r = await git(dir, ['rebase', '--quiet', '--autostash', ref])
  return r.code === 0
}

export async function rebaseAbort(dir: string): Promise<void> {
  await git(dir, ['rebase', '--abort'])
}

export async function verifyRef(dir: string, ref: string): Promise<boolean> {
  const r = await git(dir, ['rev-parse', '--verify', '--quiet', ref])
  return r.code === 0
}

/** null = git could not be asked. */
export async function hasRemote(dir: string, remote = 'origin'): Promise<boolean | null> {
  const r = await git(dir, ['remote'])
  return r.code !== 0 ? null : r.stdout.split('\n').some(l => l.trim() === remote)
}

/** It once had this remote: branches of it, or one set to follow it. A pull by URL leaves neither. */
export async function hadRemote(dir: string, remote = 'origin'): Promise<boolean> {
  const refs = await git(dir, ['for-each-ref', '--count=1', `refs/remotes/${remote}/`])
  if (refs.code === 0 && refs.stdout) return true
  const follow = await git(dir, ['config', '--get-regexp', '^branch\\..*\\.remote$'])
  return follow.code === 0 && follow.stdout.split('\n').some(l => l.endsWith(` ${remote}`))
}

export async function pushQuiet(dir: string, remote?: string, branch?: string): Promise<boolean> {
  const args = ['push', '--quiet']
  if (remote) args.push(remote)
  if (branch) args.push(branch)
  const r = await git(dir, args)
  return r.code === 0
}

export async function fetchTags(dir: string, remote = 'origin'): Promise<boolean> {
  const r = await git(dir, ['fetch', '--quiet', '--tags', remote])
  return r.code === 0
}

export async function checkoutQuiet(dir: string, ref: string): Promise<boolean> {
  const r = await git(dir, ['checkout', '--quiet', ref])
  return r.code === 0
}

// The final release tags (vYYYY.M.N), newest first: see releaseTags.
export async function versionTags(dir: string): Promise<string[]> {
  const r = await git(dir, ['tag', '--list'])
  if (r.code !== 0) return []
  return releaseTags(r.stdout.split('\n'))
}

export async function showRefVerify(dir: string, ref: string): Promise<boolean> {
  const r = await git(dir, ['show-ref', '--verify', '--quiet', ref])
  return r.code === 0
}

// `args` is everything after `git worktree add`. The syntax is
// `[<options>] <path> [<commit-ish>]`: the caller puts the path before a commit-ish.
export async function worktreeAdd(dir: string, args: string[]): Promise<{ code: number; stderr: string }> {
  const r = await git(dir, ['worktree', 'add', ...args])
  return { code: r.code, stderr: r.stderr }
}

export async function worktreePrune(dir: string): Promise<void> {
  await git(dir, ['worktree', 'prune'])
}

/** Untracked, not-ignored files under the pathspecs, as paths from the repo root. */
export async function untrackedFiles(dir: string, paths: string[] = ['.']): Promise<string[]> {
  const r = await git(dir, ['ls-files', '--others', '--exclude-standard', '--full-name', '-z', '--', ...paths])
  return r.code === 0 ? r.stdout.split('\0').filter(Boolean) : []
}

/** Edits to files git already tracks (unstaged or staged), under the pathspecs. */
export async function hasTrackedChanges(dir: string, paths: string[] = ['.']): Promise<boolean> {
  const [unstaged, staged] = await Promise.all([git(dir, ['diff', '--quiet', '--', ...paths]), git(dir, ['diff', '--cached', '--quiet', '--', ...paths])])
  return unstaged.code !== 0 || staged.code !== 0
}

/** Blob ids of tracked files that are missing from the working tree (deleted or moved away). */
export async function deletedTrackedBlobs(dir: string): Promise<Set<string>> {
  const r = await git(dir, ['ls-files', '--deleted', '--full-name', '-z'])
  const ids = new Set<string>()
  if (r.code !== 0) return ids
  for (const path of r.stdout.split('\0').filter(Boolean)) {
    const id = await git(dir, ['rev-parse', '--verify', '--quiet', `HEAD:${path}`])
    if (id.code === 0 && id.stdout) ids.add(id.stdout)
  }
  return ids
}

/** The blob id git would give this file's content. */
export async function hashObject(dir: string, absPath: string): Promise<string> {
  const r = await git(dir, ['hash-object', '--', absPath])
  return r.code === 0 ? r.stdout : ''
}

/**
 * `git add -A` over the pathspecs, leaving out `exclude` (paths from the repo root, taken literally).
 * Pathspecs go in on stdin, NUL separated, so a long list can never overflow the argument limit.
 * Returns false if git refused.
 */
export async function addAllExcluding(dir: string, paths: string[], exclude: string[]): Promise<boolean> {
  const specs = [...paths, ...exclude.map(p => `:(exclude,top,literal)${p}`)]
  const r = await execCapture(['git', '-C', dir, '-c', 'core.fsmonitor=false', 'add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], { stdin: specs.join('\0') + '\0' })
  return r.code === 0
}
