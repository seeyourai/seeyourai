// `seeyourai picture show | options | set`: see commands/picture-cli.ts.

import { runPictureCli } from '../commands/picture-cli.ts'
import { BOTS_DIR, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const picture: Command = {
  name: 'picture',
  startsDaemon: false,
  help: [
    '  seeyourai picture show | options | set  [this agent\'s config] the picture an agent wears; an agent sets its own:',
    '                                       set --emoji E --color C | --letters AB --color C | --avatar ID (options lists them)',
  ],
  run: async args => {
    process.exitCode = await runPictureCli({ args, env: process.env, home: SEEYOURAI_HOME, botsDir: BOTS_DIR, write: s => void process.stdout.write(s) })
  },
}

export const pictureCommands: Command[] = [picture]
