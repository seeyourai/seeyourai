// A start somebody asked for or planned (an update, a restart or start by command, from the dashboard or by the Steward)
// is not news to the owner. Whoever plans it leaves this marker in the agent's state folder, and the start takes it
// (back-online.ts). No marker, or one in doubt, means nobody planned it, so the owner hears: when in doubt, send.

import { join } from 'node:path'
import { clearMarker, markerObject, past, pastStamp, readMarker, writeMarker } from '../lib/core/told-marker.ts'
import { bootId } from '../lib/system/boot-id.ts'

const FILE = 'planned_start'
/** When the owner was last told of a start, or it was settled that they need not be. */
const SETTLED = 'start_settled'
/** Older than this, the start it was written for never came: longer than a slow sync and a queue for the launch gate. */
export const PLANNED_FOR_MS = 15 * 60_000

export interface PlannedStart {
  /** Set when seeyourai restarted it because something was wrong: the owner hears, with these words. */
  trouble?: string
}

export async function notePlannedStart(stateDir: string, o: PlannedStart = {}, now: number = Date.now(), boot: string | null = bootId()): Promise<void> {
  // Unwritten, the owner gets one message too many, which is the safe way round.
  await writeMarker(join(stateDir, FILE), JSON.stringify({ at: now, boot, ...o }))
}

export const forgetPlannedStart = (stateDir: string): Promise<boolean> => clearMarker(join(stateDir, FILE))

/** The marker for this start, taken. Null when there is none, it is old, or it is not known to be from this start of the computer. */
export async function takePlannedStart(stateDir: string, now: number, boot: string | null): Promise<PlannedStart | null> {
  const text = await readMarker(join(stateDir, FILE))
  if (text === null) return null
  // One that cannot be taken would silence the next start too.
  if (!(await forgetPlannedStart(stateDir))) return null
  const m = markerObject(text)
  const at = past(m?.at, now)
  if (!m || at === undefined || now - at > PLANNED_FOR_MS || boot === null || m.boot !== boot) return null
  return typeof m.trouble === 'string' ? { trouble: m.trouble } : {}
}

export const noteSettled = async (stateDir: string, now: number = Date.now()): Promise<void> => { await writeMarker(join(stateDir, SETTLED), String(now)) }

export const settledAt = async (stateDir: string, now: number): Promise<number | undefined> => pastStamp(await readMarker(join(stateDir, SETTLED)), now)

/**
 * A launch (begun at `startedAt`) that was ended on purpose to begin again. That is planned, but only once the launch
 * itself was settled: one that ended before its message went leaves the message to the next.
 */
export async function planAfterSwitch(stateDir: string, startedAt: number, now: number = Date.now(), boot: string | null = bootId()): Promise<void> {
  const settled = await settledAt(stateDir, now)
  if (settled !== undefined && settled >= startedAt) await notePlannedStart(stateDir, {}, now, boot)
}
