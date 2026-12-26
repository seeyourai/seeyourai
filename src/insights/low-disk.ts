import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { localDateKey } from '../lib/core/dates.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import type { InsightsCache } from './measure.ts'
import { biggestDiskUser, diskSpace } from './view.ts'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import { machineWatchdogDir } from '../lib/core/clock-stamp.ts'
import { brandName } from '../lib/core/brand.ts'

interface NoticeState {
  lastNoticeDate: string | null
  notifiedWhileLow: boolean
  /** The "nearly full" notice went out and the disk has not recovered since. Absent in files from before it existed. */
  notifiedNearlyFull?: boolean
}

/** Under this many GB free the second notice goes out, unless the owner chose another limit: "low" can last for days, so the first one may be long past when the disk runs out. */
export const NEARLY_FULL_GB = 3
/** The second notice is armed again only from this many times its limit, so a disk hovering around it does not repeat it. */
const REARM_TIMES = 2

/** The owner's own limit for the second notice, on this computer: `{ "almostFullGb": 20 }`, 0 for none. */
export const diskNoticePath = (home: string) => join(home, 'disk-notice.json')

/** Read at every check, so a change needs no restart. A missing, unreadable or odd file means the default: a typing mistake must not turn the warning off. */
export async function almostFullBytes(home: string): Promise<number> {
  let gb: unknown
  try {
    gb = (JSON.parse(await readFile(diskNoticePath(home), 'utf8')) as { almostFullGb?: unknown } | null)?.almostFullGb
  } catch { /* the default */ }
  return (typeof gb === 'number' && Number.isFinite(gb) && gb >= 0 ? gb : NEARLY_FULL_GB) * 1024 ** 3
}

/** Has the owner heard that this computer's disk is low, and not recovered since? */
export async function toldLowDisk(home: string): Promise<boolean> {
  try {
    const s = await readState(join(machineWatchdogDir(home), 'low-disk-notice.json'))
    return s.notifiedWhileLow || s.notifiedNearlyFull === true
  } catch { return false }
}

async function readState(path: string): Promise<NoticeState> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    return { lastNoticeDate: null, notifiedWhileLow: false }
  }
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`

export async function checkLowDisk(o: {
  home: string
  insights: Pick<InsightsCache, 'get'>
  send: (message: string) => Promise<boolean>
  now?: () => number
}): Promise<void> {
  const dir = machineWatchdogDir(o.home)
  const unlock = tryMachineLock(join(dir, 'low-disk-notice.lock'))
  if (!unlock) return
  try {
    const { computer, disk, usage } = await o.insights.get()
    const space = diskSpace(disk)
    if (!disk || !space) return

    const path = join(dir, 'low-disk-notice.json')
    const state = await readState(path)
    const save = (next: NoticeState) => writeFileAtomic(path, JSON.stringify(next) + '\n')
    const limit = await almostFullBytes(o.home)
    const nearlyFull = disk.freeBytes < limit
    if (state.notifiedNearlyFull && disk.freeBytes >= limit * REARM_TIMES) {
      delete state.notifiedNearlyFull
      await save(state)
    }
    // The owner's limit can be above the low one, so a disk that is not low can still be under it.
    if (!space.low && !nearlyFull) {
      if (state.notifiedWhileLow) await save({ ...state, notifiedWhileLow: false })
      return
    }
    const today = localDateKey(new Date((o.now ?? Date.now)()))
    const dueNearlyFull = nearlyFull && !state.notifiedNearlyFull
    const dueLow = space.low && !state.notifiedWhileLow && !(state.lastNoticeDate && state.lastNoticeDate >= today)
    if (!dueNearlyFull && !dueLow) return

    const free = `${gb(disk.freeBytes)} free (${Math.round(space.freePct)}%)`
    let message = dueNearlyFull
      ? `Disk almost full on ${computer}: ${free}. Free up space soon: with none left, agents cannot save their work and the computer can crash.`
      : `Low disk on ${computer}: ${free}.`
    if (usage.measuredAt > 0) {
      const biggest = biggestDiskUser(usage)
      message += ` ${brandName()} uses ${gb(usage.totalBytes)}${biggest ? `; biggest: ${biggest}` : ''}.`
    }

    // Reserve before handing off so a daemon restart after sending won't repeat the notice.
    // A disk that is not low yet (the owner's limit is above it) still gets the low notice later.
    await save({ lastNoticeDate: space.low ? today : state.lastNoticeDate, notifiedWhileLow: space.low, ...(nearlyFull || state.notifiedNearlyFull ? { notifiedNearlyFull: true } : {}) })
    let sent = false
    try {
      sent = await o.send(message)
    } finally {
      if (!sent) await save(state)
    }
  } finally {
    unlock()
  }
}
