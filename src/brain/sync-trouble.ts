// A push or a save that fails. Most are over in a minute (a restart, a network that was away), so nobody is told until
// one has failed for half an hour without a success. Then the computer's Steward; the owner when there is none, or when
// it still fails a day later. A secret in a commit is the owner's at once.
//
// The marker in the agent's state folder is the streak: it keeps the sync from counting as good, and says who was told.
// Removed by a success. Nobody counts as told unless the message went, and a marker in doubt says nobody was
// (lib/core/told-marker.ts). When it cannot be written, how long it has failed is not known, so the owner is told.

import { join } from 'node:path'
import type { Logger } from '../lib/core/log.ts'
import { timestamp } from '../lib/core/log.ts'
import { clearMarker, justTried, markerObject, mayRepeat, past, readMarker, writeMarker } from '../lib/core/told-marker.ts'
import type { SyncRun } from './sync.ts'

export const PUSH_FAILED = 'PUSH_FAILED'
export const SAVE_FAILED = 'SAVE_FAILED'
type Marker = typeof PUSH_FAILED | typeof SAVE_FAILED

export const WAIT_MS = 30 * 60_000
export const OWNER_AFTER_MS = 24 * 3600_000

interface Streak {
  since: number
  reason: string
  /** For the owner, after the agent's name. */
  message: string
  /** The last try to tell the one who is due; gone once that worked. */
  tried?: number
  /** When the Steward was told. */
  steward?: number
  owner?: true
  /** Set while a secret waits in a commit: false until the owner heard of it. */
  secret?: boolean
}

async function readStreak(file: string, now: number): Promise<Streak | null> {
  const text = await readMarker(file)
  if (text === null) return null
  const [first = '', second = ''] = text.split('\n')
  const reason = first.replace(/^\S+ ?/, '').trim() || 'the reason was lost'
  const s = markerObject(second)
  if (s) {
    const tried = past(s.tried, now), steward = past(s.steward, now)
    return {
      since: past(s.since, now) ?? now,
      reason: typeof s.reason === 'string' ? s.reason : reason,
      message: typeof s.message === 'string' ? s.message : `memory is not reaching its backup\n${reason}`,
      ...(tried === undefined ? {} : { tried }),
      ...(steward === undefined ? {} : { steward }),
      ...(s.owner === true ? { owner: true as const } : {}),
      ...(s.secret === undefined ? {} : { secret: s.secret === true }),
    }
  }
  // Written by an older version. One that says the owner was told does not say that the message went: due now.
  const waiting = /^not told, since (\d+)$/.exec(second)
  const since = waiting ? past(Number(waiting[1]), now) ?? now : first.trim() ? 0 : now
  return { since, reason, message: `memory is not reaching its backup\n${reason}` }
}

const keep = (file: string, s: Streak): Promise<boolean> =>
  writeMarker(file, `${timestamp()} ${s.reason.replace(/\s+/g, ' ')}\n${JSON.stringify(s)}\n`)

/** It works again. A secret the owner has not heard of stays until they have. */
export async function clearTrouble(stateDir: string, marker: Marker): Promise<void> {
  const file = join(stateDir, marker)
  if ((await readStreak(file, Infinity))?.secret !== false) await clearMarker(file)
}

/** A sync failed. `since`: when it began, if before now. */
export async function noteTrouble(ctx: SyncRun, log: Logger, marker: Marker, now: number, t: { reason: string; message: string; since?: number; secret?: 'new' | 'waiting' }): Promise<void> {
  const file = join(ctx.stateDir, marker)
  const old = await readStreak(file, now)
  const next: Streak = { ...old, since: old?.since ?? past(t.since, now) ?? now, reason: t.reason, message: t.message }
  if (old?.secret === false) {
    // The owner has yet to hear of a secret: that stays the message, and one more joins it.
    next.reason = old.reason
    next.message = t.secret === 'new' && !old.message.includes(t.message) ? `${old.message}\n${t.message}` : old.message
  } else if (t.secret === 'new' || (t.secret && next.secret === undefined)) {
    // A new secret is told even when an earlier one was; one still waiting is told once.
    next.secret = false
    delete next.tried
  } else if (!t.secret) delete next.secret
  await tell(ctx, log, marker, file, next, now)
}

/** Tells whoever is due about a failure already noted. Nothing without one. */
export async function tellTrouble(ctx: SyncRun, log: Logger, marker: Marker, now: number): Promise<void> {
  const file = join(ctx.stateDir, marker)
  const s = await readStreak(file, now)
  if (s) await tell(ctx, log, marker, file, s, now)
}

/** The same, only for a secret the owner has not heard of: asked every tick, also when no sync is due. */
export async function tellWaitingSecret(ctx: SyncRun, log: Logger, now: number): Promise<void> {
  if ((await readStreak(join(ctx.stateDir, PUSH_FAILED), now))?.secret === false) await tellTrouble(ctx, log, PUSH_FAILED, now)
}

function dueOf(s: Streak, now: number): 'steward' | 'owner' | null {
  if (s.secret !== undefined) return s.secret ? null : 'owner'
  if (s.owner) return null
  if (s.steward === undefined) return now - s.since >= WAIT_MS ? 'steward' : null
  return now - s.steward >= OWNER_AFTER_MS ? 'owner' : null
}

async function tell(ctx: SyncRun, log: Logger, marker: Marker, file: string, s: Streak, now: number): Promise<void> {
  const n = ctx.notice
  // The problem comes first: it is all that shows on a lock screen.
  const tellOwner = async (icon: string, more = ''): Promise<boolean> => {
    const host = await n.hostName().catch(() => ctx.botName)
    const sent = await n.notify(`${icon} ${n.identity(ctx.botName, host)}: ${s.message}${more}`).catch(() => false)
    await log(sent ? `notified operator: ${s.reason}` : `could not notify the operator (tried again later): ${s.reason}`)
    return sent
  }

  const due = dueOf(s, now)
  const go = due !== null && !justTried(s.tried, now)
  // Written before the message goes: a try whose end is not written down is made again, but not at the next tick.
  if (!(await keep(file, go ? { ...s, tried: now } : s))) {
    // Who was told, and since when it fails, cannot be known: the owner, whatever an old marker says.
    if (mayRepeat(now)) await tellOwner(s.secret === undefined ? '⚠️' : '🚨', '\nThis cannot be written down on that computer (is its disk full?), so you may hear it again.')
    return
  }
  if (!go) return
  const { tried: _, ...rest } = s
  if (due === 'steward') {
    const told = await n.tellSteward?.({
      title: marker === PUSH_FAILED ? `${ctx.botName}: its brain is not reaching GitHub` : `${ctx.botName}: its brain is not being saved`,
      what: s.message,
      todo: `Read that agent's log, fix what stops it, then run \`seeyourai agent sync ${ctx.botName}\`.`,
    }).catch(() => false)
    if (told) {
      await log(`told the Steward: ${s.reason}`)
      await keep(file, { ...rest, steward: now })
      return
    }
  }
  if (s.secret !== undefined) {
    if (!(await tellOwner('🚨'))) return
    // Another secret noted while this one was sent stays to be told.
    const after = await readStreak(file, now)
    if (!after || after.message === s.message) await keep(file, { ...rest, secret: true })
  } else if (await tellOwner('⚠️', s.steward === undefined ? '' : '\nIt still fails a day after the Steward was told.')) await keep(file, { ...rest, owner: true })
}
