// `seeyourai picture show | options | set`: see pictures/cli.ts.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../picture-cli.ts')

const picture: Command = {
  name: 'picture',
  startsDaemon: false,
  help: [
    '  seeyourai picture show | options | set  [this agent\'s config] the picture an agent wears; an agent sets its own:',
    '                                       set --emoji E --color C | --letters AB --color C | --avatar ID |',
    '                                       --file PATH, a still JPG, PNG or WebP (options lists them)',
  ],
  run: (args, daemon) => code().then(m => m.picture(args, daemon)),
}

export const pictureCommands: Command[] = [picture]
