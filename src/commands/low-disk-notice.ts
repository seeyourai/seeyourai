import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { localDateKey } from '../lib/bot/schedule-when.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import type { InsightsCache } from '../lib/insights/computer-insights.ts'
import { biggestDiskUser, diskSpace } from '../lib/insights/types.ts'
import { tryMachineLock } from '../lib/system/machine-lock.ts'
import { machineWatchdogDir } from './ops-alert.ts'

interface NoticeState {
  lastNoticeDate: string | null
  notifiedWhileLow: boolean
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
    if (!space.low) {
      if (state.notifiedWhileLow) await save({ ...state, notifiedWhileLow: false })
      return
    }
    const today = localDateKey(new Date((o.now ?? Date.now)()))
    if (state.notifiedWhileLow || (state.lastNoticeDate && state.lastNoticeDate >= today)) return

    let message = `Low disk on ${computer}: ${gb(disk.freeBytes)} free (${Math.round(space.freePct)}%).`
    if (usage.measuredAt > 0) {
      const biggest = biggestDiskUser(usage)
      message += ` See Your AI uses ${gb(usage.totalBytes)}${biggest ? `; biggest: ${biggest}` : ''}.`
    }

    // Reserve before handing off so a daemon restart after sending won't repeat the notice.
    await save({ lastNoticeDate: today, notifiedWhileLow: true })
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
