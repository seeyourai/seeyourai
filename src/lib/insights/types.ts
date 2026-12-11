export const USAGE_CATEGORIES = ['messages', 'media', 'logs', 'transcripts', 'brain'] as const
export type UsageCategory = typeof USAGE_CATEGORIES[number]

export interface CategorySize { bytes: number; files: number; newestMs: number; partial: boolean }

export interface AgentUsage {
  name: string
  bytes: number
  /** Newest change in any of its files (ms since the epoch); 0 when it has none. */
  newestMs: number
  partial: boolean
  categories: Record<UsageCategory, CategorySize>
}

export interface ComputerSpecs {
  model: string | null
  chip: string
  cores: number
  memoryBytes: number
  os: string
  osVersion: string
  arch: string
  uptimeSec: number
}

export interface DiskInfo { path: string; totalBytes: number; freeBytes: number }

export interface ComputerInsights {
  computer: string
  readAt: number
  specs: ComputerSpecs
  disk: DiskInfo | null
  usage: {
    /** When the sizes were last measured (ms); 0 = not yet. */
    measuredAt: number
    /** True while a walk is running. */
    computing: boolean
    totalBytes: number
    /** The install's own files that belong to no agent (programs, logins, mailboxes, updates). */
    sharedBytes: number
    partial: boolean
    /** Biggest first. */
    agents: AgentUsage[]
  }
}

/** The shape of an answer from another computer, checked before it is shown. */
export function parseInsights(v: unknown): ComputerInsights | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, any>
  if (typeof r.computer !== 'string' || typeof r.readAt !== 'number') return null
  if (!r.specs || typeof r.specs !== 'object' || typeof r.specs.chip !== 'string') return null
  const u = r.usage
  if (!u || typeof u !== 'object' || !Array.isArray(u.agents) || typeof u.totalBytes !== 'number') return null
  for (const a of u.agents) {
    if (!a || typeof a.name !== 'string' || typeof a.bytes !== 'number' || !a.categories) return null
    for (const c of USAGE_CATEGORIES) if (typeof a.categories[c]?.bytes !== 'number') return null
  }
  if (r.disk !== null && (typeof r.disk?.totalBytes !== 'number' || typeof r.disk?.freeBytes !== 'number')) return null
  return r as ComputerInsights
}

export const LOW_DISK_PCT = 10
export const LOW_DISK_BYTES = 10 * 1024 ** 3

export function diskSpace(disk: DiskInfo | null): { freePct: number; low: boolean } | null {
  if (!disk || disk.totalBytes <= 0) return null
  const fraction = disk.freeBytes / disk.totalBytes
  return { freePct: fraction * 100, low: disk.freeBytes < LOW_DISK_BYTES || fraction < LOW_DISK_PCT / 100 }
}

export function biggestDiskUser(usage: ComputerInsights['usage']): string | null {
  const top = usage.agents[0]
  if (!usage.measuredAt || !top || top.bytes <= 0) return null
  const category = USAGE_CATEGORIES.reduce((biggest, key) => top.categories[key].bytes > top.categories[biggest].bytes ? key : biggest)
  return `${top.name} ${category}`
}
