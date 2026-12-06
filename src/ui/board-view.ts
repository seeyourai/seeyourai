// What the Board tab works out before it draws, with no React in it so the tests compile it.

import { assigneeKind, type Board, type BoardTask } from '../lib/bot/board-model.ts'

/** The cards of one lane, in order. The board's tasks are already in position order. */
export const laneOf = (board: Board, status: string): BoardTask[] => board.tasks.filter(t => t.status === status)

/**
 * The card whose details the address names. `stale`: it names one the board does not have
 * (deleted, or an old link), so the board shows no sheet and the address should be cleaned up.
 */
export function cardOpen(board: Board, id: string | null): { task: BoardTask | null; stale: boolean } {
  const task = id ? board.tasks.find(t => t.id === id) ?? null : null
  return { task, stale: !!id && !task }
}

/**
 * Where a dragged card lands: its index among the lane's OTHER cards (the number the daemon's
 * `move` takes). `over` is the card the pointer is on and `after` whether it is in that card's
 * lower half; no card (the lane's empty space) means the end.
 */
export function dropIndex(lane: Pick<BoardTask, 'id'>[], moving: string, over: string | null, after: boolean): number {
  const ids = lane.map(t => t.id).filter(id => id !== moving)
  const at = over === null ? -1 : ids.indexOf(over)
  return at < 0 ? ids.length : after ? at + 1 : at
}

/** `@helperbot` as a chip says it: the person is "you". */
export function chipLabel(assignee: string, bot: string): string {
  const kind = assigneeKind(assignee, bot)
  return kind === 'human' ? 'you' : assignee.trim().replace(/^@/, '')
}

/** Labels typed in one box, as a list: comma separated, no blanks, no repeats. */
export function parseLabels(text: string): string[] {
  return [...new Set(text.split(',').map(s => s.trim()).filter(Boolean))]
}
