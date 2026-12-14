// The figures every example machine reports about itself: disk, specs, uptime. They are invented, and
// they are the default of every stage (startExample in serve-kit.ts), so no picture can show this
// computer's own disk space, OS version or uptime. A stage that wants other figures passes its own
// `insights` in `extra`.

import { createInsightsCache, type InsightsCache, type UsageResult } from '../../../src/lib/insights/computer-insights.ts'
import type { AgentUsage, ComputerSpecs, DiskInfo, UsageCategory } from '../../../src/lib/insights/types.ts'

const GB = 1024 ** 3

/** The example computer's disk: deliberately not a size a real computer has. */
export const EXAMPLE_DISK: DiskInfo = { path: '/', totalBytes: 640 * GB, freeBytes: 87 * GB }

export const EXAMPLE_SPECS: ComputerSpecs = {
  model: 'ExampleBook1,1', chip: 'Example Chip', cores: 10, memoryBytes: 32 * GB, os: 'macOS', osVersion: '15.0', arch: 'arm64', uptimeSec: 3 * 86400 + 4 * 3600,
}

/** Invented sizes (GB) for the "Space used by See Your AI" list: messages, media, logs, transcripts, brain. */
export function exampleAgentUsage(name: string, gb: [number, number, number, number, number], ageH: number, now: number): AgentUsage {
  const keys: UsageCategory[] = ['messages', 'media', 'logs', 'transcripts', 'brain']
  const categories = Object.fromEntries(keys.map((k, i) => [k, { bytes: Math.round(gb[i]! * GB), files: 10, newestMs: now - ageH * 3_600_000, partial: false }])) as AgentUsage['categories']
  return { name, bytes: Math.round(gb.reduce((a, b) => a + b, 0) * GB), newestMs: now - ageH * 3_600_000, partial: false, categories }
}

/** The example computer's insights: the invented disk and specs, and the sizes `agents` say (none by default). */
export function exampleInsights(host: string, now: number, agents: AgentUsage[] = []): InsightsCache {
  const total = agents.reduce((n, a) => n + a.bytes, 0)
  const measure = async (): Promise<UsageResult> => ({ totalBytes: total + (agents.length ? Math.round(0.3 * GB) : 0), sharedBytes: agents.length ? Math.round(0.3 * GB) : 0, partial: false, agents })
  return createInsightsCache({ now: () => now, name: host, disk: async () => EXAMPLE_DISK, specs: async () => EXAMPLE_SPECS, measure })
}

/** Measured once and given a moment to settle, so the first answer already holds the sizes. */
export async function warmed(c: InsightsCache): Promise<InsightsCache> {
  await c.get()
  await new Promise(r => setTimeout(r, 20))
  return c
}
