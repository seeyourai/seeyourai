// JOBS ON THIS COMPUTER: the primary runs its own jobs, with no second computer enrolled.
//
// It is a worker in everything but the wire: the same job store, the same sandbox (commands/
// worker-agent.ts runJob), the same events, timeout, cancel and run record. Its name is reserved,
// so no enrolled worker can take it, and a job is "on" it like on any worker. Off until the
// owner turns it on; at most `max` of them run at once.
//
//   <home>/local-jobs.json   { "enabled": true, "max": 1 }   (0600)

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'


import { LOCAL_WORKER } from './run-record.ts'
export { LOCAL_WORKER, computerLabel } from './run-record.ts'
export const DEFAULT_LOCAL_MAX = 1
/** The most local jobs the owner can allow at once. */
export const MAX_LOCAL_JOBS = 4

export interface LocalJobsConfig {
  enabled: boolean
  max: number
}

export const localJobsPath = (home: string): string => join(home, 'local-jobs.json')

export const clampLocalMax = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.min(MAX_LOCAL_JOBS, Math.floor(n))) : DEFAULT_LOCAL_MAX

/** Anything unreadable or unexpected is "off" with the default cap. */
export async function loadLocalJobs(home: string): Promise<LocalJobsConfig> {
  const text = await readFile(localJobsPath(home), 'utf8').catch(() => null)
  try {
    const r = text ? (JSON.parse(text) as Record<string, unknown>) : {}
    return { enabled: r.enabled === true, max: clampLocalMax(r.max) }
  } catch {
    return { enabled: false, max: DEFAULT_LOCAL_MAX }
  }
}

export async function saveLocalJobs(home: string, patch: { enabled?: boolean; max?: number }): Promise<LocalJobsConfig> {
  const cur = await loadLocalJobs(home)
  const next = { enabled: patch.enabled ?? cur.enabled, max: patch.max === undefined ? cur.max : clampLocalMax(patch.max) }
  await mkdir(home, { recursive: true, mode: 0o700 })
  await writeFileAtomic(localJobsPath(home), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  return next
}

/** The harnesses a job on this computer may use: the ones whose sandbox settings we write (claude) or that run only a model (ollama). */
export const LOCAL_HARNESSES: readonly string[] = ['claude', 'ollama']

/** Where local jobs get their folders: apart from the job store (`<home>/jobs`), one root per runner slot. */
export const localRunRoot = (home: string, slot: number): string => join(home, 'local-jobs', `run-${slot}`)

/** Names no enrolled worker may take: the runner's own, and the words the CLI takes for it. */
export const RESERVED_WORKER_NAMES: readonly string[] = [LOCAL_WORKER, 'local', 'this']
