// What the talk journal's two jobs share (talk-journal.ts: notes on each conversation;
// talk-topics.ts: the daily pass over them): paths, the state file, one run under the
// machine lock, the guarded model call, and what a failure costs.

import { mkdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isAuthError, type Oneshot } from '../lib/claude/claude-oneshot.ts'
import type { BotContext } from '../agents/index.ts'
import { freeMemoryPct } from '../lib/system/free-memory.ts'
import type { Logger } from '../lib/core/log.ts'
import { FsMemoryStore, type MemoryStore } from '../brain/memory-store.ts'
import { type Cursor, emptyJournal, expireOpen, JOURNAL_FILE, type Journal, type JournalConfig, nextExpiry, parseJournal, renderJournal } from './notes.ts'
import { isJournalFile } from '../brain/talk-notes.ts'
import { chatOf } from '../chat/index.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { botsDirOf } from '../lib/core/declared.ts'

const MAX_BACKOFF_MIN = 6 * 60
/** Signed out: the moment someone signs in it works, so never be far from the next try. */
export const MAX_AUTH_BACKOFF_MIN = 15
/** Consecutive failures before the operator is told. */
const ALERT_AFTER = 3
/** An answer that cleans down to nothing is retried this often, then that conversation is skipped. */
export const MAX_OUTPUT_FAILURES = 4

// ------------------------------------------------------------------ paths

export const journalDir = (home: string): string => join(home, 'journal')
export const journalLockPath = (home: string): string => join(journalDir(home), 'summariser.lock')
export const journalTokenPath = (home: string): string => join(journalDir(home), 'claude-token')
export const journalStatePath = (home: string, bot: string): string => join(journalDir(home), `${bot}.json`)
/** Operator guidance for one bot's notes. Beside the declaration, outside the bot's folder. */
export const guidancePath = (home: string, bot: string): string => join(botsDirOf(home), `${bot}.journal.md`)

export const storeFor = (ctx: BotContext): MemoryStore => new FsMemoryStore(b => (b === ctx.botName ? ctx.botDir : undefined))

// ------------------------------------------------------------------ state

/** What failing has cost so far, and when to try next. */
export interface Retry {
  failures: number
  outputFailures: number
  /** Counted apart, so a long sign-out does not lengthen the wait after some later, different failure. */
  authFailures?: number
  nextAttemptAt: number
}

export interface ThreadState extends Retry {
  cursor: Cursor
  /** The log could not be read when the thread was first seen, so `cursor` is only a fallback. */
  unstarted?: boolean
  /** The thread file as it was when everything in it had been dealt with. */
  seen?: { size: number; mtimeMs: number }
}

/** The daily pass over the log (talk-topics.ts). */
export interface TopicsState extends Retry {
  /** When the last pass finished (or, at first, when it was first looked at). */
  lastRun: number
  /** The log may hold entries no pass has seen. */
  dirty: boolean
  /** The files could not be read when it was first looked at. */
  unstarted?: boolean
  /** Every entry up to here has been through a pass; `ids` are those of that very minute. */
  through?: { when: string; ids: string[] }
  /** Entries a backfill added behind `through`. */
  late?: string[]
  /** An answer already turned into files, being written: all of them can be written again. */
  pending?: { files: { slug: string; text: string }[]; through: { when: string; ids: string[] } | null; late: string[] }
  /** When the next topic drops out of the index. */
  staleAt?: number
  /** We have written the index at least once. */
  wrote?: boolean
}

export interface JournalState {
  v: 1
  threads: Record<string, ThreadState>
  /** We have written the journal file at least once (so it is ours to rewrite). */
  wrote: boolean
  /** Set before a log entry is written, cleared once the journal has it too. */
  pending?: { id: string; when: string }
  nothing?: string[]
  /** When the next thing in the journal's open list runs out. */
  openExpires?: number
  topics?: TopicsState
}

export async function readJournalState(home: string, bot: string): Promise<JournalState | null> {
  try {
    const s = JSON.parse(await readFile(journalStatePath(home, bot), 'utf8')) as JournalState
    if (s?.v !== 1 || !s.threads || typeof s.threads !== 'object') return null
    for (const t of Object.values(s.threads)) if (!t?.cursor || typeof t.cursor.at !== 'number') return null
    if (s.topics && !(Number.isFinite(s.topics.lastRun) && Number.isFinite(s.topics.nextAttemptAt))) delete s.topics
    return s
  } catch {
    return null
  }
}

async function writeJournalState(home: string, bot: string, s: JournalState): Promise<void> {
  await mkdir(journalDir(home), { recursive: true, mode: 0o700 })
  await writeFileAtomic(journalStatePath(home, bot), `${JSON.stringify(s, null, 1)}\n`, { mode: 0o600 })
}

export async function threadStat(ctx: BotContext, thread: string): Promise<{ size: number; mtimeMs: number } | null> {
  const st = await stat(chatOf(ctx.seeyouraiHome, ctx.botName).paths.thread(thread)).catch(() => null)
  return st ? { size: st.size, mtimeMs: st.mtimeMs } : null
}

export const lowMemory = (pct: number | null, cfg: JournalConfig): boolean => pct === null || pct < cfg.minFreeMemoryPct

export interface JournalRunDeps {
  ask: Oneshot
  store?: MemoryStore
  now?: () => number
  freeMemory?: () => Promise<number | null>
  alert?: (message: string) => Promise<unknown>
}

export class JournalFileError extends Error {}

export interface Run {
  ctx: BotContext
  cfg: JournalConfig
  log: Logger
  deps: JournalRunDeps
  store: MemoryStore
  now: () => number
  state: JournalState
  /** Every id in the log, read once per run (the run holds the machine lock). */
  logged?: Map<string, string>
}

export async function loadJournal(r: Run): Promise<Journal> {
  const text = await r.store.read(r.ctx.botName, JOURNAL_FILE)
  if (text === null || !text.trim()) return emptyJournal()
  if (!isJournalFile(text) && !r.state.wrote) {
    throw new JournalFileError(`memory/${JOURNAL_FILE} exists and was not written by the harness — move it away to enable the journal`)
  }
  return parseJournal(text)
}

export async function writeJournal(r: Run, j: Journal): Promise<void> {
  const next = { ...j, open: expireOpen(j.open, r.now()) }
  const text = renderJournal(next)
  if (text !== (await r.store.read(r.ctx.botName, JOURNAL_FILE))) await r.store.write(r.ctx.botName, JOURNAL_FILE, text)
  r.state.wrote = true
  r.state.openExpires = nextExpiry(next.open)
}

export const saveState = (r: Run) => writeJournalState(r.ctx.seeyouraiHome, r.ctx.botName, r.state)

/** `wait`: nothing is wrong, the machine is just busy. */
export type Failed = { ok: false; kind: 'infra' | 'output' | 'file' | 'auth'; error: string } | { ok: false; kind: 'wait'; error: string }

/** One guarded call: enough free memory, the operator's guidance in the prompt (or no call at all), and a sign-in error told apart. */
export async function askModel(r: Pick<Run, 'ctx' | 'cfg' | 'deps'>, system: (guidance: string) => string, user: string, model: string): Promise<{ ok: true; text: string; cost: string; costUsd: number | null } | Failed> {
  const pct = await (r.deps.freeMemory ?? freeMemoryPct)().catch(() => null)
  if (lowMemory(pct, r.cfg)) return { ok: false, kind: 'wait', error: pct === null ? 'free memory unknown' : `only ${pct}% memory free` }
  const guidance = await readFile(guidancePath(r.ctx.seeyouraiHome, r.ctx.botName), 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return ''
    return null
  })
  // Unreadable guidance may be what says "leave this out": never summarise without it.
  if (guidance === null) return { ok: false, kind: 'infra', error: 'the guidance file exists but could not be read' }
  const ans = await r.deps.ask({ system: system(guidance), user, model })
  if (!ans.ok) return { ok: false, kind: isAuthError(ans.error) ? 'auth' : 'infra', error: ans.error }
  const cost = `${(ans.ms / 1000).toFixed(1)}s${ans.costUsd === null ? '' : `, $${ans.costUsd.toFixed(4)}`}`
  return { ok: true, text: ans.text, cost, costUsd: ans.costUsd }
}

/** An answer with nothing usable in it. Claude Code has printed its sign-in error as a normal answer; a real one costs something. */
export function unusable(ans: { text: string; cost: string; costUsd: number | null }): Failed {
  if (!ans.costUsd && isAuthError(ans.text.slice(0, 200))) return { ok: false, kind: 'auth', error: 'claude is not signed in' }
  return { ok: false, kind: 'output', error: `the answer had no usable notes (${ans.text.length} chars, ${ans.cost})` }
}

export async function recordFailure(r: Run, what: string, ts: Retry, kind: 'infra' | 'output' | 'file' | 'auth', error: string): Promise<void> {
  const auth = kind === 'auth'
  const n = auth ? (ts.authFailures = (ts.authFailures ?? 0) + 1) : ++ts.failures
  if (kind === 'output') ts.outputFailures++
  const waitMin = Math.min(2 ** n, auth ? MAX_AUTH_BACKOFF_MIN : MAX_BACKOFF_MIN)
  ts.nextAttemptAt = r.now() + waitMin * 60_000
  const msg = `journal(${r.ctx.botName}): ${what}: FAILED (attempt ${n}, retry in ${waitMin} min, nothing lost): ${error}`
  await r.log(msg)
  process.stderr.write(`${msg}\n`)
  if (n === ALERT_AFTER) await r.deps.alert?.(`⚠️ ${r.ctx.botName}: talk journal failing (${n}x): ${error}`)
  await saveState(r)
}
