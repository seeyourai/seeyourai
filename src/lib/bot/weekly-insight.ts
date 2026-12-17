// The weekly insight: a schedule every agent gets, so once a week it looks back at how the two of you worked
// and says what it noticed and what it will change. An ordinary file, `schedules/weekly-insight.md`, written by
// the framework (commands/heartbeat.ts provisionWeeklyInsight) with the same marker pattern as the heartbeat.

import { parseFrontmatterKey } from './schedule-file.ts'
import { heartbeatMinute } from './heartbeat.ts'

/** The schedule's name: `schedules/weekly-insight.md`. */
export const WEEKLY_INSIGHT_NAME = 'weekly-insight'
/** On the first line of the body of the file we write. Take it out and the file is yours: it is never rewritten. */
export const WEEKLY_INSIGHT_MARKER = '<!-- Managed by seeyourai: weekly insight. Delete this line to edit the file yourself; it is then never rewritten. -->'

/** Sunday evening (18:00 plus the agent's own minute), in the owner's local time. */
export const weeklyInsightCron = (agent: string): string => `${heartbeatMinute(agent)} 18 * * 0`

export const WEEKLY_INSIGHT_PROMPT = `Weekly insight. Look back at the week: your memory changes, what you learned, what your owner asked of you, and what went well or badly.

Then send your owner one short message: what you noticed about how the two of you work, and what you are changing because of it. If you are changing how you work, write that down too (your memory, or your SOUL.md). Keep it to a few lines, in your own voice. If the week was quiet, say so in one line.`

export const weeklyInsightText = (cron: string): string => `---\ncron: ${cron}\n---\n${WEEKLY_INSIGHT_MARKER}\n\n${WEEKLY_INSIGHT_PROMPT}\n`

export const isManagedWeeklyInsight = (text: string): boolean => text.includes(WEEKLY_INSIGHT_MARKER)

export type WeeklyInsightAction = 'write' | 'remove' | 'keep'

/** What to do with the file. `cron` null = the agent gets none (the heartbeat is off). A file without our marker is the owner's and is never touched. */
export function weeklyInsightAction(existing: string | null, cron: string | null): WeeklyInsightAction {
  if (existing === null) return cron === null ? 'keep' : 'write'
  if (!isManagedWeeklyInsight(existing)) return 'keep'
  if (cron === null) return 'remove'
  return parseFrontmatterKey(existing, 'cron')?.trim() === cron ? 'keep' : 'write'
}
