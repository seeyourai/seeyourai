// A job's MARK: what makes every process of a job findable after it hid (a new session, a double fork, another working folder,
// a cleared environment), on macOS, where the sandbox has no pid namespace and the process group and the environment tag can be
// shed (job-sweep.ts).
//
// Each jobs folder has one folder of marks (`<jobs root>/.marks/`, a name no job id can have; the worker's and each local slot's
// own, so one runner never hunts another's live jobs). Each job gets its own: an empty folder there with a random
// name. Every sandbox of the job closes the whole marks folder and opens its own mark again: Claude Code's through its settings
// (jobSettings: denyRead + allowRead), the setup step's through its profile (job-sandbox.ts). A process keeps its sandbox for
// life, so it keeps the mark, and the kernel can be asked about any pid (sandbox-survivors.ts killMarked).
//
// The mark is hunted when the job ends, and again when the worker starts (a worker stopped hard may have left a job's
// processes): every mark still in the folder is a job that did not finish cleaning up. A mark is removed only after a hunt
// that settled; until then it stays for the next one. Only processes of this user, started since the mark was made, are
// ever killed. Elsewhere (Linux), the sandbox has its own pid namespace and dies with the worker: a mark is just removed.

import { randomBytes } from 'node:crypto'
import { mkdir, readdir, realpath, rm, rmdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { killMarked, type SandboxMark } from './sandbox-survivors.ts'

export interface JobMark extends SandboxMark {
  /** When it was made (ms): no process started before this is ever touched. */
  since: number
}

/** A mark's folder name: the job's id, then 32 hex characters no one can guess. */
const MARK_RE = /^(j-[a-z0-9]+)\.[0-9a-f]{32}$/

/** The folder of marks of a jobs folder (the jobs root a runner puts its job folders in). */
export const marksRoot = (jobsRoot: string): string => join(jobsRoot, '.marks')

/** Make a new mark for `jobId` in `root` (made private if missing). Real paths, as the sandboxes and the kernel match them. */
export async function makeJobMark(root: string, jobId: string): Promise<JobMark> {
  // The folder goes when its last mark does (another job's cleanup can remove it in between): made again then.
  for (let attempt = 1; ; attempt++) {
    await mkdir(root, { recursive: true, mode: 0o700 })
    try {
      const realRoot = await realpath(root)
      const path = join(realRoot, `${jobId}.${randomBytes(16).toString('hex')}`)
      const since = Date.now()
      await mkdir(path, { mode: 0o700 })
      return { root: realRoot, path, since }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || attempt >= 3) throw e
    }
  }
}

/** Remove one mark, and the marks folder once it is empty (no folder is left behind in the jobs folder). */
async function removeMark(m: SandboxMark): Promise<void> {
  await rm(m.path, { recursive: true, force: true }).catch(() => {})
  await rmdir(m.root).catch(() => {}) // only when empty
}

export interface HuntDeps {
  kill?: (mark: SandboxMark, sinceMs: number) => Promise<number | null>
  platform?: NodeJS.Platform
}

/** Kill what still carries `mark`. How many; null when it could not be done (macOS) or is not needed (elsewhere: 0). */
export async function huntMark(mark: JobMark, d: HuntDeps = {}): Promise<number | null> {
  if ((d.platform ?? process.platform) !== 'darwin') return 0
  return (d.kill ?? killMarked)(mark, mark.since)
}

/**
 * The job is over: hunt its mark one last time and remove it. When the hunt could not settle the mark stays, so the worker's
 * next start (or idle housekeeping) tries again; that is said in the log.
 */
export async function dropJobMark(mark: JobMark, log: (l: string) => void, jobId: string, d: HuntDeps = {}): Promise<void> {
  const n = await huntMark(mark, d).catch(() => null)
  if (n === null) { log(`job ${jobId}: could not make sure none of its processes is still running in its sandbox; will look again when the worker is idle or starts`); return }
  if (n) log(`job ${jobId}: ${n} process${n === 1 ? '' : 'es'} still in its sandbox ${n === 1 ? 'was' : 'were'} killed`)
  await removeMark(mark)
}

/**
 * Marks left by jobs that did not finish cleaning up (the worker stopped hard, or a hunt did not settle): each is hunted and,
 * once that settled, removed. Run only when no job of this worker runs. A mark made at or after `before` (a job that started
 * while this ran) is left alone.
 */
export async function huntLeftoverMarks(root: string, log: (l: string) => void, o: HuntDeps & { before?: number } = {}): Promise<void> {
  const before = o.before ?? Date.now()
  let realRoot: string
  try { realRoot = await realpath(root) } catch { return }
  for (const name of (await readdir(realRoot).catch(() => [] as string[])).sort()) {
    const m = MARK_RE.exec(name)
    if (!m) continue
    const path = join(realRoot, name)
    const st = await stat(path).catch(() => null)
    if (!st?.isDirectory()) continue
    const made = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs
    if (made >= before) continue
    const n = await huntMark({ root: realRoot, path, since: made }, o).catch(() => null)
    if (n === null) { log(`job ${m[1]}: a mark it left could not be hunted (some of its processes may still run); will look again`); continue }
    if (n) log(`job ${m[1]}: ${n} process${n === 1 ? '' : 'es'} it left running in its sandbox ${n === 1 ? 'was' : 'were'} killed`)
    await removeMark({ root: realRoot, path })
  }
}
