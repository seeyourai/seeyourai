// `seeyourai schedules` — enumerate every bot's cron schedules in one place.
// This is the single source of truth the dashboard renders: the CLI computes
// the data (which bots, which schedules, each cron's plain-English meaning and
// next fire time, whether the bot is running); the web layer just calls this
// with --json and draws it. How it is shown is lib/bot/schedule-view.ts.
//
// Which bots: the roster (lib/bot/bot-roster.ts), the declared bots and/or a scanned
// --bots-dir. A brain is a plain folder — no git required.

import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { botEnvPath, botRefs, botsDirOf, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { declaredProjectsRoot } from '../lib/bot/provider.ts'
import { addTallies, HISTORY_DAYS, readRuns, scheduleHistory, type ScheduleHistory, type Tally } from '../lib/bot/schedule-history.ts'
import { projectsRoot, transcriptDir } from '../lib/claude/transcript.ts'
import { describeCron, nextRuns } from '../lib/bot/cron.ts'
import { describeRun, lastRuns, schedulerDir, type ScheduleRun } from '../lib/bot/schedule-runs.ts'
import { parseCronFrontmatter, scheduleBody } from '../lib/bot/schedule-file.ts'
import type { BotSchedules, ScheduleInfo } from '../lib/bot/schedule-view.ts'

export interface GatherOpts extends RosterOpts {
  now?: Date
  nextCount?: number
}

async function readSchedules(dir: string, now: Date, nextCount: number, runs?: Map<string, ScheduleRun>): Promise<ScheduleInfo[]> {
  const schedDir = join(dir, 'schedules')
  let files: string[] = []
  try {
    files = (await readdir(schedDir)).filter(f => f.endsWith('.md'))
  } catch {
    return []
  }
  const out: ScheduleInfo[] = []
  for (const f of files.sort()) {
    const text = await readFile(join(schedDir, f), 'utf8')
    const cron = parseCronFrontmatter(text)
    const last = runs?.get(basename(f, '.md'))
    out.push({
      name: basename(f, '.md'),
      cron,
      human: cron ? describeCron(cron) : '(no cron — manual only)',
      next: cron ? nextRuns(cron, now, nextCount).map(d => d.toISOString()) : [],
      body: scheduleBody(text),
      ...(last ? { lastRun: describeRun(last) } : {}),
    })
  }
  return out
}

export async function gatherSchedules(opts: GatherOpts): Promise<BotSchedules[]> {
  const now = opts.now ?? new Date()
  const nextCount = opts.nextCount ?? 3
  const refs = await botRefs(opts)

  const out: BotSchedules[] = []
  for (const ref of refs) {
    out.push({
      bot: ref.name,
      dir: ref.dir,
      running: await opts.hasSession(ref.session),
      schedules: await readSchedules(
        ref.dir,
        now,
        nextCount,
        opts.seeyouraiHome && ref.followed ? lastRuns(schedulerDir(opts.seeyouraiHome, ref.followed)) : undefined,
      ),
    })
  }
  return out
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
  days: number
  /** Every run and missed slot of the last 24 hours, of every bot. */
  lastDay: Tally
  bots: { bot: string; running: boolean; schedules: (ScheduleHistory & { cron: string | null; human: string })[] }[]
}

/** Where a bot's transcripts are: its provider's folder, else Claude Code's. */
async function botTranscripts(bot: string, dir: string, o: ScheduleRunsOpts): Promise<string | null> {
  let root = o.claudeProjectsDir ?? projectsRoot()
  if (o.seeyouraiHome) {
    try {
      const env = parseEnvFile(await readFile(botEnvPath(botsDirOf(o.seeyouraiHome), bot), 'utf8'))
      root = declaredProjectsRoot(env, o.seeyouraiHome, bot) ?? root
    } catch {
      // a folder bot with no declaration: the default place
    }
  }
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

/** Each schedule's last run and its runs over the last `days` days (lib/bot/schedule-history.ts). */
export async function gatherScheduleRuns(opts: ScheduleRunsOpts): Promise<ScheduleRunsReport> {
  const now = opts.now ?? new Date()
  const days = Math.min(HISTORY_DAYS, Math.max(1, Math.floor(opts.days ?? HISTORY_DAYS)))
  const bots = (await gatherSchedules({ ...opts, now, nextCount: 0 })).filter(b => !opts.bot || b.bot === opts.bot)
  const out: ScheduleRunsReport['bots'] = []
  for (const b of bots) {
    const scheds = b.schedules
    const tdir = scheds.length ? await botTranscripts(b.bot, b.dir, opts) : null
    const runs = tdir ? await readRuns(tdir, now.getTime()) : []
    const specs = await Promise.all(scheds.map(async s => ({ name: s.name, cron: s.cron, bornMs: await bornAt(join(b.dir, 'schedules', `${s.name}.md`)) })))
    const hist = scheduleHistory(specs, runs, now.getTime(), days)
    out.push({ bot: b.bot, running: b.running, schedules: hist.map((h, i) => ({ ...h, cron: scheds[i]!.cron, human: scheds[i]!.human })) })
  }
  return { generatedAt: now.toISOString(), days, lastDay: addTallies(out.flatMap(b => b.schedules.map(s => s.lastDay))), bots: out }
}
