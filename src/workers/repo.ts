// Prepare a job's git worktree outside the sandbox (docs/WORKERS.md).
//
// One shared bare clone per repo URL sits under <home>/worker/repos/<hash> and is fetched before
// each job; the job itself runs in its own self-contained clone at <home>/jobs/<id> (objects copied,
// every fetched branch present), which is deleted by workspace.ts when the job ends. Only http(s) and ssh git
// URLs are allowed; file:// and local paths are refused.

import { createHash } from 'node:crypto'
import { appendFile, lstat, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { execCapture, execGroup } from '../lib/core/proc.ts'
import { mainConflictNote, mainNotMerged } from './main-note.ts'
import { repoHost } from './trusted-repos.ts'

export type GitExec = (cmd: string[], opts?: { timeoutMs?: number; signal?: AbortSignal; /** Set over the environment for this command (checkoutGitEnv). */ env?: Record<string, string> }) => Promise<{ code: number; stdout: string; stderr: string }>

/**
 * Set for every git command that works in the job's own checkout (the clone of the shared copy, its config, fetch and checkout).
 * That checkout is untrusted content, and these commands run outside any sandbox with the worker's own rights: the worker's
 * global and system git settings must not apply to it. A filter there (git-lfs's smudge, say) would otherwise run on the repo's
 * files, and git-lfs would follow the repo's own .lfsconfig to a server it names, with the worker's credentials. Fetching the
 * shared copy from the real remote keeps the worker's settings (its credential helper, url rewrites, ssh command); that copy is
 * bare, so no file of it is checked out and no filter runs there.
 */
export const CHECKOUT_GIT_ENV: Readonly<Record<string, string>> = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_LFS_SKIP_SMUDGE: '1' }

/**
 * For the fetch of the shared copy: git would start its maintenance in the background after it (`maintenance run --auto
 * --detach`), and that adds and removes files (objects/maintenance.lock, packs) while a job's clone copies them, which fails
 * the clone. The copy is maintained on purpose instead, in the foreground (MAINTAIN_NOW), while its lock is held.
 */
const NO_AUTO_MAINTENANCE = ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0'] as const
/** `git maintenance run --auto`, finished before git returns: it does something only past git's own limits of loose objects or packs. */
const MAINTAIN_NOW = ['-c', 'maintenance.autoDetach=false', '-c', 'gc.autoDetach=false', 'maintenance', 'run', '--auto', '--quiet'] as const

/** Git here never asks anyone anything: no password prompt, no ssh question (an unknown host key or a passphrase fails at once). StrictHostKeyChecking is left as the worker set it. */
export function gitEnv(base: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  const ssh = base.GIT_SSH_COMMAND?.trim() || 'ssh'
  // LC_ALL: what git says of a failure is read here (access refused, no connection), so in the one language it is known in.
  return { ...base, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: /\bBatchMode=/.test(ssh) ? ssh : `${ssh} -o BatchMode=yes` }
}

const defaultGitExec: GitExec = async (cmd, opts = {}) => {
  const env = { ...gitEnv(), ...opts.env }
  if (!opts.timeoutMs && !opts.signal) return execCapture(cmd, { env })
  // A clone or fetch starts ssh: ended together, and bounded.
  const r = await execGroup(cmd, { env, timeoutMs: opts.timeoutMs ?? 24 * 3600_000, ...(opts.signal ? { signal: opts.signal } : {}) })
  if (r.ended === 'timeout') return { code: 124, stdout: '', stderr: `timed out after ${Math.round((opts.timeoutMs ?? 0) / 60_000)} min` }
  if (r.ended === 'aborted') return { code: 130, stdout: '', stderr: 'stopped' }
  return r
}

/** A URL with its user:password part hidden, for anything shown or logged. */
export const hideUrlAuth = (s: string): string => s.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, '$1***@')

export const CHECKOUT_TIMEOUT_MS = 15 * 60_000

const SCP_SSH_RE = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+$/
const CONTROL_OR_SPACE_RE = /[\s\x00-\x1f\x7f]/

/** Validate a git repo URL: http(s) and ssh only; refuse file:// and local paths. */
export function validateRepoUrl(raw: string, o: { allowLocal?: boolean } = {}): { ok: true; url: string } | { ok: false; error: string } {
  const url = raw.trim()
  if (!url || url.length > 2000 || CONTROL_OR_SPACE_RE.test(url) || url.startsWith('-')) {
    return { ok: false, error: 'repo URL is empty or invalid' }
  }
  if (/^file:\/\//i.test(url)) {
    if (o.allowLocal) return { ok: true, url }
    return { ok: false, error: 'repo URL must be http(s) or ssh, not file://' }
  }
  if (url.startsWith('/') || url.startsWith('./') || url.startsWith('../') || url.startsWith('~')) {
    if (o.allowLocal) return { ok: true, url }
    return { ok: false, error: 'repo URL must be http(s) or ssh, not a local path' }
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) {
    let u: URL
    try { u = new URL(url) } catch { return { ok: false, error: 'repo URL is not a valid URL' } }
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ssh:') {
      return { ok: false, error: `repo URL must be http(s) or ssh, not ${u.protocol}` }
    }
    if (!u.hostname) return { ok: false, error: 'repo URL has no host' }
    return { ok: true, url }
  }
  if (SCP_SSH_RE.test(url)) return { ok: true, url }
  return { ok: false, error: 'repo URL must be http(s) or ssh (e.g. https://... or git@host:org/repo.git)' }
}

/** Validate a git branch, tag, or commit ref. */
export function validateRepoRef(raw: string): { ok: true; ref: string } | { ok: false; error: string } {
  const ref = raw.trim()
  if (!ref || ref.length > 256 || CONTROL_OR_SPACE_RE.test(ref) || ref.startsWith('-') || ref.includes('..')) {
    return { ok: false, error: 'invalid --ref' }
  }
  return { ok: true, ref }
}

export const workerReposRoot = (home: string): string => join(home, 'worker', 'repos')

export function repoCloneDir(home: string, repoUrl: string): string {
  const hash = createHash('sha256').update(repoUrl).digest('hex').slice(0, 16)
  return join(workerReposRoot(home), hash)
}

const exists = (p: string) => stat(p).then(() => true, () => false)

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/**
 * Run `fn` while holding the lock of one shared copy (`<copy>.lock`, lib/core/machine-lock.ts: the system drops it when its
 * holder dies, so none is ever stale). Jobs that start together on one repo would otherwise clone or fetch into the same bare
 * copy at once. `onWait` is called once if another job has it; `signal` ends the wait.
 */
export async function withCloneLock<T>(cloneDir: string, o: { signal?: AbortSignal; pollMs?: number; onWait?: () => void }, fn: () => Promise<T>): Promise<T> {
  let release = tryMachineLock(`${cloneDir}.lock`)
  if (!release) o.onWait?.()
  while (!release) {
    if (o.signal?.aborted) throw new Error('setup stopped: the job is no longer wanted')
    await sleep(o.pollMs ?? 150)
    release = tryMachineLock(`${cloneDir}.lock`)
  }
  try { return await fn() } finally { release() }
}

/** A git failure that comes from two git processes on one folder (a ref or file lock), so one more try can pass. */
export const isLockError = (text: string): boolean => /cannot lock ref|unable to create '[^']*\.lock'|could not lock|another git process|file exists/i.test(text)

/**
 * What ssh and git (curl's words, for https) print when no connection to the host was made at all, on macOS and Linux: the name not
 * found, no way there, refused, or no answer in time. Each from the start of its line, so that a repo's
 * name is never taken for one. (A server that prints exactly these words gets its job tried once more elsewhere, and no more.) Whatever a host that answered says (a key, a permission, a repo that is not there) is not one.
 */
const NO_CONNECTION: readonly RegExp[] = [
  /^ssh: Could not resolve hostname /im,
  /^ssh: connect to (?:host|address) \S+ port \d+: (?:Connection refused|(?:Connection|Operation) timed out|No route to host|(?:Network|Host) is (?:unreachable|down)|Network unreachable|Can(?:'t|not) assign requested address)/im,
  /^(?:Connection timed out during banner exchange|banner exchange: Connection to \S+ port \d+: (?:Connection|Operation) timed out|Connection to \S+ port \d+ timed out|kex_exchange_identification: read: (?:Connection|Operation) timed out)/im,
  /^fatal: unable to access '[^'\n]*': (?:Could(?: not|n't) resolve (?:host|proxy)|Recv failure: (?:Connection|Operation) timed out|Resolving timed out|Connection timed out|Could(?: not|n't) connect to server|Failed to connect to (?![^\n]*permission denied))/im,
]
export const isNoConnection = (text: string): boolean => NO_CONNECTION.some(re => re.test(text))

/** The shared copy could not be fetched because this computer got no connection to the repo's host: a fault of its network, not of the job. */
export class HostUnreachable extends Error {}

/** Git's progress, not a reason: "Cloning into", "From <url>", and the ref lines (" * [new branch] a -> b", "   1a2b..3c4d  x -> y"). A rejected ref ("! ") stays. */
const GIT_PROGRESS = /^(cloning into|from )|^([*+=t-] )?(\[[^\]]+\]|[0-9a-f]{7,}\.{2,3}[0-9a-f]{7,})\s.*->/i

/** What git adds after every failed SSH connection. It never says why, and it pushed the line that does out of the message. */
const GIT_SSH_ADVICE = /^(please make sure you have the correct access rights|and the repository exists\.?)$/i

/** Git's output without its progress lines and its standing advice, so a failure shows what went wrong; all of it when that leaves nothing. */
export function gitErrorLines(text: string): string[] {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  const said = lines.filter(l => !GIT_PROGRESS.test(l) && !GIT_SSH_ADVICE.test(l))
  return said.length ? said : lines
}

/**
 * Ensure `<home>/worker/repos/<hash>` is cloned and fetched, then make a fresh detached
 * clone at `jobDir` (`<home>/jobs/<id>`).
 */
export async function prepareJobWorktree(o: {
  home: string
  jobDir: string
  repo: string
  ref?: string
  allowLocal?: boolean
  exec?: GitExec
  /** Each setup step, in words, as it happens (the job's log shows them). `fetched`: this one says that the repo's host was reached. */
  onStep?: (text: string, fetched?: true) => void
  /** Own limit for each clone or fetch (default 15 min), apart from the job's. */
  checkoutTimeoutMs?: number
  /** Stops setup: a git command running is ended and nothing further starts. */
  signal?: AbortSignal
  now?: () => number
  /** `job run --with-main`: merge the remote's default branch into `ref`, which it then needs. */
  withMain?: boolean
}): Promise<{ cloneDir: string; /** The commits of the remote's branches, read from the shared copy, where no job can write (job-bundle.ts). */ remoteTips: string[]; /** Of those, the default branch's; absent when the remote did not say which that is. */ mainTip?: string } & MainMerge> {
  const vUrl = validateRepoUrl(o.repo, { allowLocal: o.allowLocal })
  if (!vUrl.ok) throw new Error(vUrl.error)
  let ref: string | undefined
  if (o.ref !== undefined) {
    const vRef = validateRepoRef(o.ref)
    if (!vRef.ok) throw new Error(vRef.error)
    ref = vRef.ref
  }
  if (o.withMain && !ref) throw new Error('--with-main needs --ref: the branch main is merged into')
  const raw = o.exec ?? defaultGitExec
  const limit = o.checkoutTimeoutMs ?? CHECKOUT_TIMEOUT_MS
  const now = o.now ?? Date.now
  const step = (t: string, fetched?: true) => o.onStep?.(hideUrlAuth(t), fetched)
  const stopped = () => { if (o.signal?.aborted) throw new Error('setup stopped: the job is no longer wanted') }
  const git = async (cmd: string[], bounded = false) => { stopped(); const r = await raw(cmd, bounded ? { timeoutMs: limit, ...(o.signal ? { signal: o.signal } : {}) } : o.signal ? { signal: o.signal } : undefined); stopped(); return r }
  // A command on the job's checkout: none of the worker's own git settings (CHECKOUT_GIT_ENV).
  const jobGit = async (cmd: string[], bounded = false) => { stopped(); const r = await raw(cmd, { ...(bounded ? { timeoutMs: limit } : {}), ...(o.signal ? { signal: o.signal } : {}), env: { ...CHECKOUT_GIT_ENV } }); stopped(); return r }
  const gitFail = (what: string, r: { code: number; stdout: string; stderr: string }) => {
    const out = maskSecrets(gitErrorLines(hideUrlAuth((r.stderr || r.stdout).trim())).slice(-3).join(' / ')).slice(-400) || `exit ${r.code}`
    const hint = /host key verification failed/i.test(out)
      ? ` (that computer does not trust the git host's key: ${repoHost(vUrl.url) ? `in a terminal there, run \`ssh -T git@${repoHost(vUrl.url)}\` once and check what it asks` : 'add the host to its known_hosts'})`
      : /permission denied|could not read username|terminal prompts disabled|authentication failed/i.test(out)
      ? ' (that computer needs its own git credentials or ssh key for this repo)' : ''
    if (r.code === 124) return new Error(`${what} timed out after ${Math.round(limit / 60_000)} min: ${out}`)
    return new (isNoConnection(r.stderr) ? HostUnreachable : Error)(`${what} failed: ${out}${hint}`)
  }
  const cloneDir = repoCloneDir(o.home, vUrl.url)
  // One job at a time changes or copies the shared copy, across job processes (a second one waits, then finds it current).
  const locked = <T>(fn: () => Promise<T>) => withCloneLock(cloneDir, { ...(o.signal ? { signal: o.signal } : {}), onWait: () => step('Waiting for another job to update the same repo') }, fn)
  let remoteTips: string[] = []
  let mainTip: string | undefined
  await locked(async () => {
    const hasRepo = await exists(join(cloneDir, 'HEAD'))
    let justCloned = false
    if (!hasRepo) {
      justCloned = true
      await rm(cloneDir, { recursive: true, force: true }).catch(() => {})
      await mkdir(dirname(cloneDir), { recursive: true, mode: 0o700 })
      step(`Fetching ${vUrl.url} (first time: a full clone)`)
      const t0 = now()
      const cl = await git(['git', 'clone', '--bare', '--', vUrl.url, cloneDir], true).catch(async e => { await rm(cloneDir, { recursive: true, force: true }).catch(() => {}); throw e })
      if (cl.code !== 0) {
        await rm(cloneDir, { recursive: true, force: true }).catch(() => {})
        throw gitFail('git clone', cl)
      }
      step(`Fetched in ${Math.round((now() - t0) / 1000)} s`, true)
    }
    // A clone just made is current, so no "Updating" line; the fetch still runs once, since a bare clone keeps branches
    // under refs/heads and the job's checkout reads them as refs/remotes/origin.
    if (!justCloned) step(`Updating ${vUrl.url}`)
    const t1 = now()
    const fetchShared = () => git(['git', '-C', cloneDir, ...NO_AUTO_MAINTENANCE, 'fetch', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*', '+refs/tags/*:refs/tags/*'], true)
    let ft = await fetchShared()
    // A ref lock lost to another git process: once more, after a short wait.
    if (ft.code !== 0 && isLockError(`${ft.stderr}\n${ft.stdout}`)) { await sleep(500 + Math.floor(Math.random() * 500)); ft = await fetchShared() }
    if (ft.code !== 0) throw gitFail('git fetch', ft)
    if (!justCloned) step(`Updated in ${Math.round((now() - t1) / 1000)} s`, true)
    // Under the lock, so that the job's copy of these objects, made next, has every one of them.
    const tips = await git(['git', '-C', cloneDir, 'for-each-ref', '--format=%(objectname)', 'refs/remotes/origin/'])
    if (tips.code === 0) remoteTips = [...new Set(tips.stdout.split('\n').map(l => l.trim()).filter(l => /^[0-9a-f]{40,64}$/.test(l)))]
    // Asked of the remote: the shared copy only knows which branch was the default when it was made, and that one may be deleted next.
    const said = await git(['git', '-C', cloneDir, 'ls-remote', '--symref', 'origin', 'HEAD'], true)
    const main = said.code === 0 ? /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(said.stdout)?.[1] : undefined
    const at = main ? await git(['git', '-C', cloneDir, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${main}^{commit}`]) : null
    if (at?.code === 0 && /^[0-9a-f]{40,64}$/.test(at.stdout.trim())) mainTip = at.stdout.trim()
    // The copy would grow without end otherwise. A failure here costs the job nothing.
    await git(['git', '-C', cloneDir, ...MAINTAIN_NOW], true)
  })

  // Full names below: git reads a short `origin/x` as a tag of that name first, and anyone who can push may make one.
  /** The default branch's fresh remote copy; 'HEAD' when the shared copy does not say which that is. */
  async function defaultTarget(): Promise<string> {
    const sym = await git(['git', '-C', cloneDir, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])
    if (sym.code === 0 && sym.stdout.trim()) return sym.stdout.trim()
    // The shared clone's own HEAD names the default branch; its fresh copy is origin/<that>.
    const own = await git(['git', '-C', cloneDir, 'symbolic-ref', '--quiet', 'HEAD'])
    const name = own.code === 0 ? own.stdout.trim().replace(/^refs\/heads\//, '') : ''
    const fresh = name ? await git(['git', '-C', cloneDir, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${name}`]) : null
    return fresh && fresh.code === 0 ? `refs/remotes/origin/${name}` : 'HEAD'
  }

  // What to check out: the --ref (a fetched branch, else a tag or commit), or the default branch's fresh remote copy.
  let target = ''
  if (ref) {
    const remote = await git(['git', '-C', cloneDir, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${ref}`])
    if (remote.code === 0) {
      target = `refs/remotes/origin/${ref}`
    } else {
      const direct = await git(['git', '-C', cloneDir, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
      if (direct.code !== 0) throw new Error(`ref '${ref}' not found in ${vUrl.url}`)
      target = ref
    }
  } else target = await defaultTarget()

  // The job gets a SELF-CONTAINED clone in its own folder, not a `git worktree`: a worktree's .git file
  // points into the shared clone, which is one of the worker's private places the job's sandbox cannot
  // read (so git failed inside the job), and a shared-objects clone would point there too. `--no-hardlinks`
  // copies the objects: a hardlink would let a job that rewrites an object file damage the shared clone
  // (and every later job). The job's git then reads and writes only its own folder.
  // Under the lock: another job's fetch or maintenance would change the files this clone is copying.
  const cl = await locked(() => jobGit(['git', 'clone', '--no-hardlinks', '--no-checkout', '--', cloneDir, o.jobDir], true))
  if (cl.code !== 0) throw gitFail('git clone (job checkout)', cl)
  // No detached auto-gc/maintenance in the job's checkout: it daemonizes (setsid), outlives the job's process group, and
  // creates and removes lock files in .git while the worker walks it to bundle the commits.
  for (const [k, v] of [['gc.auto', '0'], ['gc.autoDetach', 'false'], ['maintenance.auto', 'false']] as const) {
    const c = await jobGit(['git', '-C', o.jobDir, 'config', '--local', k, v])
    if (c.code !== 0) throw gitFail(`git config ${k}`, c)
  }
  await excludeJobLeftovers(o.jobDir)
  // Every branch the shared clone fetched (so a job can check out a PR branch), and the tags.
  const fe = await jobGit(['git', '-C', o.jobDir, 'fetch', '--no-write-fetch-head', cloneDir, '+refs/remotes/origin/*:refs/remotes/origin/*', '+refs/tags/*:refs/tags/*'], true)
  if (fe.code !== 0) throw gitFail('git fetch (job checkout)', fe)
  // `origin` is the real repo (without any password in it), not the worker's private folder.
  const set = await jobGit(['git', '-C', o.jobDir, 'remote', 'set-url', 'origin', urlWithoutPassword(vUrl.url)])
  if (set.code !== 0) throw gitFail('git remote set-url', set)
  const co = await jobGit(['git', '-C', o.jobDir, 'checkout', '--quiet', '--detach', target])
  if (co.code !== 0) throw gitFail('git checkout', co)
  const head = await jobGit(['git', '-C', o.jobDir, 'rev-parse', '--short', 'HEAD'])
  step(`Checked out ${ref ?? 'the default branch'} at ${head.code === 0 && head.stdout.trim() ? head.stdout.trim().slice(0, 12) : 'its latest commit'}`)
  const read = { cloneDir, remoteTips, ...(mainTip ? { mainTip } : {}) }
  if (!o.withMain) return read
  const main = await defaultTarget()
  // 'HEAD' is the shared copy's own, which no fetch moves: it could be old.
  const tip = main === 'HEAD' ? null : await git(['git', '-C', cloneDir, 'rev-parse', '--verify', '--quiet', `${main}^{commit}`])
  const merged: MainMerge = tip?.code === 0
    ? await mergeMain({ jobDir: o.jobDir, main: tip.stdout.trim(), ref: ref!, run: async (cmd, env) => { stopped(); const r = await raw(cmd, { timeoutMs: limit, ...(o.signal ? { signal: o.signal } : {}), env }); stopped(); return r } })
    : { mainNote: mainNotMerged('noMain') }
  step(merged.mainNote ?? (merged.upstream ? 'Merged the default branch in' : 'The default branch is in: nothing to merge beyond it'))
  return { ...read, ...merged }
}

/** What `--with-main` did: the line to say when it did not merge, and the two commits of a merge commit it made. */
export interface MainMerge { mainNote?: string; /** The files that conflicted: names from the repo, for the job's task only. */ conflicts?: string[]; upstream?: Upstream }
/** The parents of a merge commit made here: both are on the remote, the merge commit is not. */
export interface Upstream { from: string; main: string }

/**
 * On top of CHECKOUT_GIT_ENV for the merge, which is the one step here that could start a driver: no setting handed down in the
 * worker's own environment either. A merge driver or filter runs only when git's config defines it, and the repo's
 * .gitattributes can only name one; the job checkout's config is the one this file just wrote.
 */
const MERGE_GIT_ENV: Readonly<Record<string, string>> = {
  ...CHECKOUT_GIT_ENV, GIT_CONFIG_COUNT: '0', GIT_CONFIG_PARAMETERS: '', GIT_ATTR_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'seeyourai job', GIT_AUTHOR_EMAIL: 'job@seeyourai.invalid', GIT_COMMITTER_NAME: 'seeyourai job', GIT_COMMITTER_EMAIL: 'job@seeyourai.invalid',
}
const MERGE_GIT_CONFIG = [
  '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.attributesFile=/dev/null', '-c', 'core.editor=true',
  '-c', 'commit.gpgSign=false', '-c', 'merge.verifySignatures=false', '-c', 'submodule.recurse=false',
  // Looking for renames among thousands of files takes minutes.
  '-c', 'merge.renameLimit=1000',
] as const

/** Merge `main` into the fresh checkout, or leave it exactly as it was. Throws only when it cannot be put back. */
async function mergeMain(o: { jobDir: string; main: string; ref: string; run: (cmd: string[], env: Record<string, string>) => ReturnType<GitExec> }): Promise<MainMerge> {
  const git = (...args: string[]) => o.run(['git', '-C', o.jobDir, ...MERGE_GIT_CONFIG, ...args], { ...MERGE_GIT_ENV })
  const at = async () => { const r = await git('rev-parse', '--verify', '--quiet', 'HEAD^{commit}'); return r.code === 0 ? r.stdout.trim() : '' }
  const from = await at()
  if (!from) return { mainNote: mainNotMerged('noBranch') }
  if ((await git('merge-base', '--is-ancestor', o.main, from)).code === 0) return {}
  const m = await git('merge', '--quiet', '--no-edit', '--no-verify', '--no-gpg-sign', '--no-stat', '-m', `Merge the default branch into ${o.ref}`, o.main)
  if (m.code === 0) {
    const now = await at()
    // A branch with nothing of its own just moves to main's commit, which the remote has.
    return now === o.main ? {} : { upstream: { from, main: o.main } }
  }
  const unmerged = await git('diff', '--name-only', '--diff-filter=U', '-z', '--no-ext-diff', '--no-textconv')
  const files = unmerged.code === 0 ? unmerged.stdout.split('\0').filter(Boolean) : []
  // A git that was ended at the time limit leaves its lock behind.
  await rm(join(o.jobDir, '.git', 'index.lock'), { force: true })
  const reset = await git('reset', '--quiet', '--hard', from)
  const clean = await git('clean', '--quiet', '-ffdx')
  if (reset.code !== 0 || clean.code !== 0 || await at() !== from) throw new Error('git merge of the default branch failed, and the checkout could not be put back')
  return files.length ? { mainNote: mainConflictNote(files.length), conflicts: files } : { mainNote: mainNotMerged(m.code === 124 ? 'tooLong' : 'failed') }
}

/**
 * What git in a job's checkout never counts as the job's work: folders its tools make there by themselves. Claude Code's sandbox
 * makes `.claude/.cc-writes/` in its working folder and the job cannot remove it, so `git stash -u` (or `git clean`) failed half
 * way on it and left a stray stash. A job's git reads no global excludes file (jobEnv: core.excludesFile is /dev/null), so the
 * checkout's own `.git/info/exclude` lists them; the worker's own git on the checkout reads it too.
 */
export const JOB_GIT_EXCLUDES: readonly string[] = ['**/.claude/.cc-writes/']

/** Add JOB_GIT_EXCLUDES to the checkout's `.git/info/exclude`, once. Only in a real `.git` folder (never through a link). */
export async function excludeJobLeftovers(jobDir: string): Promise<void> {
  const gitDir = join(jobDir, '.git')
  const st = await lstat(gitDir).catch(() => null)
  if (!st?.isDirectory()) return
  const info = join(gitDir, 'info')
  const infoSt = await lstat(info).catch(() => null)
  if (infoSt && !infoSt.isDirectory()) return
  if (!infoSt) await mkdir(info, { mode: 0o755 })
  const file = join(info, 'exclude')
  const fileSt = await lstat(file).catch(() => null)
  if (fileSt && !fileSt.isFile()) return
  const have = fileSt ? await readFile(file, 'utf8') : ''
  const lines = new Set(have.split('\n').map(l => l.trim()))
  const add = JOB_GIT_EXCLUDES.filter(p => !lines.has(p))
  if (!add.length) return
  await appendFile(file, `${have && !have.endsWith('\n') ? '\n' : ''}# Made by the job's own tools (seeyourai)\n${add.join('\n')}\n`)
}

/** The repo URL as the job's own `origin`: no embedded user:password (the job could read it). */
export function urlWithoutPassword(url: string): string {
  if (!/^(https?|ssh):\/\//i.test(url)) return url
  // ssh keeps its user name (git@host), never a password; http(s) keeps neither.
  try { const u = new URL(url); if (/^https?:/i.test(url)) u.username = ''; u.password = ''; return u.toString() } catch { return url }
}

/** Prune stale worktree metadata from the shared clone after removeJobDir deleted the folder. */
export async function pruneJobWorktree(cloneDir: string, exec: GitExec = defaultGitExec): Promise<void> {
  await exec(['git', '-C', cloneDir, 'worktree', 'prune']).catch(() => {})
}
