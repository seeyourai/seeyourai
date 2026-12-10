// `seeyourai boards list | new | use`: look at the install's boards, make one, and say which a bot works on.
// The work is lib/bot/board-manage.ts; this reads the roster and words the answer. `boards move` is boards-move.ts.

import { botRefs } from '../lib/bot/bot-roster.ts'
import { BoardError } from '../lib/bot/board.ts'
import { listBoards, newSpace, useSpace, type BoardsList } from '../lib/bot/board-manage.ts'
import { boardsRootOf, setBoardsRoot } from '../lib/bot/board-spaces.ts'
import type { MoveResult } from './boards-move.ts'

export interface ManageDeps { home: string; env?: Record<string, string | undefined> }

export const refsOf = (home: string) => botRefs({ seeyouraiHome: home, includeDeclared: true })

export function listText(l: BoardsList): string {
  const lines = l.spaces.map(s => `${s.space}${s.space === 'default' ? ' (shared)' : ''}  ${s.prefix}  ${s.exists ? `${s.open} open, ${s.done} done, ${s.ideas} ideas` : 'not made yet'}  agents: ${s.bots.join(', ') || 'none'}`)
  if (l.unmoved.length) lines.push(`not moved into a board yet (still on their own backlog/): ${l.unmoved.join(', ')}  (seeyourai boards move)`)
  return lines.join('\n')
}

export async function runBoardsManage(verb: string, args: string[], d: ManageDeps): Promise<MoveResult> {
  setBoardsRoot(boardsRootOf(d.home, d.env))
  try {
    const refs = await refsOf(d.home)
    if (verb === 'list') {
      if (args.length) return { text: "usage: seeyourai boards list", code: 2 }
      return { text: listText(await listBoards(refs)), code: 0 }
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
    if (e instanceof BoardError) return { text: `seeyourai boards: ${e.message}`, code: 1 }
    throw e
  }
}
