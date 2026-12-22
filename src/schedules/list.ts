// `seeyourai schedules` — enumerate every bot's cron schedules in one place.
// This is the single source of truth the dashboard renders: the CLI computes
// the data (which bots, which schedules, each cron's plain-English meaning and
// next fire time, whether the bot is running); the web layer just calls this
// with --json and draws it. How it is shown is schedules/view.ts.
//
// Which bots: the roster (agents/roster.ts), the declared bots and/or a scanned
// --bots-dir. A brain is a plain folder — no git required.

import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { botRefs, resolveBotRef, type RosterOpts } from '../agents/index.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { declaredProjectsRoot } from '../harness/index.ts'
import { addTallies, HISTORY_DAYS, readRuns, RECENT, scheduleHistory, type ScheduleHistory, type Tally } from './history.ts'
import { checkLockPath, checkWords, latestCheck, marksOf, payloadRel, readChecks } from './check.ts'
import { checkApprovalStatus, checkCommandHash, type ApprovalStatus } from './check-approval.ts'
import { machineLockHeld } from '../lib/core/machine-lock.ts'
import { projectsRoot, transcriptDir } from '../lib/core/transcript.ts'
import { describeTrigger, triggerOf } from '../calendar/index.ts'
import { deliveryOf, describeRun, lastRuns, schedulerDir, type ScheduleRun } from './runs.ts'
import { buildScheduleDetail, isPlainName, MAX_PROMPT_BYTES, MAX_RUNS, READ_MARGIN, scheduleFileOf, type ScheduleDetail } from './detail.ts'
import { isPaused, parseAtFrontmatter, parseCountFrontmatter, parseCronFrontmatter, parseEndsFrontmatter, parseMissedFrontmatter, parseRanFrontmatter, parseRepeatFrontmatter, parseRunsFrontmatter, parseStartsFrontmatter, parseUntilFrontmatter, parseWhen, scheduleBody, whenTimeoutSec } from './file.ts'
import type { BotSchedules, ProblemOutcome, RunProblem, ScheduleInfo } from './view.ts'
import { isHeartbeatBeat } from './heartbeat-run.ts'
import { DREAMING_NAME, DREAMING_PROMPT } from './dreaming.ts'
import { dreamingPlan, dreamingSince, lastDreamingPass } from './dreaming-run.ts'
import { computerZone } from '../lib/core/dates.ts'

export interface GatherOpts extends RosterOpts {
  now?: Date
  nextCount?: number
}

/** The schedule files of a bot's folder, by file name. What counts as a schedule is decided here only. */
async function scheduleFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(join(dir, 'schedules'))).filter(f => f.endsWith('.md')).sort()
  } catch {
    return []
  }
}

export async function readSchedules(dir: string, now: Date, nextCount: number, runs?: Map<string, ScheduleRun>, home?: { dir: string; bot: string }): Promise<ScheduleInfo[]> {
  const schedDir = join(dir, 'schedules')
  const checks = home ? readChecks(home.dir, home.bot) : []
  const nowMs = now.getTime()
  const out: ScheduleInfo[] = []
  for (const f of await scheduleFiles(dir)) {
    const text = await readFile(join(schedDir, f), 'utf8')
    const paused = isPaused(text)
    const name = basename(f, '.md')
    const countRaw = parseCountFrontmatter(text)
    const t = describeTrigger({
      cron: parseCronFrontmatter(text),
      at: parseAtFrontmatter(text),
      repeat: parseRepeatFrontmatter(text),
      until: parseUntilFrontmatter(text),
      ran: parseRanFrontmatter(text),
      missed: parseMissedFrontmatter(text),
      starts: parseStartsFrontmatter(text),
      ends: parseEndsFrontmatter(text),
      count: countRaw,
      runs: parseRunsFrontmatter(text),
      paused,
      now,
      nextCount,
    })
    const last = runs?.get(name)
    const latest = home ? latestCheck(checks, name, nowMs, machineLockHeld(checkLockPath(home.dir, home.bot, name))) : null
    const whenCmd = parseWhen(text)
    const approval = whenCmd && home ? checkApprovalStatus(home.dir, home.bot, name, whenCmd, whenTimeoutSec(text)) : null
    out.push({
      name,
      cron: t.cron,
      ...(t.repeat ? { repeat: t.repeat } : {}),
      ...(t.until ? { until: t.until } : {}),
      ...(t.at ? { at: t.at } : {}),
      ...(t.ran ? { ran: t.ran } : {}),
      ...(t.missed ? { missed: t.missed } : {}),
      ...(t.starts ? { starts: t.starts } : {}),
      ...(t.ends ? { ends: t.ends } : {}),
      ...(t.count !== undefined && t.count !== null ? { count: t.count } : {}),
      ...(t.runs !== undefined && t.runs !== null ? { runs: t.runs } : {}),
      ...(t.ended ? { ended: true } : {}),
      ...(t.invalid ? { invalid: t.invalid } : {}),
      human: t.human,
      next: t.next,
      ...(paused ? { paused: true } : {}),
      body: scheduleBody(text),
      ...(last ? { lastRun: describeRun(last) } : {}),
      ...(latest ? { check: { words: checkWords(latest), ...(latest.state === 'fired' ? { payload: payloadRel(home!.bot, latest.id) } : {}) } } : {}),
      ...(approval && approval !== 'approved' ? { checkStatus: approval } : {}),
      ...(isHeartbeatBeat(name, text) ? { upkeep: true } : {}),
    })
  }
  return out
}

/** Check results for the run list. A dead running check is shown as the error it is. */
function checkMarks(home: string | undefined, bot: string, now: number) {
  if (!home) return []
  return marksOf(readChecks(home, bot), bot, now, schedule => machineLockHeld(checkLockPath(home, bot, schedule)))
}

export async function gatherSchedules(opts: GatherOpts): Promise<BotSchedules[]> {
  const now = opts.now ?? new Date()
  const nextCount = opts.nextCount ?? 3
  const refs = await botRefs(opts)

  const out: BotSchedules[] = []
  const roster = refs.map(r => r.name)
  // Asked together: one look at the sessions answers them all (lib/system/tmux.ts hasSession).
  const running = await Promise.all(refs.map(r => opts.hasSession(r.session)))
  for (const [i, ref] of refs.entries()) {
    const schedules = await readSchedules(
      ref.dir,
      now,
      nextCount,
      opts.seeyouraiHome && ref.followed ? lastRuns(schedulerDir(opts.seeyouraiHome, ref.followed)) : undefined,
      opts.seeyouraiHome ? { dir: opts.seeyouraiHome, bot: ref.name } : undefined,
    )
    const builtIn = await builtInDreaming(ref, roster, now, nextCount, opts)
    // An agent's own schedule that does the nightly memory pass in place of the built-in one is upkeep too.
    const own = builtIn?.ownSchedule && schedules.find(s => s.name === builtIn.ownSchedule)
    if (own) own.upkeep = true
    if (builtIn) schedules.push(builtIn.info)
    out.push({ bot: ref.name, dir: ref.dir, running: running[i]!, schedules })
  }
  return out
}

/** The nightly memory pass, listed as the schedule it is, for a declared agent that keeps a memory folder (schedules/dreaming-run.ts). */
async function builtInDreaming(ref: { name: string; dir: string }, roster: string[], now: Date, nextCount: number, opts: GatherOpts): Promise<{ info: ScheduleInfo; ownSchedule?: string } | null> {
  if (!opts.seeyouraiHome) return null
  const raw = await declaredEnv(ref.name, opts)
  if (!raw) return null
  const plan = dreamingPlan({ seeyouraiHome: opts.seeyouraiHome, bot: ref.name, botDir: ref.dir, raw, botCmd: raw.BOT_CMD || 'claude', roster })
  if (plan.why === 'no-memory') return null
  const t = describeTrigger({ cron: plan.cron, at: null, ran: null, missed: null, paused: !plan.enabled, now, nextCount })
  const check = latestCheck(readChecks(opts.seeyouraiHome, ref.name), DREAMING_NAME, now.getTime(), false)
  // A night that runs writes no check: the one from a skipped night before it is old news.
  const latest = check && check.startedAt >= (lastDreamingPass(opts.seeyouraiHome, ref.name) ?? 0) ? check : null
  const info: ScheduleInfo = {
    name: DREAMING_NAME,
    cron: plan.cron,
    human: t.human,
    next: t.next,
    ...(plan.enabled ? {} : { paused: true }),
    body: DREAMING_PROMPT,
    builtIn: { note: plan.note, enabled: plan.enabled },
    ...(latest ? { check: { words: checkWords(latest) } } : {}),
    upkeep: true,
  }
  return { info, ...(plan.ownSchedule ? { ownSchedule: plan.ownSchedule } : {}) }
}

// --- did they run? -------------------------------------------------------------------

export interface ScheduleRunsOpts extends GatherOpts {
  /** 1 to HISTORY_DAYS. */
  days?: number
  /** Only this bot. */
  bot?: string
  /** Where Claude Code keeps transcripts, for a bot that does not say (tests). */
  claudeProjectsDir?: string
}

export interface ScheduleRunsReport {
  generatedAt: string
  /** The computer's IANA zone. */
  zone: string
  days: number
  /** Every run and missed slot of the last 24 hours, of every bot. */
  lastDay: Tally
  bots: {
    bot: string
    running: boolean
    schedules: (ScheduleHistory & {
      cron: string | null
      at?: string | null
      ran?: string | null
      missed?: string | null
      starts?: string | null
      ends?: string | null
      count?: number | null
      runs?: number | null
      ended?: boolean
      invalid?: string | null
      human: string
      paused?: boolean
      checkStatus?: 'pending' | 'declined'
      builtIn?: { note: string; enabled: boolean }
    })[]
  }[]
}

/** A bot's declaration (its .env), or null for a folder bot that has none. */
async function declaredEnv(bot: string, o: ScheduleRunsOpts): Promise<Record<string, string> | null> {
  if (!o.seeyouraiHome) return null
  try {
    return parseEnvFile(await readFile(botEnvPath(botsDirOf(o.seeyouraiHome), bot), 'utf8'))
  } catch {
    return null
  }
}

/** Where a bot's transcripts are: its provider's folder, else Claude Code's. */
async function botTranscripts(bot: string, dir: string, o: ScheduleRunsOpts, env: Record<string, string> | null): Promise<string | null> {
  const root = (env && o.seeyouraiHome ? declaredProjectsRoot(env, o.seeyouraiHome, bot) : undefined) ?? o.claudeProjectsDir ?? projectsRoot()
  return transcriptDir(dir, root)
}

/** When a schedule file appeared (its birth time where the file system keeps one). */
async function bornAt(path: string): Promise<number | undefined> {
  try {
    const st = await stat(path)
    return st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs
  } catch {
    return undefined
  }
}

/** One agent's schedules with their runs, at most `keep` each, in the order of `b.schedules`. */
async function historyOf(b: BotSchedules, opts: ScheduleRunsOpts, now: Date, days: number, keep: number): Promise<ScheduleHistory[]> {
  const scheds = b.schedules
  const tdir = scheds.length ? await botTranscripts(b.bot, b.dir, opts, await declaredEnv(b.bot, opts)) : null
  const runs = tdir ? await readRuns(tdir, now.getTime()) : []
  const specs = await Promise.all(scheds.map(async s => ({
    name: s.name,
    cron: s.paused || s.invalid || s.ended ? null : s.cron,
    repeat: s.paused || s.invalid || s.ended ? null : s.repeat,
    starts: s.starts,
    ends: s.ends,
    bornMs: s.builtIn ? (opts.seeyouraiHome ? dreamingSince(opts.seeyouraiHome, b.bot) : null) ?? now.getTime() : await bornAt(join(b.dir, 'schedules', `${s.name}.md`)),
  })))
  return scheduleHistory(specs, runs, now.getTime(), days, keep, checkMarks(opts.seeyouraiHome, b.bot, now.getTime()))
}

const PROBLEMS = new Set<string>(['missed', 'error', 'no-reply', 'check-error'] satisfies ProblemOutcome[])

/** Every run of these agents over the days of history that did not go well, for the calendar. */
export async function gatherProblems(bots: BotSchedules[], opts: ScheduleRunsOpts): Promise<RunProblem[]> {
  const out: RunProblem[] = []
  for (const b of bots) {
    for (const h of await historyOf(b, opts, opts.now ?? new Date(), HISTORY_DAYS, Infinity)) {
      // An agent that is stopped misses its runs because you stopped it.
      for (const v of h.recent) if (PROBLEMS.has(v.outcome) && (b.running || v.outcome !== 'missed')) out.push({ bot: b.bot, schedule: h.name, at: v.due ?? v.at, outcome: v.outcome as ProblemOutcome })
    }
  }
  return out
}

/** Each schedule's last run and its runs over the last `days` days (schedules/history.ts). */
export async function gatherScheduleRuns(opts: ScheduleRunsOpts): Promise<ScheduleRunsReport> {
  const now = opts.now ?? new Date()
  const days = Math.min(HISTORY_DAYS, Math.max(1, Math.floor(opts.days ?? HISTORY_DAYS)))
  const bots = (await gatherSchedules({ ...opts, now, nextCount: 0 })).filter(b => !opts.bot || b.bot === opts.bot)
  const out: ScheduleRunsReport['bots'] = []
  for (const b of bots) {
    const scheds = b.schedules
    const hist = await historyOf(b, opts, now, days, RECENT)
    out.push({
      bot: b.bot,
      running: b.running,
      schedules: hist.map((h, i) => {
        const s = scheds[i]!
        return {
          ...h,
          cron: s.cron,
          ...(s.at ? { at: s.at } : {}),
          ...(s.ran ? { ran: s.ran } : {}),
          ...(s.missed ? { missed: s.missed } : {}),
          ...(s.starts ? { starts: s.starts } : {}),
          ...(s.ends ? { ends: s.ends } : {}),
          ...(s.count !== undefined && s.count !== null ? { count: s.count } : {}),
          ...(s.runs !== undefined && s.runs !== null ? { runs: s.runs } : {}),
          ...(s.ended ? { ended: true } : {}),
          ...(s.invalid ? { invalid: s.invalid } : {}),
          human: s.human,
          ...(s.paused ? { paused: true } : {}),
          ...(s.builtIn ? { builtIn: s.builtIn } : {}),
          ...(s.checkStatus ? { checkStatus: s.checkStatus } : {}),
        }
      }),
    })
  }
  return { generatedAt: now.toISOString(), zone: computerZone(), days, lastDay: addTallies(out.flatMap(b => b.schedules.map(s => s.lastDay))), bots: out }
}

// --- one schedule ---------------------------------------------------------------------

export type ScheduleDetailResult =
  | { ok: true; detail: ScheduleDetail }
  | { ok: false; status: 400 | 404; error: string }

/** The start of a file, as text, and how big it is. Never more than `max` bytes are read. */
async function readHead(path: string, max: number): Promise<{ text: string; size: number } | null> {
  const file = Bun.file(path)
  const st = await stat(path).catch(() => null)
  if (!st?.isFile()) return null
  const head = await file.slice(0, max).text()
  // A cut can leave half a character at the end.
  return { text: st.size > max ? head.replace(/\uFFFD+$/, '') : head, size: st.size }
}

/**
 * One schedule of one bot: its file (only that one is read), when it runs, its prompt, and its
 * runs over the last `days` days from the transcripts that the list reads too (one cache). The
 * name must be a file the list shows, so no other path is ever built from it.
 */
export async function gatherScheduleDetail(opts: ScheduleRunsOpts & { bot: string; name: string }): Promise<ScheduleDetailResult> {
  const now = opts.now ?? new Date()
  if (!isPlainName(opts.name)) return { ok: false, status: 400, error: 'not a schedule name' }
  const ref = await resolveBotRef(opts.bot, opts)
  if (!ref) return { ok: false, status: 404, error: `unknown agent: ${opts.bot}` }
  const unknown = { ok: false, status: 404, error: `${ref.name} has no schedule named ${opts.name}` } as const
  const path = join(ref.dir, scheduleFileOf(opts.name))
  const isFile = (await scheduleFiles(ref.dir)).includes(`${opts.name}.md`)
  // The built-in nightly memory pass has no file: its time and prompt are written out as one would be.
  const builtIn = !isFile && opts.name === DREAMING_NAME ? (await builtInDreaming(ref, (await botRefs(opts)).map(r => r.name), now, 3, opts))?.info ?? null : null
  if (!isFile && !builtIn) return unknown
  const head = builtIn ? { text: `---\ncron: "${builtIn.cron}"\n${builtIn.paused ? 'enabled: false\n' : ''}---\n${builtIn.body}\n`, size: 0 } : await readHead(path, MAX_PROMPT_BYTES + READ_MARGIN)
  if (!head) return unknown

  const days = Math.min(HISTORY_DAYS, Math.max(1, Math.floor(opts.days ?? HISTORY_DAYS)))
  const env = await declaredEnv(ref.name, opts)
  const tdir = await botTranscripts(ref.name, ref.dir, opts, env)
  const runs = tdir ? await readRuns(tdir, now.getTime()) : []
  const cron = parseCronFrontmatter(head.text)
  const atRaw = parseAtFrontmatter(head.text)
  const repeatRaw = parseRepeatFrontmatter(head.text)
  const ended = triggerOf({
    ends: parseEndsFrontmatter(head.text),
    count: parseCountFrontmatter(head.text),
    runs: parseRunsFrontmatter(head.text),
  }).ended(now)
  const quiet = isPaused(head.text) || !!atRaw || ended
  const [history] = scheduleHistory([{
    name: opts.name,
    cron: quiet ? null : cron,
    repeat: quiet ? null : repeatRaw,
    starts: parseStartsFrontmatter(head.text),
    ends: parseEndsFrontmatter(head.text),
    bornMs: builtIn ? (opts.seeyouraiHome ? dreamingSince(opts.seeyouraiHome, ref.name) : null) ?? now.getTime() : await bornAt(path),
  }], runs, now.getTime(), days, MAX_RUNS, checkMarks(opts.seeyouraiHome, ref.name, now.getTime()))
  const last = opts.seeyouraiHome && ref.followed ? lastRuns(schedulerDir(opts.seeyouraiHome, ref.followed)).get(opts.name) : undefined
  const whenCmd = parseWhen(head.text)
  const timeoutSec = whenTimeoutSec(head.text)
  const check = whenCmd
    ? {
      command: whenCmd,
      timeoutSec,
      hash: checkCommandHash(whenCmd, timeoutSec),
      status: opts.seeyouraiHome ? checkApprovalStatus(opts.seeyouraiHome, ref.name, opts.name, whenCmd, timeoutSec) : 'pending' as const,
    }
    : undefined
  const detail = buildScheduleDetail({
      bot: ref.name,
      running: await opts.hasSession(ref.session),
      name: opts.name,
      text: head.text,
      size: head.size,
      now,
      delivery: deliveryOf(env ?? {}),
      ...(check ? { check } : {}),
      ...(last ? { lastRun: describeRun(last) } : {}),
      days,
      history: history!,
    })
  return { ok: true, detail: builtIn ? { ...detail, file: 'built in (no file)', builtIn: builtIn.builtIn! } : detail }
}

export interface ListedScheduleCheck {
  agent: string
  schedule: string
  command: string
  timeoutSec: number
  hash: string
  status: ApprovalStatus
}

/** Every schedule across all agents that has a `when:` check, with its approval status. */
export async function gatherScheduleChecks(opts: RosterOpts): Promise<ListedScheduleCheck[]> {
  const refs = await botRefs(opts)
  const out: ListedScheduleCheck[] = []
  for (const ref of refs) {
    const dir = join(ref.dir, 'schedules')
    for (const f of await scheduleFiles(ref.dir)) {
      const text = await readFile(join(dir, f), 'utf8')
      const command = parseWhen(text)
      if (!command) continue
      const schedule = basename(f, '.md')
      const timeoutSec = whenTimeoutSec(text)
      const hash = checkCommandHash(command, timeoutSec)
      const status = opts.seeyouraiHome
        ? checkApprovalStatus(opts.seeyouraiHome, ref.name, schedule, command, timeoutSec)
        : 'pending'
      out.push({ agent: ref.name, schedule, command, timeoutSec, hash, status })
    }
  }
  return out
}

export function formatScheduleChecksText(checks: ListedScheduleCheck[]): string {
  if (!checks.length) return 'No schedules with when: checks found.\n'
  const lines: string[] = []
  for (const c of checks) {
    const label = c.status === 'pending' ? 'waiting for OK' : c.status
    lines.push(`[${label}] ${c.agent}/${c.schedule} (${c.timeoutSec}s): ${c.command}`)
  }
  return lines.join('\n') + '\n'
}
