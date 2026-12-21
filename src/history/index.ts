// An agent's conversations: kept in its own folder when its owner wants that (HISTORY_TO_REPO), and read back as one timeline.
//
//   const history = historyFor(process.env, { home, bot })    null when it is off
//   await history?.record('mail', 'otherbot', line, files)     one line, secrets masked, its files copied, under autosync's lock
//   await history?.locked(() => ...)                           for a writer that appends by itself
//
// The timeline (web, Telegram, mail, schedules and work sessions together) is read by the dashboard's route in ./app.ts.

export { appendWhole, type History, historyEnabled, historyFor, historyRoot } from './store.ts'
// Where a web chat's threads are: the channel decides at its start and leaves a note for the dashboard.
export { importWebThreads, readWebStore, webHistoryOf, writeWebStore } from './store.ts'
export { type HistoryItem, webLineItem } from './timeline.ts'
