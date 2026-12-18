// The other cards a job's package carries: the cards of the agent's OWN board that the task text names (HB-12).
// Read here, from the board folder of the agent the package is for, never from another agent's board.
// A card whose file git-crypt keeps never leaves this computer: encryptedCards says which (lib/jobs/git-crypt.ts).

import { cardFilesOf, loadBoard } from '../bot/board.ts'
import type { BoardTask } from '../bot/board-model.ts'
import { encryptedCardRefusal, namedCards, PACKAGE_LIMITS } from './agent-package.ts'

export { encryptedCardRefusal }
import { encryptedPaths } from './git-crypt.ts'

/** The cards `text` names on the board in `agentDir` (not `exclude`), at most PACKAGE_LIMITS.relatedCards, and how many more it named. A board that cannot be read gives none. */
export async function relatedCardsOf(agentDir: string, agent: string, text: string, exclude: readonly string[] = []): Promise<{ related: BoardTask[]; relatedMore: number }> {
  if (!text.trim()) return { related: [], relatedMore: 0 }
  try {
    const board = await loadBoard(agentDir, agent)
    const all = namedCards(text, board, exclude)
    return { related: all.slice(0, PACKAGE_LIMITS.relatedCards), relatedMore: Math.max(0, all.length - PACKAGE_LIMITS.relatedCards) }
  } catch { return { related: [], relatedMore: 0 } }
}

/**
 * Which of the cards `ids` on the board in `agentDir` git-crypt keeps encrypted, as lower-case ids. A card counts when ANY file
 * with its id is encrypted, and when no file is found for it (it cannot be checked).
 */
export async function encryptedCards(agentDir: string, ids: readonly string[]): Promise<Set<string>> {
  const files = await cardFilesOf(agentDir, ids)
  const hits = files.size ? await encryptedPaths([...files.values()].flat()) : new Set<string>()
  return new Set(ids.map(id => id.toLowerCase()).filter(id => files.get(id)?.some(f => hits.has(f)) ?? true))
}
