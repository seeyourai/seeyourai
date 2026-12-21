// What a CLI command is: the words that run it, its lines in the help, and what it does.
// Each table in src/cli/table (and a module's commands.ts) exports a list of these; src/cli.ts routes to them. A table
// stays light: its `run` loads the group's code with a literal import() (tests/cli-load.test.ts).

import type { DaemonStart } from './context.ts'

export interface Command {
  /** The word that runs it: `seeyourai <name>`. */
  name: string
  /** Other words that run it, e.g. `tmux` for `attach`. */
  aliases?: readonly string[]
  /** Also `seeyourai bot <name>`; its help is under `bot`. */
  botVerb?: boolean
  /** Its lines in `seeyourai --help`, exactly as printed. None: it is not listed. */
  help?: readonly string[]
  /** Whether it first starts the dashboard service when that is down. Default: yes. */
  startsDaemon?: boolean | ((args: readonly string[]) => boolean)
  /** Run by cron or a service manager, so nobody would read that the dashboard was started. */
  unattended?: boolean
  run: (args: string[], daemon: DaemonStart) => Promise<void>
}
