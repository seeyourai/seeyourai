// Git operations. Every function takes an explicit `dir` and never relies on the cwd.

import { copyFile, lstat, mkdir, mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { execCapture, type ExecResult } from './proc.ts'
import { releaseTags } from './release-version.ts'

// core.fsmonitor=false: a hook command in a brain's config (written by an agent) never runs as us.
// diff.relative=false: paths from the repo root, whatever its config says (an older git has no --no-relative).
const gitArgs = (dir: string) => ['git', '-C', dir, '-c', 'core.fsmonitor=false', '-c', 'diff.relative=false']
const gitWith = (dir: string, args: string[], opts: Parameters<typeof execCapture>[1]) => execCapture([...gitArgs(dir), ...args], opts)

async function git(dir: string, args: string[], timeoutMs?: number): Promise<{ code: number; stdout: string; stderr: string }> {
  // A time limit ends git with SIGTERM, on which it removes its own lock files (a SIGKILL would leave them).
  return gitWith(dir, args, timeoutMs ? { timeoutMs, killSignal: 'SIGTERM' } : {})
}

/** Environment for git on top of this process's: another index, another object store. */
export type GitEnv = Record<string, string>
const withEnv = (env?: GitEnv) => (env ? { env: { ...process.env, ...env } } : {})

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
// see addAllExcluding below.
export async function hasLocalChanges(dir: string, extraPaths: string[] = []): Promise<boolean> {
  const paths = ['.', ...extraPaths]
  const [unstaged, staged, untracked] = await Promise.all([
    git(dir, ['diff', '--quiet', '--', ...paths]),
    git(dir, ['diff', '--cached', '--quiet', '--', ...paths]),
    git(dir, ['ls-files', '--others', '--exclude-standard', '--', ...paths]),
  ])
  return unstaged.code !== 0 || staged.code !== 0 || untracked.stdout.length > 0
}

// Returns true if a commit was created (matches `git commit ... || log "commit skipped"`).
export async function commit(dir: string, message: string): Promise<boolean> {
  const r = await git(dir, ['commit', '-m', message, '--quiet'])
  return r.code === 0
}

/** One path that differs between HEAD and the index. A side that has no such file is mode '000000' with an all-zero blob. */
export interface StagedChange { path: string; status: string; oldMode: string; oldBlob: string; mode: string; blob: string }

// Every kind of change, renames as a deletion and an addition, whatever the repo's own diff settings say.
const RAW_DIFF = ['--raw', '-z', '--no-abbrev', '--no-renames', '--ignore-submodules=none']

function parseRawDiff(out: string): StagedChange[] {
  const parts = out.split('\0')
  const changes: StagedChange[] = []
  // ":<old mode> <new mode> <old blob> <new blob> <status>", then the path.
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode = '', mode = '', oldBlob = '', blob = '', status = ''] = parts[i]!.slice(1).split(' ')
    changes.push({ path: parts[i + 1]!, status: status[0] ?? '', oldMode, oldBlob, mode, blob })
  }
  return changes
}

/** What the index holds that HEAD does not, under the pathspecs (none = the whole repo). Throws when git cannot say. */
export async function stagedChanges(dir: string, scope: string[] = [], env?: GitEnv): Promise<StagedChange[]> {
  const r = await gitWith(dir, ['diff', '--cached', ...RAW_DIFF, '--', ...scope], withEnv(env))
  if (r.code !== 0) throw new Error(`git could not list what is staged: ${r.stderr}`)
  return parseRawDiff(r.stdout)
}

/** Point index entries at the `old` (HEAD) or the `new` side of changes. The working tree is not touched. */
async function setIndex(dir: string, changes: StagedChange[], side: 'old' | 'new', env?: GitEnv): Promise<boolean> {
  if (!changes.length) return true
  const entries = changes.map(c => (side === 'old' ? { mode: c.oldMode, blob: c.oldBlob, path: c.path } : c))
  const gone = (e: { mode: string }) => e.mode === '000000'
  // Removals first: a file may stand where a folder was.
  const lines = [...entries.filter(gone), ...entries.filter(e => !gone(e))].map(e => `${e.mode} ${e.blob}\t${e.path}\0`)
  return (await gitWith(dir, ['update-index', '-z', '--index-info'], { stdin: lines.join(''), ...withEnv(env) })).code === 0
}

/** Of the changes a commit on top of `base` would hold, the paths to leave out of it. `base` '' = the first commit. */
export type CommitGate = (changes: StagedChange[], base: string) => Promise<Set<string>>

/** Since when (ms) a merge, a cherry-pick, a revert or a rebase waits to be finished; null = none does. */
async function midway(gitDir: string): Promise<number | null> {
  const found = await Promise.all(['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'].map(f => stat(join(gitDir, f)).then(s => Math.floor(s.mtimeMs)).catch(() => null)))
  return found.find(ms => ms !== null) ?? null
}

export async function midwaySince(dir: string): Promise<number | null> {
  const r = await git(dir, ['rev-parse', '--absolute-git-dir'])
  return r.code === 0 ? midway(r.stdout) : null
}

/** A commit of ours the gate objects to is in the branch and could not be taken back. It must not be pushed. */
export class CommitNotUndone extends Error {
  /** `ids`: that commit and the contents objected to. `paths`: the files, when they are known. */
  constructor(readonly ids: string[], readonly paths: string[]) { super('a commit that must not be pushed could not be taken back') }
}

/**
 * Commit what is staged inside `scope` (pathspecs): anything else staged in a shared repo (a sibling agent's
 * files) stays staged. False = no commit. It reads the index only, never the working tree.
 *
 * `gate` is shown every change the commit would hold; what it names is taken out of the index first (the file
 * on disk stays). The finished commit is then compared with what the gate was shown: when something else got in
 * (staged by an agent at that moment, or by a git hook) the gate judges that too, and a commit it objects to
 * is taken back, but only while it is still the last one (else CommitNotUndone). A gate that throws stops the commit.
 */
export async function commitScoped(dir: string, message: string, scope: string[], gate: CommitGate = async () => new Set()): Promise<boolean> {
  const at = await git(dir, ['rev-parse', '--absolute-git-dir', 'HEAD'])
  const [gitDir = '', sha = ''] = at.stdout.split('\n')
  const head = at.code === 0 ? sha : '' // '' = no commit yet
  // Never in the middle of a merge: the commit would finish it (or lose a parent) under our message.
  if (!gitDir || (await midway(gitDir)) !== null) return false
  const [mine, all] = await Promise.all([stagedChanges(dir, scope), stagedChanges(dir)])
  if (mine.some(c => c.status === 'U')) throw new Error('files are still in conflict from a merge')
  if (!mine.length) return false
  const out = await gate(mine, head)
  if (!(await setIndex(dir, mine.filter(c => out.has(c.path)), 'old'))) return false
  const keep = mine.filter(c => !out.has(c.path))
  if (!keep.length) return false

  // Something else is staged: commit from a copy of the index with only ours in it. (`--only` would read the working tree.)
  const scratch = join(gitDir, `index.seeyourai-${process.pid}`)
  const env = all.length > mine.length ? { GIT_INDEX_FILE: scratch } : undefined
  let ours: string | undefined
  try {
    if (env) {
      await copyFile(join(gitDir, 'index'), scratch)
      const reset = await gitWith(dir, head ? ['read-tree', '--reset', 'HEAD'] : ['read-tree', '--empty'], withEnv(env))
      if (reset.code !== 0 || !(await setIndex(dir, keep, 'new', env))) return false
    }
    const done = await gitWith(dir, ['-c', 'core.abbrev=40', 'commit', '-m', message], withEnv(env))
    if (done.code !== 0) return false
    // "[main <id>] <message>". HEAD may be someone else's commit by now.
    ours = /^\[.*? ([0-9a-f]{40,})\]/m.exec(done.stdout)?.[1]
  } finally { if (env) await rm(scratch, { force: true }).catch(() => {}) }

  if (!ours) throw new Error('git did not say which commit it made')
  const id = ours

  // Its parent, then its changes.
  const made = await git(dir, ['diff-tree', '--root', '-r', '--format=%P', ...RAW_DIFF, id])
  const from = made.stdout.indexOf(':')
  if (made.code !== 0 || from < 0) throw new CommitNotUndone([id], [])
  const parent = made.stdout.slice(0, from).replaceAll('\0', '').trim()
  // Git moves HEAD back only if it is exactly ours.
  const undo = async () => (await git(dir, parent ? ['update-ref', 'HEAD', parent, id] : ['update-ref', '-d', 'HEAD', id])).code === 0
  // The copy was made before someone else's commit, so ours would undo theirs.
  if (env && parent !== head && (await undo())) return false

  const key = (c: StagedChange) => `${c.mode} ${c.blob} ${c.path}`
  const judged = new Set(keep.map(key))
  const extra = parseRawDiff(made.stdout.slice(from)).filter(c => !judged.has(key(c)))
  if (!extra.length) return true
  const files = (cs: StagedChange[]) => cs.filter(c => c.mode !== '000000')
  const stuck = (cs: StagedChange[]) => new CommitNotUndone([id, ...files(cs).map(c => c.blob)], files(cs).map(c => c.path))
  const names = await gate(extra, parent).catch(async err => { throw (await undo()) ? err : stuck(extra) })
  const bad = extra.filter(c => names.has(c.path))
  if (!bad.length) return true
  if (!(await undo())) {
    if (files(bad).length) throw stuck(bad)
    return true
  }
  await setIndex(dir, bad, 'old')
  return false
}

/** `timeoutMs`: given up after that long (a failure). Absent = no limit. */
export async function fetchQuiet(dir: string, remote = 'origin', ref?: string, timeoutMs?: number): Promise<boolean> {
  const args = ['fetch', '--quiet', remote]
  if (ref) args.push(ref)
  const r = await git(dir, args, timeoutMs)
  return r.code === 0
}

/** Is every commit of `ref` in HEAD already? */
export async function headHas(dir: string, ref: string): Promise<boolean> {
  return (await git(dir, ['merge-base', '--is-ancestor', ref, 'HEAD'])).code === 0
}

/** Is one of these objects (commits, file contents) in what HEAD has and the remote does not? null = git could not say. */
export async function unpushedHas(dir: string, ids: string[], remote = 'origin'): Promise<boolean | null> {
  const r = await git(dir, ['rev-list', '--objects', 'HEAD', '--not', `--remotes=${remote}`])
  if (r.code !== 0) return null
  const there = new Set(r.stdout.split('\n').map(l => l.split(' ')[0]))
  return ids.some(id => there.has(id))
}

/** Untracked and ignored files that stand where one of `paths` (or a folder above it) goes. null = git could not say. */
async function untrackedInPlaceOf(dir: string, paths: string[]): Promise<string[] | null> {
  const top = await topLevel(dir)
  if (!top) return null
  const inTheWay = new Set<string>()
  for (const path of paths) {
    const parts = path.split('/')
    for (let i = 1; i <= parts.length; i++) {
      const at = parts.slice(0, i).join('/')
      const there = await lstat(join(top, at)).catch(() => null)
      if (!there) break
      if (i === parts.length || !there.isDirectory()) inTheWay.add(at)
      if (!there.isDirectory()) break
    }
  }
  const found: string[] = []
  for (const batch of batches([...inTheWay].map(lit))) {
    const r = await git(dir, ['ls-files', '--others', '--full-name', '-z', '--', ...batch])
    if (r.code !== 0) return null
    found.push(...r.stdout.split('\0').filter(Boolean))
  }
  return found
}

/** The paths a diff has on one side only. null = git could not say. */
async function diffPaths(dir: string, filter: 'A' | 'D' | 'AMT', ...sides: string[]): Promise<string[] | null> {
  const r = await git(dir, ['diff', ...RAW_DIFF, `--diff-filter=${filter}`, ...sides])
  return r.code === 0 ? parseRawDiff(r.stdout).map(c => c.path) : null
}

/**
 * Files `rebase --autostash` onto `ref` would delete from disk, or refuse over: untracked ones where a tracked file or
 * folder was, or where `ref` has one. Git puts the tracked path back first, and its stash holds no untracked file. One in
 * the place of a file that is only staged counts too: the stash then does not go back on, and every uncommitted edit
 * stays in it. null = git could not say.
 */
export async function lostByRebase(dir: string, ref: string): Promise<string[] | null> {
  const lists = await Promise.all([diffPaths(dir, 'D', 'HEAD'), diffPaths(dir, 'D'), diffPaths(dir, 'A', 'HEAD', ref)])
  return lists.includes(null) ? null : untrackedInPlaceOf(dir, lists.flatMap(l => l!))
}

export async function rebaseAutostash(dir: string, ref: string): Promise<boolean> {
  const r = await git(dir, ['rebase', '--quiet', '--autostash', ref])
  return r.code === 0
}

/** What tells this rebase from any other: where it goes and what it moves. */
export async function rebaseId(dir: string, ref: string): Promise<string> {
  return (await git(dir, ['rev-parse', ref, 'HEAD'])).stdout
}

/** Is the unfinished rebase the one of `id`, with nothing in it since that an abort would throw away? */
export async function canTakeBack(dir: string, id: string): Promise<boolean> {
  const at = (await git(dir, ['rev-parse', '--absolute-git-dir'])).stdout
  const read = async (f: string) => (await Bun.file(join(at, 'rebase-merge', f)).text().catch(() => '')).trim()
  const [onto, orig] = [await read('onto'), await read('orig-head')]
  if (!onto || !orig || `${onto}\n${orig}` !== id) return false
  if ((await git(dir, ['diff', '--quiet', 'HEAD'])).code !== 0) return false
  const own = await git(dir, ['cherry', orig, 'HEAD', onto])
  if (own.code !== 0 || /^\+/m.test(own.stdout)) return false
  const back = await diffPaths(dir, 'AMT', 'HEAD', orig)
  return !!back && (await untrackedInPlaceOf(dir, back))?.length === 0
}

export async function rebaseAbort(dir: string): Promise<void> {
  await git(dir, ['rebase', '--abort'])
}

/**
 * Merge `ref` into HEAD touching only the files it changes: whatever is not committed stays as it is, staged or not, and
 * when it is in the way nothing is done ('refused', also for a git before 2.38). Not `git merge`: one that cannot go on
 * ends in `reset --hard`.
 */
export async function mergeBeside(dir: string, ref: string, message: string): Promise<'ok' | 'conflict' | 'refused'> {
  const at = await git(dir, ['rev-parse', 'HEAD', ref])
  const [head = '', theirs = ''] = at.stdout.split('\n')
  if (at.code !== 0) return 'refused'
  let to = theirs
  if ((await git(dir, ['merge-base', '--is-ancestor', head, theirs])).code !== 0) {
    const merged = await git(dir, ['merge-tree', '--write-tree', head, theirs])
    if (merged.code === 1) return 'conflict'
    if (merged.code !== 0) return 'refused'
    const made = await git(dir, ['commit-tree', '-p', head, '-p', theirs, '-m', message, merged.stdout.split('\n')[0]!])
    if (made.code !== 0) return 'refused'
    to = made.stdout
  }
  // read-tree writes over an ignored file, and over a link where a changed file's folder was.
  const written = await diffPaths(dir, 'AMT', head, to)
  if (!written || (await untrackedInPlaceOf(dir, written))?.length !== 0) return 'refused'
  if ((await git(dir, ['read-tree', '-m', '-u', head, to])).code !== 0) return 'refused'
  if ((await git(dir, ['update-ref', '-m', message, 'HEAD', to, head])).code === 0) return 'ok'
  // Someone committed meanwhile. What was merged stays, staged: taking it back would be saved as undoing it.
  return 'refused'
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

/** The moves git sees among what is staged: a deletion paired with a new file, by how alike they are. */
export async function stagedRenames(dir: string, scope: string[], env?: GitEnv): Promise<{ from: string; to: string }[]> {
  const r = await gitWith(dir, ['diff', '--cached', '-M', '--diff-filter=R', '--name-status', '-z', '--', ...scope], withEnv(env))
  const parts = r.code === 0 ? r.stdout.split('\0') : []
  const moves: { from: string; to: string }[] = []
  for (let i = 0; i + 2 < parts.length; i += 3) moves.push({ from: parts[i + 1]!, to: parts[i + 2]! })
  return moves
}

/** Where a commit has each blob: its paths by blob id. */
export async function pathsByBlob(dir: string, commit: string): Promise<Map<string, string[]>> {
  const r = await git(dir, ['ls-tree', '-r', '-z', '--full-tree', commit])
  const at = new Map<string, string[]>()
  for (const rec of r.code === 0 ? r.stdout.split('\0').filter(Boolean) : []) {
    const tab = rec.indexOf('\t')
    const id = rec.slice(0, tab).split(' ')[2]!
    at.set(id, [...(at.get(id) ?? []), rec.slice(tab + 1)])
  }
  return at
}

/** The repository's git folder, the one every worktree shares. Null outside a repo. */
export async function gitCommonDir(dir: string): Promise<string | null> {
  const r = await git(dir, ['rev-parse', '--git-common-dir'])
  return r.code === 0 && r.stdout ? resolve(dir, r.stdout) : null
}

/** Tracked files missing from the working tree (deleted or moved away) in the whole repo, with their blob ids. */
export async function deletedTracked(dir: string): Promise<{ path: string; blob: string }[]> {
  // `ls-files --deleted` does not see a file behind a link that now stands where its folder was (a moved agent folder), `diff` does.
  const r = await git(dir, ['diff', ...RAW_DIFF, '--diff-filter=D'])
  return r.code === 0 ? parseRawDiff(r.stdout).map(c => ({ path: c.path, blob: c.oldBlob })) : []
}

/** Sizes in bytes of blobs, one call. */
export const blobSizes = (dir: string, ids: string[], env?: GitEnv): Promise<Map<string, number>> => sizesOf(gitIn(dir, env), ids)

/** How the readers of blobs run git: elsewhere it may be a git with a sandbox of its own (workers/job-unfinished.ts). */
export type BlobGit = (args: string[], o: { stdin: string; bytes?: boolean }) => Promise<ExecResult>
const gitIn = (dir: string, env?: GitEnv): BlobGit => (args, o) => gitWith(dir, args, { ...o, ...withEnv(env) })

async function sizesOf(git: BlobGit, ids: string[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  if (!ids.length) return sizes
  const r = await git(['--no-replace-objects', 'cat-file', '--batch-check=%(objectname) %(objectsize)'], { stdin: ids.join('\n') + '\n' })
  if (r.code !== 0) return sizes
  for (const line of r.stdout.split('\n')) {
    const [id, size] = line.split(' ')
    if (id && size && /^\d+$/.test(size)) sizes.set(id, Number(size))
  }
  return sizes
}

const READ_AT_ONCE = 64 * 1024 * 1024

/**
 * Show `each` the content of every blob, one character a byte, or null for one over `maxBytes`: two calls for any
 * ordinary number (a call for each 64 MB). Throws when one cannot be read.
 */
export const readBlobs = (dir: string, ids: string[], maxBytes: number, each: (id: string, text: string | null) => void, env?: GitEnv): Promise<void> => readBlobsWith(gitIn(dir, env), ids, maxBytes, each)

/** The same with another git, `atOnce` bytes a call (one blob over that has a call of its own). */
export async function readBlobsWith(git: BlobGit, ids: string[], maxBytes: number, each: (id: string, text: string | null) => void | Promise<void>, atOnce = READ_AT_ONCE): Promise<void> {
  const all = [...new Set(ids)]
  const sizes = await sizesOf(git, all)
  const groups: string[][] = [[]]
  let room = atOnce
  for (const id of all) {
    const size = sizes.get(id)
    if (size === undefined) throw new Error(`git could not read the object ${id}`)
    if (size > maxBytes) { await each(id, null); continue }
    if (size > room) { groups.push([]); room = atOnce }
    room -= size
    groups.at(-1)!.push(id)
  }
  for (const group of groups) {
    if (!group.length) continue
    const r = await git(['--no-replace-objects', 'cat-file', '--batch'], { stdin: group.join('\n') + '\n', bytes: true })
    // "<id> blob <size>\n<content>\n" each, in the order asked.
    let at = 0
    for (const id of group) {
      const start = r.stdout.indexOf('\n', at) + 1
      const size = sizes.get(id)!
      if (r.code !== 0 || r.stdout.slice(at, start) !== `${id} blob ${size}\n`) throw new Error(`git could not read the object ${id}`)
      await each(id, r.stdout.slice(start, start + size))
      at = start + size + 1
    }
  }
}

/** Blob ids for many files in one call (same order). '' for one that is not a regular file, which would fail them all, and for every one when git fails. */
export async function hashObjects(dir: string, absPaths: string[]): Promise<string[]> {
  const regular = await Promise.all(absPaths.map(async p => !p.includes('\n') && !!(await lstat(p).catch(() => null))?.isFile()))
  const files = absPaths.filter((_, i) => regular[i])
  if (!files.length) return absPaths.map(() => '')
  const r = await execCapture(['git', '-C', dir, '-c', 'core.fsmonitor=false', 'hash-object', '--stdin-paths'], { stdin: files.join('\n') + '\n' })
  const ids = r.stdout.split('\n').filter(Boolean)
  if (r.code !== 0 || ids.length !== files.length) return absPaths.map(() => '')
  let next = 0
  return regular.map(ok => (ok ? ids[next++]! : ''))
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
 * Either way an excluded file is never staged. Returns false if git refused.
 */
export async function addAllExcluding(dir: string, paths: string[], exclude: string[], run: Runner = execCapture): Promise<boolean> {
  if (!(await stageAll(dir, paths, exclude, run))) return false
  if (!exclude.length) return true
  // Excluding a file `keys` leaves out `keys/a.md` too: where it took a tracked folder's place, stage that folder's deletion.
  const held = new Set(exclude)
  const gone = await run([...gitArgs(dir), 'diff', ...RAW_DIFF, '--diff-filter=D', '--', ...paths])
  if (gone.code !== 0) return false
  const below = parseRawDiff(gone.stdout).filter(c => c.path.split('/').some((_, i, parts) => i > 0 && held.has(parts.slice(0, i).join('/'))))
  if (!below.length) return true
  return (await run([...gitArgs(dir), 'update-index', '-z', '--index-info'], { stdin: below.map(c => `${c.mode} ${c.blob}\t${c.path}\0`).join('') })).code === 0
}

/** `git add` was given a folder .gitignore leaves out. It staged the rest, and what is tracked in that one. */
const onlyIgnored = (r: { code: number | null; stderr: string }) => r.code === 1 && /ignored by one of your/.test(r.stderr)

async function stageAll(dir: string, paths: string[], exclude: string[], run: Runner): Promise<boolean> {
  const specs = [...paths, ...exclude.map(p => `:(exclude,top,literal)${p}`)]
  const base = gitArgs(dir)
  const r = await run([...base, 'add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], { stdin: specs.join('\0') + '\0' })
  if (r.code === 0 || onlyIgnored(r)) return true
  if (!/pathspec-from-file|pathspec-file-nul/i.test(r.stderr)) return false
  if (specs.join('').length + specs.length < BATCH_BYTES) {
    const all = await run([...base, 'add', '-A', '--', ...specs])
    return all.code === 0 || onlyIgnored(all)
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
 * Run `fn` over a throwaway copy of the index with everything under the pathspecs staged, `exclude` left out: what a
 * commit would hold, with nothing written to the repository. `fn` gets the environment to pass on.
 */
export async function withStagedCopy<T>(dir: string, paths: string[], exclude: string[], fn: (env: GitEnv) => Promise<T>): Promise<T> {
  const at = await git(dir, ['rev-parse', '--git-path', 'index', '--git-path', 'objects'])
  const [index, objects] = at.stdout.split('\n')
  if (at.code !== 0 || !index || !objects) throw new Error(`git could not say where its index is: ${at.stderr}`)
  const tmp = await mkdtemp(join(tmpdir(), 'seeyourai-index-'))
  try {
    const env = { GIT_INDEX_FILE: join(tmp, 'index'), GIT_OBJECT_DIRECTORY: join(tmp, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(resolve(dir, objects)) }
    await mkdir(env.GIT_OBJECT_DIRECTORY)
    await copyFile(resolve(dir, index), env.GIT_INDEX_FILE).catch(() => {}) // none before the first add
    if (!(await addAllExcluding(dir, paths, exclude, (cmd, o) => execCapture(cmd, { ...o, ...withEnv(env) })))) throw new Error('git could not stage the changes')
    return await fn(env)
  } finally { await rm(tmp, { recursive: true, force: true }).catch(() => {}) }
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
