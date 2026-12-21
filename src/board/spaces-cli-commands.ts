// `seeyourai boards move`: the boards of this computer's bots into one boards folder. See board/move.ts.

import { moveBoards } from './move.ts'
import { runBoardsManage } from './manage-cli.ts'
import { SEEYOURAI_HOME } from '../cli/home.ts'
import type { Command } from '../cli/command.ts'

/** What `boards` does (its words and help: ./commands.ts). */
export const boards: Command['run'] = async args => {
  const [verb, ...rest] = args
  if (verb === 'list' || verb === 'new' || verb === 'use' || verb === 'mine' || verb === 'agents') {
    const r = await runBoardsManage(verb, rest, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd() })
    ;(r.code ? process.stderr : process.stdout).write(`${r.text}\n`)
    if (r.code) process.exitCode = r.code
    return
  }
  if (verb !== 'move') { process.stderr.write('usage: seeyourai boards list | mine | agents <board> <agents|open> | new <name> | use <agent> <board> | move [--dry-run] [--bot NAME]\n'); process.exitCode = 2; return }
  let bot: string | undefined
  let dryRun = false
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--dry-run') dryRun = true
    else if (rest[i] === '--bot' && rest[i + 1]) bot = rest[++i]
    else { process.stderr.write(`seeyourai boards: unknown argument '${rest[i]}'\n`); process.exitCode = 2; return }
  }
  const r = await moveBoards({ home: SEEYOURAI_HOME, dryRun, bot })
  process.stdout.write(`${r.text}\n`)
  if (r.code) process.exitCode = r.code
}
