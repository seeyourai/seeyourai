// How busy a computer is, in percent and in words, from the figures it reports: one formula for the pages, the CLI and the router. No files.

export interface UsageFigures {
  memory: { totalBytes: number; freeBytes: number }
  cpuCores: number
  memoryAvailableBytes?: number
  load1?: number
  /** Measured, 0 to 1. */
  cpuBusy?: number
}

/** Memory and CPU in use, in percent (not rounded, never over 100), or null when the numbers were not given. */
export function usageOf(i: UsageFigures | null | undefined): { memoryPct: number; cpuPct: number | null } | null {
  if (!i || i.memory.totalBytes <= 0) return null
  const share = (v: number) => Math.min(1, Math.max(0, v)) * 100
  // Measured CPU when the worker sent it; an older worker's load average (which overstates it) otherwise.
  const cpu = typeof i.cpuBusy === 'number' ? i.cpuBusy : typeof i.load1 === 'number' && i.cpuCores > 0 ? i.load1 / i.cpuCores : null
  return { memoryPct: share(1 - (i.memoryAvailableBytes ?? i.memory.freeBytes) / i.memory.totalBytes), cpuPct: cpu === null ? null : share(cpu) }
}

/** "memory 41% · CPU 12%" from a worker's report, or null when it did not give the numbers. */
export function usageWords(i: UsageFigures | null | undefined): string | null {
  const u = usageOf(i)
  return u && `memory ${Math.round(u.memoryPct)}%${u.cpuPct === null ? '' : ` · CPU ${Math.round(u.cpuPct)}%`}`
}
