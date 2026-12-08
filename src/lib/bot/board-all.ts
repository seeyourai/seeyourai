// Every board on the install, read once each (a space shared by several bots is read one time), and
// each bot's work across all of them. Used by the dashboard's lists (Waiting, Now and Queue) and the CLI.

import { loadBoard } from './board.ts'
import { boardDir, boardFor, DEFAULT_SPACE, inDefaultSpace, type SpaceBoard } from './board-spaces.ts'
import { workOf, type BotWork } from './board-work.ts'

export interface BotDirRef { name: string; dir: string }
export interface LoadedSpace extends SpaceBoard { /** The bot's name, or the space's when no bot owns it. */ label: string }

/** Each distinct board folder once, read; the shared default space is labelled by its own name. */
export async function loadSpaces(refs: readonly BotDirRef[]): Promise<LoadedSpace[]> {
  const seen = new Set<string>()
  const out: LoadedSpace[] = []
  for (const r of refs) {
    const dir = boardDir(r.dir)
    if (seen.has(dir)) continue
    seen.add(dir)
    const shared = inDefaultSpace(r.dir)
    out.push({ owner: shared ? null : r.name, label: shared ? DEFAULT_SPACE : r.name, board: await loadBoard(r.dir, r.name) })
  }
  return out
}

/** Each bot's Now and Queue: its own board's cards not given to another bot, plus cards in any space given to it. Same shape as ever. */
export async function workByBot(refs: readonly BotDirRef[]): Promise<BotWork[]> {
  const spaces = await loadSpaces(refs)
  const known = new Set(refs.map(r => r.name.toLowerCase()))
  return refs.map(r => workOf(r.name, boardFor(r.name, spaces, known)))
}
