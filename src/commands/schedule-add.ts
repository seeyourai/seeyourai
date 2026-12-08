// `seeyourai schedules add|remove`: a bot (or a person) makes or drops a schedule file from the
// shell, the same file the dashboard's New schedule writes (lib/bot/schedule-edit.ts).

import { createSchedule, ScheduleError, trashSchedule } from '../lib/bot/schedule-edit.ts'
import { atProblem, cronProblem, cronWords, normalizeAt, onceWords, parseAtDate } from '../lib/bot/schedule-when.ts'

const USAGE = 'usage: seeyourai schedules add <bot> [<name> | --title "Morning brief"] (--cron "0 8 * * 1-5" | --at "2026-12-10 08:00") --prompt "what to do"'

/** Make a schedule in a bot's folder. Returns one line saying what now runs and when; throws a plain message. */
export async function addScheduleCommand(
  botDir: string,
  o: { title?: string; name?: string; cron?: string; at?: string; prompt?: string },
  now: Date = new Date(),
): Promise<string> {
  const title = o.title ?? o.name
  if (!title || !o.prompt) throw new Error(USAGE)
  if (o.cron !== undefined && o.at !== undefined) throw new Error('Give either --cron or --at, not both.')
  if (o.cron === undefined && o.at === undefined) throw new Error(USAGE)

  try {
    if (o.at !== undefined) {
      const bad = atProblem(o.at, now)
      if (bad) throw new Error(bad)
      const at = normalizeAt(o.at)!
      const { name } = await createSchedule(botDir, { title, at, prompt: o.prompt })
      return `added schedules/${name}.md: ${onceWords(parseAtDate(at)!)} (${at}). Remove it with: seeyourai schedules remove <bot> ${name}`
    }
    const cron = o.cron!.trim()
    const bad = cronProblem(cron, now)
    if (bad) throw new Error(bad)
    const { name } = await createSchedule(botDir, { title, cron, prompt: o.prompt })
    return `added schedules/${name}.md: ${cronWords(cron)} (${cron}). Remove it with: seeyourai schedules remove <bot> ${name}`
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
