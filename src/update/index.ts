// Updating seeyourai: which code runs, which is out, and restarting the background service onto it. What other pieces ask of it;
// ./app.ts has the command and the dashboard's routes (tests/layers.test.ts).

export { askDaemon, botsOnThisHarness } from './apply.ts'
export { latestRelease } from './binary.ts'
export { jobEnv, startUpdateJob } from './job.ts'
export { gitIn, trackedFilesMatch } from './plan.ts'
export { readCodeUpdatedMs, runsOldCode } from './state.ts'

/** Sign the installed binary with this Mac's identity (a copy, then a rename): loaded when asked. */
export const signInstalled: typeof import('./sign.ts').signInstalled = async o => (await import('./sign.ts')).signInstalled(o)

/** The background service's control, for an update or a restart: loaded when asked, because it brings the service's install code. */
export const daemonControl: typeof import('./daemon.ts').daemonControl = async o => (await import('./daemon.ts')).daemonControl(o)
