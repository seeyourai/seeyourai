// The owner hears of a computer's disk before it is full: once when it has under 20 GB free, or will be full within about
// two days at the pace of the last day and also at that of the last hours (a big download that is over fills nothing), and not
// again until it was better. The figures are the busy history's
// (busy-history.ts); called from the dashboard's minute tick.
//
//   <watchdog folder>/computer-disk-notice.json   { "told": ["demo-linux"] }

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { computerLabel, LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import type { BusyPoint } from './busy-view.ts'
import { loadPrimary } from './worker-primary.ts'
import { loadWorkers } from './worker-tokens.ts'
import { authDir } from '../access/index.ts'

export const DISK_NOTICE_GB = 20
/** Armed again only from this much free, so a disk hovering around the limit is not told of twice. */
const REARM_GB = 25
const SOON_HOURS = 48
/** And only when it is this far from full again. */
const REARM_HOURS = 96
/** Less of a day than this says nothing about its pace. */
const PACE_MIN_HOURS = 6
/** The last hours, and the last one: it must still be filling in each. */
const LATELY_HOURS = [3, 1]
/** A figure older than this is not "now": the computer is off or does not report. */
const FRESH_MS = 2 * 60 * 60_000

/** The computers this one watches: its workers and itself. A worker leaves itself to its main computer. */
export async function diskComputers(home: string): Promise<string[]> {
  const workers = (await loadWorkers(authDir(home))).workers.map(w => w.name)
  return [...(await loadPrimary(home) ? [] : [LOCAL_WORKER]), ...workers]
}

/**
 * Free now, and in how many hours it is full: at the pace of the last day (`dayHours`), and at the slowest of that and the paces of the
 * last three hours and the last one (`hours`). Null: not filling, or too little is known.
 */
export function diskOutlook(points: readonly BusyPoint[], now: number): { freeGb: number; hours: number | null; dayHours: number | null } | null {
  const day = points.filter(p => p.d !== undefined && p.t * 1000 > now - 24 * 3600_000 && p.t * 1000 <= now)
  const last = day.at(-1)
  if (!last || now - last.t * 1000 > FRESH_MS) return null
  const fullIn = (from: BusyPoint | undefined, atLeast: number): number | null => {
    const span = from ? (last.t - from.t) / 3600 : 0
    const used = from ? from.d! - last.d! : 0
    return span >= atLeast && used > 0 ? last.d! / (used / span) : null
  }
  const dayHours = fullIn(day[0], PACE_MIN_HOURS)
  const paces = [dayHours, ...LATELY_HOURS.map(h => fullIn(day.findLast(p => last.t - p.t >= h * 3600), h))]
  return { freeGb: last.d!, dayHours, hours: paces.includes(null) ? null : Math.max(...paces as number[]) }
}

/** Who was told, in this process too: when the state file is damaged or cannot be written (a full disk), the owner still hears, and once. */
const toldHere = new Map<string, Set<string>>()

export async function checkComputerDisks(o: {
  /** Where the state is kept (the machine's watchdog folder). */
  dir: string
  computers: () => Promise<string[]>
  points: (computer: string) => Promise<BusyPoint[]>
  send: (message: string) => Promise<boolean>
  /** True when the owner already heard of this one's disk by another notice. */
  toldElsewhere?: (computer: string) => Promise<boolean>
  now?: () => number
}): Promise<void> {
  const unlock = tryMachineLock(join(o.dir, 'computer-disk-notice.lock'))
  if (!unlock) return
  try {
    const path = join(o.dir, 'computer-disk-notice.json')
    let told = toldHere.get(path)
    if (!told) {
      const raw = await readFile(path, 'utf8').then(t => (JSON.parse(t) as { told?: unknown } | null)?.told).catch(() => null)
      told = new Set(Array.isArray(raw) ? raw.filter((n): n is string => typeof n === 'string') : [])
      toldHere.set(path, told)
    }
    const save = () => writeFileAtomic(path, `${JSON.stringify({ told: [...told] })}\n`).catch(() => {})
    for (const name of await o.computers()) {
      const at = diskOutlook(await o.points(name), (o.now ?? Date.now)())
      if (!at) continue
      const low = at.freeGb < DISK_NOTICE_GB
      const soon = at.hours !== null && at.hours < SOON_HOURS
      if (told.has(name)) {
        if (at.freeGb >= REARM_GB && (at.dayHours === null || at.dayHours > REARM_HOURS)) { told.delete(name); await save() }
        continue
      }
      if (!low && !soon) continue
      // Heard another way: noted, so it is not said again the moment that other notice is cleared.
      const quiet = await o.toldElsewhere?.(name)
      told.add(name)
      await save()
      if (quiet) continue
      const pace = soon ? ` At this pace it is full in about ${at.hours! < 2 ? 'an hour or two' : at.hours! < 36 ? `${Math.round(at.hours!)} hours` : '2 days'}.` : ''
      const sent = await o.send(`Disk space on ${computerLabel(name)}: ${at.freeGb.toFixed(1)} GB free.${pace} Jobs stop when it is full.`).catch(() => false)
      if (!sent) { told.delete(name); await save() }
    }
  } finally { unlock() }
}
