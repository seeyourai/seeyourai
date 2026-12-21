// How often an agent's brain is committed and pushed by the tick: GIT_SYNC_EVERY.
// Pure: no files, no clock. The tick keeps the time of the last good save (brain/sync.ts).

export const SYNC_DEFAULT_MINUTES = 60

/** `1m`, `1h`, `1d` (also `15m`, `2h`) or plain minutes (`15`) to minutes. Missing or unreadable: an hour. */
export function parseSyncEvery(value: string | undefined): number {
  const m = /^(\d+)\s*([mhd]?)$/i.exec((value ?? '').trim())
  if (!m) return SYNC_DEFAULT_MINUTES
  const n = Number(m[1])
  if (!(n > 0)) return SYNC_DEFAULT_MINUTES
  const unit = (m[2] || 'm').toLowerCase()
  return n * (unit === 'd' ? 1440 : unit === 'h' ? 60 : 1)
}

/**
 * Should this tick save the brain? `off` never. Never saved before, or the last save did not
 * work (`lastOk` null): yes, so a failure is retried on the next tick, not after a full interval.
 */
export function syncDue(o: { off?: boolean; every?: string; lastOkMs: number | null; nowMs: number }): boolean {
  if (o.off) return false
  if (o.lastOkMs === null) return true
  return o.nowMs - o.lastOkMs >= parseSyncEvery(o.every) * 60_000
}

/** The setting in plain words, for Settings. */
export function syncEveryWords(sync: string | undefined, every: string | undefined): string {
  if ((sync ?? '').trim().toLowerCase() === 'off') return 'Saves the brain to GitHub: off'
  const min = parseSyncEvery(every)
  const when = min === 1 ? 'every minute'
    : min === 60 ? 'every hour'
    : min === 1440 ? 'every day'
    : min % 1440 === 0 ? `every ${min / 1440} days`
    : min % 60 === 0 ? `every ${min / 60} hours`
    : `every ${min} minutes`
  return `Saves the brain to GitHub: ${when}`
}
