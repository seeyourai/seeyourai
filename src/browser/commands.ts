// `seeyourai browser`: print an agent's CDP endpoint (starting chrome-headless-shell on demand) or stop it.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../cli/command.ts'

const code = () => import('./cli-commands.ts')

const browser: Command = {
  name: 'browser',
  startsDaemon: true,
  help: [
    '  seeyourai browser endpoint [--bot NAME]   start the agent\'s headless browser and print its CDP ws:// URL',
    '  seeyourai browser stop [--bot NAME]       stop the agent\'s headless browser',
    '  seeyourai browser viewport WxH [--scale N]|--fit   pin the page size, or follow the viewer\'s window again',
    '  seeyourai browser status [--bot NAME]     the viewer\'s size and any pinned size',
  ],
  run: (args, daemon) => code().then(m => m.browser(args, daemon)),
}

export const browserCommands: readonly Command[] = [browser]
