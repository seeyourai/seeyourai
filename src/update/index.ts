// Updating seeyourai: which code runs, which is out, and restarting the background service onto it. What other pieces ask of it;
// ./app.ts has the command and the dashboard's routes (tests/layers.test.ts).

export { askDaemon, botsOnThisHarness } from './apply.ts'
export { latestRelease } from './binary.ts'
export { jobEnv, startUpdateJob } from './job.ts'
export { gitIn, trackedFilesMatch } from './plan.ts'
export { readCodeUpdatedMs, runsOldCode } from './state.ts'

/** The background service's control, for an update or a restart: loaded when asked, because it brings the service's install code. */
export const daemonControl: typeof import('./daemon.ts').daemonControl = async o => (await import('./daemon.ts')).daemonControl(o)
