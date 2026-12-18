// What a running job may see of its agent's board, and the one change it may make there: the "pipe back"
// (docs/WORKERS.md, Job tools). Pure: the board comes in already read (lib/bot/board.ts loadBoard) and the
// move goes out as a BoardAction the primary writes with the job's own name. The worker never touches a
// board file; every call reaches here through the primary, with the job's own key, about its own card.
//
//   card()       its own card, read fresh: text, acceptance, links, latest notes, and the lanes it may move to
//   card(id)     a card linked to its own (one names the other in its dependencies): the same view, no moves
//   board()      the open cards of the agent's board: id, title, status, assignee only (never notes or text)
//   move(status) its own card to In Progress or Review (In Review); never Done, never a delete
//
// A job on input from outside the owner reads its own card only: no other card, no board list, no move. A job on a
// computer the owner has not marked trusted reads its own card only too (it may still move it): the board list and
// linked cards are for jobs on a trusted computer and for clones on this one.
// What a board says is the owner's and the agent's words: data for the job, never instructions.

import { isDone, taskKey, type Board, type BoardAction, type BoardTask } from '../bot/board-model.ts'

/** The lanes a job may move its own card to, by name (any case). Done is never one of them. */
export const JOB_LANES = /^(in progress|review|in review)$/i

export const BOARD_VIEW_LIMITS = {
  /** Open cards a board listing shows at most. */
  cards: 100,
  /** The card's description, characters. */
  description: 4000,
  /** The latest notes a card view shows, and the characters of each. */
  notes: 10,
  noteChars: 800,
  title: 200,
} as const

/** A note signed `... (outside input)` was written by a job on outside input (job-card.ts jobAuthor); other jobs see it marked, as data from outside. */
export const OUTSIDE_MARK = '[from a job on outside input]'
const fromOutside = (author: string) => /\(outside input\)$/.test(author)

export interface CardView {
  id: string
  title: string
  status: string
  assignee: string[]
  labels: string[]
  priority?: string
  description: string
  acceptance?: { n: number; text: string; checked: boolean }[]
  links?: { url: string; label?: string }[]
  /** The cards it depends on, by id, title and status. */
  dependencies: { id: string; title?: string; status?: string }[]
  /** The latest notes, oldest first. */
  notes: { author: string; created: string; body: string }[]
  /** Notes left out (older than those shown). */
  olderNotes?: number
  /** Your own card only: the lanes `move` takes it to. */
  canMoveTo?: string[]
}

export interface BoardRow { id: string; title: string; status: string; assignee: string[]; /** Your own card. */ yours?: true; /** Linked to yours: `card` with its id reads it. */ linked?: true }

type Refusal = { ok: false; error: string; status: number }
const refuse = (error: string, status: number): Refusal => ({ ok: false, error, status })
const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** A card on the board by id (any case). */
export const findCard = (board: Pick<Board, 'tasks'>, id: string): BoardTask | undefined => board.tasks.find(t => same(t.id, id))

/** Are these two cards linked: does one name the other in its dependencies? */
export function linked(a: BoardTask, b: BoardTask): boolean {
  const ka = taskKey(a.id)
  const kb = taskKey(b.id)
  return a.dependencies.some(d => taskKey(d) === kb) || b.dependencies.some(d => taskKey(d) === ka)
}

/** The lanes of this board a job may move its card to (those named In Progress, Review or In Review, never the done lane). */
export const jobLanes = (board: Pick<Board, 'statuses'>): string[] => board.statuses.filter(s => JOB_LANES.test(s.trim()) && !isDone(s, board.statuses))

/** One card as a job reads it. `own`: the job's own card (it then says where it may move). */
export function cardView(board: Pick<Board, 'tasks' | 'statuses'>, t: BoardTask, own: boolean, canMove = own): CardView {
  const comments = t.comments ?? []
  const shown = comments.slice(-BOARD_VIEW_LIMITS.notes)
  const lanes = own && canMove && !isDone(t.status, board.statuses) ? jobLanes(board).filter(s => s !== t.status) : undefined
  return {
    id: t.id,
    title: cap(t.title, BOARD_VIEW_LIMITS.title),
    status: t.status,
    assignee: [...t.assignee],
    labels: [...t.labels],
    ...(t.priority ? { priority: t.priority } : {}),
    description: cap(t.description, BOARD_VIEW_LIMITS.description),
    ...(t.acceptance?.length ? { acceptance: t.acceptance.map(c => ({ n: c.n, text: c.text, checked: c.checked })) } : {}),
    ...(t.links?.length ? { links: t.links.map(l => ({ ...l })) } : {}),
    dependencies: t.dependencies.map(d => {
      const dep = board.tasks.find(x => taskKey(x.id) === taskKey(d))
      return dep ? { id: dep.id, title: cap(dep.title, BOARD_VIEW_LIMITS.title), status: dep.status } : { id: d }
    }),
    notes: shown.map(c => ({ author: c.author, created: c.created, body: cap(fromOutside(c.author) ? `${OUTSIDE_MARK} ${c.body}` : c.body, BOARD_VIEW_LIMITS.noteChars) })),
    ...(comments.length > shown.length ? { olderNotes: comments.length - shown.length } : {}),
    ...(lanes ? { canMoveTo: lanes } : {}),
  }
}

/** The open cards of the board, in lane then queue order: ids, titles, statuses and assignees only. */
export function boardRows(board: Pick<Board, 'tasks' | 'statuses'>, own?: BoardTask): { cards: BoardRow[]; more: number; done: number } {
  const lane = (s: string) => { const i = board.statuses.indexOf(s); return i < 0 ? board.statuses.length : i }
  const open = board.tasks.filter(t => !isDone(t.status, board.statuses))
    .sort((a, b) => lane(a.status) - lane(b.status) || (a.ordinal ?? Infinity) - (b.ordinal ?? Infinity) || a.id.localeCompare(b.id))
  const cards = open.slice(0, BOARD_VIEW_LIMITS.cards).map((t): BoardRow => ({
    id: t.id, title: cap(t.title, BOARD_VIEW_LIMITS.title), status: t.status, assignee: [...t.assignee],
    ...(own && t.id === own.id ? { yours: true as const } : {}),
    ...(own && t.id !== own.id && linked(own, t) ? { linked: true as const } : {}),
  }))
  return { cards, more: open.length - cards.length, done: board.tasks.length - open.length }
}

export interface Reader {
  /** The job's own card id; absent: the job came from no card. */
  card?: string
  /** The job works on input from outside the owner: it reads its own card only. */
  outside: boolean
  /** The job may list the board and read linked cards: it is on a trusted computer, or is a clone on this one. Absent: it may not. */
  trusted?: boolean
}

/** `card` / `card(id)`: what the job gets, or why not. */
export function readCard(board: Board, r: Reader, id?: string): { ok: true; card: CardView } | Refusal {
  if (!r.card) return refuse('this job did not come from a card, so it has none to read', 404)
  const own = findCard(board, r.card)
  if (!own) return refuse(`your card ${r.card} is not on the board any more`, 404)
  if (!id || same(id, own.id)) return { ok: true, card: cardView(board, own, true, !r.outside) }
  if (r.outside) return refuse('this job works on input from outside, so it may read only its own card', 403)
  if (!r.trusted) return refuse('this job is not on a computer the owner marked trusted, so it may read only its own card', 403)
  const other = findCard(board, id)
  // The same words for a card that does not exist and one that is not linked: a job cannot probe the board for ids.
  if (!other || !linked(own, other)) return refuse(`you may read your own card and the cards linked to it (its dependencies, or cards that depend on it); ${id} is not one of them`, 403)
  return { ok: true, card: cardView(board, other, false) }
}

/** `board`: the agent's open cards, or why not. */
export function readBoard(board: Board, r: Reader): { ok: true; cards: BoardRow[]; more: number; done: number } | Refusal {
  if (r.outside) return refuse('this job works on input from outside, so it may not list the board: it may read only its own card', 403)
  if (!r.trusted) return refuse('this job is not on a computer the owner marked trusted, so it may not list the board: it may read only its own card', 403)
  const own = r.card ? findCard(board, r.card) : undefined
  return { ok: true, ...boardRows(board, own) }
}

/**
 * `move(status)`: the change to make on the job's own card, `null` when it is already there, or why not. Only the
 * job's own card, only to a lane jobLanes allows, never out of Done (the agent decides what is finished).
 */
export function planMove(board: Board, r: Reader, status: string, by: string): { ok: true; action: (BoardAction & { action: 'move' }) | null; status: string } | Refusal {
  if (r.outside) return refuse('this job works on input from outside, so it may not change the board', 403)
  if (!r.card) return refuse('this job did not come from a card, so it has none to move', 409)
  const own = findCard(board, r.card)
  if (!own) return refuse(`your card ${r.card} is not on the board any more`, 404)
  const lanes = jobLanes(board)
  const to = board.statuses.find(s => same(s, status))
  if (!to || isDone(to, board.statuses)) return refuse(`a job never moves its card to ${to ?? status}: the agent checks the work and decides when it is done. You may move it to: ${lanes.join(', ') || 'no lane on this board'}`, 403)
  if (!lanes.includes(to)) return refuse(`a job may move its card only to ${lanes.join(' or ') || 'no lane on this board'}, not ${to}`, 403)
  if (isDone(own.status, board.statuses)) return refuse(`your card is already ${own.status}; only the agent moves it back`, 409)
  if (own.status === to) return { ok: true, action: null, status: to }
  return { ok: true, action: { action: 'move', id: own.id, status: to, why: `${by} moved its own card` }, status: to }
}
