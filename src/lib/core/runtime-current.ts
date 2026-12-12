// `<home>/runtime/current`: a link to the newest build's runtime folder. A link into the runtime
// that names `current` (not the build) keeps resolving after an update, and after old builds go.

import { existsSync, lstatSync, readlinkSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { compareVersions } from './release-version.ts'

export const CURRENT = 'current'

/** The version a build folder name starts with: `<version>-<hash>`. */
export function buildVersion(build: string): string {
  const i = build.lastIndexOf('-')
  return i > 0 ? build.slice(0, i) : build
}

function newer(a: string, b: string): boolean {
  try { return compareVersions(buildVersion(a), buildVersion(b)) >= 0 } catch { return true }
}

/** Point `<home>/runtime/current` at `build`, unless it already names a newer one. Never throws. */
export function markCurrent(home: string, build: string): void {
  try {
    const link = join(home, 'runtime', CURRENT)
    let had: string | null = null
    try { if (lstatSync(link).isSymbolicLink()) had = readlinkSync(link) } catch { /* none yet */ }
    if (had === build) return
    if (had && existsSync(join(home, 'runtime', had, '.complete')) && !newer(build, had)) return
    const tmp = `${link}.${process.pid}`
    rmSync(tmp, { force: true })
    symlinkSync(build, tmp)
    renameSync(tmp, link)
  } catch { /* a failure here only leaves links as they were */ }
}

/** The path inside `<home>/runtime/` that `p` is under, as `<build>` (or `current`); null elsewhere. */
export function runtimeBuildOf(home: string, p: string): string | null {
  const root = resolve(home, 'runtime') + sep
  const r = resolve(p)
  if (!r.startsWith(root)) return null
  return r.slice(root.length).split(sep)[0] || null
}

/** The harness folder to read and link skills from: `current` when `harnessDir` is a runtime build folder and `current` exists. */
export function stableHarnessDir(home: string, harnessDir: string): string {
  const b = runtimeBuildOf(home, harnessDir)
  if (!b || b === CURRENT) return harnessDir
  const cur = join(home, 'runtime', CURRENT)
  return existsSync(join(cur, '.complete')) ? cur : harnessDir
}
