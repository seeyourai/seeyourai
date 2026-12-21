// The same board, in memory: for a test of code that takes a `TaskBoard`. tests/board-door.test.ts runs one set of tests against this
// and the real board, so a test that passes with the fake means something. It does the everyday changes (add, idea, accept, move, done,
// note, edit); the others (links, criteria, send back) throw, so a test never passes by accident.

import { defaultPrefix, findCard, resolveCardId, type Board, type BoardAction, type BoardTask } from '../lib/core/board-model.ts'
import type { FeedEvent } from './feed-event.ts'
import { BoardError, stamp, type BoardChange } from './store.ts'
import { jobUsageLine, type UsageLine } from './usage.ts'
import type { TaskBoard } from './index.ts'

export interface FakeBoard extends TaskBoard {
  /** Every change made, oldest first. */
  changes: { act: BoardAction; who: string }[]
}

/** An empty board for the agent `name`. */
export function fakeBoard(name: string): FakeBoard {
  const statuses = ['To Do', 'In Progress', 'Done']
  const prefix = defaultPrefix(name)
  const tasks: BoardTask[] = []
  const ideas: BoardTask[] = []
  const events: FeedEvent[] = []
  const lines = new Map<string, UsageLine>()
  const changes: FakeBoard['changes'] = []
  let exists = false
  let next = 0
  let nextIdea = 0

  const board = (): Board => ({ exists, statuses, defaultStatus: statuses[0]!, doneStatus: 'Done', tasks: structuredClone(tasks), ideas: structuredClone(ideas), prefix, prefixAliases: [] })
  const label = (t: BoardTask) => `"${t.title}" (${t.id})`
  const cardOf = (id: string): BoardTask => {
    const t = findCard(tasks, id, prefix, [])
    if (!t) throw new BoardError(`no task ${id.slice(0, 40)}`, 404)
    return t
  }

  const change: TaskBoard['change'] = async (act, { now, who, by }) => {
    const at = now.toISOString()
    const stampNow = stamp(now)
    const author = who ?? '@human'
    const log = (e: Omit<FeedEvent, 'ts' | 'bot' | 'by'>) => events.push({ ts: at, bot: name, by: by ?? (who === undefined ? 'person' : 'bot'), ...e } as FeedEvent)
    let summary: string
    switch (act.action) {
      case 'add': {
        const t: BoardTask = { id: `${prefix}-${++next}`, title: act.title, status: act.status ?? statuses[0]!, assignee: act.assignee ?? [], labels: act.labels ?? [], dependencies: [], created: stampNow, updated: stampNow, description: act.description ?? '', notes: '', comments: [], ...(act.priority ? { priority: act.priority } : {}) }
        tasks.push(t)
        exists = true
        summary = `added ${t.id} "${t.title}" to ${t.status}`
        log({ kind: 'added', id: t.id, title: t.title, to: t.status, ...(act.why ? { why: act.why } : {}) })
        break
      }
      case 'idea': {
        const t: BoardTask = { id: `DRAFT-${++nextIdea}`, title: act.title, status: 'Draft', assignee: [], labels: [], dependencies: [], created: stampNow, updated: stampNow, description: act.description ?? '', notes: '', comments: [] }
        ideas.push(t)
        exists = true
        summary = `noted an idea ${t.id} "${t.title}"`
        log({ kind: 'idea', id: t.id, title: t.title })
        break
      }
      case 'accept': {
        const i = ideas.findIndex(x => x.id.toLowerCase() === act.id.toLowerCase())
        if (i < 0) throw new BoardError(`no idea ${act.id.slice(0, 40)}`, 404)
        const [idea] = ideas.splice(i, 1)
        const t: BoardTask = { ...idea!, id: `${prefix}-${++next}`, status: statuses[0]!, updated: stampNow }
        tasks.push(t)
        summary = `accepted the idea ${idea!.id} "${t.title}" into the queue as ${t.id}`
        log({ kind: 'added', id: t.id, title: t.title, to: t.status })
        break
      }
      case 'move':
      case 'done': {
        const t = cardOf(act.id)
        const asked = act.action === 'done' ? 'Done' : act.status
        const to = statuses.includes(asked) ? asked : undefined
        if (!to) throw new BoardError(`no lane called ${asked.slice(0, 40)}`, 400)
        const from = t.status
        t.status = to
        t.updated = stampNow
        summary = act.action === 'done' ? `marked ${label(t)} done` : `moved ${label(t)} from ${from} to ${to}`
        if (from !== to) log({ kind: 'status', id: t.id, title: t.title, from, to, ...(act.why ? { why: act.why } : {}) })
        break
      }
      case 'note': {
        const t = cardOf(act.id)
        t.comments.push({ author, created: stampNow, body: act.text })
        t.updated = stampNow
        summary = `added a note to ${label(t)}: ${act.text.replace(/\s+/g, ' ').slice(0, 200)}`
        log({ kind: 'note', id: t.id, title: t.title, text: act.text })
        break
      }
      case 'edit': {
        const t = cardOf(act.id)
        const done: string[] = []
        if (act.title !== undefined) { t.title = act.title; done.push('title') }
        if (act.description !== undefined) { t.description = act.description; done.push('description') }
        if (act.priority !== undefined) { t.priority = act.priority; done.push('priority') }
        if (act.assignee !== undefined) { t.assignee = act.assignee; done.push('assignee') }
        if (act.labels !== undefined) { t.labels = act.labels; done.push('labels') }
        t.updated = stampNow
        summary = `edited ${label(t)}: ${done.join(', ')}`
        break
      }
      default:
        throw new BoardError(`the fake board does not do '${act.action}'`, 501)
    }
    changes.push({ act, who: author })
    return { summary, board: board() } satisfies BoardChange
  }

  const feedSoFar: TaskBoard['feedSoFar'] = async ({ limit = 50, before, id } = {}) => {
    const ids = id === undefined ? undefined : (Array.isArray(id) ? id : [id]).map(i => i.toLowerCase())
    return [...events].reverse()
      .filter(e => (!before || e.ts < before) && (!ids || ids.includes(e.id.toLowerCase())))
      .slice(0, Math.max(1, Math.min(500, Math.floor(limit) || 50)))
  }

  return {
    changes,
    read: async () => board(),
    async find(typed) {
      const b = board()
      return { ...resolveCardId(b.tasks, b.ideas ?? [], typed, b.prefix, b.prefixAliases), board: b }
    },
    change,
    feed: ({ now: _now, ...ask }) => feedSoFar(ask),
    feedSoFar,
    skipped: async () => ({ skipped: [], hidden: 0 }),
    folder: () => `fake-board/${name}/backlog`,
    usageLines: async () => [...lines.values()],
    async recordJob(job) {
      const line = jobUsageLine(job)
      if (!line || lines.has(line.key)) return false
      lines.set(line.key, line)
      return true
    },
  }
}

