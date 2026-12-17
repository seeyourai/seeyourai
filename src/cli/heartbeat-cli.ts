// `seeyourai heartbeat`: an agent owns its heartbeat like a calendar (commands/heartbeat-cli.ts).

import { runHeartbeat } from '../commands/heartbeat-cli.ts'
import { SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const heartbeat: Command = {
  name: 'heartbeat',
  startsDaemon: false,
  help: [
    '  seeyourai heartbeat show [--bot NAME]       [this agent\'s folder] the heartbeat setting, why, your agenda and the next beats',
    '  seeyourai heartbeat agenda add "HH:MM[-HH:MM]" [--days weekdays|weekends|mon,tue,...] "text"   [this agent\'s folder] a line on your heartbeat calendar; a beat fires at that time and the line is put in front of you',
    '  seeyourai heartbeat agenda remove <n>       [this agent\'s folder] take entry n (as show numbers them) off the calendar',
    '  seeyourai heartbeat every off|1h|2h|4h|6h|auto   [this agent\'s folder] change your own heartbeat setting (never another agent\'s)',
  ],
  run: async args => {
    const r = await runHeartbeat(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), now: () => new Date() })
    process.stdout.write(`${r.text}\n`)
    if (r.code) process.exitCode = r.code
  },
}

export const heartbeatCommands: readonly Command[] = [heartbeat]
