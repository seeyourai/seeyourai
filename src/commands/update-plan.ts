// `seeyourai update`, step one: what would change, or why nothing may. Changes nothing (a
// fetch aside). Also the git helpers the other update-*.ts files share.

import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { execCapture, type ExecResult } from '../lib/system/proc.ts'
import { releaseTags } from '../lib/core/release-version.ts'

export type Exec = (cmd: string[], opts?: { cwd?: string; timeoutMs?: number }) => Promise<ExecResult>

export interface Commit { sha: string; subject: string }

/** How HEAD gets to the new commit. */
export type Move =
  | { kind: 'ff'; branch: string }                                   // merge --ff-only, to the branch's own upstream
  | { kind: 'detach' }                                               // any other ref: checked out detached
  | { kind: 'switch'; branch: string; upstream: string; had: string | null } // detached HEAD → onto the branch

export interface UpdatePlan {
  dir: string
  /** The branch HEAD is on; null = detached. */
  branch: string | null
  /** What was asked for, resolved: 'origin/main', 'v1.2.0'. */
  target: string
  oldSha: string
  newSha: string
  /** Commits old..new, newest first, at most LOG_MAX. */
  commits: Commit[]
  /** How many commits old..new (and new..old, for a --force move back). */
  ahead: number
  behind: number
  upToDate: boolean
  depsChanged: boolean
  move: Move
}

export type PlanResult =
  | { kind: 'plan'; plan: UpdatePlan }
  | { kind: 'blocked'; reason: string; branch?: string | null; sha?: string }
  | { kind: 'vendored'; superproject: string }

const LOG_MAX = 15
const DEPS_FILES = ['package.json', 'bun.lock', 'bun.lockb']
export const short = (sha: string) => sha.slice(0, 7)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const firstLine = (r: ExecResult) => (r.stderr || r.stdout).split('\n')[0] || `exit ${r.code}`

export const defaultExec: Exec = (cmd, opts) => execCapture(cmd, opts)

/** git in `dir`. Reads take no optional locks, so they never block a git command running there. */
export function gitIn(dir: string, exec: Exec) {
  return {
    read: (...a: string[]) => exec(['git', '--no-optional-locks', '-C', dir, ...a], { timeoutMs: 120_000 }),
    write: (...a: string[]) => exec(['git', '-C', dir, ...a], { timeoutMs: 120_000 }),
  }
}

/** Compare with the selected remote ref without fetching into the checkout. */
export async function checkCheckout(dir: string, ref?: string, exec: Exec = defaultExec): Promise<string> {
  const { read: git } = gitIn(dir, exec)
  if (ref?.startsWith('-')) throw new Error(`'${ref}' is not a ref`)
  const head = await git('rev-parse', 'HEAD')
  if (head.code !== 0) throw new Error('this checkout has no commit checked out')
  const branch = (await git('symbolic-ref', '--quiet', '--short', 'HEAD')).stdout
  const remoteOf = branch ? (await git('config', '--get', `branch.${branch}.remote`)).stdout : ''
  const remote = remoteOf && remoteOf !== '.' ? remoteOf : 'origin'
  const advertised = await git('ls-remote', '--symref', '--', remote)
  if (advertised.code !== 0) throw new Error(`git ls-remote ${remote} failed: ${firstLine(advertised)}`)
  const refs = new Map(advertised.stdout.split('\n').map(line => {
    const [value = '', name = ''] = line.split('\t')
    return [name, value] as const
  }))

  let target: string | undefined
  if (ref === 'latest') {
    const tags = releaseTags([...refs.keys()].filter(name => name.startsWith('refs/tags/')).map(name => name.slice('refs/tags/'.length)))
    if (!tags[0]) throw new Error('there are no release tags (vYYYY.M.N) to check')
    target = `refs/tags/${tags[0]}`
  } else if (ref) {
    const branchName = ref.replace(/^refs\/remotes\//, '')
    const remoteBranch = `refs/heads/${branchName.startsWith(`${remote}/`) ? branchName.slice(remote.length + 1) : branchName}`
    target = [remoteBranch, `refs/tags/${ref}`, ref].find(name => name.startsWith('refs/') && refs.has(name))
  } else {
    target = branch
      ? (await git('config', '--get', `branch.${branch}.merge`)).stdout || `refs/heads/${branch}`
      : 'HEAD'
  }
  const remoteSha = target ? refs.get(`${target}^{}`) ?? refs.get(target) : undefined
  const latest = remoteSha ?? (ref ? (await git('rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`)).stdout : '')
  const label = (target ?? ref ?? 'HEAD').replace(/^refs\/(heads|tags)\//, '')
  if (!latest) throw new Error(`'${label}' is not a commit on ${remote}`)
  const older = latest !== head.stdout && (await git('merge-base', '--is-ancestor', latest, head.stdout)).code === 0
  const available = latest !== head.stdout && !older
  return `Current: ${short(head.stdout)}. ${ref && ref !== 'latest' ? 'Requested' : 'Latest'}: ${short(latest)} (${label}). ${available ? 'Update available.' : 'No update available.'}`
}

/** Verify both the index and the working tree. Refuse paths Git has been told to skip. */
export async function trackedFilesMatch(dir: string, exec: Exec = defaultExec): Promise<boolean> {
  const { read } = gitIn(dir, exec)
  const flags = await read('ls-files', '-z', '-v')
  if (flags.code !== 0 || flags.stdout.split('\0').some(line => /^(S|[a-z]) /.test(line))) return false
  const staged = await read('diff', '--cached', '--quiet', '--no-ext-diff', '--ignore-submodules=none', 'HEAD', '--')
  if (staged.code !== 0) return false
  const worktree = await read('-c', 'core.fsmonitor=false', 'diff', '--quiet', '--no-ext-diff', '--ignore-submodules=none', '--')
  return worktree.code === 0
}

/**
 * Why this checkout cannot be moved from `oldSha` to `newSha` without losing something; null = it can.
 * Uncommitted changes to tracked files; and, given `newSha`, a file at a path the new commit starts
 * tracking (untracked or ignored: git overwrites an ignored one without a word), and a file marked
 * skip-worktree or assume-unchanged that the move changes (`git diff` does not see edits to those).
 */
export async function whyNotClean(dir: string, oldSha: string, newSha?: string, exec: Exec = defaultExec): Promise<string | null> {
  const { read } = gitIn(dir, exec)
  // -z: names as they are, not C-quoted ("na\303\257ve.ts"), which no lstat would find.
  const list = (r: ExecResult) => r.stdout.split('\0').filter(Boolean)
  const some = (files: string[]) => `${files.slice(0, 5).join(', ')}${files.length > 5 ? ', …' : ''}`
  const dirty = await read('diff', '-z', '--name-only', 'HEAD', '--')
  if (dirty.code !== 0) return `git diff failed: ${firstLine(dirty)}`
  if (dirty.stdout) {
    const files = list(dirty)
    return `This checkout has uncommitted changes to ${plural(files.length, 'tracked file')} (${some(files)}). Commit or discard them first.`
  }
  if (!newSha || newSha === oldSha) return null
  const added = await read('diff', '-z', '--name-only', '--no-renames', '--diff-filter=A', oldSha, newSha, '--')
  if (added.code !== 0) return `git diff failed: ${firstLine(added)}`
  const there: string[] = []
  for (const f of list(added)) if (await lstat(join(dir, f)).then(() => true, () => false)) there.push(f)
  if (there.length) return `${plural(there.length, 'file')} the update would add already ${there.length === 1 ? 'exists' : 'exist'} here, untracked or ignored, and would be overwritten (${some(there)}). Move ${there.length === 1 ? 'it' : 'them'} away first.`
  const flags = await read('ls-files', '-z', '-v')
  if (flags.code !== 0) return `git ls-files failed: ${firstLine(flags)}`
  // S = skip-worktree; a lower-case tag = assume-unchanged.
  const hidden = new Set(list(flags).filter(l => /^(S|[a-z]) /.test(l)).map(l => l.slice(2)))
  if (hidden.size) {
    const changed = await read('diff', '-z', '--name-only', '--no-renames', oldSha, newSha, '--')
    if (changed.code !== 0) return `git diff failed: ${firstLine(changed)}`
    const both = list(changed).filter(f => hidden.has(f))
    if (both.length) return `${plural(both.length, 'file')} the update changes ${both.length === 1 ? 'is' : 'are'} marked skip-worktree or assume-unchanged here, so local edits to ${both.length === 1 ? 'it' : 'them'} cannot be seen (${some(both)}). Clear the mark (git update-index --no-skip-worktree / --no-assume-unchanged) first.`
  }
  return null
}

/** What would change, or why nothing may. Fetches (unless `fetch: false`); changes nothing else. */
export async function planUpdate(dir: string, o: { ref?: string; fetch?: boolean; exec?: Exec; force?: boolean; includeSubmodules?: boolean; officialCommit?: string } = {}): Promise<PlanResult> {
  const exec = o.exec ?? defaultExec
  const { read: git, write } = gitIn(dir, exec)
  const blocked = (reason: string, more: { branch?: string | null; sha?: string } = {}): PlanResult => ({ kind: 'blocked', reason, ...more })

  if ((await git('rev-parse', '--show-toplevel')).code !== 0) return blocked('This copy has no git history, so it cannot be updated from here. Update it the way it was installed.')
  const sup = await git('rev-parse', '--show-superproject-working-tree')
  if (sup.code === 0 && sup.stdout && !o.includeSubmodules) return { kind: 'vendored', superproject: sup.stdout }

  const head = await git('rev-parse', 'HEAD')
  if (head.code !== 0) return blocked('This checkout has no commit checked out')
  const oldSha = head.stdout
  const sym = await git('symbolic-ref', '--quiet', '--short', 'HEAD')
  const branch = sym.code === 0 && sym.stdout ? sym.stdout : null
  const at = { branch, sha: oldSha }

  // Staged or not, against HEAD. Untracked files are looked at once the new commit is known.
  if (o.officialCommit && !await trackedFilesMatch(dir, exec)) return blocked('The tracked files do not match HEAD', at)
  const dirty = await whyNotClean(dir, oldSha, undefined, exec)
  if (dirty) return blocked(dirty, at)

  // The remote: the branch's own, else origin.
  const remoteOf = branch ? await git('config', '--get', `branch.${branch}.remote`) : null
  const remote = remoteOf?.code === 0 && remoteOf.stdout && remoteOf.stdout !== '.' ? remoteOf.stdout : 'origin'
  const remotes = await git('remote')
  if (!o.officialCommit && !remotes.stdout.split('\n').includes(remote)) return blocked(`This checkout has no git remote '${remote}' to update from`, at)

  if (!o.officialCommit && o.fetch !== false) {
    const f = await write('fetch', '--quiet', '--tags', remote)
    if (f.code !== 0) return blocked(`git fetch ${remote} failed: ${firstLine(f)}`, at)
  }

  // Commits nobody else has would be lost to a reset, and make a fast-forward impossible.
  const unpushed = async (rev: string): Promise<number | string> => {
    const r = await git('rev-list', '--count', rev, '--not', `--remotes=${remote}`)
    const n = Number(r.stdout)
    return r.code === 0 && r.stdout !== '' && Number.isInteger(n) ? n : `git rev-list failed, so it cannot be told whether ${rev} has commits ${remote} does not: ${firstLine(r)}`
  }
  // The managed path below requires a fast-forward to the verified release.
  if (!o.officialCommit && branch) {
    const n = await unpushed('HEAD')
    if (typeof n === 'string') return blocked(n, at)
    if (n > 0) return blocked(`${plural(n, 'commit')} on ${branch} ${n === 1 ? 'is' : 'are'} not on ${remote}. Push ${n === 1 ? 'it' : 'them'}, or move ${n === 1 ? 'it' : 'them'} to another branch, first.`, at)
  } else if (!o.officialCommit) {
    const on = await git('for-each-ref', '--count=1', '--contains', 'HEAD', 'refs/remotes/', 'refs/tags/')
    if (on.code !== 0) return blocked(`git for-each-ref failed: ${firstLine(on)}`, at)
    if (!on.stdout) return blocked(`HEAD is detached at ${short(oldSha)}, which is not on ${remote}. Put it on a branch first (git switch -c <name>).`, at)
  }

  // The branch's upstream, if it has one: the only place a branch is moved to.
  let upstream: string | null = null
  if (branch) {
    const up = await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', `${branch}@{upstream}`)
    if (up.code === 0 && up.stdout) upstream = up.stdout
    else if ((await git('rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${branch}`)).code === 0) upstream = `${remote}/${branch}`
  }

  // What to move to.
  let target: string
  let explicit = false
  if (o.officialCommit) {
    target = o.officialCommit
    explicit = true
  } else if (o.ref === 'latest' || o.ref === '--latest') {
    const tags = releaseTags((await git('tag', '--list')).stdout.split('\n'))
    if (!tags[0]) return blocked('there are no release tags (vYYYY.M.N) to update to', at)
    target = tags[0]
    explicit = true
  } else if (o.ref) {
    if (o.ref.startsWith('-')) return blocked(`'${o.ref}' is not a ref`, at)
    target = (await git('rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${o.ref}`)).code === 0 ? `${remote}/${o.ref}` : o.ref
    explicit = true
  } else if (branch) {
    if (!upstream) return blocked(`branch ${branch} has no counterpart on ${remote}. Switch to the branch you want to follow first.`, at)
    target = upstream
  } else {
    const def = await git('symbolic-ref', '--quiet', '--short', `refs/remotes/${remote}/HEAD`)
    target = def.code === 0 && def.stdout ? def.stdout : `${remote}/main`
  }
  const resolve = async (rev: string) => {
    const r = await git('rev-parse', '--verify', '--quiet', `${rev}^{commit}`)
    return r.code === 0 && r.stdout ? r.stdout : null
  }
  const newSha = await resolve(target)
  if (!newSha) return blocked(`'${target}' is not a commit here`, at)
  const isAncestor = async (a: string, b: string) => (await git('merge-base', '--is-ancestor', a, b)).code === 0
  const back = `${target} (${short(newSha)}) is not ahead of what is checked out (${short(oldSha)}), so this would go back`
  const forward = newSha === oldSha || (await isAncestor(oldSha, newSha))

  let move: Move
  let upToDate = newSha === oldSha
  if (explicit) {
    if (!forward && !o.force) return blocked(`${back}. Pass --force to go back to it.`, at)
    // A branch only ever moves to its own upstream; any other ref is checked out detached.
    move = branch && forward && upstream && newSha === (await resolve(upstream)) ? { kind: 'ff', branch } : { kind: 'detach' }
  } else if (branch) {
    if (!upToDate && (await isAncestor(newSha, oldSha))) upToDate = true // ahead, and every commit of it is on the remote
    if (!upToDate && !forward) return blocked(`${branch} and ${target} have diverged, so this is not a fast-forward. Nothing was changed.`, at)
    move = { kind: 'ff', branch }
  } else {
    // A detached HEAD (an older `update` left one): back onto the branch it came from.
    if (!forward && !o.force) return blocked(`HEAD is detached, and ${back}. Pass --force to move onto it all the same.`, at)
    const name = target.slice(remote.length + 1)
    const had = await git('rev-parse', '--verify', '--quiet', `refs/heads/${name}`)
    if (had.code === 0) {
      const n = await unpushed(`refs/heads/${name}`)
      if (typeof n === 'string') return blocked(n, at)
      if (n > 0) return blocked(`HEAD is detached, and the branch ${name} has ${plural(n, 'commit')} that ${remote} does not. Push or move ${n === 1 ? 'it' : 'them'} first.`, at)
    }
    move = { kind: 'switch', branch: name, upstream: target, had: had.code === 0 ? had.stdout : null }
    // Same code: nothing to restart for. HEAD gets onto the branch with the next real update.
  }

  if (!upToDate) {
    const inTheWay = await whyNotClean(dir, oldSha, newSha, exec)
    if (inTheWay) return blocked(inTheWay, at)
  }
  const count = async (range: string) => Number((await git('rev-list', '--count', range)).stdout || '0')
  const ahead = upToDate ? 0 : await count(`${oldSha}..${newSha}`)
  const behind = upToDate ? 0 : await count(`${newSha}..${oldSha}`)
  const log = upToDate || ahead === 0 ? '' : (await git('log', '--format=%h%x09%s', '-n', String(LOG_MAX), `${oldSha}..${newSha}`)).stdout
  const commits = log ? log.split('\n').map(l => { const [sha = '', ...rest] = l.split('\t'); return { sha, subject: rest.join('\t') } }) : []
  // Anything but "no difference" counts as changed: a git error must not skip the install.
  const depsChanged = !upToDate && (await git('diff', '--quiet', oldSha, newSha, '--', ...DEPS_FILES)).code !== 0
  return { kind: 'plan', plan: { dir, branch, target, oldSha, newSha, commits, ahead, behind, upToDate, depsChanged, move } }
}

/** The lines `update` prints about a plan. */
export function describePlan(p: UpdatePlan): string[] {
  const where = p.branch ?? (p.move.kind === 'switch' ? `detached → ${p.move.branch}` : 'detached HEAD')
  if (p.upToDate) return [`Already up to date: ${where} at ${short(p.oldSha)} (${p.target}).`]
  const n = p.ahead
  const lines = [`harness ${where}: ${short(p.oldSha)} → ${short(p.newSha)} (${p.target}), ${plural(n, 'new commit')}${p.behind ? `, ${p.behind} left behind` : ''}`]
  for (const c of p.commits) lines.push(`  ${c.sha} ${c.subject}`)
  if (n > p.commits.length) lines.push(`  … and ${n - p.commits.length} more`)
  if (p.move.kind === 'detach') lines.push(`${p.target} is not ${p.branch ? `${p.branch}'s upstream` : 'a branch'}: it is checked out detached. \`seeyourai update\` brings it back onto the branch.`)
  if (p.depsChanged) lines.push('Dependencies changed: bun install --frozen-lockfile will run.')
  return lines
}
