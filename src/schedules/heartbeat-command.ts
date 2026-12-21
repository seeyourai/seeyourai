// `seeyourai heartbeat`: an agent owns its heartbeat like a calendar (schedules/heartbeat-cli.ts).

import { runHeartbeat } from './heartbeat-cli.ts'
import { SEEYOURAI_HOME } from '../cli/home.ts'
import type { Command } from '../cli/command.ts'

/** What `heartbeat` does (its words and help: ./commands.ts). */
export const heartbeat: Command['run'] = async args => {
  const r = await runHeartbeat(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), now: () => new Date() })
  process.stdout.write(`${r.text}\n`)
  if (r.code) process.exitCode = r.code
}
