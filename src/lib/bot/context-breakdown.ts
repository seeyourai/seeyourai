// Per-agent context breakdown: what an agent sends to the model on every turn, split into
// system prompt, tool definitions (per MCP server / channel), instruction files (+ @imports),
// and memory indexes, plus separate conversation history. PR1 supports Claude Code agents from
// files already on disk, scanning transcripts incrementally in bounded memory.

import { existsSync } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { defaultClaudeProjects } from '../core/harness-home.ts'
import { readLines } from '../core/read-lines.ts'
import { escapeCwd, transcriptDir } from '../core/transcript.ts'
import { channelsOf } from '../../channels/command.ts'
import { instructionsFileIn } from '../../brain/instructions-file.ts'
import { aboutOf, CLAUDE_CODE } from '../../harness/which.ts'

export type ContextPartKind = 'system' | 'mcp' | 'instruction' | 'memory'

export interface ContextPart {
  id: string
  label: string
  kind: ContextPartKind
  tokens: number
  exact: boolean
  /** Percentage of `startupTokens` (or `diskTotal` if estimates overshoot), rounded to 1 decimal place. */
  pct: number
}

export interface BotContextBreakdown {
  bot: string
  harness: string
  supported: boolean
  reason?: string
  /** Tokens sent on turn 1 of a brand-new session (the startup footprint). */
  startupTokens: number
  /** True when `startupTokens` came from a lead transcript's first-turn usage. */
  startupExact: boolean
  /** Unique sessions + sub-agents started in the trailing 24 hours. */
  sessions24h: number
  /** Conversation history tokens on the latest lead session (`latestTurnInput - startupTokens`, clamped at 0). */
  historyTokens: number
  /** True when disk estimates exceed `startupTokens` (system remainder clamped to 0). */
  overshoot?: boolean
  /** Startup parts sorted descending by `tokens`. */
  parts: ContextPart[]
}

export interface MeasureContextOpts {
  bot: string
  botDir: string
  harness?: string
  botCmd?: string
  claudeProjectsDir?: string
  now?: Date
}

const SYSTEM_BASELINE_TOKENS = 3500
const MCP_ESTIMATE_TOKENS = 1800
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_DOC_BYTES = 512 * 1024
const MEMORY_MAX_LINES = 200
const MEMORY_MAX_BYTES = 25 * 1024
const MAX_IMPORT_DEPTH = 5
const MAX_LINE_BYTES = 2 * 1024 * 1024
const CONCURRENCY = 3
const DIR_CONCURRENCY = 8
const CACHE_LIMIT = 2048
const RECENT_IDS_LIMIT = 32
const INLINE_IMPORT_RE = /(?:^|\s)@([a-zA-Z0-9_./~-]+)/g
const FENCE_RE = /^(`{3,}|~{3,})/

export const estimateTokens = (text: string): number => (text ? Math.ceil(text.length / 4) : 0)

function isInsideDir(rootReal: string, targetReal: string): boolean {
  const rel = relative(rootReal, targetReal)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep)
}

async function readSafeDoc(rootReal: string, absPath: string): Promise<{ real: string; text: string } | null> {
  let real: string
  try {
    real = await realpath(absPath)
  } catch {
    return null
  }
  if (!isInsideDir(rootReal, real)) return null
  try {
    const st = await stat(real)
    if (!st.isFile() || st.size > MAX_DOC_BYTES) return null
    return { real, text: await readFile(real, 'utf8') }
  } catch {
    return null
  }
}

function extractImports(text: string): string[] {
  const out: string[] = []
  let fence: string | null = null
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim()
    const fm = FENCE_RE.exec(trimmed)
    if (fm) {
      const marker = fm[1]![0]!
      if (!fence) fence = marker
      else if (fence === marker) fence = null
      continue
    }
    if (fence) continue
    INLINE_IMPORT_RE.lastIndex = 0
    for (let m: RegExpExecArray | null; (m = INLINE_IMPORT_RE.exec(rawLine)) !== null;) {
      const imp = m[1]!.replace(/[.,;:!?)'"`]+$/, '')
      if (!imp || imp.startsWith('/') || imp.startsWith('~') || !imp.includes('.')) continue
      if (!out.includes(imp)) out.push(imp)
    }
  }
  return out
}

async function readInstructionParts(botDir: string, rootReal: string): Promise<{ parts: Omit<ContextPart, 'pct'>[]; seen: Set<string> }> {
  const parts: Omit<ContextPart, 'pct'>[] = []
  const seen = new Set<string>()
  const rootFile = existsSync(join(botDir, 'CLAUDE.md'))
    ? 'CLAUDE.md'
    : instructionsFileIn(botDir)
  if (!rootFile) return { parts, seen }

  const queue: { abs: string; depth: number }[] = [{ abs: resolve(botDir, rootFile), depth: 0 }]
  while (queue.length > 0) {
    const { abs, depth } = queue.shift()!
    if (depth > MAX_IMPORT_DEPTH) continue
    const doc = await readSafeDoc(rootReal, abs)
    if (!doc || seen.has(doc.real)) continue
    seen.add(doc.real)
    const rel = relative(rootReal, doc.real).replaceAll('\\', '/')
    parts.push({
      id: `instruction:${rel}`,
      label: rel,
      kind: 'instruction',
      tokens: estimateTokens(doc.text),
      exact: false,
    })
    if (depth >= MAX_IMPORT_DEPTH) continue
    for (const imp of extractImports(doc.text)) {
      queue.push({ abs: resolve(abs, '..', imp), depth: depth + 1 })
    }
  }
  return { parts, seen }
}

/** Claude Code loads only the first 200 lines or 25 KB of MEMORY.md. */
export function capMemoryIndex(text: string): { text: string; capped: boolean } {
  const lines = text.split('\n')
  let capped = lines.length > MEMORY_MAX_LINES
  let out = capped ? lines.slice(0, MEMORY_MAX_LINES).join('\n') : text
  if (Buffer.byteLength(out, 'utf8') > MEMORY_MAX_BYTES) {
    capped = true
    out = Buffer.from(out, 'utf8').subarray(0, MEMORY_MAX_BYTES).toString('utf8')
  }
  return { text: out, capped }
}

async function readMemoryParts(botDir: string, rootReal: string, projectDir: string | null, seen: Set<string>): Promise<Omit<ContextPart, 'pct'>[]> {
  const out: Omit<ContextPart, 'pct'>[] = []
  const botMem = await readSafeDoc(rootReal, resolve(botDir, 'memory', 'MEMORY.md'))
  if (botMem && !seen.has(botMem.real)) {
    seen.add(botMem.real)
    const { text, capped } = capMemoryIndex(botMem.text)
    out.push({
      id: 'memory:memory/MEMORY.md',
      label: capped ? 'memory/MEMORY.md (200-line cap)' : 'memory/MEMORY.md',
      kind: 'memory',
      tokens: estimateTokens(text),
      exact: false,
    })
  }
  if (projectDir) {
    try {
      const projReal = await realpath(projectDir)
      const autoMem = await readSafeDoc(projReal, resolve(projectDir, 'memory', 'MEMORY.md'))
      if (autoMem && !seen.has(autoMem.real)) {
        seen.add(autoMem.real)
        const { text, capped } = capMemoryIndex(autoMem.text)
        out.push({
          id: 'memory:auto-memory/MEMORY.md',
          label: capped ? 'auto-memory/MEMORY.md (200-line cap)' : 'auto-memory/MEMORY.md',
          kind: 'memory',
          tokens: estimateTokens(text),
          exact: false,
        })
      }
    } catch { /* no project memory dir */ }
  }
  return out
}

async function readMcpParts(botDir: string, rootReal: string, botCmd?: string): Promise<Omit<ContextPart, 'pct'>[]> {
  const names = new Set<string>()
  const mcpDoc = await readSafeDoc(rootReal, join(botDir, '.mcp.json'))
  if (mcpDoc) {
    try {
      const raw = JSON.parse(mcpDoc.text) as { mcpServers?: Record<string, unknown> } | null
      if (raw?.mcpServers && typeof raw.mcpServers === 'object') {
        for (const k of Object.keys(raw.mcpServers)) if (k) names.add(k)
      }
    } catch { /* invalid .mcp.json */ }
  }

  if (botCmd) {
    for (const ch of channelsOf(botCmd)) {
      if (ch.startsWith('server:')) names.add(ch.slice('server:'.length))
      else if (ch.startsWith('plugin:')) names.add(ch.slice('plugin:'.length).split('@')[0] || ch)
    }
  }

  return [...names].sort().map(name => ({
    id: `mcp:${name}`,
    label: `MCP: ${name}`,
    kind: 'mcp' as const,
    tokens: MCP_ESTIMATE_TOKENS,
    exact: false,
  }))
}

interface TranscriptEntry {
  path: string
  mtimeMs: number
  size: number
  birthtimeMs: number
  isSubagent: boolean
}

interface SessionSummary {
  sessionId: string | null
  agentId: string | null
  firstTs: number | null
  lastTs: number | null
  firstInput: number
  lastInput: number
}

interface FileScanState {
  mtimeMs: number
  size: number
  offset: number
  isSubagent: boolean
  sessionId: string | null
  agentId: string | null
  firstTs: number | null
  lastTs: number | null
  hasUsage: boolean
  firstInput: number
  firstId: string | null
  lastInput: number
  lastId: string | null
  recentIds: string[]
}

const fileCache = new Map<string, FileScanState>()
const inFlightScans = new Map<string, Promise<SessionSummary | null>>()

/** Test-only helpers to inspect cached scan offset and bounded id window. */
export function _cachedOffsetForTest(filePath: string): number | null {
  return fileCache.get(filePath)?.offset ?? null
}
export function _cachedRecentIdsCountForTest(filePath: string): number | null {
  return fileCache.get(filePath)?.recentIds.length ?? null
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return []
  const results: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i]!)
    }
  })
  await Promise.all(workers)
  return results
}

async function collectTranscripts(projectDir: string, cutoffMs: number): Promise<{ leadFiles: TranscriptEntry[]; subFiles: TranscriptEntry[] }> {
  const leadFiles: TranscriptEntry[] = []
  const subFiles: TranscriptEntry[] = []
  let entries: { name: string; isFile: () => boolean; isDirectory: () => boolean }[]
  try {
    entries = await readdir(projectDir, { withFileTypes: true })
  } catch {
    return { leadFiles, subFiles }
  }

  const statEntry = async (path: string, isSubagent: boolean): Promise<TranscriptEntry | null> => {
    try {
      const st = await stat(path)
      if (!st.isFile()) return null
      return { path, mtimeMs: st.mtimeMs, size: st.size, birthtimeMs: st.birthtimeMs, isSubagent }
    } catch {
      return null
    }
  }

  const fileTargets = entries.filter(e => e.isFile() && e.name.endsWith('.jsonl')).map(e => join(projectDir, e.name))
  const dirTargets = entries.filter(e => e.isDirectory()).map(e => join(projectDir, e.name))

  const [leads, subLists] = await Promise.all([
    mapLimit(fileTargets, DIR_CONCURRENCY, p => statEntry(p, false)),
    mapLimit(dirTargets, DIR_CONCURRENCY, async dir => {
      const subDir = join(dir, 'subagents')
      try {
        const subSt = await stat(subDir)
        if (!subSt.isDirectory() || subSt.mtimeMs < cutoffMs) return []
        const subs = await readdir(subDir, { withFileTypes: true })
        const paths = subs.filter(s => s.isFile() && s.name.endsWith('.jsonl')).map(s => join(subDir, s.name))
        return await mapLimit(paths, DIR_CONCURRENCY, p => statEntry(p, true))
      } catch {
        return []
      }
    }),
  ])

  for (const s of leads) if (s) leadFiles.push(s)
  for (const list of subLists) for (const s of list) if (s) subFiles.push(s)

  leadFiles.sort((a, b) => b.mtimeMs - a.mtimeMs)
  subFiles.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return { leadFiles, subFiles }
}

function stateToSummary(st: FileScanState): SessionSummary | null {
  if (!st.hasUsage) return null
  return {
    sessionId: st.sessionId,
    agentId: st.agentId,
    firstTs: st.firstTs,
    lastTs: st.lastTs,
    firstInput: st.firstInput,
    lastInput: st.lastInput,
  }
}

function touchCache(path: string, state: FileScanState): void {
  if (fileCache.has(path)) fileCache.delete(path)
  else if (fileCache.size >= CACHE_LIMIT) {
    const oldestKey = fileCache.keys().next().value
    if (oldestKey !== undefined) fileCache.delete(oldestKey)
  }
  fileCache.set(path, state)
}

async function scanTranscriptIncremental(entry: TranscriptEntry): Promise<SessionSummary | null> {
  const cached = fileCache.get(entry.path)
  if (cached && cached.mtimeMs === entry.mtimeMs && cached.size === entry.size) {
    touchCache(entry.path, cached)
    return stateToSummary(cached)
  }

  const inflightKey = `${entry.path}:${entry.mtimeMs}:${entry.size}`
  const existing = inFlightScans.get(inflightKey)
  if (existing) return existing

  const run = (async (): Promise<SessionSummary | null> => {
    const canResume = cached && entry.size >= cached.offset && cached.isSubagent === entry.isSubagent
    const state: FileScanState = canResume
      ? cached
      : {
          mtimeMs: entry.mtimeMs,
          size: entry.size,
          offset: 0,
          isSubagent: entry.isSubagent,
          sessionId: null,
          agentId: null,
          firstTs: null,
          lastTs: null,
          hasUsage: false,
          firstInput: 0,
          firstId: null,
          lastInput: 0,
          lastId: null,
          recentIds: [],
        }
    state.mtimeMs = entry.mtimeMs
    state.size = entry.size

    if (entry.size > state.offset) {
      state.offset = await readLines(entry.path, state.offset, entry.size, buf => {
        if (buf.length > MAX_LINE_BYTES) return
        const line = buf.toString('utf8')
        const hasUsage = line.includes('"usage"')
        if (!hasUsage && state.firstTs !== null && state.sessionId !== null && (!state.isSubagent || state.agentId !== null)) return

        let obj: Record<string, unknown>
        try {
          obj = JSON.parse(line) as Record<string, unknown>
        } catch {
          return
        }
        if (!state.isSubagent && obj.isSidechain === true) return

        if (!state.sessionId && typeof obj.sessionId === 'string' && obj.sessionId) {
          state.sessionId = obj.sessionId
        }
        if (state.isSubagent && !state.agentId && typeof obj.agentId === 'string' && obj.agentId) {
          state.agentId = obj.agentId
        }
        const tsRaw = typeof obj.timestamp === 'string' ? Date.parse(obj.timestamp) : NaN
        const ts = Number.isFinite(tsRaw) ? tsRaw : null
        if (state.firstTs === null && ts !== null) state.firstTs = ts
        if (ts !== null) state.lastTs = ts

        if (!hasUsage) return
        if (obj.isCompactSummary === true) return
        const msg = (obj.message && typeof obj.message === 'object' ? obj.message : obj) as Record<string, unknown>
        if (msg.isCompactSummary === true) return
        const u = msg.usage as Record<string, unknown> | undefined
        if (!u || typeof u !== 'object') return
        const input = Number(u.input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0) + Number(u.cache_read_input_tokens ?? 0)
        if (!Number.isFinite(input) || input <= 0) return

        const msgId = typeof msg.id === 'string' && msg.id ? msg.id : null
        if (!state.hasUsage) {
          state.hasUsage = true
          state.firstInput = input
          state.firstId = msgId
          state.lastInput = input
          state.lastId = msgId
          if (msgId) state.recentIds.push(msgId)
        } else if (msgId && msgId === state.firstId) {
          state.firstInput = input
          if (state.lastId === state.firstId) state.lastInput = input
        } else if (msgId && msgId === state.lastId) {
          state.lastInput = input
        } else if (msgId && state.recentIds.includes(msgId)) {
          return
        } else {
          state.lastInput = input
          state.lastId = msgId
          if (msgId) {
            state.recentIds.push(msgId)
            if (state.recentIds.length > RECENT_IDS_LIMIT) state.recentIds.shift()
          }
        }
      })
    }

    touchCache(entry.path, state)
    return stateToSummary(state)
  })()

  inFlightScans.set(inflightKey, run)
  try {
    return await run
  } finally {
    inFlightScans.delete(inflightKey)
  }
}

function locateProjectDir(botDir: string, rootReal: string | null, projectsRoot: string): string | null {
  // The real path first: Claude Code names the folder after it (a moved agent's old path is a link).
  if (rootReal) {
    const exactReal = join(projectsRoot, escapeCwd(rootReal))
    if (existsSync(exactReal)) return exactReal
  }
  const exactBot = join(projectsRoot, escapeCwd(botDir))
  if (existsSync(exactBot)) return exactBot
  return transcriptDir(botDir, projectsRoot) ?? (rootReal ? transcriptDir(rootReal, projectsRoot) : null)
}

/** Measure an agent's context breakdown from its files and Claude Code transcripts on disk. */
export async function measureBotContext(opts: MeasureContextOpts): Promise<BotContextBreakdown> {
  const harness = opts.harness?.trim() || 'claude-code'
  // Read from Claude Code's transcript: a program that writes none is not measured (`claude` is Claude Code's job name).
  if (!(harness === CLAUDE_CODE.jobName || aboutOf(harness)?.writesClaudeTranscript)) {
    return {
      bot: opts.bot,
      harness,
      supported: false,
      reason: 'not measured yet',
      startupTokens: 0,
      startupExact: false,
      sessions24h: 0,
      historyTokens: 0,
      parts: [],
    }
  }

  const nowMs = (opts.now ?? new Date()).getTime()
  const cutoffMs = nowMs - DAY_MS
  const projectsRoot = opts.claudeProjectsDir ?? defaultClaudeProjects()
  const rootReal = await realpath(opts.botDir).catch(() => null)
  const projectDir = locateProjectDir(opts.botDir, rootReal, projectsRoot)

  const [{ parts: instParts, seen }, mcpParts, transcripts] = await Promise.all([
    rootReal ? readInstructionParts(opts.botDir, rootReal) : Promise.resolve({ parts: [], seen: new Set<string>() }),
    rootReal ? readMcpParts(opts.botDir, rootReal, opts.botCmd) : Promise.resolve([]),
    projectDir ? collectTranscripts(projectDir, cutoffMs) : Promise.resolve({ leadFiles: [], subFiles: [] }),
  ])
  const memParts = rootReal ? await readMemoryParts(opts.botDir, rootReal, projectDir, seen) : []

  // Sub-agent files only count toward sessions24h; skip any older than 24h by mtime.
  const recentSubFiles = transcripts.subFiles.filter(f => f.mtimeMs >= cutoffMs)
  // For lead files, read recent ones plus at most the newest older one as fallback for `latest`.
  const recentLeadFiles = transcripts.leadFiles.filter(f => f.mtimeMs >= cutoffMs)
  const leadToRead = recentLeadFiles.length > 0 ? recentLeadFiles : transcripts.leadFiles.slice(0, 1)

  const [leadSummaries, subSummaries] = await Promise.all([
    mapLimit(leadToRead, CONCURRENCY, async entry => ({ entry, summary: await scanTranscriptIncremental(entry) })),
    mapLimit(recentSubFiles, CONCURRENCY, async entry => ({ entry, summary: await scanTranscriptIncremental(entry) })),
  ])

  const seenSessions = new Set<string>()
  let latest: SessionSummary | null = null
  let latestAt = -Infinity

  for (const { entry, summary } of leadSummaries) {
    if (!summary) continue
    const startTs = summary.firstTs ?? (entry.birthtimeMs > 0 ? entry.birthtimeMs : entry.mtimeMs)
    if (startTs >= cutoffMs && startTs <= nowMs) {
      seenSessions.add(`lead:${summary.sessionId ?? entry.path}`)
    }
    const at = summary.lastTs ?? summary.firstTs ?? entry.mtimeMs
    if (at <= nowMs && at >= latestAt) {
      latestAt = at
      latest = summary
    }
  }

  for (const { entry, summary } of subSummaries) {
    if (!summary) continue
    const startTs = summary.firstTs ?? (entry.birthtimeMs > 0 ? entry.birthtimeMs : entry.mtimeMs)
    if (startTs >= cutoffMs && startTs <= nowMs) {
      seenSessions.add(summary.agentId ? `sub:${summary.agentId}` : `sub:${entry.path}`)
    }
  }

  const diskParts = [...instParts, ...memParts, ...mcpParts]
  const diskTotal = diskParts.reduce((sum, p) => sum + p.tokens, 0)
  const startupExact = latest !== null
  const startupTokens = latest ? latest.firstInput : diskTotal + SYSTEM_BASELINE_TOKENS
  const overshoot = latest !== null && diskTotal > startupTokens
  const systemTokens = latest ? Math.max(0, startupTokens - diskTotal) : SYSTEM_BASELINE_TOKENS
  const historyTokens = latest ? Math.max(0, latest.lastInput - latest.firstInput) : 0
  const denom = overshoot ? diskTotal : startupTokens

  const rawParts: Omit<ContextPart, 'pct'>[] = [
    ...diskParts,
    { id: 'system', label: 'System prompt & other', kind: 'system', tokens: systemTokens, exact: false },
  ]

  const parts: ContextPart[] = rawParts
    .map(p => ({
      ...p,
      pct: denom > 0 ? Math.round((p.tokens / denom) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label))

  return {
    bot: opts.bot,
    harness,
    supported: true,
    startupTokens,
    startupExact,
    sessions24h: seenSessions.size,
    historyTokens,
    ...(overshoot ? { overshoot: true } : {}),
    parts,
  }
}
