// `seeyourai picture show | options | set`: see pictures/cli.ts.

import { runPictureCli } from '../pictures/app.ts'
import { BOTS_DIR, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

/** What `picture` does (its words and help: ./table/picture-cli.ts). */
export const picture: Command['run'] = async args => {
  process.exitCode = await runPictureCli({ args, env: process.env, home: SEEYOURAI_HOME, botsDir: BOTS_DIR, write: s => void process.stdout.write(s) })
}
