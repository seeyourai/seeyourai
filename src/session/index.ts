// An agent's session: the tmux session its program runs in, kept up, put to sleep when idle, and restarted.
//
//   sleepStateOf(botDir)                 'awake', 'sleeping', 'asleep' or 'waking'
//   requestWake(botDir, 'a schedule')    ask a sleeping agent to start again
//   exitsIn(log)                          how its program ended lately, and what it said last
//
// Small on purpose: what other code may ask about a session. Doing something to one is ./control.ts, words for the dashboard page are
// ./view.ts, and the loops the program itself runs are ./app.ts.

export { hasWakeRequest, idleStateFile, parseSleepState, readSleepState, requestWake, type SleepState, sleepStateOf } from './sleep-state.ts'
export { sleepMinutes, sleepNote, sleepPermission, SleepRefusedError, sleepRefusal, SLEEP_KEY } from './sleep-rules.ts'
export { DEFAULT_COMPACT_TOKENS, DEFAULT_IDLE_CLEAR_MINUTES } from './idle-defaults.ts'
/** Something it did or was sent: idle-clear counts from here. */
export { noteActive } from './idle-active.ts'
export { exitLine, exitsIn, lastWords, quoted } from './last-exit.ts'
export { launchFastExitsPath } from './fast-exits.ts'
export { type Readiness, usageLimitReadiness } from './readiness.ts'
export { readStartedFrom } from './started-from-file.ts'
export type { StartedFrom } from './started-from.ts'
export { createWorkingCache, screenWorking } from './working-cache.ts'
export { decideRestart } from './restart-decision.ts'
