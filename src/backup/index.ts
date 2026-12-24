// `seeyourai backup`: one archive of an install that a person can take with them, check, and
// restore into a new folder. The archive holds secrets (tokens, sign-in), so it is written
// readable by its owner only.
//
// In: the home's settings, sign-in and device files, each agent's declaration and data folder,
// schedules, mail and channel state. SQLite files are copied with VACUUM INTO, never raw.
// Out: agent brains in git (their own git remote: the manifest lists path, remote and HEAD; a declared
// folder with no git inside the home is carried instead, it has no other copy), caches,
// this Mac's signing key, browser profiles, node_modules, runtime files (pid, socket, lock), logs and files over a size
// cap, symlinks. Everything left out is listed in the manifest with its reason.

import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { constants as fsc } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, mkdtemp, open, readdir, readFile, readlink, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { botsDirOf, readDeclared } from '../lib/core/declared.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { execCapture } from '../lib/core/proc.ts'

export const MANIFEST_NAME = 'manifest.json'
export const MANIFEST_FORMAT = 1
const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024
const DEFAULT_MAX_LOG_BYTES = 1024 * 1024
/** Folders that are never worth carrying: rebuilt on demand, or too big for what they are. */
const REGENERABLE_DIRS = new Set(['node_modules', 'cache', '.cache', 'caches', 'browser', 'renders', 'media-renders', 'tmp', '.tmp', 'pids'])
/** Top-level folders of the home that are not carried: the installed command, brain clones, this Mac's signing key. */
const TOP_LEVEL_SKIPS: Record<string, string> = {
  bin: 'the installed command (reinstall it)',
  checkouts: 'agent brain clones (listed under brains; they have their own remote)',
  backups: 'earlier backups',
  signing: "this Mac's signing key (it never leaves the computer; `seeyourai signing on` makes a new one)",
  'computer-history': 'how busy each computer was in the last 7 days (it fills in again by itself)',
  index: 'the history index (a rebuildable copy; `seeyourai index rebuild` makes it again)',
}
const RUNTIME_FILE_RE = /\.(pid|sock|lock|stamp)$|^\.launch-gate\./
const EARLIER_ARCHIVE_RE = /^seeyourai-backup-.*\.tar\.gz$/
const SQLITE_MAGIC = 'SQLite format 3\0'

export interface ManifestFile { path: string; size: number; sha256: string; sqlite?: boolean }
export interface ManifestSkip { path: string; reason: string; size?: number }
export interface ManifestBrain { agent: string; path: string; remote: string | null; head: string | null; note?: string; /** A folder with no git, inside the home: its files are in this backup (it has no other copy). */ inBackup?: boolean }
export interface Manifest {
  format: number
  kind: 'seeyourai-backup'
  version: string
  created: string
  files: ManifestFile[]
  skipped: ManifestSkip[]
  brains: ManifestBrain[]
}

export interface CreateOpts {
  home: string
  outDir: string
  version: string
  now?: () => Date
  maxFileBytes?: number
  maxLogBytes?: number
  /** Where the working copy is made (it holds secrets while it exists). Default: the OS temp dir. */
  stagingParent?: string
  /** Called just before each file is copied, with its path in the backup (tests: something changes the home right then). */
  beforeCopy?: (rel: string) => void | Promise<void>
}

/** A write that failed because the disk (or the owner's quota) is full. Such a backup is never finished with files quietly left out. */
const isOutOfSpace = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'ENOSPC' || code === 'EDQUOT' || code === 'SQLITE_FULL' || /database or disk is full/i.test(err instanceof Error ? err.message : '')
}
class DiskFullError extends Error {
  constructor(rel: string, err: unknown) {
    super(`the disk is full: ${rel} could not be copied (${(err as NodeJS.ErrnoException).code ?? (err instanceof Error ? err.message : String(err))}); no archive was made. Free some space and run it again.`)
  }
}
/** Stop the whole backup when a copy failed for lack of space; any other failure is the caller's to list. */
const stopIfFull = (rel: string, err: unknown): void => {
  if (err instanceof DiskFullError) throw err
  if (isOutOfSpace(err)) throw new DiskFullError(rel, err)
}
const isGone = (err: unknown): boolean => (err as NodeJS.ErrnoException | null)?.code === 'ENOENT'
const GONE = 'removed or renamed while the backup ran (not in this backup)'

export interface CreateResult { archive: string; manifest: Manifest }

const sha256 = async (path: string): Promise<string> => {
  const h = createHash('sha256')
  const fd = await open(path, 'r')
  try {
    const buf = Buffer.alloc(1 << 20)
    for (;;) {
      const { bytesRead } = await fd.read(buf, 0, buf.length, null)
      if (!bytesRead) break
      h.update(buf.subarray(0, bytesRead))
    }
  } finally {
    await fd.close()
  }
  return h.digest('hex')
}

async function isSqlite(path: string, size: number): Promise<boolean> {
  if (size < 100) return false
  const fd = await open(path, 'r')
  try {
    const buf = Buffer.alloc(16)
    await fd.read(buf, 0, 16, 0)
    return buf.toString('latin1') === SQLITE_MAGIC
  } finally {
    await fd.close()
  }
}

/** A copy of a SQLite file that is consistent even while something writes to it. */
function snapshotSqlite(src: string, dest: string): void {
  const db = new Database(src, { readonly: true })
  try {
    db.run('PRAGMA busy_timeout = 5000')
    db.run('VACUUM INTO ?', [dest])
  } finally {
    db.close()
  }
}

/** A remote URL with no username, password, query or fragment. One that does not parse is kept only if it is plain scp style (user@host:path) or a local path (a remote on this computer or a mounted disk, which carries no credentials); anything else is blanked. */
export function stripCredentials(url: string): string {
  if (/^(\/|~\/)[^\s:@?#]*$/.test(url)) return url
  try {
    const u = new URL(url)
    u.username = ''
    u.password = ''
    u.search = ''
    u.hash = ''
    return u.toString()
  } catch {
    return /^[\w.-]+@[\w.-]+:[^\s:@]+$/.test(url) ? url : '[redacted]'
  }
}

const NOT_GIT = 'not a git folder: copy it yourself'
const NOT_GIT_COPIED = 'not a git folder: its files are in this backup'

async function listBrains(home: string): Promise<ManifestBrain[]> {
  const declared = (await readDeclared(botsDirOf(home), { sort: true, unreadable: 'skip' })) ?? []
  const out: ManifestBrain[] = []
  for (const { name, env } of declared) {
    const path = expandTilde(env.BOT_DIR || join(home, 'checkouts', name))
    const git = (...a: string[]) => execCapture(['git', '-C', path, '-c', 'core.fsmonitor=false', ...a], { timeoutMs: 15000 })
    const inside = await git('rev-parse', '--is-inside-work-tree')
    if (inside.code !== 0) { out.push({ agent: name, path, remote: null, head: null, note: NOT_GIT }); continue }
    const remote = await git('config', '--get', 'remote.origin.url')
    const head = await git('rev-parse', 'HEAD')
    out.push({
      agent: name, path,
      remote: remote.code === 0 && remote.stdout ? stripCredentials(remote.stdout) : null,
      head: head.code === 0 ? head.stdout : null,
      ...(remote.code !== 0 || !remote.stdout ? { note: 'no remote: copy this folder yourself' } : {}),
    })
  }
  return out
}

const within = (parent: string, child: string): boolean => child === parent || child.startsWith(parent + sep)

/** The real path a folder has or would have: its nearest existing parent resolved, the rest appended. */
async function realPlanned(abs: string): Promise<string> {
  let probe = abs
  const tail: string[] = []
  while (!(await lstat(probe).catch(() => null))) { tail.unshift(basename(probe)); const up = dirname(probe); if (up === probe) break; probe = up }
  return join(await realpath(probe), ...tail)
}

/** Make the archive. */
export async function createBackup(o: CreateOpts): Promise<CreateResult> {
  const now = o.now ?? (() => new Date())
  const maxFile = o.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const maxLog = o.maxLogBytes ?? DEFAULT_MAX_LOG_BYTES
  const home = await realpath(o.home)
  const outDir = resolve(expandTilde(o.outDir))
  if (within(home, await realPlanned(outDir))) throw new Error(`--out ${o.outDir} is inside the home being backed up (${home}); choose a folder outside it`)
  await mkdir(outDir, { recursive: true, mode: 0o700 })
  const created = now()
  const stamp = created.toISOString().replace(/\.\d+Z$/, 'Z').replace(/[:]/g, '')
  const archive = join(await realpath(outDir), `seeyourai-backup-${stamp}.tar.gz`)
  if (await lstat(archive).catch(() => null)) throw new Error(`${archive} already exists; nothing was overwritten`)
  const staging = await mkdtemp(join(o.stagingParent ?? tmpdir(), 'seeyourai-backup-'))
  await chmod(staging, 0o700)
  const files: ManifestFile[] = []
  const skipped: ManifestSkip[] = []
  // A path is listed once: a thread's archive folder is walked again with its live file (addSegmented),
  // so the same file can be skipped twice; the newest reason stands.
  const skip = (path: string, reason: string, size?: number) => {
    const at = skipped.findIndex(s => s.path === path)
    if (at >= 0) skipped.splice(at, 1)
    skipped.push({ path, reason, ...(size === undefined ? {} : { size }) })
  }

  const addFile = async (abs: string, rel: string, size: number): Promise<void> => {
    const dest = join(staging, 'files', rel)
    await mkdir(dirname(dest), { recursive: true, mode: 0o700 })
    let sqlite = false
    await o.beforeCopy?.(rel)
    if (await isSqlite(abs, size)) {
      sqlite = true
      try { snapshotSqlite(abs, dest) } catch (err) {
        stopIfFull(rel, err)
        skip(rel, `database could not be copied safely: ${err instanceof Error ? err.message : String(err)}`, size); return
      }
    } else {
      await copyFile(abs, dest)
    }
    const st = await stat(dest)
    await chmod(dest, st.mode & 0o700)
    files.push({ path: rel, size: st.size, sha256: await sha256(dest), ...(sqlite ? { sqlite: true } : {}) })
    // Copied after all on a second look (a thread copied again after a roll): no longer skipped.
    const was = skipped.findIndex(x => x.path === rel)
    if (was >= 0) skipped.splice(was, 1)
  }

  // A declared folder with no git (an app user's agent under provisioned/) has no other copy: one inside
  // the home is carried like any data. Brains in git are left to their remote.
  const brains = await Promise.all((await listBrains(home)).map(async b => {
    const real = await realpath(b.path).catch(() => resolve(b.path))
    const parts = relative(home, real).split(sep)
    const walked = real !== home && within(home, real) && !TOP_LEVEL_SKIPS[parts[0]!] && !parts.some(p => REGENERABLE_DIRS.has(p))
    return b.note === NOT_GIT && walked ? { ...b, note: NOT_GIT_COPIED, inBackup: true, real } : { ...b, real }
  }))
  const walk = async (dir: string, rel: string): Promise<void> => {
    // A folder or file can go between the listing and the look (a running install moves and deletes
    // files): it is listed as gone, and the backup goes on.
    const listed = await readdir(dir).catch((err: unknown) => { if (isGone(err) && rel) return null; throw err })
    if (!listed) { skip(rel, GONE); return }
    const entries = listed.sort()
    for (const name of entries) {
      const abs = join(dir, name)
      const r = rel ? `${rel}/${name}` : name
      const st = await lstat(abs).catch((err: unknown) => { if (isGone(err)) return null; throw err })
      if (!st) { skip(r, GONE); continue }
      const brain = brains.find(b => b.real === abs)
      if (brain && st.isDirectory() && !brain.inBackup) { skip(r, `agent brain of ${brain.agent} (own git remote; see brains)`); continue }
      if (rel === '' && TOP_LEVEL_SKIPS[name] && st.isDirectory()) { skip(r, TOP_LEVEL_SKIPS[name]!); continue }
      if (st.isFile() && EARLIER_ARCHIVE_RE.test(name)) { skip(r, 'an earlier backup archive (never packed into a new one)', st.size); continue }
      if (st.isSymbolicLink()) { skip(r, `symlink to ${await readlink(abs).catch(() => '?')} (not followed)`); continue }
      if (st.isDirectory()) {
        if (REGENERABLE_DIRS.has(name)) { skip(r, 'regenerable (cache, browser profile, dependencies or temporary files)'); continue }
        await walk(abs, r)
        continue
      }
      if (!st.isFile()) { skip(r, 'not a regular file (socket or device)'); continue }
      if (RUNTIME_FILE_RE.test(name)) { skip(r, 'runtime file (pid, socket or lock)', st.size); continue }
      if (/-(wal|shm|journal)$/.test(name)) { skip(r, 'database side file (covered by the database snapshot)', st.size); continue }
      if (name.endsWith('.log') && st.size > maxLog) { skip(r, `log over ${maxLog} bytes`, st.size); continue }
      if (st.size > maxFile) { skip(r, `over the ${maxFile}-byte size cap`, st.size); continue }
      if (name.endsWith('.jsonl') && !added.has(r)) { await addSegmented(abs, r, dir, rel); continue }
      if (added.has(r)) continue
      try { await addFile(abs, r, st.size); added.add(r) } catch (err) {
        stopIfFull(r, err)
        skip(r, isGone(err) ? GONE : `could not be read: ${(err as NodeJS.ErrnoException).code ?? String(err)}`, st.size)
      }
    }
  }

  // A history file (a web thread, chat/thread-roll.ts) can roll while it is copied: the live
  // file is renamed into <name>.archive/ and a new one takes its place. Its archives and its live file
  // are copied as one unit, and again when the live file's inode changed meanwhile, so the backup
  // holds the state before the roll or the state after it: never the old file twice, never neither.
  const added = new Set<string>()
  const addSegmented = async (abs: string, r: string, dir: string, rel: string): Promise<void> => {
    const archName = `${basename(abs).replace(/\.jsonl$/, '')}.archive`
    const archAbs = join(dir, archName)
    const archRel = rel ? `${rel}/${archName}` : archName
    for (let attempt = 0; ; attempt++) {
      const before = await lstat(abs).catch(() => null)
      if (await lstat(archAbs).then(a => a.isDirectory(), () => false)) await walk(archAbs, archRel)
      const at = files.findIndex(f => f.path === r)
      if (at >= 0) files.splice(at, 1)
      added.delete(r)
      if (before?.isFile()) {
        if (before.size > maxFile) { skip(r, `over the ${maxFile}-byte size cap`, before.size); return }
        try { await addFile(abs, r, before.size); added.add(r) } catch (err) {
          stopIfFull(r, err)
          if (!isGone(err)) { skip(r, `could not be read: ${(err as NodeJS.ErrnoException).code ?? String(err)}`, before.size); return }
        }
      }
      const after = await lstat(abs).catch(() => null)
      if ((before?.ino ?? null) === (after?.ino ?? null) || attempt >= 2) return
    }
  }

  try {
    await walk(home, '')
    files.sort((a, b) => a.path.localeCompare(b.path))
    const manifest: Manifest = {
      format: MANIFEST_FORMAT, kind: 'seeyourai-backup', version: o.version, created: created.toISOString(),
      files, skipped, brains: brains.map(({ real: _r, ...b }) => b),
    }
    await writeFile(join(staging, MANIFEST_NAME), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 })
    // The final path is opened exclusively (never overwrites, never follows a symlink) and tar's
    // stdout is streamed into that descriptor: no hard links, so exFAT, FAT32 and SMB shares work.
    const fd = await open(archive, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | fsc.O_NOFOLLOW, 0o600)
    let ok = false
    try {
      const proc = Bun.spawn(['tar', '-czf', '-', '-C', staging, MANIFEST_NAME, ...(files.length ? ['files'] : [])], { stdout: fd.fd, stderr: 'pipe', stdin: 'ignore' })
      const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
      if (code !== 0) throw new Error(`tar failed: ${err.trim()}`)
      ok = true
    } finally {
      await fd.close()
      if (!ok) await rm(archive, { force: true }) // made by this call, exclusively: no partial file is left
    }
    return { archive, manifest }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

// --- reading an archive back ---------------------------------------------------------------

/** Why an archive entry name is not allowed, or null. */
export function unsafeName(name: string): string | null {
  if (name.includes('\0')) return 'contains a NUL'
  if (isAbsolute(name) || name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return 'absolute path'
  if (name.split('/').includes('..') || name.split('\\').includes('..')) return 'path goes up out of the folder'
  return null
}

export interface VerifyReport {
  ok: boolean
  problems: string[]
  manifest: Manifest | null
  filesChecked: number
  databasesChecked: number
  /** The folder the archive was unpacked into for checking; removed by the caller. */
  dir: string | null
}

const HARD_MAX_UNPACKED = 2 * 1024 ** 3
const UNPACK_MARGIN = 64 * 1024 ** 2

/** The uncompressed size of a .tar.gz, measured by streaming `gzip -dc` and counting bytes; it stops (and says so) once the count passes `cap`. */
export async function measureUnpacked(archive: string, cap: number): Promise<{ bytes: number; overCap: boolean; error?: string }> {
  const proc = Bun.spawn(['gzip', '-dc', archive], { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  const errText = new Response(proc.stderr).text()
  let bytes = 0
  const reader = proc.stdout.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.length
    if (bytes > cap) { proc.kill(); await reader.cancel().catch(() => {}); return { bytes, overCap: true } }
  }
  const code = await proc.exited
  const err = (await errText).trim()
  // tar pads what it streams to a full block with zeros; gzip calls that trailing garbage (exit 2) and ignores it.
  if (code === 0 || (code === 2 && /trailing garbage ignored/.test(err) && !/unexpected end|crc|invalid|not in gzip/i.test(err))) return { bytes, overCap: false }
  return { bytes, overCap: false, error: err || 'gzip failed' }
}

/** Check the entry list of an archive before any file is written: no escapes, no links or devices, nothing outside files/ and manifest.json, and a total size that fits the cap. */
async function checkEntries(archive: string, maxUnpacked?: number): Promise<string[]> {
  // The size comes first, from the bytes themselves: nothing below reads a size out of a listing.
  const first = await measureUnpacked(archive, maxUnpacked ?? HARD_MAX_UNPACKED)
  if (first.error) return [`not a readable archive: ${first.error}`]
  if (first.overCap) return [`the archive unpacks to more than the ${maxUnpacked ?? HARD_MAX_UNPACKED}-byte limit: refusing to unpack it`]
  const names = await execCapture(['tar', '-tzf', archive])
  if (names.code !== 0) return [`not a readable archive: ${names.stderr || 'tar failed'}`]
  const verbose = await execCapture(['tar', '-tvzf', archive])
  const problems: string[] = []
  const nameList = names.stdout.split('\n').filter(Boolean)
  const kinds = verbose.stdout.split('\n').filter(Boolean).map(l => l[0])
  nameList.forEach((n, i) => {
    const bad = unsafeName(n)
    if (bad) problems.push(`unsafe entry "${n}": ${bad}`)
    else if (n !== MANIFEST_NAME && n !== 'files' && n !== 'files/' && !n.startsWith('files/')) problems.push(`unexpected entry outside files/ and ${MANIFEST_NAME}: "${n}"`)
    const k = kinds[i]
    if (k && k !== '-' && k !== 'd') problems.push(`unsafe entry "${n}": ${k === 'l' ? 'symlink' : k === 'h' ? 'hard link' : 'special file'}`)
  })
  const lines = verbose.stdout.split('\n').filter(Boolean)
  if (lines.length !== nameList.length) problems.push('entry list could not be read reliably')
  if (maxUnpacked === undefined) {
    const m = await execCapture(['tar', '-xzOf', archive, MANIFEST_NAME])
    let listed = 0
    try { listed = (JSON.parse(m.stdout) as Manifest).files.reduce((n, f) => n + (Number(f.size) || 0), 0) } catch { /* the manifest check reports it */ }
    const cap = Math.min(2 * listed + UNPACK_MARGIN, HARD_MAX_UNPACKED)
    if (first.bytes > cap) problems.push(`the archive unpacks to ${first.bytes} bytes, over the ${cap}-byte limit (about twice what its manifest lists): refusing to unpack it`)
  }
  return problems
}

const isManifest = (m: unknown): m is Manifest => {
  const x = m as Manifest
  return !!x && typeof x === 'object' && x.kind === 'seeyourai-backup' && x.format === MANIFEST_FORMAT && Array.isArray(x.files) && Array.isArray(x.skipped)
}

/**
 * Unpack an archive into a scratch folder and check it against its manifest: every hash, no file the
 * manifest does not list, each database opens read-only and passes a quick check.
 */
export async function verifyBackup(archive: string, scratchParent: string = tmpdir(), keepUnpacked = false, maxUnpacked?: number): Promise<VerifyReport> {
  const report = await unpackAndCheck(archive, scratchParent, maxUnpacked)
  if (!keepUnpacked && report.dir) { await rm(report.dir, { recursive: true, force: true }); report.dir = null }
  return report
}

async function unpackAndCheck(archive: string, scratchParent: string, maxUnpacked?: number): Promise<VerifyReport> {
  const report: VerifyReport = { ok: false, problems: [], manifest: null, filesChecked: 0, databasesChecked: 0, dir: null }
  if (!(await stat(archive).catch(() => null))?.isFile()) { report.problems.push(`no such archive: ${archive}`); return report }
  const entryProblems = await checkEntries(archive, maxUnpacked)
  if (entryProblems.length) { report.problems.push(...entryProblems); return report }
  const dir = await mkdtemp(join(scratchParent, 'seeyourai-verify-'))
  await chmod(dir, 0o700)
  report.dir = dir
  const x = await execCapture(['tar', '-xzf', archive, '-C', dir])
  if (x.code !== 0) { report.problems.push(`could not unpack: ${x.stderr}`); return report }
  let manifest: unknown
  try { manifest = JSON.parse(await readFile(join(dir, MANIFEST_NAME), 'utf8')) } catch { report.problems.push(`${MANIFEST_NAME} is missing or is not JSON`); return report }
  if (!isManifest(manifest)) { report.problems.push(`${MANIFEST_NAME} is not a seeyourai backup manifest of format ${MANIFEST_FORMAT}`); return report }
  report.manifest = manifest
  const listed = new Set<string>()
  const root = await realpath(join(dir, 'files')).catch(() => join(dir, 'files'))
  for (const f of manifest.files) {
    const bad = unsafeName(f.path)
    if (bad || typeof f.sha256 !== 'string') { report.problems.push(`manifest names an unsafe path "${f.path}"${bad ? `: ${bad}` : ''}`); continue }
    listed.add(f.path)
    const abs = join(root, f.path)
    const st = await lstat(abs).catch(() => null)
    if (!st || !st.isFile()) { report.problems.push(`missing from the archive: ${f.path}`); continue }
    if (st.size !== f.size) report.problems.push(`size differs: ${f.path} (manifest ${f.size}, archive ${st.size})`)
    if ((await sha256(abs)) !== f.sha256) { report.problems.push(`hash mismatch: ${f.path}`); continue }
    report.filesChecked++
    if (f.sqlite) {
      try {
        const db = new Database(abs, { readonly: true })
        try {
          const row = db.query('PRAGMA quick_check').get() as { quick_check?: string } | null
          if (row?.quick_check !== 'ok') report.problems.push(`database failed its check: ${f.path}`)
          else report.databasesChecked++
        } finally { db.close() }
      } catch (err) { report.problems.push(`database does not open: ${f.path} (${err instanceof Error ? err.message : String(err)})`) }
    }
  }
  const present = await listFiles(root)
  for (const p of present) if (!listed.has(p)) report.problems.push(`in the archive but not in the manifest: ${p}`)
  report.ok = report.problems.length === 0
  return report
}

async function listFiles(root: string, rel = ''): Promise<string[]> {
  const out: string[] = []
  for (const name of await readdir(join(root, rel)).catch(() => [] as string[])) {
    const r = rel ? `${rel}/${name}` : name
    const st = await lstat(join(root, r))
    if (st.isDirectory()) out.push(...(await listFiles(root, r)))
    else out.push(r)
  }
  return out
}

// --- restoring -----------------------------------------------------------------------------

async function homeConflict(real: string, target: string, liveHomes: readonly string[]): Promise<string | null> {
  for (const h of liveHomes) {
    const home = await realpath(h).catch(() => resolve(h))
    if (within(home, real)) return `${target} is inside the live home (${home}); restore into a new folder elsewhere`
    if (within(real, home)) return `${target} contains the live home (${home}); restore into a new folder elsewhere`
  }
  return null
}

/** Why `target` may not receive a restore, or null. It must not exist (restore makes it), and must not hold, sit in, or reach the live home through a symlink. */
export async function refuseTarget(target: string, liveHomes: readonly string[]): Promise<string | null> {
  const abs = resolve(expandTilde(target))
  const conflict = await homeConflict(await realPlanned(abs), target, liveHomes)
  if (conflict) return conflict
  if (await lstat(abs).catch(() => null)) return `${target} already exists; restore makes the folder itself, so give it a path that does not exist yet`
  return null
}

export interface RestoreResult { target: string; filesRestored: number; manifest: Manifest }

export interface RestoreHooks {
  /** Called just before each file is written, with its path in the backup (tests: the disk fills up right then). */
  beforeWrite?: (rel: string) => void | Promise<void>
}

/**
 * Check the archive, then write its files under `target`. Never starts or stops anything. A restore that
 * fails part way (a full disk) removes the folder it made, so no half-restored home is left to be mistaken
 * for a whole one, and the same command can simply be run again.
 */
export async function restoreBackup(archive: string, target: string, liveHomes: readonly string[], scratchParent: string = tmpdir(), hooks: RestoreHooks = {}): Promise<RestoreResult> {
  const refusal = await refuseTarget(target, liveHomes)
  if (refusal) throw new Error(refusal)
  const report = await verifyBackup(archive, scratchParent, true)
  try {
    if (!report.ok || !report.manifest || !report.dir) throw new Error(`the archive did not verify, nothing was restored:\n  ${report.problems.join('\n  ')}`)
    const dest = resolve(expandTilde(target))
    await mkdir(dirname(dest), { recursive: true })
    await mkdir(dest, { mode: 0o700 }) // fails if it exists: nothing is ever written into an existing folder
    const realDest = await realpath(dest)
    const conflict = await homeConflict(realDest, target, liveHomes)
    if (conflict) { await rm(dest, { recursive: true, force: true }); throw new Error(conflict) }
    try {
      return await writeAll(report.manifest, report.dir, realDest, hooks)
    } catch (err) {
      // This call made dest (exclusively, just above), so what is in it is only this restore's own half.
      await rm(realDest, { recursive: true, force: true })
      throw new Error(`the restore stopped part way and ${target} was removed again: ${err instanceof Error ? err.message : String(err)}`)
    }
  } finally {
    if (report.dir) await rm(report.dir, { recursive: true, force: true })
  }
}

async function writeAll(manifest: Manifest, unpacked: string, realDest: string, hooks: RestoreHooks): Promise<RestoreResult> {
  const src = join(unpacked, 'files')
  const put = async (from: string, to: string, mode: number) => {
    const fd = await open(to, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | fsc.O_NOFOLLOW, mode)
    try { await fd.writeFile(await readFile(from)) } finally { await fd.close() }
  }
  for (const f of manifest.files) {
    const to = resolve(realDest, f.path)
    if (!within(realDest, to) || relative(realDest, to).startsWith('..')) throw new Error(`refusing a path that escapes the target: ${f.path}`)
    await mkdir(dirname(to), { recursive: true, mode: 0o700 })
    if (!within(realDest, await realpath(dirname(to)))) throw new Error(`refusing a path that escapes the target: ${f.path}`)
    await hooks.beforeWrite?.(f.path)
    await put(join(src, f.path), to, (await stat(join(src, f.path))).mode & 0o700 || 0o600)
  }
  await put(join(unpacked, MANIFEST_NAME), join(realDest, MANIFEST_NAME), 0o600)
  return { target: realDest, filesRestored: manifest.files.length, manifest }
}
