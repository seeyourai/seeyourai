// `seeyourai tick|background`: the machine tick that runs the schedules, and turning it on.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../tick-cli.ts')

const tick: Command = {
  name: 'tick',
  unattended: true,
  help: ['  seeyourai tick                       [whole computer] machine tick (walk agents, fire due schedules)'],
  run: (args, daemon) => code().then(m => m.tick(args, daemon)),
}

const installCron: Command = {
  name: 'background',
  aliases: ['install-cron'],
  // Writing a crontab line or a LaunchAgent needs no dashboard; the first tick starts it.
  startsDaemon: false,
  help: ['  seeyourai background on|status       [whole computer] turn background running on: schedules and updates (macOS: a LaunchAgent; Linux: a crontab line), or say what is ticking now; install-cron is the old name'],
  run: (args, daemon) => code().then(m => m.installCron(args, daemon)),
}

export const tickCommands: Command[] = [tick, installCron]
