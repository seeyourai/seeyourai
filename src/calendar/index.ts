// Calendar: when something runs.
//
//   const t = triggerOf({ cron: '30 7 * * 1-5', starts: '2026-12-01', count: 10 })
//   t.problem(now)        // a sentence, or null
//   t.words()             // "at 07:30, weekdays, from Dec 1, 10 times"
//   t.next(now, 3)        // the next three runs
//   t.dueAt(minute)       // does this minute match?
//
// This file is all that other code may use, and ./form.ts for the schedule form. Pure: no files and no node: imports, so
// the dashboard's browser code uses it too. tests/layers.test.ts keeps it that way.

export { describeTrigger, triggerOf } from './trigger.ts'
export type { ProblemPart, Trigger, TriggerFields, TriggerSummary } from './trigger.ts'
export { durationUntil, windowCloseDue, windowEndPrompt } from './repeat.ts'
export type { WindowCloseInput } from './repeat.ts'
