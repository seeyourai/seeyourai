// `seeyourai browser`: print an agent's CDP endpoint (starting chrome-headless-shell on demand) or stop it.

import { runBrowserCli } from '../commands/browser-cli.ts'
import { DAEMON_PORT, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const browser: Command = {
  name: 'browser',
  startsDaemon: true,
  help: [
    '  seeyourai browser endpoint [--bot NAME]   start the agent\'s headless browser and print its CDP ws:// URL',
    '  seeyourai browser stop [--bot NAME]       stop the agent\'s headless browser',
    '  seeyourai browser viewport WxH [--scale N]|--fit   pin the page size, or follow the viewer\'s window again',
    '  seeyourai browser status [--bot NAME]     the viewer\'s size and any pinned size',
    '  seeyourai browser sites [--bot NAME]      the sites the owner signed the agent in to (names only)',
  ],
  run: async args => {
    const r = await runBrowserCli(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), port: DAEMON_PORT })
    process.stdout.write(`${r.text}\n`)
    if (r.code) process.exitCode = r.code
  },
}

export const browserCommands: readonly Command[] = [browser]
