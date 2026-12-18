// `seeyourai schedules add|remove`: a bot (or a person) makes or drops a schedule file from the
// shell, the same file the dashboard's New schedule writes (lib/bot/schedule-edit.ts).

import { createSchedule, ScheduleError, trashSchedule } from '../lib/bot/schedule-edit.ts'
import { normalizeRepeat, normalizeUntil, parseDurationMinutes, repeatProblem, repeatWords, parseRepeat, singleStartClock, untilClockWords, untilFromDuration, untilProblem, windowEnd, windowOverlapProblem } from '../lib/bot/schedule-repeat.ts'
import { atProblem, boundsProblem, boundsWords, cronProblem, cronWords, endsPastProblem, normalizeAt, normalizeEnds, onceWords, parseAtDate, parseCountValue } from '../lib/bot/schedule-when.ts'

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
    const ends = endsRaw ? normalizeEnds(endsRaw) ?? endsRaw : undefined
    let count: number | undefined
    if (o.count !== undefined) {
      const parsed = parseCountValue(o.count)
      if (parsed === null) throw new Error('Run count must be at least 1.')
      count = parsed
    }
    let cron: string | undefined
    let at: string | undefined
    let repeat: string | undefined
    let summary: string
    let shown: string
    if (o.at !== undefined) {
      if (o.starts !== undefined || o.ends !== undefined || o.count !== undefined) {
        throw new Error('Start date, end date, and run count only apply to repeating schedules.')
      }
      const bad = atProblem(o.at, now)
      if (bad) throw new Error(bad)
      at = normalizeAt(o.at)!
      summary = onceWords(parseAtDate(at)!)
      shown = at
    } else if (o.repeat !== undefined) {
      const bad = repeatProblem(o.repeat, { starts })
      if (bad) throw new Error(bad)
      const badBounds = boundsProblem({ starts, ends, count })
      if (badBounds) throw new Error(badBounds)
      const pastEnd = endsPastProblem(ends, now)
      if (pastEnd) throw new Error(pastEnd)
      repeat = normalizeRepeat(o.repeat)!
      summary = `${repeatWords(parseRepeat(repeat)!)}${boundsWords({ starts, ends, count })}`
      shown = repeat
    } else {
      cron = o.cron!.trim()
      const bad = cronProblem(cron, now)
      if (bad) throw new Error(bad)
      const badBounds = boundsProblem({ starts, ends, count })
      if (badBounds) throw new Error(badBounds)
      const pastEnd = endsPastProblem(ends, now)
      if (pastEnd) throw new Error(pastEnd)
      summary = `${cronWords(cron)}${boundsWords({ starts, ends, count })}`
      shown = cron
    }
    let until: string | undefined
    if (o.duration !== undefined) {
      const mins = parseDurationMinutes(o.duration)
      if (mins === null) throw new Error('Duration looks like 2h, 90m, or 2h30m, and must be under 24 hours.')
      const clock = singleStartClock({ cron, at, repeat })
      if (!clock) throw new Error('Duration needs one start time (a single hour and minute).')
      until = untilFromDuration(clock.hour, clock.minute, mins) ?? undefined
      if (!until) throw new Error('That duration does not land on a time of day.')
    } else if (o.until !== undefined) {
      const bad = untilProblem(o.until)
      if (bad) throw new Error(bad)
      until = normalizeUntil(o.until)!
    }
    if (until) {
      const overlap = windowOverlapProblem({ cron, repeat }, until)
      if (overlap) throw new Error(overlap)
      const clock = singleStartClock({ cron, at, repeat })
      if (clock && !windowEnd(new Date(2026, 0, 1, clock.hour, clock.minute), until)) {
        throw new Error('That end time is the same as the start. A window is under 24 hours.')
      }
      summary += `, until ${untilClockWords(until)}`
    }
    const { name } = await createSchedule(botDir, {
      title,
      ...(cron ? { cron } : {}),
      ...(at ? { at } : {}),
      ...(repeat ? { repeat } : {}),
      ...(at ? {} : { starts, ends, count }),
      ...(until ? { until } : {}),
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
