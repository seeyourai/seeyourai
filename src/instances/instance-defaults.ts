// Where an instance keeps its files, how its brain head and the plan reset are read, and how they are removed.

import { planLeft } from '../plan/index.ts'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { INSTANCE_ID_RE } from '../workers/index.ts'
import { execCapture } from '../lib/core/proc.ts'

export const dirOf = (home: string) => join(home, 'instances')

export async function defaultBrainHead(dir: string): Promise<string> {
  const r = await execCapture(['git', '-C', dir, 'rev-parse', 'HEAD'], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, timeoutMs: 10_000 })
  return r.code === 0 && /^[0-9a-f]{7,64}$/.test(r.stdout) ? r.stdout : 'unknown'
}

/** The reset of the exhausted window on this computer's plan meter (null: not known, or the meter cannot be read). */
export async function defaultPlanReset(failedAt: string): Promise<number | null> {
  const iso = planLeft.usedUpUntil(await planLeft.claude(), failedAt)
  const ms = iso ? Date.parse(iso) : NaN
  return Number.isFinite(ms) ? ms : null
}

/** Removes an instance's files (tests, and an owner's clean-up); never touches a running one. */
export async function removeInstanceFiles(home: string, id: string, { keepRecord = false } = {}): Promise<void> {
  if (!INSTANCE_ID_RE.test(id)) return
  if (!keepRecord) await rm(join(dirOf(home), `${id}.json`), { force: true })
  for (const n of [`${id}.header.md`, `${id}.context.md`, `${id}.env`, `${id}.mcp.json`, `${id}.held.json`, ...(keepRecord ? [] : [`${id}.continued`])]) await rm(join(dirOf(home), n), { force: true })
  await rm(join(dirOf(home), `${id}.bridge`), { recursive: true, force: true })
  await rm(join(dirOf(home), `${id}.outbox`), { recursive: true, force: true })
}
