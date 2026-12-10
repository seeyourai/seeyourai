// `seeyourai boards list | new | use`: look at the install's boards, make one, and say which a bot works on.
// The work is lib/bot/board-manage.ts; this reads the roster and words the answer. `boards move` is boards-move.ts.

import { botRefs } from '../lib/bot/bot-roster.ts'
import { BoardError } from '../lib/bot/board.ts'
import { listBoards, newSpace, setBoardAgents, useSpace, type BoardsList } from '../lib/bot/board-manage.ts'
import { mayUse } from '../lib/bot/board-access.ts'
import { boardDir, boardsRootOf, setBoardsRoot } from '../lib/bot/board-spaces.ts'
import { boardBot, CliError } from './board-cli.ts'
import { join } from 'node:path'
import type { MoveResult } from './boards-move.ts'

export interface ManageDeps { home: string; env?: Record<string, string | undefined>; cwd?: string }

export const refsOf = (home: string) => botRefs({ seeyouraiHome: home, includeDeclared: true })

export function listText(l: BoardsList): string {
  const lines = l.spaces.map(s => `${s.space}${s.space === 'default' ? ' (shared)' : ''}  ${s.prefix}  ${s.exists ? `${s.open} open, ${s.done} done, ${s.ideas} ideas` : 'not made yet'}  agents: ${s.bots.join(', ') || 'none'}${s.agents.length ? `  restricted to: ${s.agents.join(', ')}` : ''}`)
  if (l.unmoved.length) lines.push(`not moved into a board yet (still on their own backlog/): ${l.unmoved.join(', ')}  (seeyourai boards move)`)
  return lines.join('\n')
}

/** The boards `agent` may use: every open board and each restricted one that lists it, its home board marked. */
export function mineText(l: BoardsList, agent: string, homeDir: string, root: string): string {
  const lines: string[] = []
  for (const s of l.spaces) {
    const home = homeDir === join(root, s.space)
    if (!mayUse(s.agents, agent) && !home) continue
    const who = s.agents.length ? `only ${s.agents.join(', ')}` : 'open to every agent'
    const stuck = !mayUse(s.agents, agent) ? ' (home board, but restricted: ask the owner to add you)' : ''
    lines.push(`${s.space}${s.space === 'default' ? ' (shared)' : ''}${home ? ' [home]' : ''}  ${s.prefix}  ${s.exists ? `${s.open} open, ${s.done} done, ${s.ideas} ideas` : 'not made yet'}  ${who}${stuck}`)
  }
  if (!homeDir.startsWith(root)) lines.unshift(`its own backlog/ [home]  not moved into a board yet (seeyourai boards move)`)
  return [`Boards ${agent} may use (switch the home board with: seeyourai boards use ${agent} <board>, the owner does that):`, ...lines.map(x => `  ${x}`)].join('\n')
}

export async function runBoardsManage(verb: string, args: string[], d: ManageDeps): Promise<MoveResult> {
  setBoardsRoot(boardsRootOf(d.home, d.env))
  try {
    const refs = await refsOf(d.home)
    if (verb === 'list') {
      if (args.length) return { text: "usage: seeyourai boards list", code: 2 }
      return { text: listText(await listBoards(refs)), code: 0 }
    }
    if (verb === 'mine') {
      let flag: string | undefined
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--bot' && args[i + 1]) flag = args[++i]
        else return { text: 'usage: seeyourai boards mine [--bot NAME]', code: 2 }
      }
      const bot = await boardBot(flag, { home: d.home, env: d.env ?? {}, cwd: d.cwd ?? process.cwd() })
      const root = boardsRootOf(d.home, d.env)
      return { text: mineText(await listBoards(refs), bot.name, boardDir(bot.dir), root), code: 0 }
    }
    if (verb === 'agents') {
      // Refused in an agent session (BOT_NAME set), so a well-behaved agent does not edit its own access. A coordination guard, not a lock: an agent that unsets BOT_NAME or edits config.yml directly gets round it.
      if (d.env?.BOT_NAME?.trim()) return { text: 'seeyourai boards: only the owner can change which agents a board is open to; this is an agent session (ask the owner, who can do it in the dashboard: Boards, Manage)', code: 1 }
      if (args.length < 2) return { text: 'usage: seeyourai boards agents <board> <agent[,agent...]|open>   (open = every agent may use it)', code: 2 }
      const [space, ...names] = args
      const list = names.flatMap(x => x.split(',')).map(x => x.trim()).filter(Boolean)
      const open = list.length === 1 && list[0]!.toLowerCase() === 'open'
      const r = await setBoardAgents(space!, open ? [] : list, refs.map(x => x.name))
      return { text: r.agents.length ? `The board "${r.space}" is now restricted to ${r.agents.join(', ')}.` : `The board "${r.space}" is open to every agent.`, code: 0 }
    }
    if (verb === 'new') {
      let prefix: string | undefined
      const pos: string[] = []
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--prefix' && args[i + 1]) prefix = args[++i]
        else if (args[i]!.startsWith('--')) return { text: `seeyourai boards: unknown argument '${args[i]}'`, code: 2 }
        else pos.push(args[i]!)
      }
      if (pos.length !== 1) return { text: 'usage: seeyourai boards new <name> [--prefix P]', code: 2 }
      const r = await newSpace(pos[0]!, prefix)
      return { text: `made the board "${r.space}" (prefix ${r.prefix}) at ${r.dir}\nPut an agent on it: seeyourai boards use <bot> ${r.space}`, code: 0 }
    }
    if (args.length !== 2) return { text: 'usage: seeyourai boards use <bot> <board|default>', code: 2 }
    const r = await useSpace(args[0]!, args[1]!, refs.map(x => x.name))
    return { text: `${r.bot} now works on the board "${r.space}". Cards on the board it left stay there; nothing was moved or deleted.`, code: 0 }
  } catch (e) {
    if (e instanceof CliError) return { text: `seeyourai boards: ${e.message}`, code: 1 }
    if (e instanceof BoardError) return { text: `seeyourai boards: ${e.message}`, code: 1 }
    throw e
  }
}
