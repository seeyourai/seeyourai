// Old builds in <home>/runtime/: every update leaves a folder behind. Nothing removes one by
// itself; the owner is shown the count and size, and removal runs only when they confirm.
// A build is kept when it is `current`, one of the newest few, one a running process uses, or
// one any agent's skill link still points at.

import { lstat, readdir, readlink, realpath, rm, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildVersion, CURRENT, runtimeBuildOf } from '../core/runtime-current.ts'
import { compareVersions } from '../core/release-version.ts'

export const KEEP_NEWEST = 3

export interface BuildInfo { build: string; bytes: number; mtime: number }
export interface PrunePlan {
  /** Every complete build folder, newest first. */
  builds: BuildInfo[]
  keep: { build: string; why: string }[]
  remove: BuildInfo[]
  removeBytes: number
}

async function sizeOf(dir: string): Promise<number> {
  let n = 0
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name)
    if (e.isDirectory()) n += await sizeOf(p)
    else if (e.isFile()) n += (await stat(p).catch(() => null))?.size ?? 0
  }
  return n
}

/** The build folders under <home>/runtime/, newest first (by version, then by age). */
export async function listBuilds(home: string): Promise<BuildInfo[]> {
  const root = join(home, 'runtime')
  const out: BuildInfo[] = []
  for (const name of await readdir(root).catch(() => [] as string[])) {
    if (name === CURRENT || name.includes('.part-')) continue
    const st = await lstat(join(root, name)).catch(() => null)
    if (!st?.isDirectory()) continue
    out.push({ build: name, bytes: await sizeOf(join(root, name)), mtime: st.mtimeMs })
  }
  const order = (a: BuildInfo, b: BuildInfo): number => {
    try {
      const c = compareVersions(buildVersion(b.build), buildVersion(a.build))
      if (c) return c
    } catch { /* not a version: by age */ }
    return b.mtime - a.mtime
  }
  return out.sort(order)
}

/** Builds that running processes have open or run from: by command line, working folder and open binaries. */
export function buildsInUseByProcesses(home: string): Set<string> {
  const used = new Set<string>()
  const root = resolve(home, 'runtime') + sep
  const note = (text: string): void => {
    for (let i = text.indexOf(root); i >= 0; i = text.indexOf(root, i + 1)) {
      const b = runtimeBuildOf(home, text.slice(i).split(/[\s\0]/)[0]!)
      if (b && b !== CURRENT) used.add(b)
    }
  }
  const ps = spawnSync('ps', ['-axww', '-o', 'command='], { encoding: 'utf8', timeout: 10_000 })
  if (ps.status === 0) note(ps.stdout)
  const lsof = spawnSync('lsof', ['-n', '-P', '-Fn', '-d', 'cwd,txt'], { encoding: 'utf8', timeout: 20_000, maxBuffer: 64 << 20 })
  if (lsof.stdout) for (const l of lsof.stdout.split('\n')) if (l.startsWith('n')) note(l.slice(1))
  return used
}

/** Builds that a link in one of these skills folders points at (through `current` or not). */
export async function buildsLinkedFrom(home: string, skillDirs: readonly string[]): Promise<Set<string>> {
  const used = new Set<string>()
  for (const d of skillDirs) {
    const dir = await realpath(d).catch(() => null)
    if (!dir) continue
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const p = join(dir, name)
      if (!(await lstat(p).catch(() => null))?.isSymbolicLink()) continue
      const target = await readlink(p).catch(() => '')
      const b = runtimeBuildOf(home, target)
      if (b && b !== CURRENT) used.add(b)
    }
  }
  return used
}

export interface PruneInputs {
  home: string
  /** Builds a running process uses. */
  inUse: ReadonlySet<string>
  /** Builds some link still targets. */
  linked: ReadonlySet<string>
  keepNewest?: number
}

export async function planPrune(i: PruneInputs): Promise<PrunePlan> {
  const builds = await listBuilds(i.home)
  const cur = await readlink(join(i.home, 'runtime', CURRENT)).catch(() => null)
  const currentBuild = cur ? (runtimeBuildOf(i.home, resolve(i.home, 'runtime', cur)) ?? cur) : null
  const n = i.keepNewest ?? KEEP_NEWEST
  const keep: PrunePlan['keep'] = []
  const remove: BuildInfo[] = []
  builds.forEach((b, idx) => {
    const why = b.build === currentBuild ? 'current' : idx < n ? 'one of the newest' : i.inUse.has(b.build) ? 'in use by a running process' : i.linked.has(b.build) ? 'an agent still links to it' : null
    if (why) keep.push({ build: b.build, why })
    else remove.push(b)
  })
  return { builds, keep, remove, removeBytes: remove.reduce((s, b) => s + b.bytes, 0) }
}

/** Remove the planned builds (only ever the plan's own list, each a plain folder directly under runtime/). */
export async function applyPrune(home: string, plan: PrunePlan): Promise<{ removed: string[]; bytes: number }> {
  const removed: string[] = []
  let bytes = 0
  for (const b of plan.remove) {
    if (b.build === CURRENT || b.build.includes('/') || b.build.startsWith('.')) continue
    await rm(join(home, 'runtime', b.build), { recursive: true, force: true })
    removed.push(b.build)
    bytes += b.bytes
  }
  return { removed, bytes }
}

export { sizeWords } from './runtime-prune-words.ts'
