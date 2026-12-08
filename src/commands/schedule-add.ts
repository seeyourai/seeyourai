// `seeyourai schedules add|remove`: a bot (or a person) makes or drops a schedule file from the
// shell, the same file the dashboard's New schedule writes (lib/bot/schedule-edit.ts).

import { createSchedule, ScheduleError, trashSchedule } from '../lib/bot/schedule-edit.ts'
import { cronProblem, cronWords } from '../lib/bot/schedule-when.ts'

/** Make a schedule in a bot's folder. Returns one line saying what now runs and when; throws a plain message. */
export async function addScheduleCommand(botDir: string, o: { title?: string; cron?: string; prompt?: string }, now: Date = new Date()): Promise<string> {
  if (!o.title || !o.cron || !o.prompt) throw new Error('usage: seeyourai schedules add <bot> --title "Morning brief" --cron "0 8 * * 1-5" --prompt "what to do"')
  const cron = o.cron.trim()
  const bad = cronProblem(cron, now)
  if (bad) throw new Error(bad)
  try {
    const { name } = await createSchedule(botDir, { title: o.title, cron, prompt: o.prompt })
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
