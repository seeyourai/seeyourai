// What a computer is and how full it is: free and total disk (statfs on /), its specs (os.* and
// sysctl, nothing that asks macOS for permission), and how much room seeyourai's own files take,
// per agent and in total. Sizes are summed ONLY inside the install's own folder and each agent's
// own folders by exact path; the home folder and the folders macOS guards are never walked.

import { existsSync, realpathSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { arch, cpus, homedir, hostname, platform, release, totalmem, uptime } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { defaultClaudeProjects } from '../lib/core/harness-home.ts'
import { cwdKeys } from '../lib/core/transcript.ts'
import { execCapture } from '../lib/core/proc.ts'
import { addSizes, walkSize, type WalkOpts, type WalkSize } from './walk-size.ts'
import { USAGE_CATEGORIES, type AgentUsage, type CategorySize, type ComputerInsights, type ComputerSpecs, type DiskInfo, type UsageCategory } from './view.ts'

export interface AgentRef { name: string; dir: string }

/** Folders under the home folder that macOS asks permission for: never walked, even as an agent's own. */
const GUARDED = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Movies', 'Library', 'Public']

/** True when walking `dir` would cover the home folder or one of the folders macOS guards. */
export function unsafeToWalk(dir: string, userHome: string = homedir()): boolean {
  const d = resolve(dir)
  const h = resolve(userHome)
  if (d === sep || d === h || h.startsWith(d + sep)) return true
  return GUARDED.some(g => { const p = join(h, g); return d === p || d.startsWith(p + sep) })
}

const empty = (): CategorySize => ({ bytes: 0, files: 0, newestMs: 0, partial: false })

export interface UsageDeps {
  home: string
  agents: readonly AgentRef[]
  claudeProjects?: string
  userHome?: string
  walk?: WalkOpts
}

/** The folder Claude Code keeps an agent's transcripts in, by the agent's exact (real) path; null when there is none. */
export function transcriptFolder(dir: string, root: string): string | null {
  for (const key of cwdKeys(dir)) {
    const p = join(root, key)
    if (existsSync(p)) return p
  }
  return null
}

async function walkAll(paths: readonly string[], o: WalkOpts): Promise<CategorySize> {
  const parts: WalkSize[] = []
  for (const p of paths) parts.push(await walkSize(p, o))
  return addSizes(...parts)
}

export async function measureAgent(a: AgentRef, d: UsageDeps): Promise<AgentUsage> {
  const channel = join(d.home, 'channels', a.name)
  const o = d.walk ?? {}
  const media = join(channel, 'web', 'attachments')
  const categories = {} as Record<UsageCategory, CategorySize>
  categories.messages = await walkAll([channel], { ...o, skip: new Set([media]) })
  categories.media = await walkAll([media, join(d.home, 'data', a.name)], o)
  const transcripts = transcriptFolder(a.dir, d.claudeProjects ?? claudeProjectsRoot())
  categories.transcripts = transcripts ? await walkAll([transcripts], o) : empty()
  if (unsafeToWalk(a.dir, d.userHome)) {
    categories.logs = empty()
    categories.brain = { ...empty(), partial: true }
  } else {
    const logs = join(a.dir, '.watchdog')
    categories.logs = await walkAll([logs], o)
    categories.brain = await walkAll([a.dir], { ...o, skip: new Set([logs]) })
  }
  const all = USAGE_CATEGORIES.map(c => categories[c])
  return {
    name: a.name,
    bytes: all.reduce((n, c) => n + c.bytes, 0),
    newestMs: Math.max(...all.map(c => c.newestMs)),
    partial: all.some(c => c.partial),
    categories,
  }
}

export function claudeProjectsRoot(): string {
  return process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, 'projects') : defaultClaudeProjects()
}

export interface UsageResult { totalBytes: number; sharedBytes: number; partial: boolean; agents: AgentUsage[] }

/** Every agent's sizes (biggest first), and the install's own other files. */
export async function measureUsage(d: UsageDeps): Promise<UsageResult> {
  const agents: AgentUsage[] = []
  const skip = new Set<string>()
  for (const a of d.agents) {
    agents.push(await measureAgent(a, d))
    for (const p of [join(d.home, 'channels', a.name), join(d.home, 'data', a.name), a.dir]) {
      skip.add(p)
      try { skip.add(realpathSync(p)) } catch { /* not there */ }
    }
  }
  const shared = await walkSize(d.home, { ...d.walk, skip })
  agents.sort((x, y) => y.bytes - x.bytes || x.name.localeCompare(y.name))
  return {
    totalBytes: agents.reduce((n, a) => n + a.bytes, 0) + shared.bytes,
    sharedBytes: shared.bytes,
    partial: shared.partial || agents.some(a => a.partial),
    agents,
  }
}

// ------------------------------------------------------------------ disk and specs

export async function readDisk(path = '/'): Promise<DiskInfo | null> {
  try {
    const s = await statfs(path)
    return { path, totalBytes: Number(s.blocks) * Number(s.bsize), freeBytes: Number(s.bavail) * Number(s.bsize) }
  } catch { return null }
}

async function sysctl(key: string): Promise<string | null> {
  const r = await execCapture(['sysctl', '-n', key], { timeoutMs: 3000 })
  return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null
}

let staticSpecs: Promise<Omit<ComputerSpecs, 'uptimeSec'>> | undefined

async function readStaticSpecs(): Promise<Omit<ComputerSpecs, 'uptimeSec'>> {
  const base = { model: null as string | null, chip: cpus()[0]?.model?.trim() || arch(), cores: cpus().length, memoryBytes: totalmem(), os: platform(), osVersion: release(), arch: arch() }
  if (platform() === 'darwin') {
    const [model, brand, version] = await Promise.all([
      sysctl('hw.model'), sysctl('machdep.cpu.brand_string'),
      execCapture(['sw_vers', '-productVersion'], { timeoutMs: 3000 }).then(r => (r.code === 0 ? r.stdout.trim() : '')),
    ])
    return { ...base, model, chip: brand ?? base.chip, os: 'macOS', osVersion: version || base.osVersion }
  }
  if (platform() === 'linux') {
    let pretty = ''
    try { pretty = (/^PRETTY_NAME="?([^"\n]+)"?/m.exec(await Bun.file('/etc/os-release').text()))?.[1] ?? '' } catch { /* no os-release */ }
    return { ...base, os: pretty || 'Linux' }
  }
  return base
}

export async function readSpecs(): Promise<ComputerSpecs> {
  staticSpecs ??= readStaticSpecs()
  return { ...(await staticSpecs), uptimeSec: Math.floor(uptime()) }
}

// ------------------------------------------------------------------ the background cache

export const INSIGHTS_EVERY_MS = 10 * 60_000

export interface InsightsCache {
  /** What is known now, at once; starts a measure in the background when there is none or it is old. */
  get(): Promise<ComputerInsights>
  /** Start a measure now (the Refresh button), unless one is running. */
  refresh(): void
}

export function createInsightsCache(o: {
  measure: () => Promise<UsageResult>
  name?: string
  now?: () => number
  everyMs?: number
  disk?: () => Promise<DiskInfo | null>
  specs?: () => Promise<ComputerSpecs>
}): InsightsCache {
  const now = o.now ?? Date.now
  const every = o.everyMs ?? INSIGHTS_EVERY_MS
  let last: { at: number; result: UsageResult } | null = null
  let running: Promise<void> | null = null
  const start = () => {
    if (running) return
    running = o.measure().then(
      result => { last = { at: now(), result } },
      () => { last ??= null },
    ).finally(() => { running = null })
  }
  return {
    refresh: start,
    async get() {
      if (!last || now() - last.at >= every) start()
      const [disk, specs] = await Promise.all([(o.disk ?? readDisk)(), (o.specs ?? readSpecs)()])
      const r = last?.result
      return {
        computer: o.name ?? hostname().split('.')[0]!,
        readAt: now(),
        specs,
        disk,
        usage: {
          measuredAt: last?.at ?? 0,
          computing: running !== null,
          totalBytes: r?.totalBytes ?? 0,
          sharedBytes: r?.sharedBytes ?? 0,
          partial: r?.partial ?? false,
          agents: r?.agents ?? [],
        },
      }
    },
  }
}
