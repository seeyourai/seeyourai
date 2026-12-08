// `seeyourai schedules add|remove`: a bot (or a person) makes or drops a schedule file from the
// shell, the same file the dashboard's New schedule writes (lib/bot/schedule-edit.ts).

import { createSchedule, ScheduleError, trashSchedule } from '../lib/bot/schedule-edit.ts'
import { atProblem, boundsProblem, boundsWords, cronProblem, cronWords, normalizeAt, onceWords, parseAtDate, parseCountValue } from '../lib/bot/schedule-when.ts'

const USAGE = 'usage: seeyourai schedules add <bot> [<name> | --title "Morning brief"] (--cron "0 8 * * 1-5" [--starts YYYY-MM-DD] [--ends YYYY-MM-DD] [--count N] | --at "2026-12-10 08:00") --prompt "what to do"'

/** Make a schedule in a bot's folder. Returns one line saying what now runs and when; throws a plain message. */
export async function addScheduleCommand(
  botDir: string,
  o: { title?: string; name?: string; cron?: string; at?: string; starts?: string; ends?: string; count?: string | number; prompt?: string },
  now: Date = new Date(),
): Promise<string> {
  const title = o.title ?? o.name
  if (!title || !o.prompt) throw new Error(USAGE)
  if (o.cron !== undefined && o.at !== undefined) throw new Error('Give either --cron or --at, not both.')
  if (o.cron === undefined && o.at === undefined) throw new Error(USAGE)

  try {
    if (o.at !== undefined) {
      if (o.starts !== undefined || o.ends !== undefined || o.count !== undefined) {
        throw new Error('Start date, end date, and run count only apply to repeating schedules.')
      }
      const bad = atProblem(o.at, now)
      if (bad) throw new Error(bad)
      const at = normalizeAt(o.at)!
      const { name } = await createSchedule(botDir, { title, at, prompt: o.prompt })
      return `added schedules/${name}.md: ${onceWords(parseAtDate(at)!)} (${at}). Remove it with: seeyourai schedules remove <bot> ${name}`
    }
    const cron = o.cron!.trim()
    const bad = cronProblem(cron, now)
    if (bad) throw new Error(bad)
    const starts = o.starts?.trim() || undefined
    const ends = o.ends?.trim() || undefined
    let count: number | undefined
    if (o.count !== undefined) {
      const parsed = parseCountValue(o.count)
      if (parsed === null) throw new Error('Run count must be at least 1.')
      count = parsed
    }
    const badBounds = boundsProblem({ starts, ends, count })
    if (badBounds) throw new Error(badBounds)
    const { name } = await createSchedule(botDir, { title, cron, starts, ends, count, prompt: o.prompt })
    const summary = `${cronWords(cron)}${boundsWords({ starts, ends, count })}`
    return `added schedules/${name}.md: ${summary} (${cron}). Remove it with: seeyourai schedules remove <bot> ${name}`
  } catch (e) {
    throw e instanceof ScheduleError ? new Error(e.message) : e
  }
}

/** Move a schedule to schedules/.trash/ (never erased). */
export async function removeScheduleCommand(botDir: string, name: string, now: Date = new Date()): Promise<string> {
  try {
    const { kept } = await trashSchedule(botDir, name, now)
    return `removed ${name}; the file is kept at ${kept}`
  } catch (e) {
    throw e instanceof ScheduleError ? new Error(e.message) : e
  }
}
