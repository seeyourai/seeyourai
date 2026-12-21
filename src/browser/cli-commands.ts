// `seeyourai browser`: print an agent's CDP endpoint (starting chrome-headless-shell on demand) or stop it.

import { runBrowserCli } from './cli.ts'
import { DAEMON_PORT, SEEYOURAI_HOME } from '../cli/home.ts'
import type { Command } from '../cli/command.ts'

/** What `browser` does (its words and help: ./commands.ts). */
export const browser: Command['run'] = async args => {
  const r = await runBrowserCli(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), port: DAEMON_PORT })
  process.stdout.write(`${r.text}\n`)
  if (r.code) process.exitCode = r.code
}
