// `seeyourai schedules` — enumerate every bot's cron schedules in one place.
// This is the single source of truth the dashboard renders: the CLI computes
// the data (which bots, which schedules, each cron's plain-English meaning and
// next fire time, whether the bot is running); the web layer just calls this
// with --json and draws it. How it is shown is lib/bot/schedule-view.ts.
//
// Which bots: the roster (lib/bot/bot-roster.ts), the declared bots and/or a scanned
// --bots-dir. A brain is a plain folder — no git required.

import { readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { botRefs, type RosterOpts } from '../lib/bot/bot-roster.ts'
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
