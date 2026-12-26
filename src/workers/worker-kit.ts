// What the worker's pieces share: its files and pause switch, its timings, and the retry loop.

import { isWorkspaceId, keyProblem } from '../harness/index.ts'
import type { SentKey } from './worker-types.ts'
import { devCliRun } from '../lib/core/dev-run.ts'
import { appendFile, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { assets, compiledBinary } from '../lib/core/assets.ts'
import { repoVersion } from '../lib/core/release-version.ts'
import { validateAllowHosts } from './job-command.ts'
import { clearSelfCheck } from './worker-self-check.ts'
import { dropAllLate } from './late-delivery.ts'
import { RunDeps } from './worker-types.ts'

export const workerPausedPath = (home: string): string => join(home, 'worker', 'paused')

export const workerManageLogPath = (home: string): string => join(home, 'worker', 'manage.log')

export const INIT_WAIT_MS = 45_000

/** An instance that has heard nothing from the primary for this long ends itself. */
export const INSTANCE_LOST_MS = 90_000

export const runDir = (home: string) => join(home, 'worker', 'run')

export async function isWorkerPaused(home: string): Promise<boolean> {
  return (await readFile(workerPausedPath(home), 'utf8').catch(() => null)) !== null
}

export async function setWorkerPaused(home: string, paused: boolean): Promise<void> {
  if (!paused) {
    const was = await isWorkerPaused(home)
    await rm(workerPausedPath(home), { force: true })
    // Resuming is the owner's word to try again: a failed self-check is forgotten and runs anew.
    await clearSelfCheck(home).catch(() => {})
    // A job the pause stopped may have kept its end after it: that is not sent either. A worker that was not paused
    // (`worker start` after a lost connection) keeps what it still has to send.
    if (was) await dropAllLate(home)
    return
  }
  await mkdir(join(home, 'worker'), { recursive: true, mode: 0o700 })
  await writeFileAtomic(workerPausedPath(home), 'paused\n', { mode: 0o600 })
  // Paused: nothing kept from before is delivered late any more (workers/late-delivery.ts); kept checkouts stay in .kept.
  await dropAllLate(home)
}

/** Thrown when a paused worker is asked for something it does not take while paused. */
export class WorkerPausedError extends Error {
  constructor() { super('worker is paused') }
}

export const HEARTBEAT_MS = 10_000

export const WORKER_RETRY_MS = 1000

/** How often a managed worker repeats its info report on its own. */
export const REPORT_EVERY_MS = 600_000

/** How often it reads its CPU and memory for the primary's graph. Under two of the 25 s calls that carry it, so one goes about every 50 s. */
export const MACHINE_EVERY_MS = 45_000

/** How long past the long poll's own wait a poll may go unanswered before its connection is taken as dead. */
export const POLL_GRACE_MS = 30_000

/** The hosts a job may reach, as the primary sent them; anything not a plain host name is dropped (less network, never more). */
export const allowHostsOf = (raw: unknown): string[] => { const v = validateAllowHosts(raw); return v.ok ? v.hosts : [] }

/** The API key that came with a job. One that is not whole is said to be so: the job is then not run on another key. */
export function sentKeyOf(raw: unknown): SentKey | 'unreadable' {
  const { key, workspaceId } = (raw && typeof raw === 'object' ? raw : {}) as { key?: unknown; workspaceId?: unknown }
  if (typeof key !== 'string' || keyProblem(key) || (workspaceId !== undefined && (typeof workspaceId !== 'string' || !isWorkspaceId(workspaceId)))) return 'unreadable'
  return { key: key.trim(), ...(workspaceId ? { workspaceId } : {}) }
}

export const pollDeadlineMs = (waitS: number): number => waitS * 1000 + POLL_GRACE_MS

export function oneLine(s: string, max = 140): string {
  const line = s.replace(/\r/g, '').split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return line.length > max ? `${line.slice(0, max)}…` : line
}

export async function retry(ms: number, signal?: AbortSignal, pause?: RunDeps['pause']): Promise<void> {
  if (signal?.aborted) return
  if (pause) return pause(ms)
  await new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

export function currentHarnessVersion(d: RunDeps): string {
  if (d.manage?.version) return d.manage.version
  return assets().build()?.version ?? repoVersion(d.manage?.harnessDir ?? assets().root()).version
}

export function defaultSelfRun(d: RunDeps): readonly string[] {
  if (d.manage?.selfRun) return d.manage.selfRun
  const bin = compiledBinary()
  if (bin) return [bin]
  return devCliRun(process.execPath, d.manage?.harnessDir ?? assets().root())
}

export async function appendManageLog(home: string, line: string, ts: number): Promise<void> {
  await mkdir(join(home, 'worker'), { recursive: true, mode: 0o700 })
  await appendFile(workerManageLogPath(home), `${new Date(ts).toISOString()} ${line}\n`, { mode: 0o600 })
}
