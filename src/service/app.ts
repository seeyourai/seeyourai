// The running parts of the Service, for the program that puts the pieces together: installing, starting, stopping and
// checking the dashboard (as a service, or in the background), the background routes, and `uninstall`. The light parts
// (where the service file is, the every-minute tick) are in ./index.ts.

export {
  alreadyAnswering, daemonAction, type DaemonActionDeps, daemonHow, daemonRunning, daemonServiceAction, daemonServiceInstalled,
  describePortHolder, ensureDaemonRunning, type EnsureDaemonDeps, type EnsureDaemonOutcome, foregroundAppApi, foregroundRefusal,
  installDaemonService, type DaemonInstallOpts, portHeld,
} from './daemon-service.ts'
export {
  backgroundDeps, type BackgroundDeps, backgroundPid, backgroundPids, claimBackground, daemonPidFile, startBackground, stopBackground,
} from './daemon-background.ts'
export { backgroundRoutes } from './background-routes.ts'
export {
  type BotHere, declaredBotsHere, type Exec, execRaw, INSTALLED, PATH_MARKER, pathLines, realFs, uninstall, type UninstallDeps, type UninstallFs,
} from './uninstall.ts'
export { backgroundOn, CRON_WAITS, retireTickJob } from './retire-tick-job.ts'
