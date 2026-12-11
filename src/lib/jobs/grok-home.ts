// A Grok job's own Grok home. Grok keeps its program, hooks, config, sandbox profiles and sign-in in
// one folder (`~/.grok`, or `$GROK_HOME`), and its `workspace` sandbox lets a job write there. A job that
// rewrote the hooks or the config there would change what the NEXT Grok run does, outside any sandbox.
// So each job gets a fresh home of its own with only what it needs, and it goes when the job does:
//   auth.json     a copy of the worker's Grok sign-in (the job must be able to call the model)
//   sandbox.toml  the job's sandbox profile: Grok's `workspace` plus a kernel-enforced `deny` of the
//                 worker's private places (the same list the Claude jobs get as `denyRead`)
// The worker's real Grok folder is never written, and it is on the deny list.
//
// Grok's `workspace` profile write-denies the config, hooks and sandbox.toml of the Grok home even
// though it lets the job write the folder, so the job cannot change its own profile.

import { chmod, copyFile, lstat, mkdir, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { JOB_ID_RE } from './job-store.ts'

/** The sandbox profile a Grok job runs under (defined in the job's own sandbox.toml). */
export const GROK_JOB_PROFILE = 'seeyourai-job'

/** The files a job's Grok home may hold, and nothing else. */
export const GROK_HOME_FILES = ['auth.json', 'sandbox.toml'] as const

const MAX_AUTH_BYTES = 256 * 1024

/** The job's sandbox.toml: `workspace`, plus the places a job may neither read nor write. */
export function grokSandboxToml(deny: readonly string[]): string {
  for (const p of deny) {
    // Absolute paths only; a path with a control character or a wildcard would mean something else to the profile.
    if (!p.startsWith('/') || /[\x00-\x1f\x7f*?[\]{}]/.test(p)) throw new Error(`not a path Grok's sandbox can deny: ${JSON.stringify(p.slice(0, 80))}`)
  }
  const list = [...new Set(deny)].map(p => `  ${JSON.stringify(p)},`).join('\n')
  return `[profiles.${GROK_JOB_PROFILE}]\nextends = "workspace"\ndeny = [\n${list}\n]\n`
}

/** The places Grok's own state could be: the worker's real Grok folder (and $GROK_HOME if it moved it). */
export function realGrokDirs(o: { userHome: string; grokHome?: string }): string[] {
  return [...new Set([join(o.userHome, '.grok'), ...(o.grokHome ? [o.grokHome] : [])])]
}

/** Always denied in a real Grok folder, even when not there yet (a path that does not exist is accepted). */
const GROK_ALWAYS_DENY = ['auth.json', 'sessions', 'logs', 'memory'] as const

/**
 * What to deny of the worker's real Grok folder(s): each entry in it, EXCEPT the one that holds the grok program
 * (on Linux it lives in `~/.grok/downloads/...`, and denying that would make every job refuse to start).
 * `readdir`/`realpath` are injectable for tests. Writes are already out of reach: GROK_HOME moved.
 */
export async function grokDenyEntries(o: { dirs: readonly string[]; binary?: string }, rp: (p: string) => Promise<string> = realpath, ls: (p: string) => Promise<string[]> = readdir): Promise<string[]> {
  const bin = o.binary ? await rp(o.binary).catch(() => o.binary!) : undefined
  const out = new Set<string>()
  for (const dir of o.dirs) {
    const rd = await rp(dir).catch(() => dir)
    for (const n of GROK_ALWAYS_DENY) out.add(join(rd, n))
    for (const n of await ls(rd).catch(() => [] as string[])) {
      const e = join(rd, n)
      if (bin && (bin === e || bin.startsWith(e + sep))) continue
      out.add(e)
    }
  }
  return [...out]
}

export interface GrokHome {
  dir: string
  /** Whether a sign-in was copied in (false: the worker has none to copy; Grok will say it is signed out). */
  signedIn: boolean
}

/**
 * Make `<root>/<id>.grok/` (new, 0700) with the sign-in copied from `authSource` (if it is a plain file) and the
 * job's sandbox.toml. Returns its real path (Grok refuses a symlinked home).
 */
export async function makeGrokHome(o: { root: string; id: string; authSource: string; deny: readonly string[] }): Promise<GrokHome> {
  if (!JOB_ID_RE.test(o.id)) throw new Error(`not a job id: ${JSON.stringify(o.id.slice(0, 40))}`)
  await mkdir(o.root, { recursive: true, mode: 0o700 })
  const dir = join(o.root, `${o.id}.grok`)
  await mkdir(dir, { mode: 0o700 }) // fails if it is there already
  try {
    const real = await realpath(dir)
    let signedIn = false
    const l = await lstat(o.authSource).catch(() => null)
    // A plain file only: never a link (it could lead anywhere) and never something huge.
    if (l && l.isFile() && l.size <= MAX_AUTH_BYTES) {
      const dest = join(real, 'auth.json')
      await copyFile(o.authSource, dest)
      await chmod(dest, 0o600)
      signedIn = true
    }
    await writeFile(join(real, 'sandbox.toml'), grokSandboxToml(o.deny), { mode: 0o600 })
    return { dir: real, signedIn }
  } catch (e) {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    throw e
  }
}

/** The files in a job's Grok home now (tests and the cleanup check). */
export const grokHomeFiles = (dir: string): Promise<string[]> => readdir(dir).then(n => n.sort())

/** Remove a job's Grok home. Only a folder named `<job id>.grok` directly in `root`; says why not instead of throwing. */
export async function removeGrokHome(root: string, id: string): Promise<{ removed: boolean; why?: string }> {
  if (!JOB_ID_RE.test(id)) return { removed: false, why: 'not a job id' }
  const dir = join(root, `${id}.grok`)
  const l = await lstat(dir).catch(() => null)
  if (!l) return { removed: true }
  if (l.isSymbolicLink() || !l.isDirectory()) return { removed: false, why: `${dir} is not a plain folder` }
  if (!(await stat(dir).catch(() => null))) return { removed: false, why: 'cannot read it' }
  await rm(dir, { recursive: true, force: true })
  return { removed: true }
}
