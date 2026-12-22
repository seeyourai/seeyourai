// Git operations. Every function takes an explicit `dir` and never relies on the cwd.

import { existsSync } from 'node:fs'
import { lstat, readdir, realpath, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { execCapture } from './proc.ts'
import { releaseTags } from './release-version.ts'

async function git(dir: string, args: string[], timeoutMs?: number): Promise<{ code: number; stdout: string; stderr: string }> {
  // core.fsmonitor=false: a hook command in a brain's config (written by an agent) never runs as us.
  // A time limit ends git with SIGTERM, on which it removes its own lock files (a SIGKILL would leave them).
  return execCapture(['git', '-C', dir, '-c', 'core.fsmonitor=false', ...args], timeoutMs ? { timeoutMs, killSignal: 'SIGTERM' } : {})
}

export async function isInsideWorkTree(dir: string): Promise<boolean> {
  const r = await git(dir, ['rev-parse', '--is-inside-work-tree'])
  return r.code === 0
}

/** Which of `paths` (relative to `dir`) git ignores. Empty when `dir` is not a work tree. `failed` is told when git could not say. */
export async function ignoredPaths(dir: string, paths: readonly string[], o: { timeoutMs?: number; failed?: () => void } = {}): Promise<Set<string>> {
  const out = new Set<string>()
  for (let i = 0; i < paths.length; i += 200) {
    const r = await git(dir, ['check-ignore', '--', ...paths.slice(i, i + 200)], o.timeoutMs)
    if (r.code !== 0 && r.code !== 1) { o.failed?.(); return out }
    for (const line of r.stdout.split('\n')) if (line.trim()) out.add(line.trim())
  }
  return out
}

/**
 * The filter git runs on each of `paths` (relative to `dir`) when it saves them (`filter=` in .gitattributes, such as git-crypt's).
 * A path with none is not in it. Empty when git cannot say (`failed` is told).
 */
export async function pathFilters(dir: string, paths: readonly string[], o: { timeoutMs?: number; failed?: () => void } = {}): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const r = await git(dir, ['check-attr', '-z', 'filter', '--', ...paths], o.timeoutMs)
  if (r.code !== 0) { o.failed?.(); return out }
  const parts = r.stdout.split('\0')
  for (let i = 0; i + 2 < parts.length; i += 3) if (!['unspecified', 'unset', 'set', 'none'].includes(parts[i + 2]!)) out.set(parts[i]!, parts[i + 2]!)
  return out
}

/**
 * Is there a `.git` that holds anything in `dir` or a folder above it? Asked of the disk, not of git: a repo git cannot open (no
 * git here, a broken or untrusted one) still counts, so a rule that must fail closed can tell it from a folder in no repo at all.
 */
export async function hasGitAbove(dir: string): Promise<boolean> {
  let at = await realpath(dir).catch(() => dir)
  for (;;) {
    const st = await lstat(join(at, '.git')).catch(() => null)
    // An empty .git folder is not a repo: git walks past it too.
    if (st && !(st.isDirectory() && (await readdir(join(at, '.git')).catch(() => ['?'])).length === 0)) return true
    if (dirname(at) === at) return false
    at = dirname(at)
  }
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

// Commit only what is staged inside `scope` (pathspecs): anything else staged in a shared repo
// (a sibling agent's files) stays staged. The exact staged paths are fed to `git commit --only` on
// stdin, because `--only` fails on a pathspec that matches nothing git knows (a shared folder with
// no tracked files) and a long list would overflow argv. Nothing staged in scope = false.
export async function commitScoped(dir: string, message: string, scope: string[]): Promise<boolean> {
  const staged = await git(dir, ['diff', '--cached', '--name-only', '--no-renames', '-z', '--', ...scope])
  if (staged.code !== 0) return false
  const files = staged.stdout.split('\0').filter(Boolean)
  if (!files.length) return false
  // Never in the middle of a merge, a cherry-pick or a rebase: the commit would finish it (or lose a parent) under our message.
  const gitDir = (await git(dir, ['rev-parse', '--absolute-git-dir'])).stdout
  if (!gitDir || ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'].some(f => existsSync(join(gitDir, f)))) return false
  const base = ['git', '-C', dir, '-c', 'core.fsmonitor=false', 'commit', '-m', message, '--quiet']
  // Nothing staged outside the scope: commit the index as it is. `--only` would read each path from the working tree,
  // and a file staged as deleted that is still on disk (a generated file just untracked and ignored) would be committed again.
  const all = await git(dir, ['diff', '--cached', '--name-only', '--no-renames', '-z'])
  if (all.code === 0 && all.stdout.split('\0').filter(Boolean).length === files.length) return (await execCapture(base)).code === 0
  // Something else is staged (a sibling's files). `--only` again reads the working tree, so a staged deletion whose file is
  // still on disk would come back: commit those through a scratch index (HEAD plus just the staged entries in scope).
  const root = await topLevel(dir)
  const deleted = root ? await git(dir, ['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=D', '-z', '--', ...scope]) : null
  if (root && deleted?.code === 0 && deleted.stdout.split('\0').filter(Boolean).some(f => existsSync(join(root, f)))) return commitViaScratchIndex(dir, gitDir, message, files)
  const input = files.map(f => `:(top,literal)${f}\0`).join('')
  const r = await execCapture([...base, '--only', '--pathspec-from-file=-', '--pathspec-file-nul'], { stdin: input })
  return r.code === 0
}

/** Commit `files` as staged (additions, changes and deletions) on top of HEAD without touching the real index or the working tree. */
async function commitViaScratchIndex(dir: string, gitDir: string, message: string, files: string[]): Promise<boolean> {
  const head = await git(dir, ['rev-parse', '--verify', 'HEAD'])
  if (head.code !== 0) return false
  const scratch = join(gitDir, `index.seeyourai-${process.pid}`)
  const env = { ...(process.env as Record<string, string | undefined>), GIT_INDEX_FILE: scratch }
  const run = (args: string[], stdin?: string) => execCapture(['git', '-C', dir, '-c', 'core.fsmonitor=false', ...args], { env, ...(stdin === undefined ? {} : { stdin }) })
  try {
    if ((await run(['read-tree', 'HEAD'])).code !== 0) return false
    const entries = await git(dir, ['ls-files', '-s', '-z', '--full-name', '--', ...files.map(f => `:(top,literal)${f}`)])
    if (entries.code !== 0) return false
    const kept = new Set<string>()
    let info = ''
    for (const e of entries.stdout.split('\0').filter(Boolean)) {
      const tab = e.indexOf('\t')
      info += `${e.slice(0, tab)}\t${e.slice(tab + 1)}\0`
      kept.add(e.slice(tab + 1))
    }
    for (const f of files) if (!kept.has(f)) info += `0 ${'0'.repeat(head.stdout.length)}\t${f}\0`
    if ((await run(['update-index', '-z', '--index-info'], info)).code !== 0) return false
    const tree = await run(['write-tree'])
    if (tree.code !== 0) return false
    const commit = await git(dir, ['commit-tree', tree.stdout, '-p', head.stdout, '-m', message])
    if (commit.code !== 0) return false
    return (await git(dir, ['update-ref', '-m', `commit: ${message}`, 'HEAD', commit.stdout, head.stdout])).code === 0
  } finally { await rm(scratch, { force: true }).catch(() => {}) }
}

/** `timeoutMs`: given up after that long (a failure). Absent = no limit. */
export async function fetchQuiet(dir: string, remote = 'origin', ref?: string, timeoutMs?: number): Promise<boolean> {
  const args = ['fetch', '--quiet', remote]
  if (ref) args.push(ref)
  const r = await git(dir, args, timeoutMs)
  return r.code === 0
}

export async function rebaseAutostash(dir: string, ref: string): Promise<boolean> {
  const r = await git(dir, ['rebase', '--quiet', '--autostash', ref])
  return r.code === 0
}

export async function rebaseAbort(dir: string): Promise<void> {
  await git(dir, ['rebase', '--abort'])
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

/** `timeoutMs`: given up after that long (a failure). Absent = no limit. */
export async function pushQuiet(dir: string, remote?: string, branch?: string, timeoutMs?: number): Promise<boolean> {
  const args = ['push', '--quiet']
  if (remote) args.push(remote)
  if (branch) args.push(branch)
  const r = await git(dir, args, timeoutMs)
  return r.code === 0
}

/**
 * How many commits on HEAD the REAL remote branch does not have. Asked of the remote itself (`ls-remote` on the
 * exact ref), never of `origin/<branch>`: a repo can also hold a differently-cased branch (MAIN), which a
 * case-insensitive filesystem confuses with the tracking ref. null = could not be asked (offline, timed out,
 * no remote). A branch the remote lacks counts every commit. Never hangs: each call is cut off after `timeoutMs`.
 */
export async function unpushedCommits(dir: string, remote = 'origin', timeoutMs = 10_000): Promise<number | null> {
  const branch = await currentBranch(dir)
  if (!branch || branch === 'HEAD') return null
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes -o ConnectTimeout=5' }
  const run = (args: string[]) => execCapture(['git', '-C', dir, '-c', 'core.fsmonitor=false', ...args], { env, timeoutMs })
  const ls = await run(['ls-remote', remote, `refs/heads/${branch}`])
  if (ls.code !== 0) return null
  const remoteSha = ls.stdout.split('\n').map(l => l.split(/\s+/)).find(f => f[1] === `refs/heads/${branch}`)?.[0]
  const count = async (range: string): Promise<number | null> => {
    const r = await run(['rev-list', '--count', range])
    const n = Number(r.stdout)
    return r.code === 0 && Number.isFinite(n) ? n : null
  }
  if (!remoteSha) return count('HEAD')
  if ((await run(['cat-file', '-e', `${remoteSha}^{commit}`])).code !== 0) {
    if ((await run(['fetch', '--quiet', remote, `refs/heads/${branch}`])).code !== 0) return null
  }
  return count(`${remoteSha}..HEAD`)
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

/**
 * Is this agent's folder outside git's care: the brain (the work tree its parent folder is in) tracks nothing in it and it
 * shows as untracked or ignored, so nothing in it is saved. Asked of the brain root's repo, so a folder that holds its own
 * `.git` (which shows as one untracked entry there) counts too. With no brain around it, the folder's own repo is asked.
 */
export async function folderNotSaved(typed: string): Promise<boolean> {
  // The real folder, not the typed path: a link to it (tracked or not in some other repo) says nothing about what is inside.
  const dir = await realpath(typed).catch(() => typed)
  const parent = dirname(dir)
  const inBrain = (await git(parent, ['rev-parse', '--is-inside-work-tree'])).code === 0
  const at = inBrain ? parent : dir
  const spec = inBrain ? basename(dir) : '.'
  const tracked = await git(at, ['ls-files', '-z', '--', spec])
  if (tracked.code !== 0 || tracked.stdout.length > 0) return false
  if ((await git(at, ['check-ignore', '-q', spec])).code === 0) return true
  return (await untrackedFiles(at, [spec])).length > 0
}

/** Edits to files git already tracks (unstaged or staged), under the pathspecs. */
export async function hasTrackedChanges(dir: string, paths: string[] = ['.']): Promise<boolean> {
  const [unstaged, staged] = await Promise.all([git(dir, ['diff', '--quiet', '--', ...paths]), git(dir, ['diff', '--cached', '--quiet', '--', ...paths])])
  return unstaged.code !== 0 || staged.code !== 0
}

/** Tracked files missing from the working tree (deleted or moved away), with their blob ids: two calls, however many. Under the folder `dir` is in, and under `also` (pathspecs) too. */
export async function deletedTracked(dir: string, also: string[] = []): Promise<{ path: string; blob: string }[]> {
  // `ls-files --deleted` does not see a file behind a link that now stands where its folder was (a moved agent folder), `diff` does.
  const gone = await git(dir, also.length ? ['diff', '--name-only', '--no-renames', '--diff-filter=D', '-z', '--', '.', ...also] : ['ls-files', '--deleted', '--full-name', '-z'])
  if (gone.code !== 0) return []
  const paths = new Set(gone.stdout.split('\0').filter(Boolean))
  if (!paths.size) return []
  const staged = await git(dir, ['ls-files', '-s', '--full-name', '-z', ...(also.length ? ['--', '.', ...also] : [])])
  if (staged.code !== 0) return []
  const out: { path: string; blob: string }[] = []
  for (const rec of staged.stdout.split('\0').filter(Boolean)) {
    const m = /^\d+ ([0-9a-f]+) \d+\t(.*)$/s.exec(rec)
    if (m && paths.delete(m[2]!)) out.push({ blob: m[1]!, path: m[2]! })
  }
  return out
}

/** Blob ids of tracked files that are missing from the working tree (deleted or moved away). */
export async function deletedTrackedBlobs(dir: string): Promise<Set<string>> {
  return new Set((await deletedTracked(dir)).map(d => d.blob))
}

/** Sizes in bytes of blobs, one call. */
export async function blobSizes(dir: string, ids: string[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  if (!ids.length) return sizes
  const r = await execCapture(['git', '-C', dir, '-c', 'core.fsmonitor=false', 'cat-file', '--batch-check=%(objectname) %(objectsize)'], { stdin: ids.join('\n') + '\n' })
  if (r.code !== 0) return sizes
  for (const line of r.stdout.split('\n')) {
    const [id, size] = line.split(' ')
    if (id && size && /^\d+$/.test(size)) sizes.set(id, Number(size))
  }
  return sizes
}

/** Blob ids for many files in one call (same order; '' for any that git could not read). */
export async function hashObjects(dir: string, absPaths: string[]): Promise<string[]> {
  if (!absPaths.length) return []
  const r = await execCapture(['git', '-C', dir, '-c', 'core.fsmonitor=false', 'hash-object', '--stdin-paths'], { stdin: absPaths.join('\n') + '\n' })
  const ids = r.stdout.split('\n').filter(Boolean)
  return r.code === 0 && ids.length === absPaths.length ? ids : absPaths.map(() => '')
}

/** The blob id git would give this file's content. */
export async function hashObject(dir: string, absPath: string): Promise<string> {
  const r = await git(dir, ['hash-object', '--', absPath])
  return r.code === 0 ? r.stdout : ''
}

type Runner = typeof execCapture
const BATCH_BYTES = 100 * 1024
const lit = (p: string) => `:(top,literal)${p}`

function batches(items: string[]): string[][] {
  const out: string[][] = []
  let cur: string[] = []
  let size = 0
  for (const it of items) {
    if (cur.length && size + it.length + 1 > BATCH_BYTES) { out.push(cur); cur = []; size = 0 }
    cur.push(it)
    size += it.length + 1
  }
  if (cur.length) out.push(cur)
  return out
}

/**
 * `git add -A` over the pathspecs, leaving out `exclude` (paths from the repo root, taken literally).
 * Pathspecs go in on stdin (git 2.25+). An older git rejects that flag: then the exclusions go as
 * arguments, or, when they would not fit, the files to stage are listed and added in batches.
 * Either way a held file is never staged. Returns false if git refused.
 */
export async function addAllExcluding(dir: string, paths: string[], exclude: string[], run: Runner = execCapture): Promise<boolean> {
  const specs = [...paths, ...exclude.map(p => `:(exclude,top,literal)${p}`)]
  const base = ['git', '-C', dir, '-c', 'core.fsmonitor=false']
  const r = await run([...base, 'add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], { stdin: specs.join('\0') + '\0' })
  if (r.code === 0) return true
  if (!/pathspec-from-file|pathspec-file-nul/i.test(r.stderr)) return false
  if (specs.join('').length + specs.length < BATCH_BYTES) {
    return (await run([...base, 'add', '-A', '--', ...specs])).code === 0
  }
  const held = new Set(exclude)
  const listed = await run([...base, 'ls-files', '--others', '--modified', '--deleted', '--exclude-standard', '--full-name', '-z', '--', ...paths])
  if (listed.code !== 0) return false
  const files = [...new Set(listed.stdout.split('\0').filter(Boolean))].filter(f => !held.has(f))
  for (const batch of batches(files.map(lit))) {
    if ((await run([...base, 'add', '-A', '--', ...batch])).code !== 0) return false
  }
  return true
}

/**
 * Which of `places` (absolute paths under `dir`'s repo) the repo's history ever had, as a file or as anything under a folder.
 * A path outside the repo counts as one it had: this history cannot say it was never there.
 * Null when nothing can be told: no repo, a shallow history, git failing or timing out. Paths are taken literally (no patterns), after `--`.
 */
export async function everInHistory(dir: string, places: readonly string[], timeoutMs = 5_000): Promise<Set<string> | null> {
  const info = await git(dir, ['rev-parse', '--show-toplevel', '--is-shallow-repository'], timeoutMs)
  if (info.code !== 0) return null
  const [top, shallow] = info.stdout.split('\n')
  if (!top || shallow !== 'false') return null
  let realTop: string, realDir: string
  try { realTop = await realpath(top); realDir = await realpath(dir) } catch { return null }
  const had = new Set<string>()
  const rels = new Map<string, string>()   // place -> path relative to the repo's top
  for (const p of places) {
    const abs = join(realDir, relative(dir, p))
    const rel = relative(realTop, abs)
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) { had.add(p); continue }
    rels.set(p, rel.split(sep).join('/'))
  }
  if (!rels.size) return had
  const r = await execCapture(['git', '-C', realTop, '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', 'log', '--format=', '--name-only', '--no-renames', '-z', '--', ...rels.values()], { timeoutMs, killSignal: 'SIGTERM' })
  if (r.code !== 0) return null
  const seen = r.stdout.split('\0').filter(Boolean)
  for (const [p, rel] of rels) if (seen.some(f => f === rel || f.startsWith(rel + '/'))) had.add(p)
  return had
}
