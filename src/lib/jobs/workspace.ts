// A job's folder on the worker: made fresh, and removed exactly. Never anything else.
//
// The removal takes a job id, never a path, and refuses unless the folder is a real directory
// (not a symlink) whose real path sits directly in the real jobs root, and is not, holds or sits
// inside a bot's folder or a folder with a bot's state in it. No globs, no `rm -rf` on a variable.

import { lstat, mkdir, realpath, rm, stat } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { JOB_ID_RE } from './job-store.ts'

export const workerJobsRoot = (home: string): string => join(home, 'jobs')

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)

/** Make `<home>/jobs/<id>/`, empty and new. */
export async function makeJobDir(home: string, id: string, rootDir?: string): Promise<string> {
  if (!JOB_ID_RE.test(id)) throw new Error(`not a job id: ${JSON.stringify(id.slice(0, 40))}`)
  const root = rootDir ?? workerJobsRoot(home)
  await mkdir(root, { recursive: true, mode: 0o700 })
  const dir = join(root, id)
  await mkdir(dir, { mode: 0o700 }) // fails if it is there already: a job never reuses a folder
  // Its real path: the sandbox and the permission rules match real paths (/tmp is /private/tmp on macOS).
  return realpath(dir)
}

const exists = (p: string) => stat(p).then(() => true, () => false)

/** Why this folder must not be removed, or null. */
export async function refuseRemoval(home: string, id: string, botDirs: readonly string[], rootDir?: string): Promise<string | null> {
  if (!JOB_ID_RE.test(id)) return `not a job id: ${JSON.stringify(id.slice(0, 40))}`
  const root = rootDir ?? workerJobsRoot(home)
  const dir = join(root, id)
  if ((await lstat(root).catch(() => null))?.isSymbolicLink()) return `the jobs folder ${root} is a symlink`
  const l = await lstat(dir).catch(() => null)
  if (!l) return 'not there'
  if (l.isSymbolicLink()) return `${dir} is a symlink`
  if (!l.isDirectory()) return `${dir} is not a folder`
  const realRoot = await realpath(root).catch(() => null)
  const real = await realpath(dir).catch(() => null)
  if (!realRoot || !real) return 'cannot resolve it'
  if (dirname(real) !== realRoot) return `${real} is not directly in the jobs folder ${realRoot}`
  for (const b of botDirs) {
    // Both as written and as resolved: a bot folder that is not there (yet) has no real path.
    const rb = await realpath(b).catch(() => b)
    if (inside(real, rb) || inside(rb, real) || inside(dir, b) || inside(b, dir)) return `${real} is, holds or sits in an agent's folder (${b})`
  }
  if (await exists(join(real, '.watchdog'))) return `${real} holds an agent's state (.watchdog)`
  return null
}

/** Remove `<home>/jobs/<id>/` after the checks above; says why not instead of throwing. */
export async function removeJobDir(home: string, id: string, botDirs: readonly string[], rootDir?: string): Promise<{ removed: boolean; why?: string }> {
  const why = await refuseRemoval(home, id, botDirs, rootDir)
  if (why) return { removed: false, why }
  // rm does not follow symlinks inside the folder: it removes the links themselves.
  await rm(join(rootDir ?? workerJobsRoot(home), id), { recursive: true, force: true })
  return { removed: true }
}
