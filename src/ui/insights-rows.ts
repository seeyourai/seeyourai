// What the "This computer" card shows, worked out from the insights answer: plain text, no DOM.

import { bytes, relative } from './format.ts'
import { LOW_DISK_BYTES, LOW_DISK_PCT, USAGE_CATEGORIES, type AgentUsage, type ComputerInsights, type UsageCategory } from '../lib/insights/types.ts'

export const CATEGORY_LABEL: Record<UsageCategory, string> = {
  messages: 'Messages', media: 'Media', logs: 'Logs', transcripts: 'Transcripts', brain: 'Brain',
}

export function uptimeText(sec: number): string {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`
}

export function diskView(i: ComputerInsights): { usedPct: number; text: string } | null {
  const d = i.disk
  if (!d || d.totalBytes <= 0) return null
  const used = Math.max(0, d.totalBytes - d.freeBytes)
  return { usedPct: Math.min(100, Math.round((used / d.totalBytes) * 100)), text: `${bytes(d.freeBytes)} free of ${bytes(d.totalBytes)}` }
}

export function specLines(i: ComputerInsights): string[] {
  const s = i.specs
  const cores = s.cores > 0 ? `${s.chip} · ${s.cores} cores` : s.chip
  return [
    s.model ? `${s.model} · ${cores}` : cores,
    `${bytes(s.memoryBytes)} memory`,
    `${s.os} ${s.osVersion}`.trim() + ` · up ${uptimeText(s.uptimeSec)}`,
  ]
}

export interface AgentRow {
  name: string
  total: string
  age: string
  /** The categories that hold something, biggest first. */
  parts: { key: UsageCategory; label: string; size: string }[]
}

export function agentRow(a: AgentUsage, now = Date.now()): AgentRow {
  const parts = USAGE_CATEGORIES
    .map(key => ({ key, label: CATEGORY_LABEL[key], n: a.categories[key].bytes, partial: a.categories[key].partial }))
    .filter(p => p.n > 0 || p.partial)
    .sort((x, y) => y.n - x.n)
    .map(p => ({ key: p.key, label: p.label, size: (p.partial ? 'at least ' : '') + bytes(p.n) }))
  return {
    name: a.name,
    total: (a.partial ? 'at least ' : '') + bytes(a.bytes),
    age: a.newestMs > 0 ? `changed ${relative(new Date(a.newestMs).toISOString(), now)}` : 'no files yet',
    parts,
  }
}

/** Biggest first, as measured. */
export const agentRows = (i: ComputerInsights, now = Date.now()): AgentRow[] => i.usage.agents.map(a => agentRow(a, now))

/** "Low disk: 8.2 GB free, See Your AI uses 3.1 GB (biggest: helperbot messages)" when free space is under 10% or 10 GB; else null. */
export function lowDiskLine(i: ComputerInsights): string | null {
  const d = i.disk
  if (!d || d.totalBytes <= 0) return null
  if (d.freeBytes >= LOW_DISK_BYTES && d.freeBytes / d.totalBytes >= LOW_DISK_PCT / 100) return null
  const gb = (n: number) => (n / 1024 ** 3).toFixed(1) + ' GB'
  let line = `Low disk: ${gb(d.freeBytes)} free`
  if (i.usage.measuredAt > 0) {
    line += `, See Your AI uses ${gb(i.usage.totalBytes)}`
    const top = i.usage.agents[0]
    if (top && top.bytes > 0) {
      const cat = USAGE_CATEGORIES.reduce((b, c) => (top.categories[c].bytes > top.categories[b].bytes ? c : b), USAGE_CATEGORIES[0])
      line += ` (biggest: ${top.name} ${CATEGORY_LABEL[cat].toLowerCase()})`
    }
  }
  return line
}
