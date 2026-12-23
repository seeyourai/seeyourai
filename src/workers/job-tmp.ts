// The temp folder of one job's commands: `/tmp/syai-job-<uid>/<hash of the jobs root>/<job id>`.
//
// Not in the job's checkout (Claude Code's sandbox refuses writes to `.git/hooks` there, so `git init` fails), and not in
// the seeyourai home: a repo's tests make fake homes in $TMPDIR, and code that asks "is this inside the home, or a folder
// that is closed?" then answers yes. /tmp is shared, so the two folders above the job's are the worker's own (0700, ours,
// no link) or are not used at all: the job then gets the old place, `.tmp/<job id>` in the jobs root. The whole parent is
// closed to every job but for its own folder. Short, because a unix socket's path holds about 104 bytes.

import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { lstat, lutimes, mkdir, readdir, rmdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { JOB_ID_RE } from './job-store.ts'
import { makeJobDir, removeJobDir } from './workspace.ts'

/** How often a running job's folder gets new times: macOS removes what nobody touched in /tmp for three days. */
export const TMP_REFRESH_MS = 60 * 60 * 1000

/** The folder all jobs' temp folders of this user are under. `base` is for tests; the path is the real one (/tmp is a link on macOS). */
export const commandTmpParent = (base?: string): string =>
  join(base ?? (process.platform === 'darwin' ? '/private/tmp' : '/tmp'), `syai-job-${process.getuid?.() ?? 0}`)

/** The path with its links resolved as far as it exists, so one folder always has one hash. */
function resolved(path: string): string {
  try { return realpathSync(path) } catch { return dirname(path) === path ? path : join(resolved(dirname(path)), basename(path)) }
}

/** Where the temp folders of one jobs root's jobs are. */
export const commandTmpRoot = (jobsRoot: string, base?: string): string =>
  join(commandTmpParent(base), createHash('sha256').update(resolved(jobsRoot)).digest('hex').slice(0, 8))

/** Where they were before, and still are when /tmp cannot be trusted: `.tmp` (a name no job id can have) in the jobs root. */
export const fallbackTmpRoot = (jobsRoot: string): string => join(jobsRoot, '.tmp')

/** Why this is not a folder of the worker's own, or null. It is never changed or removed to make it one. */
async function whyNotOurs(dir: string): Promise<string | null> {
  const s = await lstat(dir).catch(() => null)
  if (!s) return `${dir} is not there`
  if (s.isSymbolicLink()) return `${dir} is a link`
  if (!s.isDirectory()) return `${dir} is not a folder`
  if (s.uid !== (process.getuid?.() ?? s.uid)) return `${dir} belongs to another user`
  if ((s.mode & 0o777) !== 0o700) return `${dir} is not mode 0700`
  return null
}

/** Make the two folders above a job's, where missing. Says why they cannot be used, or null. */
async function prepare(root: string): Promise<string | null> {
  for (const dir of [dirname(root), root]) {
    const failed = await mkdir(dir, { mode: 0o700 }).then(() => null, (e: NodeJS.ErrnoException) => e.code === 'EEXIST' ? null : e.message)
    const why = failed ?? await whyNotOurs(dir)
    if (why) return why
  }
  return null
}

/**
 * What to close to a job of any tool, so it cannot read other jobs' temp folders. Made first where missing, so a job that
 * starts before the first folder is needed is closed to it too (a sandbox may skip a path that is not there), and nobody
 * else can take the name later. A link there, or another user's folder (which they can swap for a link at any time), is left
 * out: a sandbox would close whatever the link leads to, which can be `/`, and nothing of ours is in it.
 */
export async function closedCommandTmp(jobsRoot: string, base?: string): Promise<string[]> {
  const root = commandTmpRoot(jobsRoot, base)
  await prepare(root)
  const parent = dirname(root)
  const s = await lstat(parent).catch(() => null)
  return s && (s.isSymbolicLink() || s.uid !== (process.getuid?.() ?? s.uid)) ? [] : [parent]
}

// Making a job's folder in the shared one, and removing the shared one when it is empty, take turns: a job that ends could else take it
// away between the two steps of one that starts. One jobs root belongs to one process, so a turn in this process is enough.
const turns = new Map<string, Promise<unknown>>()
function inTurn<T>(root: string, step: () => Promise<T>): Promise<T> {
  const mine = (turns.get(root) ?? Promise.resolve()).then(step, step)
  const done = mine.catch(() => {}).then(() => { if (turns.get(root) === done) turns.delete(root) })
  turns.set(root, done)
  return mine
}

/** Make the job's temp folder, new, and return its real path. */
export async function makeCommandTmp(o: { home: string; id: string; jobsRoot: string; base?: string; log: (l: string) => void }): Promise<string> {
  const root = commandTmpRoot(o.jobsRoot, o.base)
  return inTurn(root, async () => {
    const why = await prepare(root)
    if (!why) return makeJobDir(o.home, o.id, root)
    o.log(`job ${o.id}: its temp folder is in the jobs folder, as ${why}`)
    return makeJobDir(o.home, o.id, fallbackTmpRoot(o.jobsRoot))
  })
}

/** While the job runs: give its folder new times, and make it again if it is gone. Returns how to stop. */
export function keepCommandTmp(dir: string, jobsRoot: string, o: { base?: string; everyMs?: number } = {}): () => void {
  const root = commandTmpRoot(jobsRoot, o.base)
  if (dirname(dir) !== root) return () => {} // in the jobs folder, which nothing cleans
  const timer = setInterval(() => void (async () => {
    if (await prepare(root)) return
    // lutimes: whatever the job put at its folder's name, a link is never followed.
    const now = new Date()
    await lutimes(dir, now, now).catch(() => mkdir(dir, { mode: 0o700 }))
  })().catch(() => {}), o.everyMs ?? TMP_REFRESH_MS)
  timer.unref?.()
  return () => clearInterval(timer)
}

/** The roots that may hold temp folders of this jobs root's jobs: never a folder of /tmp that is not ours. */
async function roots(jobsRoot: string, base?: string): Promise<string[]> {
  const root = commandTmpRoot(jobsRoot, base)
  const ours = !await whyNotOurs(dirname(root)) && !await whyNotOurs(root)
  return [...(ours ? [root] : []), fallbackTmpRoot(jobsRoot)]
}

/** The temp folders there are for this jobs root, as `{ id, path }`. */
export async function listCommandTmps(jobsRoot: string, base?: string): Promise<{ id: string; path: string }[]> {
  const out: { id: string; path: string }[] = []
  for (const root of await roots(jobsRoot, base)) {
    for (const id of await readdir(root).catch(() => [] as string[])) if (JOB_ID_RE.test(id)) out.push({ id, path: join(root, id) })
  }
  return out
}

/** Remove one job's temp folder, by the same exact-folder rules as a job's folder. */
export async function removeCommandTmp(o: { home: string; id: string; botDirs: readonly string[]; jobsRoot: string; base?: string; log: (l: string) => void }): Promise<void> {
  for (const root of await roots(o.jobsRoot, o.base)) {
    const r = await removeJobDir(o.home, o.id, o.botDirs, root).catch(e => ({ removed: false, why: e instanceof Error ? e.message : String(e) }))
    if (!r.removed && r.why !== 'not there') o.log(`job ${o.id}: left its temp folder in place: ${r.why}`)
    await inTurn(commandTmpRoot(o.jobsRoot, o.base), () => rmdir(root).catch(() => {})) // only when empty
  }
}
