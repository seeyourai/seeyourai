// Usage and spend from Claude Code's transcripts (~/.claude/projects/<cwd-encoded>/*.jsonl):
// each assistant message has a `usage` object and a model, and each bot has its own working
// dir. On a subscription nothing is billed per request, so the cost is the equivalent API
// cost at published prices.

import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { defaultClaudeProjects } from '../lib/core/harness-home.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { allTimeLabel, runningWords, type Spend, SPEND_COVERS, type SpendPart, spendSplit } from './spend-words.ts'
import { breakTotal, costParts, zeroBreak, type CostBreakdown } from './pricing.ts'
import { hasAny, TranscriptCache, type TranscriptFold } from '../lib/claude/transcript-cache.ts'
import { cwdKeys, escapeCwd, isJobSessionDir } from '../lib/core/transcript.ts'

// Re-exported for callers of this module; pricing itself is in plan/pricing.ts.
export type { CostBreakdown }

export interface UsageTokens {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
}
// By billing category: agent work is mostly cache reads, which bill at 10% of input.
export interface ModelUsage {
  model: string
  cost: number
  costMonth: number
  // Today's slice, because the fleet card's headline number is today's cost.
  costToday: number
  messages: number
  messagesToday: number
  // The sub-agent slice of the numbers above ("of which"): sub-agents often run a different
  // model from their lead session.
  subCost: number
  subCostToday: number
  subMessages: number
  subMessagesToday: number
  priced: boolean // false → unknown/non-Anthropic model, counted at $0
}
export interface UsageProject {
  key: string // the encoded project dir name
  label: string // bot name, or a readable path tail
  bot: string | null
  tokens: UsageTokens
  cost: number // all-time equivalent API cost, USD
  costToday: number // since local midnight, USD
  costWeek: number // since Monday local midnight, USD
  costMonth: number // current-month equivalent API cost, USD
  breakdown: CostBreakdown // all-time cost by category
  models: ModelUsage[] // per-model within this project, sorted by cost desc
  subCost: number // of `cost`: the part spent inside sub-agents
  subCostToday: number // of `costToday`: same, today only
  messages: number
  lastActive: string | null // ISO
}
// One local day of spend, also split by the project labels used in `projects`.
export interface UsageDay {
  day: string // local YYYY-MM-DD
  cost: number // total equivalent API cost that day, USD
  byLabel: Record<string, number> // label (bot) → cost that day
  byModel: Record<string, number> // model → cost that day, for the by-model view
}
export interface Usage {
  generatedAt: string
  totals: {
    cost: number
    costToday: number
    costWeek: number
    costMonth: number
    tokens: UsageTokens
    messages: number
    /** Of `cost` / `costToday`: the part spent inside sub-agents rather than a
     *  lead session. See the sidechain note above `collectFiles`. */
    subCost: number
    subCostToday: number
  }
  breakdown: CostBreakdown // all-time cost by category, across everything
  models: ModelUsage[] // per-model totals across everything, sorted by cost desc
  range: { first: string | null; last: string | null } // oldest/newest message ts on disk
  monthLabel: string
  weekLabel: string // e.g. "Jan 5 – 11" — the Mon-Sun range costWeek covers
  projects: UsageProject[] // sorted by all-time cost desc
  // The trailing window (SERIES_DAYS), every day present, gaps as 0, oldest first.
  series: UsageDay[]
  seriesDays: number // window length, so the UI can label "last N days" honestly
  /** Equivalent cost per 10-minute bucket (key = bucket start, epoch ms) over the last
   *  COST_BUCKET_DAYS days: what plan-meter calibration divides the meter's rise by. */
  buckets: Record<string, number>
  /** Only when asked for (`UsageOpts.split`): the same walk, told apart by who spent it, with the other accounts' folders added. */
  split?: UsageSplit
}
/** What the transcripts on this computer cost, by who spent it. A message is in one part only. */
export interface UsageSplit {
  /** The agents' own sessions, sub-agents included. */
  sessions: SpendPart
  /** Clones that ran on this computer. */
  clones: SpendPart
  /** Claude Code in any other folder. */
  other: SpendPart
  /** The oldest message counted. */
  first: string | null
}
export const zeroPart = (): SpendPart => ({ today: 0, week: 0, month: 0, all: 0 })
/** Adds `usd` spent at `at` (ms; NaN = not known, all time only) to a part. */
export function addSpend(p: SpendPart, usd: number, at: number, from: { today: number; week: number; month: number }): void {
  p.all += usd
  if (at >= from.today) p.today += usd
  if (at >= from.week) p.week += usd
  if (at >= from.month) p.month += usd
}
/** When the local day, the week (from Monday) and the month of `now` began, in ms. */
export const calendarStarts = (now: Date): { today: number; week: number; month: number } => ({
  today: startOfDay(now).getTime(), week: startOfWeek(now).getTime(), month: new Date(now.getFullYear(), now.getMonth(), 1).getTime(),
})
export const COST_BUCKET_MS = 10 * 60_000
export const COST_BUCKET_DAYS = 14

// Local calendar boundaries, not rolling windows. Weeks start on Monday.
function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}
function startOfWeek(d: Date): Date {
  const day = d.getDay() // 0=Sun..6=Sat
  const mondayOffset = day === 0 ? -6 : 1 - day
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + mondayOffset)
}
// Local YYYY-MM-DD, so a message is filed under the calendar day a human would
// say it happened on (not UTC, which would smear evening spend into "tomorrow").
function localDayKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
// Trailing window for the cost-over-time series. 30 local days: long enough to
// see a trend, short enough that the daily bars stay legible on a phone.
const SERIES_DAYS = 30
function formatWeekLabel(weekStart: Date): string {
  const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6)
  const fmt = (d: Date, withMonth: boolean) =>
    withMonth ? d.toLocaleString('en-US', { month: 'short', day: 'numeric' }) : `${d.getDate()}`
  const sameMonth = weekStart.getMonth() === weekEnd.getMonth()
  return `${fmt(weekStart, true)} – ${fmt(weekEnd, !sameMonth)}`
}

// Claude Code encodes a session's cwd into the project dir name by replacing
// every non-alphanumeric character with "-". Same transform lets us map a bot's dir → its dir.
export { escapeCwd as encodeProjectDir }

const zero = (): UsageTokens => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0 })
const addBreak = (into: CostBreakdown, b: CostBreakdown) => {
  into.input += b.input
  into.output += b.output
  into.cacheRead += b.cacheRead
  into.cacheWrite += b.cacheWrite
}

function readableLabel(projectDir: string): string {
  // Strip a leading "-Users-<name>-" (or "-home-<name>-") so the tail is readable.
  const trimmed = projectDir.replace(/^-(Users|home|private)-[^-]+-/, '')
  return trimmed || projectDir
}

export interface UsageOpts {
  claudeProjectsDir?: string
  now?: Date
  /** Map bot dir → bot name so its project gets a friendly label. */
  bots?: Array<{ name: string; dir: string }>
  /** Also answer `split`. `clones`: session id → since when it is a clone's (ms); what its transcript copied from before is not.
   *  `roots`: the `projects` folders of other Claude accounts (usage-sources.ts). They count in `split` only: `buckets` calibrate the
   *  plan of the first account, and the totals and tables beside it stay what they were. */
  split?: { clones: ReadonlyMap<string, number>; roots: readonly string[] }
}

/** Every transcript of one project dir: lead sessions (`<sessionId>.jsonl`) AND sub-agents
 *  (`<sessionId>/subagents/agent-<id>.jsonl`). A sub-agent's spend is nowhere in the lead
 *  transcript, and a delegating bot can have more of it than its own. */
export async function collectFiles(projPath: string): Promise<Array<{ path: string; sub: boolean }>> {
  const out: Array<{ path: string; sub: boolean }> = []
  let entries: string[] = []
  try {
    entries = await readdir(projPath)
  } catch {
    return out
  }
  for (const e of entries) {
    if (e.endsWith('.jsonl')) {
      out.push({ path: join(projPath, e), sub: false })
      continue
    }
    // A session-id directory. Its `subagents/` folder is the only thing here we
    // want; anything else under it is Claude Code's business, not spend.
    const subDir = join(projPath, e, 'subagents')
    let subFiles: string[] = []
    try {
      subFiles = await readdir(subDir)
    } catch {
      continue // not a session dir, or it spawned no sub-agents — both normal
    }
    for (const f of subFiles) if (f.endsWith('.jsonl')) out.push({ path: join(subDir, f), sub: true })
  }
  return out
}

/** The session a transcript belongs to: a sub-agent's is its lead's. */
export const sessionOfFile = (f: { path: string; sub: boolean }): string => (f.sub ? basename(dirname(dirname(f.path))) : basename(f.path, '.jsonl'))

// One priced assistant message, as read from a transcript. Its cost depends on its own
// timestamp, never on "now", so it is computed once at parse time.
interface UsageRecord {
  key: string | null // message id + request id, the cross-file dedupe key
  ts: string | undefined
  model: string
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
  parts: CostBreakdown
  priced: boolean
}

const USAGE_LINES = [Buffer.from('"usage"')]

const usageFold: TranscriptFold<UsageRecord[]> = {
  init: () => [],
  weight: recs => 64 + recs.length * 400, // measured: ~35 MB of heap for ~96k records
  keep: bytes => hasAny(bytes, USAGE_LINES), // only assistant lines carry usage; the rest are never decoded
  clipStrings: 4096, // only numbers, the model and ids are read; a long text or tool input is not
  line: (recs, line) => {
    let obj: any
    try {
      obj = JSON.parse(line)
    } catch {
      return
    }
    const msg = obj.message ?? obj
    const u = msg?.usage
    if (!u || !msg?.model) return
    const ts = obj.timestamp as string | undefined
    const { parts, priced } = costParts(msg.model, u, u.cache_creation, ts ? new Date(ts) : undefined)
    recs.push({
      key: msg.id ? `${msg.id}:${obj.requestId ?? ''}` : null,
      ts,
      model: msg.model,
      input: u.input_tokens ?? 0,
      output: u.output_tokens ?? 0,
      cacheWrite: u.cache_creation_input_tokens ?? 0,
      cacheRead: u.cache_read_input_tokens ?? 0,
      parts,
      priced,
    })
  },
}

// Every transcript's records, kept between calls: the walk re-parses only appended bytes, so a
// poll costs a stat per file, not a read of gigabytes (lib/claude/transcript-cache.ts). The
// records are small (a few hundred bytes per assistant message), and the cache is bounded.
const usageCache = new TranscriptCache(usageFold, { maxFiles: 8192, maxWeight: 96 * 1024 * 1024 })

// A short memo: every open dashboard polls the fleet endpoint, and the walk stats every transcript.
// Bypassed when the caller pins `now` or the projects dir (tests and the one-shot CLI).
const GATHER_TTL_MS = 15_000
// The split read has its own slot, so it and the fleet's do not push each other out.
const cached = new Map<'plain' | 'split', { key: string; at: number; usage: Usage }>()

export async function gatherUsage(opts: UsageOpts = {}): Promise<Usage> {
  const cacheable = !opts.now && !opts.claudeProjectsDir
  const slot = opts.split ? 'split' : 'plain'
  const key = JSON.stringify([opts.bots ?? [], opts.split ? [[...opts.split.clones], opts.split.roots] : 0])
  const hit = cached.get(slot)
  if (cacheable && hit && hit.key === key && Date.now() - hit.at < GATHER_TTL_MS) return hit.usage
  const usage = await gatherUsageUncached(opts)
  if (cacheable) cached.set(slot, { key, at: Date.now(), usage })
  return usage
}

async function gatherUsageUncached(opts: UsageOpts): Promise<Usage> {
  const now = opts.now ?? new Date()
  const todayStart = startOfDay(now)
  const weekStart = startOfWeek(now)
  const base = expandTilde(opts.claudeProjectsDir ?? defaultClaudeProjects())
  const byEncoded = new Map<string, string>() // encoded dir → bot name
  for (const b of opts.bots ?? []) for (const k of cwdKeys(b.dir)) byEncoded.set(k, b.name)

  const dirs = await readdir(base).catch(() => null)

  const projects: UsageProject[] = []
  const total = zero()
  const totalBreak = zeroBreak()
  const totalModels = new Map<string, ModelUsage>()
  let totalCost = 0
  let totalCostToday = 0
  let totalCostWeek = 0
  let totalCostMonth = 0
  let totalSubCost = 0
  let totalSubCostToday = 0
  let totalMessages = 0
  let firstTs: string | null = null
  let lastTs: string | null = null
  // day (local YYYY-MM-DD) → label → cost. Filled from message timestamps as we
  // go; emitted as a dense trailing series at the end.
  const dayLabelCost = new Map<string, Map<string, number>>()
  // Same, but keyed by model, for the by-model breakdown of the same series.
  const dayModelCost = new Map<string, Map<string, number>>()
  const buckets: Record<string, number> = {}
  const bucketFrom = now.getTime() - COST_BUCKET_DAYS * 86_400_000
  // Claude Code copies prior history into new transcripts on resume and compaction. Message
  // ids are globally unique, so dedupe across all files.
  const seen = new Set<string>()
  const seenPaths = new Set<string>() // what the walk found, so the cache can forget the rest

  const starts = calendarStarts(now)
  const split: UsageSplit | null = opts.split ? { sessions: zeroPart(), clones: zeroPart(), other: zeroPart(), first: null } : null
  /** One message, once, in the part of whoever spent it. */
  const addSplit = (into: UsageSplit, dir: string, session: string, r: UsageRecord) => {
    const at = r.ts ? Date.parse(r.ts) : NaN
    const since = opts.split!.clones.get(session)
    const part = since !== undefined && !(at < since) ? into.clones : byEncoded.has(dir) ? into.sessions : into.other
    addSpend(part, breakTotal(r.parts), at, starts)
    if (r.ts && (!into.first || r.ts < into.first)) into.first = r.ts
  }

  const bumpModel = (
    map: Map<string, ModelUsage>,
    model: string,
    c: number,
    cMonth: number,
    cToday: number,
    isToday: boolean,
    sub: boolean,
    priced: boolean,
  ) => {
    const m = map.get(model) ?? {
      model,
      cost: 0,
      costMonth: 0,
      costToday: 0,
      messages: 0,
      messagesToday: 0,
      subCost: 0,
      subCostToday: 0,
      subMessages: 0,
      subMessagesToday: 0,
      priced,
    }
    m.cost += c
    m.costMonth += cMonth
    m.costToday += cToday
    m.messages++
    if (isToday) m.messagesToday++
    if (sub) {
      m.subCost += c
      m.subCostToday += cToday
      m.subMessages++
      if (isToday) m.subMessagesToday++
    }
    m.priced = priced
    map.set(model, m)
  }

  for (const d of dirs ?? []) {
    if (isJobSessionDir(d)) continue // counted from the job's record (job-costs.ts)
    const projPath = join(base, d)
    if (!(await stat(projPath).then(s => s.isDirectory()).catch(() => false))) continue
    const files = await collectFiles(projPath)
    if (files.length === 0) continue

    // Resolve this project's label up front so per-message cost can be filed
    // against it in the daily series (the projects[] entry is built later).
    const projLabel = byEncoded.get(d) ?? readableLabel(d)

    const tok = zero()
    const brk = zeroBreak()
    const models = new Map<string, ModelUsage>()
    let cost = 0
    let costToday = 0
    let costWeek = 0
    let costMonth = 0
    let subCost = 0
    let subCostToday = 0
    let messages = 0
    let lastActive: string | null = null

    for (const f of files) {
      const recs = await usageCache.read(f.path)
      if (!recs) continue
      seenPaths.add(f.path)
      // No await from here to the next read, so the records cannot change under us. Files are
      // folded in walk order, so the first copy of a message wins exactly as a straight read.
      for (const r of recs) {
        if (r.key) {
          if (seen.has(r.key)) continue
          seen.add(r.key)
        }
        if (split) addSplit(split, d, sessionOfFile(f), r)
        const ts = r.ts
        const when = ts ? new Date(ts) : undefined
        const isThisMonth = when
          ? when.getFullYear() === now.getFullYear() && when.getMonth() === now.getMonth()
          : false
        const isToday = when ? when.getTime() >= todayStart.getTime() : false
        const isThisWeek = when ? when.getTime() >= weekStart.getTime() : false
        const parts = r.parts
        const c = breakTotal(parts)

        messages++
        tok.input += r.input
        tok.output += r.output
        tok.cacheWrite += r.cacheWrite
        tok.cacheRead += r.cacheRead
        addBreak(brk, parts)
        cost += c
        bumpModel(models, r.model, c, isThisMonth ? c : 0, isToday ? c : 0, isToday, f.sub, r.priced)
        bumpModel(totalModels, r.model, c, isThisMonth ? c : 0, isToday ? c : 0, isToday, f.sub, r.priced)
        if (f.sub) {
          subCost += c
          if (isToday) subCostToday += c
        }
        if (isToday) costToday += c
        if (isThisWeek) costWeek += c
        if (isThisMonth) costMonth += c
        // Without a timestamp a message counts in the totals, not in the series.
        if (when) {
          const dk = localDayKey(when)
          let byLabel = dayLabelCost.get(dk)
          if (!byLabel) { byLabel = new Map(); dayLabelCost.set(dk, byLabel) }
          byLabel.set(projLabel, (byLabel.get(projLabel) ?? 0) + c)
          let byModel = dayModelCost.get(dk)
          if (!byModel) { byModel = new Map(); dayModelCost.set(dk, byModel) }
          byModel.set(r.model, (byModel.get(r.model) ?? 0) + c)
          const at = when.getTime()
          if (at >= bucketFrom) {
            const b = String(Math.floor(at / COST_BUCKET_MS) * COST_BUCKET_MS)
            buckets[b] = (buckets[b] ?? 0) + c
          }
        }
        if (ts) {
          if (!lastActive || ts > lastActive) lastActive = ts
          if (!firstTs || ts < firstTs) firstTs = ts
          if (!lastTs || ts > lastTs) lastTs = ts
        }
      }
    }

    if (messages === 0) continue
    const bot = byEncoded.get(d) ?? null
    projects.push({
      key: d,
      label: bot ?? readableLabel(d),
      bot,
      tokens: tok,
      cost,
      costToday,
      costWeek,
      costMonth,
      breakdown: brk,
      models: [...models.values()].sort((a, b) => b.cost - a.cost),
      subCost,
      subCostToday,
      messages,
      lastActive,
    })
    total.input += tok.input
    total.output += tok.output
    total.cacheWrite += tok.cacheWrite
    total.cacheRead += tok.cacheRead
    addBreak(totalBreak, brk)
    totalCost += cost
    totalCostToday += costToday
    totalCostWeek += costWeek
    totalCostMonth += costMonth
    totalSubCost += subCost
    totalSubCostToday += subCostToday
    totalMessages += messages
  }

  if (dirs) usageCache.retain(seenPaths, base + '/') // files that are gone (Claude Code ages them out)
  if (split) for (const root of opts.split!.roots) {
    if (root === base) continue
    const found = await readdir(root).catch(() => null)
    if (!found) continue
    for (const d of found) {
      if (isJobSessionDir(d)) continue
      for (const f of await collectFiles(join(root, d))) {
        const recs = await usageCache.read(f.path)
        if (!recs) continue
        seenPaths.add(f.path)
        for (const r of recs) {
          if (r.key && seen.has(r.key)) continue
          if (r.key) seen.add(r.key)
          addSplit(split, d, sessionOfFile(f), r)
        }
      }
    }
    usageCache.retain(seenPaths, root + '/')
  }
  projects.sort((a, b) => b.cost - a.cost)
  return {
    generatedAt: now.toISOString(),
    totals: {
      cost: totalCost,
      costToday: totalCostToday,
      costWeek: totalCostWeek,
      costMonth: totalCostMonth,
      tokens: total,
      messages: totalMessages,
      subCost: totalSubCost,
      subCostToday: totalSubCostToday,
    },
    breakdown: totalBreak,
    models: [...totalModels.values()].sort((a, b) => b.cost - a.cost),
    range: { first: firstTs, last: lastTs },
    monthLabel: now.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
    weekLabel: formatWeekLabel(weekStart),
    projects,
    series: buildSeries(dayLabelCost, dayModelCost, now, SERIES_DAYS),
    seriesDays: SERIES_DAYS,
    buckets,
    ...(split ? { split } : {}),
  }
}

// A dense daily window, rounded to the cent. The day total is from the label map; byModel is
// the same spend split another way.
function buildSeries(
  dayLabelCost: Map<string, Map<string, number>>,
  dayModelCost: Map<string, Map<string, number>>,
  now: Date,
  days: number,
): UsageDay[] {
  const round = (n: number) => Math.round(n * 100) / 100
  const split = (m: Map<string, number> | undefined): { rec: Record<string, number>; total: number } => {
    const rec: Record<string, number> = {}
    let total = 0
    if (m) for (const [k, c] of m) { const r = round(c); if (r > 0) rec[k] = r; total += c }
    return { rec, total }
  }
  const out: UsageDay[] = []
  const anchor = startOfDay(now)
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - i)
    const key = localDayKey(d)
    const byLabel = split(dayLabelCost.get(key))
    const byModel = split(dayModelCost.get(key))
    out.push({ day: key, cost: round(byLabel.total), byLabel: byLabel.rec, byModel: byModel.rec })
  }
  return out
}

const money = (n: number) => `$${n.toFixed(2)}`
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : `${n}`)

export function formatUsageText(u: Usage & { spend: Spend }): string {
  const t = u.spend.total
  if (!u.projects.length && !t.all) return 'no Claude Code usage found under ~/.claude/projects, and no finished jobs with a cost'
  const lines: string[] = []
  lines.push(`Today: ${money(t.today)}  ·  This week (${u.weekLabel}): ${money(t.week)}  ·  This month (${u.monthLabel}): ${money(t.month)}`)
  lines.push(`${allTimeLabel(u.spend)}: ${money(t.all)}`)
  for (const [at, name] of [['today', 'today'], ['all', 'all time']] as const) {
    const split = spendSplit(u.spend, at, money)
    if (split) lines.push(`  ${name}: ${split}`)
  }
  lines.push([SPEND_COVERS, runningWords(u.spend.running)].filter(Boolean).join(' '))
  if (!u.projects.length) return lines.join('\n')
  lines.push('')
  // From here on: the transcripts in ~/.claude/projects only.
  lines.push(`Sessions on this computer: ${compact(u.totals.tokens.output)} output + ${compact(u.totals.tokens.input)} input tokens`)
  // On a delegating fleet this can be most of the bill.
  if (u.totals.subCost > 0) {
    const pct = Math.round((u.totals.subCost / Math.max(u.totals.cost, 1e-9)) * 100)
    lines.push(`Sub-agents: ${money(u.totals.subCostToday)} today  ·  ${money(u.totals.subCost)} all time (${pct}% of these sessions)`)
  }
  // Cache reads bill at 10% of input; at full price they'd be 10×, so the saving is 9×.
  const saved = u.breakdown.cacheRead * 9
  if (saved > 0) {
    lines.push(`Caching: cache reads cost ${money(u.breakdown.cacheRead)} at the 90%-off rate — saved ~${money(saved)} vs full price`)
  }
  if (u.models.length) {
    const parts = u.models.filter(m => m.cost > 0).map(m => `${m.model} ${money(m.cost)}`)
    if (parts.length) lines.push(`By model: ${parts.join('  ·  ')}`)
  }
  lines.push('')
  for (const p of u.projects.slice(0, 20)) {
    const tag = p.bot ? `● ${p.bot}` : `  ${p.label}`
    lines.push(`  ${money(p.cost).padStart(9)}  ${money(p.costMonth).padStart(9)} mo  ${tag}`)
  }
  return lines.join('\n')
}
