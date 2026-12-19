// What a board is, with no file or DOM in it: the shapes the daemon answers with and the page
// draws, and who a task is assigned to. lib/bot/board.ts (the files) re-exports it.

import { isCommitment, owesOf } from './commitment-model.ts'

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
  /** A commitment's due date (lib/bot/commitment-model.ts): `2030-03-14` or `2030-03-14 09:00`, local. Absent on other cards. */
  due?: string
  /** A commitment's `source:`: where and when the owner said it. */
  source?: string
  /** A commitment's `step:`: the step's key as it was first made (lib/bot/commitment-model.ts stepKey), whatever the title is now. */
  step?: string
  /** A commitment's `nudges:`, as written (the harness's record of each nudge, and `quiet …`). */
  nudges?: string[]
  /** What the card cost in LLM use (lib/bot/board-usage.ts), read from the board's ledger, never stored on the card. Absent when there is no data. */
  usage?: { costUsd: number | null; tokens: number; /** Each place that worked on it, with its cost, dearest first. */ places?: { label: string; costUsd: number | null }[]; /** Each session (agent session, clone, job) that worked on it, dearest first. */ sessions?: { id: string; label: string; costUsd: number | null }[] }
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
  /** The prefix new card ids get (`HELP` in HELP-12), upper case. Absent from an older daemon. */
  prefix?: string
  /** Earlier prefixes of this board (upper case): an id that starts with one still finds its card. Absent from an older daemon. */
  prefixAliases?: string[]
  /** The agents (lower case) this board is restricted to; absent: open to every agent. */
  agents?: string[]
  /** Card files left out of this view (too big, unreadable, or past the safety bound), one plain line each. Absent: none. */
  warnings?: string[]
  /** How many cards past the safety bound are not shown. Absent: none. */
  hiddenCards?: number
}

/** One change a person makes on the board: what the page sends, what the daemon applies. */
export type BoardAction =
  | { action: 'add'; title: string; description?: string; status?: string; assignee?: string[]; labels?: string[]; priority?: string; why?: string; links?: string[] }
  | { action: 'edit'; id: string; title?: string; description?: string; assignee?: string[]; labels?: string[]; dependencies?: string[]; priority?: string }
  | { action: 'move'; id: string; status: string; index?: number; why?: string; force?: boolean }
  /** `force`: Done even when the pull request on the card is not merged or green (a note says it was forced). */
  | { action: 'done'; id: string; why?: string; links?: string[]; force?: boolean }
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
  /**
   * A commitment card from the owner's own message (lib/bot/board-commit.ts). Made only by `seeyourai board commit`,
   * after the owner check (lib/bot/commitment-owner.ts); the dashboard route never takes it.
   */
  | { action: 'commit'; title: string; who: 'you' | 'agent'; agent: string; due: string; msg: { thread: string; id: string; ts: string; text: string; /** A tap on a decision card: the owner chose it. */ chose?: boolean } }
  /** A commitment's due date moved later ("Later"). */
  | { action: 'snooze'; id: string; until: string }
  /** A commitment dropped: Done, labelled dropped, with a note. A real outcome, not a delete. */
  | { action: 'drop'; id: string; why?: string }
  /** "Stop asking": no more nudges; the card stays open. */
  | { action: 'quiet'; id: string }
  /**
   * The harness's record of an ask (lib/bot/commitment-due.ts): an `asked …` or `held …` entry added to `nudges:` (once:
   * one already there is not added again; an ask clears `held`), or an entry a wrong clock dated far ahead written over
   * (`replace`), with a note when `note` is given. Only real asks are written, after they were typed. Taken only from the
   * due check, which sets ChangeOpts.nudger; the dashboard and the command line never pass it.
   */
  | { action: 'nudge'; id: string; add?: string; replace?: { from: string; to: string }; note?: string }

// ---------------------------------------------------------------- who is who

/** Assignees that mean the person, not a bot. Compared without a leading @, lower-cased. */
export const HUMAN_NAMES = ['human', 'owner', 'me']
/** What the board writes for the person. */
export const HUMAN = '@human'

const bare = (a: string) => a.trim().replace(/^@/, '').toLowerCase()

/**
 * An assignee as a chip: the person, the bot whose board it is, or another bot. `bot` may be a bot
 * on another computer (`bot@host`): its board names it without the host.
 */
export function assigneeKind(assignee: string, bot: string): 'human' | 'self' | 'other' {
  const a = bare(assignee)
  if (HUMAN_NAMES.includes(a)) return 'human'
  return a === bot.replace(/@.*$/, '').toLowerCase() ? 'self' : 'other'
}

export const isHuman = (assignee: string): boolean => HUMAN_NAMES.includes(bare(assignee))

/** The label another bot puts on a card that waits on the person. */
export const NEEDS_YOU_LABEL = 'needs-you'

/** The label on a card whose clone the person ended before it was done: agents and the queue leave it alone until the person acts on it. It does not wait on the person: they may be done with it. */
export const STOPPED_LABEL = 'stopped-by-you'
export const isStoppedByYou = (t: { labels?: readonly string[] }): boolean => (t.labels ?? []).some(l => l.trim().toLowerCase() === STOPPED_LABEL)

/**
 * A card that waits on the person: assigned to them, or labelled `needs-you`. The one check every list uses. A commitment
 * the OWNER owes (something they said they would do, lib/bot/commitment-model.ts), or that nobody owes, never does,
 * overdue or not: it has its own line on Home ("You said you'd…"), so "Waiting on you" stays a few real asks. A
 * commitment an agent owes waits on the person only when it is labelled `needs-you`, like any card.
 */
export function isWaitingOnYou(t: { assignee: readonly string[]; labels?: readonly string[] }): boolean {
  const labelled = (t.labels ?? []).some(l => l.trim().toLowerCase() === NEEDS_YOU_LABEL)
  if (isCommitment(t)) return owesOf(t) === 'agent' && labelled
  return t.assignee.some(isHuman) || labelled
}

/** Finished: the status Done (any case), or the last lane of a board that has several. */
export function isDone(status: string, statuses: string[]): boolean {
  if (status.trim().toLowerCase() === 'done') return true
  return statuses.length > 1 && status === statuses[statuses.length - 1]
}

// ---------------------------------------------------------------- the prefix of a board's ids

/** What the prefix of a board is allowed to be: a letter first, then 2 to 8 letters and digits in all. */
export const PREFIX_RE = /^[A-Za-z][A-Za-z0-9]{1,7}$/
/** Prefixes that already mean something else: ideas are DRAFT-n. */
const RESERVED_PREFIXES = ['draft']
/** The reason `prefix` cannot be a board's prefix, or null when it can. */
export function prefixProblem(prefix: string): string | null {
  if (!PREFIX_RE.test(prefix)) return 'a prefix is a letter first, then letters and digits, 2 to 8 characters in all (HELP, TASK, B2)'
  if (RESERVED_PREFIXES.includes(prefix.toLowerCase())) return `${prefix.toUpperCase()} is used for ideas; pick another prefix`
  return null
}

const CARD_ID = /^([A-Za-z][A-Za-z0-9_]*)-(\d+(?:\.\d+)*)$/
/** An id split into its prefix and number (`HELP-12.1` is `HELP` and `12.1`), or null when it is not of that shape. */
export function splitId(id: string): { prefix: string; num: string } | null {
  const m = CARD_ID.exec(id.trim())
  return m ? { prefix: m[1]!, num: m[2]! } : null
}

/**
 * An id as the board writes it now: an id whose prefix is the board's prefix or one of its
 * earlier ones (`task-88` on a board renamed to HELP) is the same number under the current
 * prefix, upper case. Anything else (a bare number, another prefix, DRAFT-3) comes back trimmed and otherwise as it was.
 */
export function canonicalId(id: string, prefix: string | undefined, aliases: string[] = []): string {
  const s = splitId(id)
  if (!s || !prefix) return id.trim()
  const p = s.prefix.toLowerCase()
  return p === prefix.toLowerCase() || aliases.some(a => a.toLowerCase() === p) ? `${prefix.toUpperCase()}-${s.num}` : id.trim()
}

/** The card an id names: whatever its case, and under an earlier prefix of the board as well as the current one. */
export function findCard<T extends { id: string }>(cards: T[], id: string, prefix?: string, aliases: string[] = []): T | undefined {
  const want = canonicalId(id, prefix, aliases).toLowerCase()
  return cards.find(c => c.id.toLowerCase() === want)
}

export type CardPick<T> = { card: T; idea: boolean } | { error: string }

/**
 * The card an id on the command line names, with no guessing:
 *  - `DRAFT-n` is an idea, and only an idea;
 *  - an id with a prefix is the task with that id (the board's prefix or an earlier one, any case), and
 *    never another card that happens to share its number;
 *  - a bare number is a card only when exactly one card has it, else the error lists the candidates;
 *  - anything else is an error, never the nearest match.
 * `scope` limits a bare number (and an id) to the ideas or to the tasks, for a verb that only takes one of them.
 */
export function resolveCardId<T extends { id: string }>(tasks: T[], ideas: T[], input: string, prefix?: string, aliases: string[] = [], scope: 'any' | 'ideas' = 'any'): CardPick<T> {
  const raw = input.trim()
  const shown = raw.slice(0, 40)
  const s = splitId(raw)
  if (s?.prefix.toLowerCase() === 'draft') {
    const hit = ideas.find(c => c.id.toLowerCase() === `draft-${s.num}`)
    return hit ? { card: hit, idea: true } : { error: `no idea ${shown} (seeyourai board list shows the ideas)` }
  }
  if (s) {
    if (scope === 'ideas') return { error: `no idea ${shown} (an idea's id is DRAFT-n; seeyourai board list shows the ideas)` }
    const hit = tasks.find(c => c.id.toLowerCase() === raw.toLowerCase()) ?? findCard(tasks, raw, prefix, aliases)
    return hit ? { card: hit, idea: false } : { error: `no card ${shown} (seeyourai board list)` }
  }
  if (/^\d+(\.\d+)*$/.test(raw)) {
    const found = [...(scope === 'ideas' ? [] : tasks.map(card => ({ card, idea: false }))), ...ideas.map(card => ({ card, idea: true }))].filter(x => taskKey(x.card.id) === raw)
    if (found.length === 1) return found[0]!
    if (found.length > 1) return { error: `${raw} is on more than one card (${found.map(x => x.card.id).join(', ')}): give the full id` }
    return { error: scope === 'ideas' ? `no idea ${shown} (seeyourai board list shows the ideas)` : `no card ${shown} (seeyourai board list)` }
  }
  return { error: scope === 'ideas' ? `no idea ${shown} (seeyourai board list shows the ideas)` : `no card ${shown} (seeyourai board list)` }
}

/** Every spelling of a card's id a feed line may carry: its number under the current prefix and each earlier one. */
export function idVariants(id: string, prefix: string | undefined, aliases: string[] = []): string[] {
  const s = splitId(canonicalId(id, prefix, aliases))
  if (!s || !prefix || s.prefix.toLowerCase() !== prefix.toLowerCase()) return [id.trim()]
  return [...new Set([prefix, ...aliases].map(p => `${p.toUpperCase()}-${s.num}`))]
}

const VOWELS = 'aeiou'
/**
 * The prefix a new board gets from its bot's name: 2 to 5 upper-case letters and digits, a letter first,
 * never TASK or DRAFT. Deterministic, so the same name gives the same prefix on every computer.
 *  - A trailing "bot" goes ("helperbot" is "helper", "demo-bot" is "demo"), and the name is read as words
 *    split at anything that is not a letter or a digit.
 *  - One word of up to 6 letters keeps its first 4 (helper: HELP, demo: DEMO, m1: M1).
 *  - A longer word is boiled down to its first letter and its consonants, 5 at most (research: RSRCH).
 *  - Two words: up to 3 of the first and the rest of the 5 from the second (kid-1a2b3c4d: KID1A).
 *  - Three or more words: their initials (weather-report-helper: WRH).
 *  - Too short (one character) is padded with BOT (a: ABOT); a digit first gets a B in front.
 */
export function defaultPrefix(botName: string): string {
  const lower = botName.toLowerCase()
  let words = lower.split(/[^a-z0-9]+/).filter(Boolean)
  const last = words.length - 1
  if (last >= 0) {
    if (words[last] === 'bot' && last > 0) words = words.slice(0, last)
    else if (words[last]!.endsWith('bot') && words[last] !== 'robot' && words[last]!.length > 3 && words[last]!.length - 3 >= 2) words[last] = words[last]!.slice(0, -3)
  }
  const skeleton = (w: string) => w[0] + [...w.slice(1)].filter(c => !VOWELS.includes(c)).join('')
  let out: string
  if (!words.length) out = 'bot'
  else if (words.length === 1) out = words[0]!.length <= 6 ? words[0]!.slice(0, 4) : skeleton(words[0]!).slice(0, 5)
  else if (words.length === 2) out = words[0]!.slice(0, 3) + words[1]!.slice(0, 5 - Math.min(3, words[0]!.length))
  else out = words.map(w => w[0]).join('').slice(0, 5)
  if (!/^[a-z]/.test(out)) out = `b${out}`
  if (out.length < 2) out = `${out}bot`
  out = out.slice(0, 5)
  if (RESERVED_PREFIXES.includes(out) || out === 'task') out = skeleton(out)
  return out.toUpperCase()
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

/** What a board shows at a glance: tasks to do, in progress, and waiting on the person (done tasks count in none). */
export interface BoardCounts { todo: number; doing: number; needsYou: number }
export function boardCounts(tasks: readonly { status: string; assignee: readonly string[]; labels?: readonly string[] }[], statuses: string[]): BoardCounts {
  const c: BoardCounts = { todo: 0, doing: 0, needsYou: 0 }
  for (const t of tasks) {
    if (isDone(t.status, statuses)) continue
    if (t.status.trim().toLowerCase() === 'in progress') c.doing++
    else c.todo++
    if (isWaitingOnYou(t)) c.needsYou++
  }
  return c
}
