// `seeyourai index rebuild|check`: the history index (<home>/index/history.db), a rebuildable
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../index-cli.ts')

const index: Command = {
  name: 'index',
  startsDaemon: false,
  help: [
    '  seeyourai index rebuild                [whole computer] delete the history index and read every chat thread again to make it new (archives first); the thread files are not touched',
    '  seeyourai index check                  compare the index with the thread files (counts and a sample of message places); exits 1 on a difference',
  ],
  run: (args, daemon) => code().then(m => m.index(args, daemon)),
}

export const indexCommands: Command[] = [index]
