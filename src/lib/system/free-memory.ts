// How much memory the machine has available, as a percentage. null = unknown.
// "Available" means what the OS could hand out without swapping, not the bare
// free-page count, which is near zero on any healthy machine.

import { readFile } from 'node:fs/promises'
import { execCapture } from '../core/proc.ts'

/** `memory_pressure -Q` (macOS). */
export function parseMemoryPressure(text: string): number | null {
  const m = /free percentage:\s*(\d{1,3})%/i.exec(text)
  return m ? Number(m[1]) : null
}

/** /proc/meminfo (Linux). */
export function parseMeminfo(text: string): number | null {
  const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? NaN)
  const pct = (kb('MemAvailable') / kb('MemTotal')) * 100
  return Number.isFinite(pct) ? Math.round(pct) : null
}

export async function freeMemoryPct(): Promise<number | null> {
  if (process.platform === 'darwin') return parseMemoryPressure((await execCapture(['/usr/bin/memory_pressure', '-Q'])).stdout)
  return parseMeminfo(await readFile('/proc/meminfo', 'utf8').catch(() => ''))
}
