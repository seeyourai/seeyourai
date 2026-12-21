// `seeyourai runtime prune [--yes]`: list, then (on confirmation) remove, old builds in <home>/runtime/.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../runtime-cli.ts')

const runtime: Command = {
  name: 'runtime',
  startsDaemon: false,
  help: ['  seeyourai runtime prune [--yes]    [owner] show the old builds in the runtime folder (count, size); remove them once you confirm. Keeps the current build, the 3 newest, and any a running process or an agent link uses'],
  run: (args, daemon) => code().then(m => m.runtime(args, daemon)),
}

export const runtimeCommands: Command[] = [runtime]
