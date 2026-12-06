// What a board is, with no file or DOM in it: the shapes the daemon answers with and the page
// draws, and who a task is assigned to. lib/bot/board.ts (the files) re-exports it.

export interface BoardComment { author: string; created: string; body: string }

/** One acceptance criterion, as Backlog.md writes it: `- [ ] #1 text`. `n` is its number. */
export interface Criterion { n: number; text: string; checked: boolean }

/** One link on a card: an http(s) address, and the words the person gave it when they gave any. */
export interface BoardLink { url: string; label?: string }

export interface BoardTask {
  id: string
  title: string
  status: string
  assignee: string[]
  labels: string[]
  dependencies: string[]
  created: string
  updated: string
  /** Position within its lane: lower first. Absent = after those that have one. */
  ordinal?: number
  priority?: string
  description: string
  notes: string
  comments: BoardComment[]
  /** The acceptance criteria, when the card has some. */
  acceptance?: Criterion[]
  /** Web links on the card (Backlog.md's `references`, the http(s) ones), in the order written. Absent when it has none. */
  links?: BoardLink[]
}

export interface Board {
  /** false: no backlog/ folder yet (the page shows its empty state). */
  exists: boolean
  statuses: string[]
  /** The lane a new task starts in. */
  defaultStatus: string
  /** What a finished task's status is called. */
  doneStatus: string
  tasks: BoardTask[]
  /** Backlog.md's drafts (backlog/drafts/): noted, not accepted into the queue yet. Absent from an older daemon. */
  ideas?: BoardTask[]
}

/** One change a person makes on the board: what the page sends, what the daemon applies. */
export type BoardAction =
  | { action: 'add'; title: string; description?: string; status?: string; assignee?: string[]; labels?: string[]; priority?: string; why?: string; links?: string[] }
  | { action: 'edit'; id: string; title?: string; description?: string; assignee?: string[]; labels?: string[]; dependencies?: string[]; priority?: string }
  | { action: 'move'; id: string; status: string; index?: number; why?: string }
  | { action: 'done'; id: string; why?: string; links?: string[] }
  /** Add a web link to a card (with an optional label), or take it off (`remove`). */
  | { action: 'link'; id: string; url: string; label?: string; remove?: boolean }
  | { action: 'note'; id: string; text: string }
  /** Tick (or untick) one acceptance criterion, by its number. */
  | { action: 'check'; id: string; n: number; checked: boolean }
  /** Note something down as a draft: not asked for, not in the queue. */
  | { action: 'idea'; title: string; description?: string }
  /** Accept an idea (Backlog.md's draft promote): it becomes a task, last in the queue. */
  | { action: 'accept'; id: string }
  /** Send a task back to the ideas (Backlog.md's task demote). */
  | { action: 'sendback'; id: string }

// ---------------------------------------------------------------- who is who

/** Assignees that mean the person, not a bot. Compared without a leading @, lower-cased. */
export const HUMAN_NAMES = ['human', 'owner', 'me']
/** What the board writes for the person. */
export const HUMAN = '@human'

const bare = (a: string) => a.trim().replace(/^@/, '').toLowerCase()

/** An assignee as a chip: the person, the bot whose board it is, or another bot. */
export function assigneeKind(assignee: string, bot: string): 'human' | 'self' | 'other' {
  const a = bare(assignee)
  if (HUMAN_NAMES.includes(a)) return 'human'
  return a === bot.toLowerCase() ? 'self' : 'other'
}

export const isHuman = (assignee: string): boolean => HUMAN_NAMES.includes(bare(assignee))

/** Finished: the status Done (any case), or the last lane of a board that has several. */
export function isDone(status: string, statuses: string[]): boolean {
  if (status.trim().toLowerCase() === 'done') return true
  return statuses.length > 1 && status === statuses[statuses.length - 1]
}

// ---------------------------------------------------------------- the order of a lane

export const idParts = (id: string): number[] => (/(\d+(?:\.\d+)*)$/.exec(id)?.[1] ?? '').split('.').map(Number).filter(n => !Number.isNaN(n))

/** Lowest number first; 2 before 10, 3 before 3.1. */
export function compareIds(a: string, b: string): number {
  const [x, y] = [idParts(a), idParts(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1)
    if (d) return d
  }
  return a.localeCompare(b)
}

/**
 * The order of a lane, as Backlog.md's own `task list` has it: by ordinal, those without one
 * after those with, then priority (high first), then id. The page's Queue is this order, and the
 * daemon's `move` counts places in it, so the two must be the one function.
 */
export function byPosition(a: BoardTask, b: BoardTask): number {
  const [x, y] = [a.ordinal ?? Number.POSITIVE_INFINITY, b.ordinal ?? Number.POSITIVE_INFINITY]
  if (x !== y) return x < y ? -1 : 1
  return PRIORITIES.indexOf(priorityOf(b.priority)) - PRIORITIES.indexOf(priorityOf(a.priority)) || compareIds(a.id, b.id)
}

// ---------------------------------------------------------------- what to do first

export const PRIORITIES = ['none', 'low', 'medium', 'high'] as const
export type Priority = (typeof PRIORITIES)[number]

/** A task's `priority` as one of the four, whatever its case; anything else (or nothing) is none. */
export function priorityOf(p: string | undefined): Priority {
  const v = (p ?? '').trim().toLowerCase()
  return (PRIORITIES as readonly string[]).includes(v) ? (v as Priority) : 'none'
}

/**
 * A task id as a dependency names it. Backlog.md writes `task-3`, `TASK-3` or just `3` for the
 * same task (and `task-3.1` for a subtask), so the prefix and the case do not count: the
 * number does. An id with no number is compared as lower-cased text.
 */
export function taskKey(id: string): string {
  const n = /(\d+(?:\.\d+)*)\s*$/.exec(id.trim())?.[1]
  return n ?? id.trim().toLowerCase()
}

/** How many OTHER unfinished tasks on the board list `task` in their dependencies: what finishing it frees. */
export function countBlocked(task: Pick<BoardTask, 'id'>, tasks: BoardTask[], statuses: string[]): number {
  const key = taskKey(task.id)
  return tasks.filter(t => t.id !== task.id && !isDone(t.status, statuses) && t.dependencies.some(d => taskKey(d) === key)).length
}

export interface WaitingItem { bot: string; task: BoardTask; blocks: number }

/**
 * The order of the person's inbox: higher priority first, then the task that frees the most
 * other work, then the oldest (created, else updated; no date last). Ties keep a steady order
 * by bot and id so the list does not shuffle between polls.
 */
export function compareWaiting(a: WaitingItem, b: WaitingItem): number {
  const rank = (x: WaitingItem) => PRIORITIES.indexOf(priorityOf(x.task.priority))
  const age = (x: WaitingItem) => x.task.created || x.task.updated || '\uffff'
  const [da, db] = [age(a), age(b)]
  return rank(b) - rank(a)
    || b.blocks - a.blocks
    || (da < db ? -1 : da > db ? 1 : 0)
    || a.bot.localeCompare(b.bot)
    || a.task.id.localeCompare(b.task.id, undefined, { numeric: true })
}

// ---------------------------------------------------------------- the words

/**
 * What a status is called on the page: the work-queue words for Backlog.md's default statuses only
 * (To Do, In Progress, Done; a draft is an Idea). A board with its own statuses shows its own
 * names; nothing in the files is renamed.
 */
const LANE_WORDS: Record<string, string> = { 'to do': 'Queue', 'in progress': 'Now', done: 'Done' }
export function laneName(status: string, statuses: string[]): string {
  const defaults = statuses.length === 3 && statuses.every((s, i) => s === ['To Do', 'In Progress', 'Done'][i])
  return defaults ? LANE_WORDS[status.trim().toLowerCase()] ?? status : status
}
