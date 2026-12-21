// `seeyourai schedules add|remove`: a bot (or a person) makes or drops a schedule file from the
// shell, the same file the dashboard's New schedule writes (schedules/edit.ts).

import { createSchedule, ScheduleError, trashSchedule } from './edit.ts'
import { durationUntil, triggerOf } from '../calendar/index.ts'

const USAGE = 'usage: seeyourai schedules add <bot> [<name> | --title "Morning brief"] (--cron "0 8 * * 1-5" [--starts YYYY-MM-DD] [--ends YYYY-MM-DD|"YYYY-MM-DD HH:MM"] [--count N] | --at "2026-12-10 08:00" | --repeat "FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00" [--starts YYYY-MM-DD] [--ends YYYY-MM-DD|"YYYY-MM-DD HH:MM"] [--count N]) [--until HH:MM | --duration 2h] --prompt "what to do"'

/** Make a schedule in a bot's folder. Returns one line saying what now runs and when; throws a plain message. */
export async function addScheduleCommand(
  botDir: string,
  o: { title?: string; name?: string; cron?: string; at?: string; repeat?: string; starts?: string; ends?: string; count?: string | number; until?: string; duration?: string; prompt?: string },
  now: Date = new Date(),
): Promise<string> {
  const title = o.title ?? o.name
  if (!title || !o.prompt) throw new Error(USAGE)
  if (o.cron !== undefined && o.at !== undefined) throw new Error('Give either --cron or --at, not both.')
  if (o.repeat !== undefined && (o.cron !== undefined || o.at !== undefined)) throw new Error('Give one of --cron, --at, or --repeat, not more than one.')
  if (o.cron === undefined && o.at === undefined && o.repeat === undefined) throw new Error(USAGE)
  if (o.until !== undefined && o.duration !== undefined) throw new Error('Give either --until or --duration, not both.')

  try {
    const starts = o.starts?.trim() || undefined
    const endsRaw = o.ends?.trim() || undefined
    const fields = { cron: o.cron?.trim(), at: o.at, repeat: o.repeat, starts, ends: endsRaw, count: o.count }
    // The run count is judged before anything else.
    const badCount = o.count !== undefined ? triggerOf({ count: o.count }).problem(now, 'bounds') : null
    if (badCount) throw new Error(badCount)
    if (o.at !== undefined && (o.starts !== undefined || o.ends !== undefined || o.count !== undefined)) {
      throw new Error('Start date, end date, and run count only apply to repeating schedules.')
    }
    const base = triggerOf(fields)
    const bad = base.problem(now, 'rule') ?? base.problem(now, 'bounds') ?? base.problem(now, 'ended')
    if (bad) throw new Error(bad)
    let until: string | undefined = o.until
    if (o.duration !== undefined) {
      const made = durationUntil({ cron: o.cron?.trim(), at: o.at, repeat: o.repeat }, o.duration)
      if ('problem' in made) throw new Error(made.problem)
      until = made.until
    }
    const trigger = triggerOf({ ...fields, until })
    const badWindow = trigger.problem(now, 'window')
    if (badWindow) throw new Error(badWindow)
    const saved = trigger.saved()
    const shown = saved.at ?? saved.repeat ?? saved.cron!
    const summary = trigger.words('say')
    const { name } = await createSchedule(botDir, {
      title,
      ...(saved.cron ? { cron: saved.cron } : {}),
      ...(saved.at ? { at: saved.at } : {}),
      ...(saved.repeat ? { repeat: saved.repeat } : {}),
      ...(saved.at ? {} : { starts: saved.starts, ends: saved.ends, count: saved.count }),
      ...(saved.until ? { until: saved.until } : {}),
      prompt: o.prompt,
    })
    return `added schedules/${name}.md: ${summary} (${shown}). Remove it with: seeyourai schedules remove <bot> ${name}`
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
