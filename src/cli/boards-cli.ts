// `seeyourai boards move`: the boards of this computer's bots into one boards folder. See commands/boards-move.ts.

import { moveBoards } from '../commands/boards-move.ts'
import { runBoardsManage } from '../commands/boards-manage.ts'
import { SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const boards: Command = {
  name: 'boards',
  startsDaemon: false,
  help: [
    '  seeyourai boards move [--dry-run] [--bot NAME]   [whole computer] copy each agent\'s backlog/ into the install\'s boards folder (a space per agent), check every file, and leave the old folder as it was',
    '  seeyourai boards list                    [whole computer] every board: prefix, cards, and the agents that work on it',
    '  seeyourai boards mine [--bot NAME]        [this agent] the boards this agent may use, its home board marked [home]',
    '  seeyourai boards agents <board> <a,b|open>  [owner only, refused in an agent session] restrict a board to some agents, or open it to every agent (the default)',
    '  seeyourai boards new <name> [--prefix P]  [whole computer] make a board (its prefix is checked against every other board)',
    '  seeyourai boards use <agent> <board|default>  [this agent\'s config] rewrites <agent>.env outside its folder; which board an agent works on (default = the shared one); nothing is moved or deleted',
    '     The folder is <brain root>/boards; the brain root is SEEYOURAI_BRAIN_ROOT or BRAIN_ROOT in ~/.seeyourai/config, else ~/.seeyourai/brain.',
  ],
  run: async args => {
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
  },
}

export const boardsCommands: readonly Command[] = [boards]
