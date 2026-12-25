// A `--repo` job's commits, brought back (docs/WORKERS.md).
//
// A repo job works in its own checkout inside a sandbox that has no credentials, and the checkout is deleted when
// the job ends. So the WORKER, outside the sandbox, packs what the job added on top of the commit it was given into a
// `git bundle`; the bundle rides to the primary with the result and is kept with the job record; the agent that started
// the job (or the owner) fetches it as branch `job/<id>` in its own checkout (`seeyourai job fetch <id>`), reviews it, and
// pushes it with its own credentials. Nothing in a bundle is ever run: git is called with hooks off and only the refs
// this file allows are written.
//
//   worker  : makeJobBundle()   <jobdir>  ->  one file, one ref refs/heads/job/<id> (the job's HEAD)
//   primary : checkBundleRefs() / listBundleRefs() on arrival (nothing else about the bundle is trusted)
//   starter : fetchJobBundle()  <bundle>  ->  refs/heads/job/<id>[-<branch>] in its own checkout; never main, never the current branch
//
// A bundle holds everything after the starting commit. Commits are left out only for size, and only those the remote had when the
// checkout was made, as the worker read it (never a ref of the job's): from a large bundle those of its default branch (`mainTip`),
// from a too big one those of every branch (`remoteTips`). What a bundle leaves out stands in its header, and git refuses it
// wherever one of those commits is missing: so it is never less than it looks.

import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { execCapture, execGroup, type ExecResult } from '../lib/core/proc.ts'
import { runSandboxed, sandboxKind } from './job-sandbox.ts'
import { OWN_COMMONDIR } from './job-command.ts'
import { cleanText, JOB_ID_RE } from './job-store.ts'
import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { redactSecrets } from '../lib/core/redact-secrets.ts'
import { cleanPath, parseNumstat, type DiffStat } from './diff-stat.ts'
import { commitUncommitted, UNFINISHED_LIMITS, UNFINISHED_MS, type UnfinishedLimits } from './job-unfinished.ts'
import { UNFINISHED_WORDS } from './run-record.ts'
import { GIT_REDIRECTS, isEmpty } from './sandbox-leftovers.ts'

/** The most a job's bundle may weigh. Over it the commits are not sent and the result says so (the job itself is not lost). */
export const BUNDLE_MAX_BYTES = 50 * 1024 * 1024
/** Over this the default branch's commits are left out too: merging it can add tens of MB, and each bundle is kept two weeks. */
export const SLIM_OVER_BYTES = 5 * 1024 * 1024
/** The most refs one bundle may carry (the job's HEAD, and the other branches it added). */
export const BUNDLE_MAX_REFS = 12
const GIT_TIMEOUT_MS = 120_000

export const jobBundlePath = (home: string, id: string): string => join(home, 'jobs', `${id}.bundle`)
/** The commits a running job sent up for its helper, and the ones a helper was given (workers/job-helper.ts). */
export const packBundlePath = (home: string, id: string): string => join(home, 'jobs', `${id}.pack.bundle`)
export const startBundlePath = (home: string, id: string): string => join(home, 'jobs', `${id}.start.bundle`)
/** What the run that lost its worker sent before its end is taken (workers/job-lost.ts). */
export const firstBundlePath = (home: string, id: string): string => join(home, 'jobs', `${id}.first.bundle`)
/** The commits of an earlier run that ended on its plan's limit or a refused sign-in (workers/job-limit.ts), or lost its worker. */
export const earlierBundlePath = (home: string, id: string, run: number): string => join(home, 'jobs', `${id}.run${run}.bundle`)
export const jobRefName = (id: string): string => `refs/heads/job/${id}`
export const fetchCommand = (id: string): string => `seeyourai job fetch ${id}`
export const commitsWords = (n: number): string => `${n} commit${n === 1 ? '' : 's'}`

/** The line `job status` and the job's end show for a job that came back with commits. */
export const commitsReadyLine = (id: string, b: { commits: number; unfinished?: true }): string => `${commitsWords(b.commits)} ready: ${fetchCommand(id)}${b.unfinished ? ` (${UNFINISHED_WORDS})` : ''}`

/**
 * Git as these steps run it: no hooks, no fsmonitor, no auto gc, no system or global config, no prompts. The job's
 * own repository config is the one thing it can write, so nothing here runs a program that config names.
 */
export function safeGitArgs(o: { fileOk?: boolean } = {}): string[] {
  return [
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false',
    '-c', 'core.pager=cat', '-c', 'core.logAllRefUpdates=false', '-c', 'core.sshCommand=/usr/bin/false', '-c', 'credential.helper=',
    // A checkout's own config (url.<x>.insteadOf, a remote) must never make git speak to anything: only a plain file path is read.
    '-c', 'protocol.allow=never', ...(o.fileOk === false ? [] : ['-c', 'protocol.file.allow=always']),
  ]
}
/**
 * The environment of every git call here: no system or global config (so no user identity, no host's real name in a reflog), no prompts.
 * `isolate` (the worker, on a folder a job could write): git is told the one repository to use (GIT_DIR) and may not look above the job's folder.
 */
function safeEnv(isolate?: string): Record<string, string | undefined> {
  return {
    GIT_NO_LAZY_FETCH: '1',
    PATH: process.env.PATH, HOME: tmpdir(), LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'seeyourai job', GIT_AUTHOR_EMAIL: 'job@seeyourai.invalid', GIT_COMMITTER_NAME: 'seeyourai job', GIT_COMMITTER_EMAIL: 'job@seeyourai.invalid',
    ...(isolate ? { GIT_DIR: join(isolate, '.git'), GIT_CEILING_DIRECTORIES: dirname(isolate), GIT_NO_REPLACE_OBJECTS: '1' } : {}),
  }
}
/** `stdin`, `bytes`, `maxBytes`: as in execCapture (lib/core/proc.ts). */
export type BundleGit = (args: string[], o: { cwd?: string; isolate?: boolean; timeoutMs?: number; stdin?: string; bytes?: boolean; maxBytes?: number }) => Promise<ExecResult>
const realGit: BundleGit = (args, o) => execCapture(['git', ...safeGitArgs({ fileOk: !o.isolate }), ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: safeEnv(o.isolate ? o.cwd : undefined), timeoutMs: o.timeoutMs ?? GIT_TIMEOUT_MS, stdin: o.stdin, bytes: o.bytes, maxBytes: o.maxBytes })

/** The worker's git on a folder a job could write: it runs INSIDE a sandbox (job-sandbox.ts), never speaks to a remote, never lazy-fetches. */
export function sandboxedGit(o: { jobDir: string; outDir: string; readDeny: string[] }): BundleGit {
  return async (args, c) => {
    const env = { ...safeEnv(c.isolate ? c.cwd : undefined), TMPDIR: o.outDir } as Record<string, string>
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k]
    const r = await runSandboxed(['git', ...safeGitArgs({ fileOk: false }), ...args], { cwd: c.cwd ?? o.jobDir, readDeny: o.readDeny, writeDirs: [o.jobDir, o.outDir], env, timeoutMs: c.timeoutMs ?? GIT_TIMEOUT_MS, stdin: c.stdin, bytes: c.bytes, maxBytes: c.maxBytes })
    return r.ran ? { code: r.code, stdout: r.stdout, stderr: r.stderr, ...(r.over ? { over: true as const } : {}) } : { code: 127, stdout: '', stderr: r.error }
  }
}

const lastLine = (s: string) => maskSecrets(s).split('\n').map(l => l.trim()).filter(Boolean).slice(-2).join(' / ').slice(0, 300)

// ---------------------------------------------------------------- what a bundle may hold

export interface BundleRef { sha: string; ref: string }

/** Every ref must be this job's own branch (`refs/heads/job/<id>` or `refs/heads/job/<id>-<name>`). Anything else (HEAD, main, a tag, another job's) refuses the whole bundle. */
export function checkBundleRefs(jobId: string, refs: BundleRef[]): { ok: true } | { ok: false; error: string } {
  if (!JOB_ID_RE.test(jobId)) return { ok: false, error: 'not a job id' }
  if (!refs.length) return { ok: false, error: 'the bundle holds no branch' }
  if (refs.length > BUNDLE_MAX_REFS) return { ok: false, error: `the bundle holds ${refs.length} refs (at most ${BUNDLE_MAX_REFS})` }
  const own = jobRefName(jobId)
  const ownRe = new RegExp(`^${own.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(-[A-Za-z0-9_-]{1,40})?$`)
  const seen = new Set<string>()
  for (const r of refs) {
    if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(r.sha)) return { ok: false, error: 'the bundle names a commit that is not a commit id' }
    if (!ownRe.test(r.ref)) return { ok: false, error: `the bundle holds a ref outside ${own}: ${JSON.stringify(r.ref.slice(0, 80))}` }
    if (seen.has(r.ref)) return { ok: false, error: 'the bundle names a ref twice' }
    seen.add(r.ref)
  }
  return { ok: true }
}

/** The refs a bundle file names (its header only: nothing is unpacked). Works outside any repository. */
export async function listBundleRefs(file: string, git: BundleGit = realGit): Promise<{ ok: true; refs: BundleRef[] } | { ok: false; error: string }> {
  const dir = tmpdir()
  const r = await git(['bundle', 'list-heads', file], { cwd: dir })
  if (r.code !== 0) return { ok: false, error: `not a git bundle: ${lastLine(r.stderr || r.stdout) || `exit ${r.code}`}` }
  const refs: BundleRef[] = []
  for (const line of r.stdout.split('\n')) {
    const t = line.trim()
    if (!t) continue
    const m = /^([0-9a-f]{40}(?:[0-9a-f]{24})?) (\S+)$/.exec(t)
    if (!m) return { ok: false, error: 'the bundle header is malformed' }
    refs.push({ sha: m[1]!, ref: m[2]! })
  }
  return { ok: true, refs }
}

/** The primary's check on arrival: the header holds only this job's branches. (Whether the objects are sound is checked again where the bundle is fetched.) */
export async function inspectBundle(file: string, jobId: string, git?: BundleGit): Promise<{ ok: true; refs: BundleRef[] } | { ok: false; error: string }> {
  const l = await listBundleRefs(file, git)
  if (!l.ok) return l
  const c = checkBundleRefs(jobId, l.refs)
  return c.ok ? l : c
}

// ---------------------------------------------------------------- worker side: pack the job's commits

export type MadeBundle =
  | { kind: 'none'; /** Folders left out of an unfinished commit (job-unfinished.ts). */ skipped?: string }
  | { kind: 'ok'; skipped?: string; commits: number; bytes: number; file: string; stat?: DiffStat; /** The last commit is the unfinished one (job-unfinished.ts). */ unfinished?: true; /** The commits no longer hold the merge the job started on (`--with-main`), so the base is not in the bundle. */ baseGone?: true; /** So many of `commits` are not in the bundle: the remote had them (slimBundle). */ left?: number }
  | { kind: 'toobig'; commits: number; bytes: number; stat?: DiffStat; /** As above: they are not what makes it too big. */ left?: number; /** The files that weigh the most in it. */ largest?: BigFile[] }
  | { kind: 'failed'; why: string }

export interface BigFile { path: string; bytes: number }

/** The commit a checkout is at (what the job was given), or null. */
export async function headOf(dir: string, git: BundleGit = realGit): Promise<string | null> {
  const r = await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: dir, isolate: true })
  return r.code === 0 && /^[0-9a-f]{40,64}$/.test(r.stdout.trim()) ? r.stdout.trim() : null
}

const MAX_GIT_ENTRIES = 500_000

/**
 * Is this redirecting name one that points nowhere? Either empty (a file with no bytes or a folder with no entries: what a Linux
 * sandbox can leave where it blocked a missing file: sandbox-leftovers.ts), or the `.git/commondir` the worker itself made, which names this same `.git`
 * (job-command.ts makeGitDenyReal). Judged by what it holds, not by who made it: any other byte, or a second hard link, refuses.
 */
async function pointsNowhere(path: string, here: string, st: { isFile(): boolean; isDirectory(): boolean; nlink: number; size: number }): Promise<boolean> {
  if (await isEmpty(path, st)) return true
  return st.isFile() && st.nlink === 1 && here === 'commondir' && st.size === OWN_COMMONDIR.length && await readFile(path, 'utf8').catch(() => '') === OWN_COMMONDIR
}

/** Remove an empty `.git/commondir`: git stops at one it can read nothing from. Only after untrustedGitDir passed; anything not empty stays. */
export async function dropEmptyCommondir(gitDir: string): Promise<void> {
  const path = join(gitDir, 'commondir')
  const st = await lstat(path).catch(() => null)
  if (st?.isDirectory()) await rmdir(path).catch(() => {})
  else if (st?.isFile() && st.size === 0) await rm(path, { force: true }).catch(() => {})
}

/**
 * Why a job's `.git` cannot be trusted to be only itself, or null. The job could write there, and git here runs OUTSIDE its sandbox,
 * so a link it planted (objects/pack or packed-refs to a folder the sandbox hid from it, commondir, alternates) would be followed
 * and could bring another repository's branches back as the job's own. Any symlink, any redirecting file (but one that points nowhere, pointsNowhere), and any file with a second
 * hard link refuses the job's commits. Run only once nothing of the job is running (its whole process group is gone by then); a vanished entry restarts the walk (3 attempts).
 */
const GIT_WALK_ATTEMPTS = 3
const GIT_WALK_RETRY_MS = 100
export async function untrustedGitDir(gitDir: string, dep: { /** The temp folder of this job's commands (job-tmp.ts commandTmpRoot): links there are the job's own too. */ tmpDir?: string; sleep?: (ms: number) => Promise<void>; lstat?: typeof lstat; readdir?: typeof readdir } = {}): Promise<string | null> {
  const sleep = dep.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)))
  const stat1 = dep.lstat ?? lstat
  const top = await stat1(gitDir).catch(() => null)
  if (!top) return 'there is no .git'
  if (!top.isDirectory()) return 'the checkout\'s .git is not a plain folder'
  // git's own housekeeping (auto-gc runs detached and outlives the job's process group) creates and removes lock files while
  // we walk. An entry that vanishes restarts the whole walk, a few times; anything else refuses at once.
  const VANISHED = Symbol('vanished')
  for (let attempt = 1; ; attempt++) {
    let seen = 0
    let lost = ''
    // Files under .git/objects with more than one link (a local clone hard-links its objects): kept by dev:inode until every link is found inside the job's folders.
    const linked = new Map<string, { nlink: number; found: number; where: string }>()
    const walk = async (dir: string, rel: string): Promise<string | null | typeof VANISHED> => {
      let names: string[]
      try { names = await readdir(dir) } catch { lost = `${rel || '.git'} vanished while it was checked`; return VANISHED }
      for (const name of names) {
        if (++seen > MAX_GIT_ENTRIES) return 'its .git is too large to check'
        const path = join(dir, name)
        const here = rel ? `${rel}/${name}` : name
        const st = await stat1(path).catch(() => null)
        if (!st) { lost = `${here} vanished while it was checked`; return VANISHED }
        if (st.isSymbolicLink()) return `${here} is a symbolic link`
        if (GIT_REDIRECTS.has(name.toLowerCase())) { // a Mac's disk reads COMMONDIR as commondir
          if (await pointsNowhere(path, here, st)) continue
          return `${here} points git elsewhere`
        }
        if (st.isDirectory()) { const why = await walk(path, here); if (why) return why } else if (st.isFile() && st.nlink > 1) {
          if (!here.startsWith('objects/')) return `${here} is a hard link`
          linked.set(`${st.dev}:${st.ino}`, { nlink: st.nlink, found: 0, where: here })
        } else if (!st.isFile()) return `${here} is not a plain file`
      }
      return null
    }
    const r = await walk(gitDir, '')
    if (r !== VANISHED) {
      if (r || !linked.size) return r
      return outsideLinks([dirname(gitDir), ...(dep.tmpDir ? [dep.tmpDir] : [])], linked, stat1, dep.readdir ?? readdir)
    }
    if (attempt >= GIT_WALK_ATTEMPTS) return lost
    await sleep(GIT_WALK_RETRY_MS * attempt)
  }
}

/**
 * A multiply-linked object file is allowed only when every one of its links lies inside the job's own folders (its checkout, and the
 * temp folder of its commands, where a `git clone` of the checkout hard-links every object): count them by dev:inode
 * (never following a link) and compare with the link count. One link found elsewhere (or not found) means it may be a planted link to a
 * file the sandbox hid, so it refuses. The job can swap its temp folder itself for a link to anywhere, so that one is looked at first.
 */
async function outsideLinks(dirs: string[], linked: Map<string, { nlink: number; found: number; where: string }>, stat1: typeof lstat, list: typeof readdir): Promise<string | null> {
  let seen = 0
  const walk = async (dir: string): Promise<string | null> => {
    let names: string[]
    try { names = await list(dir) } catch { return null }
    for (const name of names) {
      if (++seen > MAX_JOB_ENTRIES) return 'the job folder is too large to check its hard links'
      const path = join(dir, name)
      const st = await stat1(path).catch(() => null)
      if (!st || st.isSymbolicLink()) continue
      if (st.isDirectory()) { const why = await walk(path); if (why) return why } else if (st.isFile() && st.nlink > 1) {
        const e = linked.get(`${st.dev}:${st.ino}`)
        if (e) e.found++
      }
    }
    return null
  }
  for (const dir of dirs) {
    if (!(await stat1(dir).catch(() => null))?.isDirectory()) continue
    const why = await walk(dir)
    if (why) return why
  }
  for (const e of linked.values()) if (e.found !== e.nlink) return `${e.where} is a hard link to a file outside the job's folder`
  return null
}
const MAX_JOB_ENTRIES = 3_000_000

/** Config keys that make git run a program, fetch from somewhere, or read more config. None belongs in a job's plain clone. */
const BAD_CONFIG_KEY = /(^|\.)(include|includeif)\.|promisor|partialclone|uploadpack|receivepack|fsmonitor|sshcommand|gitproxy|hookspath|askpass|editor|pager|textconv|command$|\.cmd$|^submodule\..*\.update$|\.driver$|^diff\.external$|\.program$|^filter\.|^credential|^url\.|^alias\.|^core\.(worktree|attributesfile|excludesfile|gitdir)|^extensions\.(?!objectformat$|worktreeconfig$|refstorage$)/i

/** Why a job's repository config cannot be trusted, or null. Read by git itself, INSIDE the sandbox, includes followed; a key that cannot be read refuses. */
export async function untrustedConfig(git: BundleGit, dir: string): Promise<string | null> {
  const r = await git(['config', '--list', '--includes', '--show-scope', '-z'], { cwd: dir, isolate: true })
  if (r.code !== 0) return `its config could not be read (${lastLine(r.stderr) || `exit ${r.code}`})`
  // `-z --show-scope` prints `scope NUL key NL value NUL`, one pair per entry.
  const parts = r.stdout.split('\0')
  if (parts.length && parts.at(-1) === '') parts.pop()
  if (parts.length % 2) return 'its config has an entry that could not be read'
  for (let i = 0; i < parts.length; i += 2) {
    const scope = parts[i]!
    const key = parts[i + 1]!.split('\n')[0]!
    if (!/^[a-z]+$/.test(scope) || !key) return 'its config has an entry that could not be read'
    if (scope === 'command') continue // our own -c settings
    if (BAD_CONFIG_KEY.test(key)) return `its config sets ${JSON.stringify(key.slice(0, 40))}`
  }
  return null
}

/**
 * The checkout's `.git/shallow`: its text, '' when there is none, null when it is anything but a short plain list of commit ids.
 * This read is OUTSIDE the sandbox and the job may still run and swap the file, so a link is never followed, what was opened is
 * what is checked, and nothing it holds is ever repeated in an error.
 */
export async function readShallow(file: string): Promise<string | null> {
  const max = 1024 * 1024
  let fh
  try { fh = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK) } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? '' : null }
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.nlink > 1 || st.size > max) return null
    const buf = Buffer.alloc(max + 1)
    let n = 0
    for (;;) {
      const { bytesRead } = await fh.read(buf, n, buf.length - n, n)
      if (!bytesRead) break
      n += bytesRead
      if (n > max) return null
    }
    const text = buf.toString('latin1', 0, n)
    return /^(?:[0-9a-f]{40}(?:[0-9a-f]{24})?\n)*$/.test(text) ? text : null
  } catch { return null } finally { await fh.close().catch(() => {}) }
}

/**
 * Pack what the job added on top of `baseSha` (its HEAD only) into `outFile`, as the one ref `refs/heads/job/<id>`. Run by the
 * worker, outside the sandbox, after the job and everything it started has ended, in a folder the job could write: so its `.git`
 * is walked first (untrustedGitDir), git is told the one repository to use and may not look above the job's folder, and hooks,
 * fsmonitor, the global config and the network are off. The job may still be running (a call that needs its commits), so nothing in
 * its folder is written: the branch the bundle names is made in a private repository beside the bundle, which borrows the job's objects.
 */
export const makeJobBundle = (o: BundleOptions): Promise<MadeBundle> => pack(o)

/**
 * The same commits and one more on top: what a job that ran out of time had not committed (job-unfinished.ts). For the worker, after
 * the job's own commits are on their way and once it is sure that nothing of the job runs any more. All of it is over after `ms`;
 * `left`: it was not made, and why.
 */
export async function makeUnfinishedBundle(o: BundleOptions & UnfinishedOptions & { ms: number }): Promise<Extract<MadeBundle, { kind: 'none' | 'ok' }> | { kind: 'left'; why: string }> {
  const made = await pack(o, { ...o, until: Date.now() + o.ms })
  if (made.kind === 'ok' || made.kind === 'none') return made
  return { kind: 'left', why: made.kind === 'toobig' ? 'with it the commits are too big to send' : made.why }
}

interface UnfinishedOptions {
  timeoutSec: number
  /** The secrets this job was given: a file that holds one is not sent. */
  secrets?: readonly string[]
  /** Smaller limits, for tests. */
  limits?: Partial<UnfinishedLimits>
}

interface BundleOptions {
  jobDir: string
  /** The temp folder of the job's commands, when it has one. */
  tmpDir?: string
  jobId: string
  baseSha: string
  /** The base is a merge commit made for the job (repo.ts --with-main), which nobody else has: it goes in the bundle, on top of these two. */
  upstream?: { from: string; main: string }
  /** What the remote's branches were at when the checkout was made, as the WORKER read it from its own copy (repo.ts). */
  remoteTips?: readonly string[]
  /** What its default branch was at, read the same way: the one branch a bundle that fits may count on the remote to keep. */
  mainTip?: string
  outFile: string
  maxBytes?: number
  readDeny?: string[]
  git?: BundleGit
}

async function pack(o: BundleOptions, unfinished?: UnfinishedOptions & { until: number }): Promise<MadeBundle> {
  const max = o.maxBytes ?? BUNDLE_MAX_BYTES
  if (!JOB_ID_RE.test(o.jobId) || !/^[0-9a-f]{40,64}$/.test(o.baseSha)) return { kind: 'failed', why: 'bad job id or base commit' }
  const gitDir = join(o.jobDir, '.git')
  if (!(await lstat(gitDir).catch(() => null))) return { kind: 'none' }
  if (!o.git && !sandboxKind()) return { kind: 'failed', why: 'refused, this computer has no sandbox to pack them in' }
  const walk = untrustedGitDir(gitDir, o.tmpDir ? { tmpDir: o.tmpDir } : {})
  const left = () => Math.max(0, unfinished!.until - Date.now())
  const late = { kind: 'failed', why: 'it took too long' } as const
  let timer: ReturnType<typeof setTimeout> | undefined
  // The walk only reads, so one that takes too long may end by itself.
  const why = await (unfinished ? Promise.race([walk, new Promise<typeof late>(r => { timer = setTimeout(() => r(late), left()) })]) : walk)
  clearTimeout(timer)
  if (why === late) return late
  if (why) return { kind: 'failed', why: `refused, ${why}` }
  await dropEmptyCommondir(gitDir)
  // Git runs in a sandbox that may write only the job's folder and this one fresh folder (the bundle is made there, then moved out).
  await mkdir(dirname(o.outFile), { recursive: true, mode: 0o700 })
  const outDir = await mkdtemp(join(dirname(o.outFile), '.pack-'))
  try {
    const boxed = o.git ?? sandboxedGit({ jobDir: o.jobDir, outDir, readDeny: o.readDeny ?? [] })
    const git: BundleGit = !unfinished ? boxed : async (args, c) => left() ? boxed(args, { maxBytes: unfinished.limits?.capture ?? UNFINISHED_LIMITS.capture, ...c, timeoutMs: Math.min(c.timeoutMs ?? GIT_TIMEOUT_MS, left()) }) : { code: 124, stdout: '', stderr: late.why }
    const badCfg = await untrustedConfig(git, o.jobDir)
    if (badCfg) return { kind: 'failed', why: `refused, ${badCfg}` }
    const g = (args: string[]) => git(args, { cwd: o.jobDir, isolate: true })
    // Only a git that ran and answered "none" means no commits: a git that could not run is a failure, never silence.
    const hd = await g(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
    let head = /^[0-9a-f]{40,64}$/.test(hd.stdout.trim()) ? hd.stdout.trim() : ''
    if (hd.code !== 0 || !head) return { kind: 'failed', why: `git could not read the checkout's HEAD: ${lastLine(hd.stderr || hd.stdout) || `exit ${hd.code}`}` }
    const cnt = await g(['rev-list', '--count', head, '--not', o.baseSha])
    if (cnt.code !== 0 || !/^\d+$/.test(cnt.stdout.trim())) return { kind: 'failed', why: `git could not count the new commits: ${lastLine(cnt.stderr || cnt.stdout) || `exit ${cnt.code}`}` }
    let commits = Number(cnt.stdout.trim())
    if (commits === 0 && !unfinished) return { kind: 'none' }
    const name = jobRefName(o.jobId)
    const fmt = await g(['rev-parse', '--show-object-format'])
    const own = join(outDir, 'own')
    await mkdir(own, { mode: 0o700 })
    const mine: OwnGit = (args, stdin) => git(args, { cwd: own, isolate: true, ...(stdin === undefined ? {} : { stdin }) })
    const init = await mine(['init', '--quiet', '--template=', `--object-format=${fmt.stdout.trim() === 'sha256' ? 'sha256' : 'sha1'}`])
    if (init.code !== 0) return { kind: 'failed', why: `could not make a place to pack in: ${lastLine(init.stderr || init.stdout)}` }
    await mkdir(join(own, '.git', 'objects', 'info'), { recursive: true })
    await writeFile(join(own, '.git', 'objects', 'info', 'alternates'), `${join(await realpath(gitDir), 'objects')}\n`)
    const shallow = await readShallow(join(gitDir, 'shallow'))
    if (shallow === null) return { kind: 'failed', why: 'refused, the checkout\'s .git/shallow is not a plain list of commits' }
    if (shallow) await writeFile(join(own, '.git', 'shallow'), shallow)
    let skipped: string | undefined
    if (unfinished) {
      const u = await commitUncommitted({ git, jobDir: o.jobDir, own, head, maxBytes: max, timeoutSec: unfinished.timeoutSec, secrets: unfinished.secrets ?? [], limits: { ...UNFINISHED_LIMITS, ...unfinished.limits }, ms: Math.min(UNFINISHED_MS, left()) })
      if (u.kind === 'refused') return { kind: 'failed', why: u.why }
      if (u.kind === 'none') return u
      head = u.sha
      skipped = u.skipped
      commits++
    }
    // What the commits changed, in counts only (never contents): the job's HEAD against the commit it was given. Not worked out = left out, never a guess.
    // Read in the packing repository, which also holds the unfinished commit.
    const ns = await mine(['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', o.baseSha, head, '--'])
    const stat = ns.code === 0 ? parseNumstat(ns.stdout) : undefined
    const u = await mine(['update-ref', name, head])
    if (u.code !== 0) return { kind: 'failed', why: `could not name ${name}: ${lastLine(u.stderr)}` }
    const made = join(outDir, 'job.bundle')
    const baseGone = o.upstream !== undefined && (await mine(['merge-base', '--is-ancestor', o.baseSha, head])).code !== 0
    const has = o.upstream ? [o.upstream.from, o.upstream.main] : [o.baseSha]
    const b = await mine(['bundle', 'create', made, name, '--not', ...has])
    if (b.code !== 0) return { kind: 'failed', why: lastLine(b.stderr || b.stdout) || `git bundle exit ${b.code}` }
    // What the sandbox wrote is untrusted bytes: a regular file, within the size cap, whose header holds only this job's branch.
    const st = await lstat(made).catch(() => null)
    if (!st || !st.isFile()) return { kind: 'failed', why: 'no bundle was made' }
    let bytes = st.size
    /** Commits that are not in the bundle, because the remote had them. */
    let leftOut = 0
    if (bytes > max) {
      const slim = await slimBundle({ mine, made, name, head, has, tips: o.remoteTips ?? [], max })
      if (slim) ({ bytes, left: leftOut } = slim)
      if (bytes > max) return { kind: 'toobig', commits, bytes, ...(stat ? { stat } : {}), ...(leftOut ? { left: leftOut } : {}), largest: unfinished ? [] : await largestFiles(mine, head, slim?.not ?? has) }
    } else if (bytes > SLIM_OVER_BYTES && o.mainTip) {
      // It fits, so nothing may make it unreadable later: only the default branch is left out, and only when that halves it.
      const slim = await slimBundle({ mine, made, name, head, has, tips: [o.mainTip], max, atMost: bytes / 2 })
      if (slim) ({ bytes, left: leftOut } = slim)
    }
    const seen = await inspectBundle(made, o.jobId)
    if (!seen.ok) return { kind: 'failed', why: `the bundle was refused: ${seen.error}` }
    await rm(o.outFile, { force: true })
    await rename(made, o.outFile)
    return { kind: 'ok', commits, bytes, file: o.outFile, ...(leftOut ? { left: leftOut } : {}), ...(baseGone ? { baseGone: true as const } : {}), ...(stat ? { stat } : {}), ...(unfinished ? { unfinished: true as const } : {}), ...(skipped ? { skipped } : {}) }
  } finally { await rm(outDir, { recursive: true, force: true }).catch(() => {}) }
}

// The checkout's objects are the job's: git is not to take their history from an index of it that the job may have written.
const PLAIN_HISTORY = ['-c', 'core.commitGraph=false']
/** Everything but what these commits hold, for git's `--stdin`: there may be thousands. One that is not in the checkout leaves nothing out. */
const without = (shas: readonly string[]) => ({ args: ['--ignore-missing', '--stdin'], stdin: shas.map(s => `^${s}\n`).join('') })
type OwnGit = (args: string[], stdin?: string) => Promise<ExecResult>

/**
 * Make `made` again without the commits `tips` hold, which whoever takes it gets from the remote. `tips` is the worker's own list, so a
 * job cannot have a commit of its own left out by naming it a remote branch; what the job fetched later is not on it and stays in.
 * Null when that leaves nothing out, or git could not: `made` is then as it was.
 */
async function slimBundle(o: { mine: OwnGit; made: string; name: string; head: string; has: string[]; tips: readonly string[]; max: number; /** Larger than this is not worth it. */ atMost?: number }): Promise<{ bytes: number; left: number; not: string[] } | null> {
  const tips = o.tips.filter(s => /^[0-9a-f]{40,64}$/.test(s))
  if (!tips.length) return null
  const count = async (not: readonly string[]) => {
    const w = without(not)
    const r = await o.mine([...PLAIN_HISTORY, 'rev-list', '--count', ...w.args, o.head], w.stdin)
    return r.code === 0 && /^\d+$/.test(r.stdout.trim()) ? Number(r.stdout.trim()) : null
  }
  let not = [...o.has, ...tips]
  const all = await count(o.has)
  let own = await count(not)
  if (own === 0) {
    // It only moved on to a commit of the remote. A bundle must hold something: that one commit.
    const p = await o.mine([...PLAIN_HISTORY, 'rev-parse', `${o.head}^@`])
    if (p.code !== 0) return null
    not = [...o.has, ...p.stdout.split('\n').filter(Boolean)]
    own = await count(not)
  }
  if (!all || !own || own >= all) return null
  const slim = `${o.made}.slim`
  const w = without(not)
  const b = await o.mine([...PLAIN_HISTORY, 'bundle', 'create', slim, ...w.args, o.name], w.stdin)
  if (b.code !== 0 || !(await lstat(slim).catch(() => null))?.isFile()) return null
  // Git names only the commits right below what it packed. The ones the work is counted from are named too, so that nobody takes
  // another one for them (job-pick-up-start.ts startOn). For a bundle that fits, they are the ones it named as a whole: a job that
  // was rebased no longer builds on its starting commit, and the remote may have lost that one.
  const over = (await stat(slim)).size > o.max
  const whole = o.atMost === undefined ? null : await bundleNeeds(o.made)
  // With one starting commit that is still under the work, or one that the whole bundle built on, the header says that it is the one.
  const under = o.has.length === 1 && (await o.mine([...PLAIN_HISTORY, 'merge-base', '--is-ancestor', o.has[0]!, o.head])).code === 0 ? o.has[0] : undefined
  if (!over && !await alsoNeeds(slim, whole ?? o.has, under ?? (whole?.length === 1 ? whole[0] : undefined))) return null
  if (o.atMost !== undefined && (await stat(slim)).size > o.atMost) return null
  await rename(slim, o.made)
  return { bytes: (await stat(o.made)).size, left: all - own, not }
}

/** Beside the one commit of a bundle's header that its work is counted from. With that commit's own id: git writes commit subjects there, and none can hold its own id. */
const COUNTED_FROM = 'counted-from'

/** Name `shas` in the header of a bundle as commits it builds on, and mark `from`. Git's own words beside each (commit subjects) go. */
async function alsoNeeds(file: string, shas: readonly string[], from?: string): Promise<boolean> {
  const has = await bundleNeeds(file)
  if (!has) return false
  const data = await readFile(file)
  // After the first line and, in version 3, its `@` lines.
  let at = data.indexOf(10) + 1
  while (data[at] === 64) at = data.indexOf(10, at) + 1
  let end = at
  while (data[end] === 45) end = data.indexOf(10, end) + 1
  const lines = [...new Set([...shas, ...has])].map(s => `-${s} ${s === from ? `${COUNTED_FROM} ${s}` : ''}\n`)
  await writeFile(file, Buffer.concat([data.subarray(0, at), Buffer.from(lines.join('')), data.subarray(end)]))
  return true
}

/** The files that weigh the most in what was too big to send, all their versions together. None when git cannot say. */
async function largestFiles(mine: OwnGit, head: string, not: readonly string[]): Promise<BigFile[]> {
  const w = without(not)
  const list = await mine([...PLAIN_HISTORY, 'rev-list', '--objects', ...w.args, head], w.stdin)
  if (list.code !== 0) return []
  const sizes = await mine(['cat-file', '--batch-check=%(objecttype) %(objectsize:disk) %(rest)'], `${list.stdout}\n`)
  if (sizes.code !== 0) return []
  const by = new Map<string, number>()
  for (const l of sizes.stdout.split('\n')) {
    const m = /^blob (\d+) (.+)$/.exec(l)
    if (m) by.set(m[2]!, (by.get(m[2]!) ?? 0) + Number(m[1]))
  }
  return [...by].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([path, bytes]) => ({ path: cleanPath(path, 60).replace(/[[\]]/g, '?'), bytes }))
}

/**
 * Put a helper's checkout at the commits it is to review (workers/job-helper.ts): `file` holds branch `job/<parent>` of the job that
 * made them. Run by the worker before the helper starts, with the checkout at the commit they build on. The bundle and the checkout
 * are untrusted bytes, so git runs in the sandbox (`git`: tests only). Returns why it could not, or null.
 */
export async function applyStart(o: { jobDir: string; parent: string; commit: string; file: string; readDeny: string[]; git?: BundleGit }): Promise<string | null> {
  if (!JOB_ID_RE.test(o.parent) || !/^[0-9a-f]{40,64}$/.test(o.commit)) return 'bad job id or commit'
  if (!o.git && !sandboxKind()) return 'this computer has no sandbox to unpack them in'
  const boxed = o.git ? null : sandboxedGit({ jobDir: o.jobDir, outDir: dirname(o.file), readDeny: o.readDeny })
  // The one local file it reads is this bundle.
  const git: BundleGit = o.git ?? ((args, c) => boxed!(['-c', 'protocol.file.allow=always', ...args], c))
  const got = await fetchJobBundle({ bundleFile: o.file, jobId: o.parent, repoDir: o.jobDir, git })
  if (!got.ok) return got.error
  if (got.branches.length !== 1 || got.branches[0]!.sha !== o.commit) return 'the commits are not the ones it was started for'
  const co = await git(['checkout', '--quiet', '--detach', '--force', o.commit, '--'], { cwd: o.jobDir })
  if (co.code !== 0) return `git checkout failed: ${lastLine(co.stderr || co.stdout) || `exit ${co.code}`}`
  const at = await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: o.jobDir })
  return at.stdout.trim() === o.commit ? null : 'the checkout is not at the commit to review'
}

/**
 * After applyStart, for a job that goes on from another's commits: is `base`, the commit it is counted from, under `commit`? With
 * `from` it is a merge commit that only came in the bundle, and `upstream` is what it was made of.
 */
export async function startedAt(o: { jobDir: string; base: string; commit: string; from?: string; file: string; readDeny: string[]; git?: BundleGit }): Promise<{ ok: true; upstream?: { from: string; main: string } } | { ok: false; why: string }> {
  const git = o.git ?? sandboxedGit({ jobDir: o.jobDir, outDir: dirname(o.file), readDeny: o.readDeny })
  if ((await git(['merge-base', '--is-ancestor', o.base, o.commit], { cwd: o.jobDir })).code !== 0) return { ok: false, why: 'they are not on top of the commit they are counted from' }
  if (!o.from) return { ok: true }
  const p = (await git(['rev-list', '--parents', '-n', '1', o.base], { cwd: o.jobDir })).stdout.trim().split(' ')
  return p.length === 3 && p[1] === o.from ? { ok: true, upstream: { from: o.from, main: p[2]! } } : { ok: false, why: 'the merge they are counted from is not the one the first job started on' }
}

/** A bundle's header, up to the empty line. Null when it is no bundle. */
async function bundleHeader(file: string): Promise<string[] | null> {
  const fh = await open(file, 'r').catch(() => null)
  if (!fh) return null
  try {
    const buf = Buffer.alloc(1024 * 1024)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    const text = buf.toString('latin1', 0, bytesRead)
    const end = text.indexOf('\n\n')
    if (end < 0 || !/^# v[23] git bundle\n/.test(text)) return null
    return text.slice(0, end).split('\n')
  } finally { await fh.close().catch(() => {}) }
}

/** The commits a bundle builds on and does not hold, from its header. Null when it is no bundle. */
export async function bundleNeeds(file: string): Promise<string[] | null> {
  return (await bundleHeader(file))?.flatMap(l => /^-([0-9a-f]{40}(?:[0-9a-f]{24})?)(?: |$)/.exec(l)?.[1] ?? []) ?? null
}

/** Of those, the one its work is counted from, when the worker that left commits out of it said so (slimBundle). */
export async function bundleCountedFrom(file: string): Promise<string | null> {
  const said = new RegExp(`^-([0-9a-f]{40}(?:[0-9a-f]{24})?) ${COUNTED_FROM} \\1$`)
  return (await bundleHeader(file))?.map(l => said.exec(l)?.[1]).find(Boolean) ?? null
}

const mbWords = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`
/** What was too big: how many commits, and the largest files among them. */
export function tooBigWords(made: Extract<MadeBundle, { kind: 'toobig' }>): string {
  const own = made.commits - (made.left ?? 0)
  return `${mbWords(made.bytes)}, over the ${BUNDLE_MAX_BYTES / 1024 / 1024} MB limit: ${commitsWords(own)}${made.left ? `, without the ${made.left} the repo's remote has` : ''}${made.largest?.length ? `; the largest files are ${made.largest.map(f => `${f.path} (${mbWords(f.bytes)})`).join(', ')}` : ''}`
}

/** Why a repo job's commits did not come back, in one plain sentence, or null when nothing was lost. */
export function bundleLostWhy(made: MadeBundle, sent: { ok: true } | { ok: false; error: string } | null, secrets: string[] = [], kept?: KeptCheckout | null): string | null {
  const w = bundleLostRaw(made, sent)
  // Masked whole, then cut.
  return w ? cleanText(redactSecrets(maskSecrets(`${w}. ${keptWords(kept)}${gitWarning(made, kept)}`), secrets), 500) : null
}
function bundleLostRaw(made: MadeBundle, sent: { ok: true } | { ok: false; error: string } | null): string | null {
  if (made.kind === 'failed') return `the worker could not pack the commits: ${made.why}`
  if (made.kind === 'toobig') return `the commits were too big to send (${tooBigWords(made)})`
  if (made.kind === 'ok' && sent && !sent.ok) return `the primary did not take the commits: ${sent.error}`
  return null
}

/** Where a checkout was kept on the worker after its commits could not be sent. */
export interface KeptCheckout { computer: string; dir: string; days: number }
export const KEEP_DAYS = 3
export const keptWords = (k?: KeptCheckout | null): string => k
  ? `The checkout was kept on ${k.computer} at ${k.dir} for ${k.days} days.`
  : 'The checkout could not be kept, so the commits are lost.'

/** Commits that were not packed may come from a `.git` that was refused: a person must not run git there either. */
const gitWarning = (made: MadeBundle, kept?: KeptCheckout | null): string => made.kind === 'failed' && kept ? " Do not run git in it: its settings and hooks are the job's. To get the work, copy only plain files out of it, no links and no .git folder." : ''

/** What the result text says about the commits of a job that had a repo (empty when it added none). */
export function bundleNote(made: MadeBundle, sent: { ok: true } | { ok: false; error: string } | null, jobId: string, kept?: KeptCheckout | null): string {
  if (made.kind === 'none') return ''
  if (made.kind === 'toobig') return `\n\n[The job made ${commitsWords(made.commits)}, but they are too big (${tooBigWords(made)}), so they were NOT sent. ${keptWords(kept)} Run it again with a smaller change.]`
  if (made.kind === 'failed') return `\n\n[The job may have made commits, but they could not be packed (${made.why}). ${keptWords(kept)}${gitWarning(made, kept)}]`
  if (sent && !sent.ok) return `\n\n[The job made ${commitsWords(made.commits)}, but the primary did not take them (${sent.error}). ${keptWords(kept)}]`
  return `\n\n[${commitsWords(made.commits)} came back with this job: ${fetchCommand(jobId)}${made.unfinished ? `. ${UNFINISHED_WORDS[0]!.toUpperCase()}${UNFINISHED_WORDS.slice(1)}. Its subject starts "Unfinished:"` : ''}${made.left ? `. ${made.left} of them did not travel, because the repo's remote had them already: job fetch gets those from there` : ''}]`
}

/** Said when what a job that ran out of time had not committed did not come back, or may not have (`unsure`): why, and where it is. */
export const leftOutWords = (why: string, kept: KeptCheckout | null, unsure = false): string =>
  cleanText(maskSecrets(`The job ran out of time, and ${unsure ? `what it had not committed was sent, but the primary did not say that it arrived, so it may or may not be there (${why.slice(0, 200)}): the job's status says the last commit is unfinished when it is` : `anything it had not committed was left out: ${why.slice(0, 250)}`}. ${kept ? keptWords(kept) : 'The checkout could not be kept, so that work is lost.'}${kept ? " Do not run git in it: its settings and hooks are the job's. Copy only plain files out of it." : ''}`), 600)

/** Said when folders of a job that ran out of time did not come along, because each looks like a repository of its own: which, and where they are. */
export const skippedWords = (folders: string, kept: KeptCheckout | null): string =>
  cleanText(maskSecrets(`Changes in ${folders.slice(0, 300)} did not come back: a folder with a .git in it is a repository of its own. ${kept ? `${keptWords(kept)} Do not run git in it: its settings and hooks are the job's. Copy only plain files out of it.` : 'The checkout could not be kept, so they are lost.'}`), 700)

// ---------------------------------------------------------------- starter side: fetch into its own checkout

/** Take branch `job/<id>` out of a checkout again, only while it is at one of `shas` and nobody has it checked out. */
export async function dropJobBranch(repoDir: string, jobId: string, shas: readonly string[], git: BundleGit = realGit): Promise<void> {
  if (!JOB_ID_RE.test(jobId)) return
  const at = await git(['rev-parse', '--verify', '--quiet', `${jobRefName(jobId)}^{commit}`], { cwd: repoDir })
  if (at.code === 0 && shas.includes(at.stdout.trim())) await git(['branch', '-D', '--quiet', `job/${jobId}`], { cwd: repoDir })
}

/** Where a look at a job's commits before they land keeps them in the owner's checkout: a ref of ours, never a branch, so one that is left behind stops nothing. */
const LOOKS = 'refs/seeyourai/look/'
/** Take the refs of looks out of a checkout: one job's, or all but those `keep` names. False = git could not say or do it. */
export async function dropLooks(repoDir: string, which: { jobId: string } | { keep: (jobId: string) => boolean }): Promise<boolean> {
  const drop = async (id: string) => (await realGit(['update-ref', '--no-deref', '-d', `${LOOKS}${id}`], { cwd: repoDir })).code === 0
  if ('jobId' in which) return JOB_ID_RE.test(which.jobId) && drop(which.jobId)
  const r = await realGit(['for-each-ref', '--format=%(refname)', LOOKS], { cwd: repoDir })
  if (r.code !== 0) return false
  let ok = true
  for (const id of r.stdout.split('\n').filter(Boolean).map(l => l.trim().slice(LOOKS.length))) if (JOB_ID_RE.test(id) && !which.keep(id)) ok = await drop(id) && ok
  return ok
}

/** The commit the remote's default branch is at now, fetched into the checkout `cwd`. */
export type RemoteTip = (cwd: string, jobId: string, signal?: AbortSignal) => Promise<{ ok: true; sha: string } | { ok: false; error: string }>
/**
 * Asks the remote which branch is its default and fetches that one, with the owner's own sign-in, into a ref of ours that is taken
 * away again: a remote-tracking ref in the checkout may be old, or not be there. Hooks are off (a repo can set core.hooksPath to its own files).
 */
export const remoteDefaultTip = async (cwd: string, jobId: string, signal?: AbortSignal, remote = 'origin'): Promise<{ ok: true; sha: string } | { ok: false; error: string }> => {
  if (!JOB_ID_RE.test(jobId)) return { ok: false, error: 'not a job id' }
  const own = (args: string[]) => execGroup(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], {
    cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, timeoutMs: GIT_TIMEOUT_MS, ...(signal ? { signal } : {}),
  })
  const said = await own(['ls-remote', '--symref', '--', remote, 'HEAD'])
  const branch = /^ref: (refs\/heads\/[^\s:*?[\\^~]+)\tHEAD$/m.exec(said.stdout)?.[1]
  if (said.code !== 0 || !branch) return { ok: false, error: lastLine(said.stderr) || 'the remote names no default branch' }
  const ref = `refs/seeyourai/land/${jobId}`
  try {
    const f = await own(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--', remote, `+${branch}:${ref}`])
    if (f.code !== 0) return { ok: false, error: lastLine(f.stderr) || `git fetch exit ${f.code}` }
    const at = await realGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd })
    return at.code === 0 ? { ok: true, sha: at.stdout.trim() } : { ok: false, error: 'its default branch could not be read' }
  } finally { await realGit(['update-ref', '-d', ref], { cwd }) }
}

/** Is `sha` part of the history of `tip`, in the checkout `cwd`? Anything git cannot answer (an unknown commit) is no. */
export const isAncestor = async (cwd: string, sha: string, tip: string): Promise<boolean> =>
  /^[0-9a-f]{40,64}$/.test(sha) && (await realGit(['--no-replace-objects', 'merge-base', '--is-ancestor', sha, tip], { cwd })).code === 0

/** A commit of the default branch, and which of the files asked about it changes. */
export interface TouchedCommit { sha: string; subject: string; files: string[] }
/** The most commits of the default branch looked at. */
const TOUCHED_MAX = 500

/**
 * The commits between `since` and `tip` on the default branch (its own line: a merge is one, with all it brought) that change a file
 * which `base`..`commit` changes too, newest first. A renamed file counts under both names. `since` is where it was last looked at; one that is
 * no longer part of the branch (its history was rewritten), or older than `base`, is `base` instead.
 */
export async function mainTouched(o: { repoDir: string; base: string; commit: string; since?: string; tip: string }): Promise<{ ok: true; commits: TouchedCommit[]; more: boolean } | { ok: false }> {
  const git = (args: string[]) => realGit(['--no-replace-objects', ...args], { cwd: o.repoDir })
  const how = ['--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none']
  const names = (out: string) => out.split('\0').map(f => f.replace(/^\n+/, '')).filter(Boolean)
  const from = o.since && await isAncestor(o.repoDir, o.since, o.tip) && !await isAncestor(o.repoDir, o.since, o.base) ? o.since : o.base
  const mine = await git(['diff', ...how, o.base, o.commit])
  const list = await git(['rev-list', '--first-parent', `--max-count=${TOUCHED_MAX + 1}`, `${from}..${o.tip}`])
  const all = await git(['diff', ...how, from, o.tip])
  if (mine.code !== 0 || list.code !== 0 || all.code !== 0) return { ok: false }
  const own = new Set(names(mine.stdout))
  const shas = list.stdout.split('\n').filter(Boolean)
  // The usual case, said by one look: nothing of ours is different there.
  if (!shas.length || !names(all.stdout).some(f => own.has(f))) return { ok: true, commits: [], more: false }
  const commits: TouchedCommit[] = []
  for (const sha of shas.slice(0, TOUCHED_MAX)) {
    const d = await git(['diff', ...how, `${sha}^1`, sha])
    if (d.code !== 0) return { ok: false }
    const files = names(d.stdout).filter(f => own.has(f))
    if (!files.length) continue
    const s = await git(['show', '-s', '--format=%s', sha])
    commits.push({ sha, subject: s.stdout.trim(), files })
  }
  return { ok: true, commits, more: shas.length > TOUCHED_MAX }
}

/**
 * One commit with exactly the files of `commit`, on top of `base`, with the message in `messageFile`; no branch moves. Made by git
 * plumbing: no hook, no filter, nothing of the repo is run or checked out. The author is who commits in this checkout.
 */
export async function squashCommit(o: { repoDir: string; commit: string; base: string; messageFile: string }): Promise<{ ok: true; sha: string } | { ok: false; error: string }> {
  const who = async (key: string) => (await execCapture(['git', 'config', '--get', key], { cwd: o.repoDir })).stdout.trim()
  const [name, email] = [await who('user.name'), await who('user.email')]
  const env = {
    ...safeEnv(), GIT_NO_REPLACE_OBJECTS: '1',
    ...(name && email ? { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email } : {}),
  }
  const git = (args: string[]) => execCapture(['git', ...safeGitArgs(), '-c', 'i18n.commitEncoding=UTF-8', ...args], { cwd: o.repoDir, env, timeoutMs: GIT_TIMEOUT_MS })
  const trees = await git(['rev-parse', '--verify', `${o.commit}^{tree}`])
  const old = await git(['rev-parse', '--verify', `${o.base}^{tree}`])
  const tree = trees.stdout.trim()
  if (trees.code !== 0 || old.code !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) return { ok: false, error: 'their files could not be read' }
  if (tree === old.stdout.trim()) return { ok: false, error: 'together they change nothing' }
  const made = await git(['commit-tree', tree, '-p', o.base, '-F', o.messageFile])
  const sha = made.stdout.trim()
  if (made.code !== 0 || !/^[0-9a-f]{40,64}$/.test(sha)) return { ok: false, error: lastLine(made.stderr) || `git commit-tree exit ${made.code}` }
  // Read back from the new commit itself: the reviewed files, and one parent.
  const is = await git(['rev-parse', `${sha}^{tree}`, `${sha}^@`])
  return is.code === 0 && is.stdout === `${tree}\n${o.base}` ? { ok: true, sha } : { ok: false, error: 'the one commit does not hold what was reviewed' }
}

/** Move branch `job/<id>` from one commit to another; false when it was not at `from`. */
export const moveJobBranch = async (repoDir: string, jobId: string, from: string, to: string): Promise<boolean> =>
  JOB_ID_RE.test(jobId) && (await realGit(['update-ref', jobRefName(jobId), to, from], { cwd: repoDir })).code === 0

/** A repo URL reduced to host/path so https, ssh and scp forms of one repo compare equal. */
export function repoKey(url: string): string {
  let u = url.trim()
  const scp = /^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):(.+)$/.exec(u)
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = `ssh://${scp[1]}/${scp[2]}`
  try {
    const p = new URL(u)
    return `${p.hostname.toLowerCase()}/${p.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').toLowerCase()}`
  } catch { return u.toLowerCase().replace(/\.git$/, '') }
}

export interface FetchedBranch { branch: string; sha: string }

/** `git fetch <remote>` in the person's own checkout: what they would type, with their own credentials; no https password prompt (ssh may still ask for a key passphrase at their own terminal). */
export type RemoteFetch = (cwd: string, remote: string, /** The commits that are missing. */ shas?: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>
export const fetchFromRemote: RemoteFetch = async (cwd, remote, shas) => {
  const r = await execCapture(['git', 'fetch', '--no-tags', '--no-recurse-submodules', '--quiet', remote], {
    cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, timeoutMs: GIT_TIMEOUT_MS,
  })
  if (r.code !== 0 || !shas?.length) return r
  // A checkout that follows only some branches does not get the others' commits that way: what is still missing is asked for by id.
  const there = await Promise.all(shas.map(async s => (await realGit(['cat-file', '-e', `${s}^{commit}`], { cwd })).code === 0))
  const still = shas.filter((_, i) => !there[i])
  if (still.length) await fetchMissing()(cwd, remote, still)
  return r
}
/** For a landing: exactly the missing commits, with the owner's sign-in and hooks off, as remoteDefaultTip. No ref of the checkout moves. */
export const fetchMissing = (signal?: AbortSignal): RemoteFetch => (cwd, remote, shas) => shas?.length
  ? execGroup(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--', remote, ...shas], {
    cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, timeoutMs: GIT_TIMEOUT_MS, ...(signal ? { signal } : {}),
  })
  : Promise.resolve({ code: 1, stdout: '', stderr: 'which commits are missing is not known' })
const FETCH_FIRST = 'run git fetch in this checkout first, then try again'
/** The most commits named in the command that gets them. */
const NAMED_MAX = 10

/** The remote to bring the checkout up to date from: the one that is the job's repo, else origin, else the only one. */
async function ownRemote(git: BundleGit, cwd: string, expectRepo?: string): Promise<string | null> {
  const r = await git(['remote'], { cwd })
  const names = r.code === 0 ? r.stdout.split('\n').map(x => x.trim()).filter(x => /^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(x)) : []
  if (expectRepo) {
    for (const n of names) {
      const u = await git(['remote', 'get-url', n], { cwd })
      if (u.code === 0 && repoKey(u.stdout.trim()) === repoKey(expectRepo)) return n
    }
  }
  return names.includes('origin') ? 'origin' : names.length === 1 ? names[0]! : null
}

/**
 * Write a job's bundle into the checkout `repoDir` as branch `job/<id>` (plus `job/<id>-<name>`). Hooks are off, no network protocol
 * is allowed and the checkout's own `core.sshCommand` / `insteadOf` are neutralised; only the refs checkBundleRefs lets through are
 * written, each by an explicit name and never forced, so main and the branch checked out are not touched. `repoDir` must BE a
 * checkout (its top folder, or with `allowSubdir` any folder inside one) and is never created. `expectRepo`: the job's --repo URL;
 * when given, the checkout's `origin` must be that repo. Fetching the same bundle again is a no-op.
 * `look`: no branch is written; the job's one branch goes to its look ref instead, over whatever is there (dropLooks takes it away).
 */
export async function fetchJobBundle(o: { bundleFile: string; jobId: string; repoDir: string; expectRepo?: string; allowSubdir?: boolean; look?: true; git?: BundleGit; remoteFetch?: RemoteFetch }): Promise<{ ok: true; branches: FetchedBranch[] } | { ok: false; error: string }> {
  const git = o.git ?? realGit
  if (!JOB_ID_RE.test(o.jobId)) return { ok: false, error: 'not a job id' }
  const head = await inspectBundle(o.bundleFile, o.jobId, o.git)
  if (!head.ok) return { ok: false, error: `refused: ${head.error}` }
  const real = await realpath(o.repoDir).catch(() => null)
  if (!real || !(await stat(real).then(s => s.isDirectory(), () => false))) return { ok: false, error: `${o.repoDir} is not a folder` }
  const top = await git(['rev-parse', '--show-toplevel'], { cwd: real })
  const bare = top.code !== 0 ? await git(['rev-parse', '--is-bare-repository', '--absolute-git-dir'], { cwd: real }) : null
  const bareDir = bare && bare.code === 0 && bare.stdout.split('\n')[0]?.trim() === 'true' ? await realpath(bare.stdout.split('\n')[1]?.trim() ?? '').catch(() => null) : null
  const root = top.code === 0 ? await realpath(top.stdout.trim()).catch(() => null) : bareDir
  if (!root) return { ok: false, error: `${o.repoDir} is not a git checkout` }
  if (root !== real && !o.allowSubdir) return { ok: false, error: `${o.repoDir} is inside the checkout ${root}, not the checkout itself: name its top folder` }
  const cwd = root
  if (o.expectRepo) {
    const origin = await git(['remote', 'get-url', 'origin'], { cwd })
    if (origin.code !== 0 || repoKey(origin.stdout.trim()) !== repoKey(o.expectRepo)) {
      return { ok: false, error: `this checkout's origin is not the job's repo; run it inside a checkout of that repo, or name one with --into <dir>` }
    }
  }
  let v = await git(['bundle', 'verify', o.bundleFile], { cwd })
  // The commit the job started from is not here: usually this checkout is only behind its remote. Fetch once (with
  // `remoteFetch`, the person's own git, which the rest of this function never uses) and check again.
  const missingStart = (r: typeof v) => r.code !== 0 && /prerequisite/i.test(`${r.stderr}\n${r.stdout}`)
  const needs = missingStart(v) ? await bundleNeeds(o.bundleFile) ?? [] : []
  // Only the ids, out of the header: what git prints beside them are the commits' own words.
  const lacking = (r: typeof v) => { const said = new Set(`${r.stderr}\n${r.stdout}`.match(/\b[0-9a-f]{40,64}\b/g)); return needs.filter(s => said.has(s)) }
  const missing = (r: typeof v, tried?: string, remote = 'origin') => {
    const why = tried ? ` (${tried})` : ''
    if (needs.length < 2) return `this checkout does not have the commit the job started from${why}: ${FETCH_FIRST}`
    const shas = lacking(r)
    if (!shas.length) return `this checkout does not have the whole history of the commits this work builds on${why}: ${FETCH_FIRST}`
    return `nothing was fetched: this checkout does not have ${shas.length} of the ${needs.length} commits this work builds on. They were left out as commits the remote has${why}. Run this in the checkout, then try again: git fetch ${remote} ${shas.slice(0, NAMED_MAX).join(' ')}${shas.length > NAMED_MAX ? ` (and ${shas.length - NAMED_MAX} more, named the next time)` : ''}. If the remote does not have them, part of the work is missing`
  }
  if (missingStart(v) && o.remoteFetch) {
    const remote = await ownRemote(git, cwd, o.expectRepo)
    const fetched = remote ? await o.remoteFetch(cwd, remote, lacking(v)) : null
    if (fetched && fetched.code === 0) v = await git(['bundle', 'verify', o.bundleFile], { cwd })
    if (missingStart(v)) {
      const tried = !remote ? 'this checkout has no remote to fetch from' : fetched && fetched.code !== 0 ? `git fetch ${remote} failed: ${lastLine(fetched.stderr || fetched.stdout)}` : `it is still missing after git fetch ${remote}`
      return { ok: false, error: missing(v, tried, remote ?? undefined) }
    }
  }
  if (missingStart(v)) return { ok: false, error: missing(v) }
  if (v.code !== 0) return { ok: false, error: `the bundle does not fit this checkout (does it have the commit the job started from?): ${lastLine(v.stderr || v.stdout)}` }
  const branches = head.refs.map(r => ({ branch: r.ref.replace(/^refs\/heads\//, ''), sha: r.sha, ref: r.ref }))
  if (o.look && branches.length !== 1) return { ok: false, error: 'the bundle holds more than the job\'s own branch' }
  const existing: string[] = []
  for (const b of o.look ? [] : branches) {
    const cur = await git(['rev-parse', '--verify', '--quiet', `${b.ref}^{commit}`], { cwd })
    if (cur.code === 0 && cur.stdout.trim() !== b.sha) existing.push(b.branch)
  }
  if (existing.length) return { ok: false, error: `${existing.join(', ')} already exists here at a different commit: delete or rename it first` }
  const f = await git([
    '-c', 'transfer.fsckObjects=true', '-c', 'fetch.fsckObjects=true', '-c', 'fetch.recurseSubmodules=false',
    'fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-gc', '--', o.bundleFile, ...branches.map(b => (o.look ? `+${b.ref}:${LOOKS}${o.jobId}` : `${b.ref}:${b.ref}`)),
  ], { cwd })
  if (f.code !== 0) return { ok: false, error: `git fetch failed: ${lastLine(f.stderr || f.stdout)}` }
  return { ok: true, branches: branches.map(b => ({ branch: b.branch, sha: b.sha })) }
}
