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

import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, rmdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { execCapture } from '../lib/core/proc.ts'
import { runSandboxed, sandboxKind } from './job-sandbox.ts'
import { OWN_COMMONDIR } from './job-command.ts'
import { cleanText, JOB_ID_RE } from './job-store.ts'
import { redactSecrets } from '../lib/core/redact-secrets.ts'
import { parseNumstat, type DiffStat } from './diff-stat.ts'

/** The most a job's bundle may weigh. Over it the commits are not sent and the result says so (the job itself is not lost). */
export const BUNDLE_MAX_BYTES = 50 * 1024 * 1024
/** The most refs one bundle may carry (the job's HEAD, and the other branches it added). */
export const BUNDLE_MAX_REFS = 12
const GIT_TIMEOUT_MS = 120_000

export const jobBundlePath = (home: string, id: string): string => join(home, 'jobs', `${id}.bundle`)
export const jobRefName = (id: string): string => `refs/heads/job/${id}`
export const fetchCommand = (id: string): string => `seeyourai job fetch ${id}`
export const commitsWords = (n: number): string => `${n} commit${n === 1 ? '' : 's'}`

/** The line `job status` and the job's end show for a job that came back with commits. */
export const commitsReadyLine = (id: string, b: { commits: number }): string => `${commitsWords(b.commits)} ready: ${fetchCommand(id)}`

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
export type BundleGit = (args: string[], o: { cwd?: string; isolate?: boolean }) => Promise<{ code: number; stdout: string; stderr: string }>
const realGit: BundleGit = (args, o) => execCapture(['git', ...safeGitArgs({ fileOk: !o.isolate }), ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: safeEnv(o.isolate ? o.cwd : undefined), timeoutMs: GIT_TIMEOUT_MS })

/** The worker's git on a folder a job could write: it runs INSIDE a sandbox (job-sandbox.ts), never speaks to a remote, never lazy-fetches. */
export function sandboxedGit(o: { jobDir: string; outDir: string; readDeny: string[] }): BundleGit {
  return async (args, c) => {
    const env = { ...safeEnv(c.isolate ? c.cwd : undefined), TMPDIR: o.outDir } as Record<string, string>
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k]
    const r = await runSandboxed(['git', ...safeGitArgs({ fileOk: false }), ...args], { cwd: c.cwd ?? o.jobDir, readDeny: o.readDeny, writeDirs: [o.jobDir, o.outDir], env, timeoutMs: GIT_TIMEOUT_MS })
    return r.ran ? { code: r.code, stdout: r.stdout, stderr: r.stderr } : { code: 127, stdout: '', stderr: r.error }
  }
}

const lastLine = (s: string) => s.split('\n').map(l => l.trim()).filter(Boolean).slice(-2).join(' / ').slice(0, 300)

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
  | { kind: 'none' }
  | { kind: 'ok'; commits: number; bytes: number; file: string; stat?: DiffStat }
  | { kind: 'toobig'; commits: number; bytes: number; stat?: DiffStat }
  | { kind: 'failed'; why: string }

/** The commit a checkout is at (what the job was given), or null. */
export async function headOf(dir: string, git: BundleGit = realGit): Promise<string | null> {
  const r = await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: dir, isolate: true })
  return r.code === 0 && /^[0-9a-f]{40,64}$/.test(r.stdout.trim()) ? r.stdout.trim() : null
}

/** Names inside a .git that make git read another place: never expected in a job's own clone. */
const REDIRECTS = new Set(['commondir', 'gitdir', 'alternates', 'http-alternates'])
const MAX_GIT_ENTRIES = 500_000

/**
 * Is this redirecting name one that points nowhere? Either empty (a file with no bytes or a folder with no entries: what a Linux
 * sandbox can leave where it blocked a missing file), or the `.git/commondir` the worker itself made, which names this same `.git`
 * (job-command.ts makeGitDenyReal). Judged by what it holds, not by who made it: any other byte, or a second hard link, refuses.
 */
async function pointsNowhere(path: string, here: string, st: { isFile(): boolean; isDirectory(): boolean; nlink: number; size: number }): Promise<boolean> {
  if (st.isDirectory()) return (await readdir(path).catch(() => ['unreadable'])).length === 0
  if (!st.isFile() || st.nlink > 1) return false
  if (st.size === 0) return true
  return here === 'commondir' && st.size === OWN_COMMONDIR.length && await readFile(path, 'utf8').catch(() => '') === OWN_COMMONDIR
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
export async function untrustedGitDir(gitDir: string, dep: { sleep?: (ms: number) => Promise<void>; lstat?: typeof lstat; readdir?: typeof readdir } = {}): Promise<string | null> {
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
    // Files under .git/objects with more than one link (a local clone hard-links its objects): kept by dev:inode until every link is found inside the job folder.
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
        if (REDIRECTS.has(name.toLowerCase())) { // a Mac's disk reads COMMONDIR as commondir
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
      return outsideLinks(dirname(gitDir), linked, stat1, dep.readdir ?? readdir)
    }
    if (attempt >= GIT_WALK_ATTEMPTS) return lost
    await sleep(GIT_WALK_RETRY_MS * attempt)
  }
}

/**
 * A multiply-linked object file is allowed only when every one of its links lies inside the job's own folder: count them by dev:inode
 * (never following a link) and compare with the link count. One link found elsewhere (or not found) means it may be a planted link to a
 * file the sandbox hid, so it refuses.
 */
async function outsideLinks(jobDir: string, linked: Map<string, { nlink: number; found: number; where: string }>, stat1: typeof lstat, list: typeof readdir): Promise<string | null> {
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
  const why = await walk(jobDir)
  if (why) return why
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
 * Pack what the job added on top of `baseSha` (its HEAD only) into `outFile`, as the one ref `refs/heads/job/<id>`. Run by the
 * worker, outside the sandbox, after the job and everything it started has ended, in a folder the job could write: so its `.git`
 * is walked first (untrustedGitDir), git is told the one repository to use and may not look above the job's folder, and hooks,
 * fsmonitor, the global config and the network are off.
 */
export async function makeJobBundle(o: { jobDir: string; jobId: string; baseSha: string; outFile: string; maxBytes?: number; readDeny?: string[]; git?: BundleGit }): Promise<MadeBundle> {
  const max = o.maxBytes ?? BUNDLE_MAX_BYTES
  if (!JOB_ID_RE.test(o.jobId) || !/^[0-9a-f]{40,64}$/.test(o.baseSha)) return { kind: 'failed', why: 'bad job id or base commit' }
  const gitDir = join(o.jobDir, '.git')
  if (!(await lstat(gitDir).catch(() => null))) return { kind: 'none' }
  if (!o.git && !sandboxKind()) return { kind: 'failed', why: 'refused, this computer has no sandbox to pack them in' }
  const why = await untrustedGitDir(gitDir)
  if (why) return { kind: 'failed', why: `refused, ${why}` }
  await dropEmptyCommondir(gitDir)
  // Git runs in a sandbox that may write only the job's folder and this one fresh folder (the bundle is made there, then moved out).
  await mkdir(dirname(o.outFile), { recursive: true, mode: 0o700 })
  const outDir = await mkdtemp(join(dirname(o.outFile), '.pack-'))
  try {
    const git = o.git ?? sandboxedGit({ jobDir: o.jobDir, outDir, readDeny: o.readDeny ?? [] })
    const badCfg = await untrustedConfig(git, o.jobDir)
    if (badCfg) return { kind: 'failed', why: `refused, ${badCfg}` }
    const g = (args: string[]) => git(args, { cwd: o.jobDir, isolate: true })
    // Only a git that ran and answered "none" means no commits: a git that could not run is a failure, never silence.
    const hd = await g(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
    const head = /^[0-9a-f]{40,64}$/.test(hd.stdout.trim()) ? hd.stdout.trim() : ''
    if (hd.code !== 0 || !head) return { kind: 'failed', why: `git could not read the checkout's HEAD: ${lastLine(hd.stderr || hd.stdout) || `exit ${hd.code}`}` }
    const cnt = await g(['rev-list', '--count', head, '--not', o.baseSha])
    if (cnt.code !== 0 || !/^\d+$/.test(cnt.stdout.trim())) return { kind: 'failed', why: `git could not count the new commits: ${lastLine(cnt.stderr || cnt.stdout) || `exit ${cnt.code}`}` }
    const commits = Number(cnt.stdout.trim())
    if (commits === 0) return { kind: 'none' }
    // What the commits changed, in counts only (never contents): the job's HEAD against the commit it was given. Not worked out = left out, never a guess.
    const ns = await g(['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', o.baseSha, head, '--'])
    const stat = ns.code === 0 ? parseNumstat(ns.stdout) : undefined
    const name = jobRefName(o.jobId)
    let u = await g(['update-ref', name, head])
    if (u.code !== 0) {
      // A branch the job made can block the name (a branch `job` blocks `job/<id>`, and the other way round). Drop only that
      // blocking name: the commit itself is already known by its id and is what gets packed.
      const refs = await g(['for-each-ref', '--format=%(refname)', 'refs/heads/job'])
      for (const r of refs.stdout.split('\n').map(x => x.trim()).filter(Boolean)) {
        if (r === 'refs/heads/job' || r.startsWith(`${name}/`)) await g(['update-ref', '-d', r])
      }
      u = await g(['update-ref', name, head])
    }
    if (u.code !== 0) return { kind: 'failed', why: `could not name ${name}: ${lastLine(u.stderr)}` }
    const made = join(outDir, 'job.bundle')
    const b = await g(['bundle', 'create', made, name, '--not', o.baseSha])
    if (b.code !== 0) return { kind: 'failed', why: lastLine(b.stderr || b.stdout) || `git bundle exit ${b.code}` }
    // What the sandbox wrote is untrusted bytes: a regular file, within the size cap, whose header holds only this job's branch.
    const st = await lstat(made).catch(() => null)
    if (!st || !st.isFile()) return { kind: 'failed', why: 'no bundle was made' }
    if (st.size > max) return { kind: 'toobig', commits, bytes: st.size, ...(stat ? { stat } : {}) }
    const seen = await inspectBundle(made, o.jobId)
    if (!seen.ok) return { kind: 'failed', why: `the bundle was refused: ${seen.error}` }
    await rm(o.outFile, { force: true })
    await rename(made, o.outFile)
    return { kind: 'ok', commits, bytes: st.size, file: o.outFile, ...(stat ? { stat } : {}) }
  } finally { await rm(outDir, { recursive: true, force: true }).catch(() => {}) }
}

/** Why a repo job's commits did not come back, in one plain sentence, or null when nothing was lost. */
export function bundleLostWhy(made: MadeBundle, sent: { ok: true } | { ok: false; error: string } | null, secrets: string[] = [], kept?: KeptCheckout | null): string | null {
  const w = bundleLostRaw(made, sent)
  return w ? redactSecrets(cleanText(`${w}. ${keptWords(kept)}${gitWarning(made, kept)}`, 500), secrets) : null
}
function bundleLostRaw(made: MadeBundle, sent: { ok: true } | { ok: false; error: string } | null): string | null {
  if (made.kind === 'failed') return `the worker could not pack the commits: ${made.why}`
  if (made.kind === 'toobig') return `the commits were too big to send (${(made.bytes / 1024 / 1024).toFixed(1)} MB, over the ${BUNDLE_MAX_BYTES / 1024 / 1024} MB limit)`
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
const gitWarning = (made: MadeBundle, kept?: KeptCheckout | null): string => made.kind === 'failed' && kept ? " Do not run git in it: its settings and hooks are the job's." : ''

/** What the result text says about the commits of a job that had a repo (empty when it added none). */
export function bundleNote(made: MadeBundle, sent: { ok: true } | { ok: false; error: string } | null, jobId: string, kept?: KeptCheckout | null): string {
  if (made.kind === 'none') return ''
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`
  if (made.kind === 'toobig') return `\n\n[The job made ${commitsWords(made.commits)}, but the bundle is ${mb(made.bytes)}, over the ${mb(BUNDLE_MAX_BYTES)} limit, so they were NOT sent. ${keptWords(kept)} Run it again with a smaller change.]`
  if (made.kind === 'failed') return `\n\n[The job may have made commits, but they could not be packed (${made.why}). ${keptWords(kept)}${gitWarning(made, kept)}]`
  if (sent && !sent.ok) return `\n\n[The job made ${commitsWords(made.commits)}, but the primary did not take them (${sent.error}). ${keptWords(kept)}]`
  return `\n\n[${commitsWords(made.commits)} came back with this job: ${fetchCommand(jobId)}]`
}

// ---------------------------------------------------------------- starter side: fetch into its own checkout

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
export type RemoteFetch = (cwd: string, remote: string) => Promise<{ code: number; stdout: string; stderr: string }>
export const fetchFromRemote: RemoteFetch = (cwd, remote) => execCapture(['git', 'fetch', '--no-tags', '--no-recurse-submodules', '--quiet', remote], {
  cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, timeoutMs: GIT_TIMEOUT_MS,
})
const FETCH_FIRST = 'run git fetch in this checkout first, then try again'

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
 */
export async function fetchJobBundle(o: { bundleFile: string; jobId: string; repoDir: string; expectRepo?: string; allowSubdir?: boolean; git?: BundleGit; remoteFetch?: RemoteFetch }): Promise<{ ok: true; branches: FetchedBranch[] } | { ok: false; error: string }> {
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
  if (missingStart(v) && o.remoteFetch) {
    const remote = await ownRemote(git, cwd, o.expectRepo)
    const fetched = remote ? await o.remoteFetch(cwd, remote) : null
    if (fetched && fetched.code === 0) v = await git(['bundle', 'verify', o.bundleFile], { cwd })
    if (missingStart(v)) {
      const tried = !remote ? 'this checkout has no remote to fetch from' : fetched && fetched.code !== 0 ? `git fetch ${remote} failed: ${lastLine(fetched.stderr || fetched.stdout)}` : `it is still missing after git fetch ${remote}`
      return { ok: false, error: `this checkout does not have the commit the job started from (${tried}): ${FETCH_FIRST}` }
    }
  }
  if (missingStart(v)) return { ok: false, error: `this checkout does not have the commit the job started from: ${FETCH_FIRST}` }
  if (v.code !== 0) return { ok: false, error: `the bundle does not fit this checkout (does it have the commit the job started from?): ${lastLine(v.stderr || v.stdout)}` }
  const branches = head.refs.map(r => ({ branch: r.ref.replace(/^refs\/heads\//, ''), sha: r.sha, ref: r.ref }))
  const existing: string[] = []
  for (const b of branches) {
    const cur = await git(['rev-parse', '--verify', '--quiet', `${b.ref}^{commit}`], { cwd })
    if (cur.code === 0 && cur.stdout.trim() !== b.sha) existing.push(b.branch)
  }
  if (existing.length) return { ok: false, error: `${existing.join(', ')} already exists here at a different commit: delete or rename it first` }
  const f = await git([
    '-c', 'transfer.fsckObjects=true', '-c', 'fetch.fsckObjects=true', '-c', 'fetch.recurseSubmodules=false',
    'fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-gc', '--', o.bundleFile, ...branches.map(b => `${b.ref}:${b.ref}`),
  ], { cwd })
  if (f.code !== 0) return { ok: false, error: `git fetch failed: ${lastLine(f.stderr || f.stdout)}` }
  return { ok: true, branches: branches.map(b => ({ branch: b.branch, sha: b.sha })) }
}
