// How much memory this program itself holds, and whether it has held more than it should for a while. The dashboard service looks every
// time its job timer runs; `seeyourai doctor` and the "This computer" panel say it when it stays over (commands/machine-check.ts).
//
//   serviceMemory.look()    // one reading; bytes, or null where it cannot be read
//   serviceMemory.over()    // { bytes, since } once every reading of the last OVER_FOR_MS was over MEMORY_BUDGET, else null
//
// The number is what the computer cannot give to anything else: on macOS the kernel's footprint of the process (what Activity Monitor
// shows), on Linux its own pages, in memory or swapped out. Resident memory is another number: it counts shared files and misses what is compressed.

import { readFileSync } from 'node:fs'
import { dlopen, ptr } from 'bun:ffi'

/** The most the dashboard service should hold, however much it has to look after. */
export const MEMORY_BUDGET = 512 * 1024 ** 2
/** A page that asks for a lot may pass it for a moment: only this long without one reading under it counts. */
export const OVER_FOR_MS = 10 * 60_000

function macFootprint(): () => number | null {
  const lib = dlopen('/usr/lib/libproc.dylib', { proc_pid_rusage: { args: ['i32', 'i32', 'ptr'], returns: 'i32' } })
  // struct rusage_info_v4 (296 bytes) as 64-bit words: ri_phys_footprint is the 10th.
  const info = new BigUint64Array(64)
  return () => (lib.symbols.proc_pid_rusage(process.pid, 4, ptr(info)) === 0 ? Number(info[9]!) : null)
}

/** From /proc/<pid>/status. */
export function parseOwnPages(status: string): number | null {
  const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+) kB`, 'm').exec(status)?.[1] ?? NaN)
  const own = kb('RssAnon')
  return Number.isFinite(own) ? (own + (kb('VmSwap') || 0)) * 1024 : null
}

let reader: (() => number | null) | undefined
/** This program's own memory in bytes; null when it cannot be told here. */
export function ownMemory(): number | null {
  try {
    reader ??= process.platform === 'darwin' ? macFootprint() : () => parseOwnPages(readFileSync('/proc/self/status', 'utf8'))
    return reader()
  } catch { return null }
}

export interface MemoryOver { bytes: number; /** When the first of the readings over it was made (ms). */ since: number }

export function createMemoryWatch(o: { read?: () => number | null; now?: () => number; log?: (line: string) => void } = {}) {
  const read = o.read ?? ownMemory
  const now = o.now ?? Date.now
  let high: MemoryOver | null = null
  let said = false
  const over = (): MemoryOver | null => (high && now() - high.since >= OVER_FOR_MS ? high : null)
  return {
    look(): void {
      const bytes = read()
      if (bytes === null || bytes <= MEMORY_BUDGET) { high = null; said = false; return }
      high = { bytes, since: high?.since ?? now() }
      if (over() && !said) { said = true; o.log?.(`this service has held more than ${mbOf(MEMORY_BUDGET)} of memory for ${OVER_FOR_MS / 60_000} minutes (now ${mbOf(bytes)})`) }
    },
    over,
  }
}

export const mbOf = (bytes: number): string => `${Math.round(bytes / 1024 ** 2)} MB`

/** The dashboard service's own watch: it has readings only in that program. */
export const serviceMemory = createMemoryWatch({ log: l => console.error(`daemon: ${l}`) })
