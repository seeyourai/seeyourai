// What a job that ran out of time had not committed, made into ONE last commit marked "Unfinished:" (docs/WORKERS.md).
//
// Run by the worker, outside the sandbox's job, after the job's processes are stopped, inside makeJobBundle. The checkout is
// untrusted, so everything is written in the worker's own packing repository (its own index, objects and config): nothing is
// written in the checkout, and no config, hook or filter of the job's repository is read by these calls. Nor of a repository INSIDE
// the checkout: `git add -A` would run `git status` in every submodule, and that runs the filters its .git/config names. So the
// submodules leave the index first, and only files named one by one are added.

import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { secretByNameInWork, secretsInWork } from '../brain/secret-files.ts'
import { readBlobsWith } from '../lib/core/git.ts'
import { redactSecrets } from '../lib/core/redact-secrets.ts'
import type { BundleGit } from './job-bundle.ts'
import { isEmpty, sandboxName } from './sandbox-leftovers.ts'

/** How long making the commit may take in all, so that ending the job is never held up for longer. */
export const UNFINISHED_MS = 20_000
/** The most files one unfinished commit may hold. */
export const UNFINISHED_MAX_FILES = 5_000
/** The checkout's own exclude list is read up to this size. */
const EXCLUDE_MAX_BYTES = 256 * 1024
/** The most bytes read: `capture` of what one git call says (a call that says more is ended, and there is no unfinished commit), `old` of what one file held before, `oldTotal` of that for all files. */
export interface UnfinishedLimits { capture: number; old: number; oldTotal: number; /** The most folders asked whether they are a repository of their own. */ folders: number }
export const UNFINISHED_LIMITS: UnfinishedLimits = { capture: 32 * 1024 * 1024, old: 1024 * 1024, oldTotal: 64 * 1024 * 1024, folders: 20_000 }
/** The most secrets asked for in what files held before, a secret counted once for each file that has it; with more there is no unfinished commit. */
const SECRETS_MAX = 1_000
/** Files' contents are read this much at a time; one that is larger alone, and the new ones are at most the bundle's limit together. */
const READ_AT_ONCE = 8 * 1024 * 1024
/** What every such commit's subject starts with. */
export const UNFINISHED_PREFIX = 'Unfinished:'

/** `skipped`: folders with changes that were left out because each looks like a repository of its own; a few names, for the owner to read. */
export type Unfinished =
  | { kind: 'none'; skipped?: string }
  | { kind: 'made'; sha: string; skipped?: string }
  | { kind: 'refused'; why: string }

const SHA = /^[0-9a-f]{40,64}$/
const list = (s: string): string[] => s.split('\0').filter(Boolean)
const named = (paths: string[]): string => `${paths.slice(0, 3).map(p => JSON.stringify(p.slice(0, 80))).join(', ')}${paths.length > 3 ? ` and ${paths.length - 3} more` : ''}`

/** Names in groups short enough for one command line: 60,000 characters and one name at most. */
function* batches(words: string[]): Generator<string[]> {
  let group: string[] = [], size = 0
  for (const w of words) {
    if (group.length && size + w.length > 60_000) { yield group; group = []; size = 0 }
    group.push(w)
    size += w.length + 1
  }
  if (group.length) yield group
}

/** Folders at the top of the checkout that are the worker's, and the one Claude Code's sandbox makes: never the job's work, whatever git says (a repo's .gitignore can bring them back). */
const OURS = /^\.seeyourai-[^/]*(\/|$)|(^|\/)\.claude\/\.cc-writes(\/|$)/i

/** A file is looked at in pieces of this many bytes, each with the start of the next, which is longer than any secret but a hostile one (that is found by its start). */
const PIECE = 4 * 1024 * 1024
const OVERLAP = 64 * 1024

/**
 * One piece of a blob (one character a byte) after another, as each text a secret in it could be read from: as UTF-8; and when it holds NUL
 * bytes, also without them (ASCII with two bytes a letter), and as UTF-16 of either order. A NUL is no letter, so in the first a word ends
 * at it. Nothing else is taken out. At most one piece's text is held at a time.
 */
function* textsOf(bytes: string): Generator<string> {
  for (let at = 0; at === 0 || at < bytes.length; at += PIECE) {
    const raw = Buffer.from(bytes.slice(at, at + PIECE + OVERLAP), 'latin1')
    const text = raw.toString('utf8')
    yield text
    if (!text.includes('\0')) continue
    yield text.replaceAll('\0', '')
    const pairs = raw.subarray(0, raw.length & ~1)
    yield pairs.toString('utf16le')
    yield pairs.swap16().toString('utf16le')
  }
}

interface Change { path: string; blob: string; oldBlob: string }
type ReadBlobs = (ids: string[], max: number, each: (id: string, bytes: string | null) => Promise<void>) => Promise<void>
const hashOf = (f: { kind: string; value: string }): string => createHash('sha256').update(`${f.kind}\n${f.value}`).digest('base64')

/** Why there is no unfinished commit. */
class Failed extends Error {}

/**
 * Throws Failed when a changed file holds a secret it did not hold before, or one the job was given. `read` shows blobs of at most `max`
 * bytes, else null. What a file held before is read only when it holds a secret now, and only up to `limits.old` (over that, its secrets
 * count as new) and `limits.oldTotal` for all files. No text and no secret is kept: only hashes, SECRETS_MAX at most.
 */
async function refuseSecrets(changes: Change[], given: readonly string[], read: ReadBlobs, limits: UnfinishedLimits, tick: () => Promise<void>): Promise<void> {
  const looks = (paths: string[], what: string) => new Failed(`a file looks like it holds a secret: ${named(paths)} (${what})`)
  /** New blob -> the files that have it now. Bounded: every changed file once, UNFINISHED_MAX_FILES at most. */
  const now = new Map<string, Change[]>()
  for (const c of changes) { const same = now.get(c.blob); if (same) same.push(c); else now.set(c.blob, [c]) }
  /** Old blob -> hash of a secret a file has now -> which files. Bounded: SECRETS_MAX of a file and a secret in all, whoever shares a blob. */
  const asked = new Map<string, Map<string, { kind: string; paths: string[] }>>()
  let count = 0
  await read([...now.keys()], Infinity, async (id, bytes) => {
    const files = now.get(id)!
    /** Of this blob alone, and never more than are counted. */
    const seen = new Set<string>()
    for (const text of textsOf(bytes!)) {
      await tick()
      // What the log takes out of the job's words (its key, its bridge's), found by the same function.
      if (redactSecrets(text, given) !== redactSecrets(text)) throw looks(files.map(c => c.path), 'a secret this job was given')
      for (const f of secretsInWork(text)) {
        const h = hashOf(f)
        if (seen.has(h)) continue
        seen.add(h)
        count += files.length
        if (count > SECRETS_MAX) throw looks(files.map(c => c.path), `with it over ${SECRETS_MAX} of them`)
        for (const c of files) {
          const of = asked.get(c.oldBlob) ?? new Map<string, { kind: string; paths: string[] }>()
          const one = of.get(h) ?? { kind: f.kind, paths: [] }
          one.paths.push(c.path)
          asked.set(c.oldBlob, of.set(h, one))
        }
      }
    }
  })
  // Each old text is read, the secrets it had are ticked off, and it is let go: what is left is new.
  let total = 0
  await read([...asked.keys()].filter(id => !/^0+$/.test(id)), limits.old, async (id, bytes) => {
    if (bytes === null) return
    total += bytes.length
    if (total > limits.oldTotal) throw new Failed(`the changed files held too much before to tell a new secret from an old one (over ${(limits.oldTotal / 1024 / 1024).toFixed(1)} MB)`)
    for (const text of textsOf(bytes)) {
      await tick()
      for (const f of secretsInWork(text)) asked.get(id)!.delete(hashOf(f))
    }
  })
  const left = [...asked.values()].flatMap(of => [...of.values()])
  if (left.length) throw looks([...new Set(left.flatMap(l => l.paths))], [...new Set(left.map(l => l.kind))].join(', '))
}

/**
 * Commit what `jobDir` holds beyond `head` (changed tracked files, and new ones git does not ignore) into the repository `own`,
 * on top of `head`; `own` must already read the job's objects. `refused`: a check said no, or it could not be done in time.
 * A repository inside the checkout is left out, and so is what a sandbox left (sandbox-leftovers.ts). Never throws.
 */
export async function commitUncommitted(o: { git: BundleGit; jobDir: string; own: string; head: string; maxBytes: number; timeoutSec: number; secrets: readonly string[]; limits: UnfinishedLimits; ms?: number }): Promise<Unfinished> {
  const deadline = Date.now() + (o.ms ?? UNFINISHED_MS)
  const refused = (why: string): Unfinished => ({ kind: 'refused', why })
  const run = async (args: string[], more: { stdin?: string; bytes?: boolean; maxBytes?: number } = {}) => {
    const left = deadline - Date.now()
    if (left <= 0) throw new Failed('it took too long')
    const r = await o.git(['-c', 'core.excludesFile=/dev/null', '-c', 'core.quotePath=false', `--git-dir=${join(o.own, '.git')}`, `--work-tree=${o.jobDir}`, ...args], { cwd: o.jobDir, isolate: true, timeoutMs: left, ...more }) // `o.git` caps what a call may say (job-bundle.ts)
    if (r.over) throw new Failed(`there is too much of it: git ${args.find(a => !a.startsWith('-'))} gave more than ${((more.maxBytes ?? o.limits.capture) / 1024 / 1024).toFixed(1)} MB`)
    if (r.code !== 0) throw new Failed(Date.now() >= deadline ? 'it took too long' : `git ${args.find(a => !a.startsWith('-'))} failed`)
    return r
  }
  const g = async (args: string[]): Promise<string> => (await run(args)).stdout
  try {
    // The checkout's own list of what is not the job's work (its tools' folders), and the worker's folders in it.
    const excludes = join(o.jobDir, '.git', 'info', 'exclude')
    if (((await lstat(excludes).catch(() => null))?.size ?? 0) > EXCLUDE_MAX_BYTES) return refused('its .git/info/exclude is too large')
    const theirs = await readFile(excludes, 'utf8').catch(() => '')
    await mkdir(join(o.own, '.git', 'info'), { recursive: true })
    await writeFile(join(o.own, '.git', 'info', 'exclude'), `${theirs}\n/.seeyourai-*/\n`)
    // Every list below is one git call's words, so `limits.capture` bytes at most (ended over it), and the lists of files are counted next.
    await g(['read-tree', o.head])
    // `mode sha stage TAB path`: the submodules' pointers are put back as they were, below.
    const links = list(await g(['ls-files', '-s', '-z'])).filter(l => l.startsWith('160000 ')).map(l => ({ sha: l.split(' ')[1]!, path: l.slice(l.indexOf('\t') + 1) }))
    for (const some of batches(links.map(l => l.path))) await g(['update-index', '--force-remove', '--', ...some])
    await g(['update-index', '-q', '--refresh']).catch(e => { if (Date.now() >= deadline) throw e }) // exits 1 when files differ
    const others = list(await g(['ls-files', '-z', '--others', '--exclude-standard'])).filter(p => !OURS.test(p))
    const said = list(await g(['diff-files', '-z', '--name-status', '--no-renames', '--ignore-submodules=all'])) // status, path, status, path
    const changed = said.flatMap((status, i) => (i % 2 || OURS.test(said[i + 1]!) ? [] : [{ status, path: said[i + 1]! }]))
    /** Is this folder of the checkout, or one above it, a repository of its own? A submodule is, with a `.git` or without. Bounded: the submodules git listed, and `limits.folders` more. */
    const repos = new Map<string, Promise<boolean>>([['.', Promise.resolve(false)], ...links.map(l => [l.path, Promise.resolve(true)] as const)])
    const inRepo = (folder: string): Promise<boolean> => {
      let is = repos.get(folder)
      if (!is && repos.size > links.length + o.limits.folders) throw new Failed(`the files are in more than ${o.limits.folders} folders`)
      if (!is) repos.set(folder, is = lstat(join(o.jobDir, folder, '.git')).then(() => true, () => inRepo(dirname(folder))))
      return is
    }
    const mine = async (p: string) => !await (repos.get(p) ?? inRepo(dirname(p)))
    // Bounded: UNFINISHED_MAX_FILES names in all (counted below, before any is added); so are `changes` and `secretNames`.
    const gone: string[] = [], paths: string[] = [], linked: string[] = []
    let bytes = 0
    const submodules = new Set(links.map(l => l.path))
    /** The outermost folders with changes in them that are left out, submodules not counted: they are where they were for whoever has the repo. */
    const skipped = new Set<string>()
    const skip = async (p: string): Promise<void> => {
      let at = p.replace(/\/$/, '')
      for (let up = dirname(at); up !== '.' && await inRepo(up); up = dirname(up)) at = up
      if (!submodules.has(at)) skipped.add(at)
    }
    const take = async (p: string, isNew: boolean): Promise<void> => {
      if (!await mine(p)) return skip(p)
      const at = join(o.jobDir, p)
      const st = await lstat(at).catch(() => null)
      // A folder where a file was is a repository of its own (git lists the files of any other).
      if (st?.isDirectory()) return skip(p)
      if (isNew && st && sandboxName(p) && await isEmpty(at, st)) return
      paths.push(p)
      if (!st?.isFile()) return
      // A second link may be one to a file the job's sandbox hid from it (as for the files a job brings back).
      if (st.nlink > 1) linked.push(p)
      bytes += st.size
    }
    // Counted before any is looked at.
    if (others.length + changed.length > UNFINISHED_MAX_FILES) return refused(`${others.length + changed.length} files were not committed, over the limit of ${UNFINISHED_MAX_FILES}`)
    // A name that ends in `/` is a repository of its own: git could only record a pointer to commits that would not come along.
    for (const p of others) await (p.endsWith('/') ? skip(p) : take(p, true))
    for (const c of changed) {
      if (c.status !== 'D') await take(c.path, false)
      else if (await mine(c.path)) gone.push(c.path)
      else await skip(c.path)
    }
    const left = skipped.size ? { skipped: named([...skipped]) } : {}
    if (!paths.length && !gone.length) return { kind: 'none', ...left }
    // Files a sparse checkout never wrote look deleted here, and the job deleted none of them.
    if (gone.length && (await lstat(join(o.jobDir, '.git', 'info', 'sparse-checkout')).catch(() => null))?.size) return refused('it is a sparse checkout, where a file that was never written looks deleted')
    if (linked.length) return refused(`${named(linked)} ${linked.length === 1 ? 'is a hard link' : 'are hard links'}`)
    if (bytes > o.maxBytes) return refused(`the files are ${(bytes / 1024 / 1024).toFixed(1)} MB, over the ${o.maxBytes / 1024 / 1024} MB limit`)
    for (const some of batches(gone)) await g(['update-index', '--force-remove', '--', ...some])
    for (const some of batches(paths)) await g(['update-index', '--add', '--', ...some])
    for (const some of batches(links.map(l => `160000,${l.sha},${l.path}`))) await g(['update-index', '--add', ...some.flatMap(l => ['--cacheinfo', l])])
    // `:oldmode newmode oldsha newsha status NUL path NUL`
    const raw = (await g(['diff-index', '--cached', '-z', '--no-renames', '--abbrev=64', o.head])).split('\0')
    // Changed files too: one that was tracked with nothing in it may hold a secret now. What was deleted is not read at all.
    const changes: Change[] = []
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const [, , oldBlob, blob, status] = raw[i]!.split(' ')
      if (status !== 'D') changes.push({ path: raw[i + 1]!, blob: blob!, oldBlob: oldBlob! })
    }
    const secretNames = changes.filter(c => secretByNameInWork(c.path)).map(c => c.path)
    if (secretNames.length) return refused(`${named(secretNames)} ${secretNames.length === 1 ? 'is a secret file by its name' : 'are secret files by their names'}`)
    // Read as git will keep them. Between two pieces this process does its other work.
    await refuseSecrets(changes.filter(c => c.blob !== c.oldBlob), o.secrets, (ids, max, each) => readBlobsWith((args, more) => run(args, { ...more, maxBytes: Math.max(o.limits.capture, o.maxBytes + READ_AT_ONCE) }), ids, max, each, READ_AT_ONCE), o.limits, async () => {
      await new Promise<void>(r => setImmediate(r))
      if (Date.now() >= deadline) throw new Failed('it took too long')
    })
    const tree = (await g(['write-tree'])).trim()
    if (tree === (await g(['rev-parse', '--verify', `${o.head}^{tree}`])).trim()) return { kind: 'none', ...left }
    const sha = (await g(['-c', 'user.name=seeyourai job', '-c', 'user.email=job@seeyourai.invalid', 'commit-tree', tree, '-p', o.head,
      '-m', `${UNFINISHED_PREFIX} the job ran out of time`,
      '-m', `The job reached its time limit of ${o.timeoutSec}s. This commit holds what it had not committed. It is not finished or checked work: read it before you use any of it.`])).trim()
    return SHA.test(sha) ? { kind: 'made', sha, ...left } : refused('git made no commit')
  } catch (e) {
    return refused(e instanceof Failed ? e.message : `it could not be done (${(e instanceof Error ? e.message : String(e)).slice(0, 120)})`)
  }
}
