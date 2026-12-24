// The Service: how the dashboard starts and stays running on a computer: installed as a service (launchd or systemd --user), or
// in the background; its every-minute tick; and taking it all off again. This door is light (it loads no dashboard code):
//
//   const unit = daemonUnit()                          where the dashboard's service file is, its label, its port
//   if (await userServicesUp()) ...                    can this computer run a user service?
//   serviceFiles(bot, dir, ext) / serviceSays(...)     the service files that belong to an agent, and what one says
//   await keepJobsOnOom({ seeyouraiHome })            running out of memory ends one process, not a whole systemd unit
//   await registerTick(bin)                            put the every-minute tick on this computer (LaunchAgent or crontab)
//   createDaemonTick({ run })  createBackgroundWatch   what the running dashboard does each minute, and its watch
//
// Who answers on its port is ./ask-daemon.ts (it loads the access module). Installing, starting and stopping it, the background pid files, the routes and `uninstall` are in ./app.ts.

export { DAEMON_LABEL, DAEMON_UNIT, daemonUnit, daemonUnitPath, DEFAULT_PORT, type DaemonUnit } from './daemon-unit.ts'
export { assertSure, type ForHome, othersServiceFiles, real, type ServiceFile, serviceCheckout, serviceFiles, serviceSays } from './service-file.ts'
export { assertUnitKeepsTmux, type Exec, NO_USER_SYSTEMD, serviceLoaded, userServicesUp } from './service-manager.ts'
export { parseLstartUtc, processStart } from './process-start.ts'
export { ensureProcessType } from './daemon-process-type.ts'
export { createDaemonTick, type DaemonTick, everyMinute, spawnTick } from './daemon-tick.ts'
export { type BackgroundWatch, createBackgroundWatch, describeBackground, type InstalledTick, installedTickServes, isInstalledCopy } from './background-watch.ts'
export { registerTick } from './register-cron.ts'
export { keepJobsOnOom, removeOomDropIn } from './oom-policy.ts'
export { daemonRunning } from './running.ts'
/** What starting it before a command did (./app.ts does it). */
export type { EnsureDaemonOutcome } from './daemon-service.ts'
