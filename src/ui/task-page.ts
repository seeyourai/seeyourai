// What a card's page works out before it draws, with no React in it so the tests compile it:
// a change shown at once and taken back when the daemon refuses it, the choices each property
// offers, and a few plain words. components/TaskPage.tsx draws it.

import { assigneeKind, HUMAN, isDone, isWaitingOnYou, type BoardAction, type BoardTask } from '../lib/bot/board-model.ts'
import { cleanLabel, normalizeLinkUrl } from '../lib/bot/board-links.ts'

/** The card as it will be once `act` is applied: what is shown while the daemon is still answering. Changes that are not to this card, or are not a field, leave it as it was. */
export function applyAction(task: BoardTask, act: BoardAction): BoardTask {
  if (!('id' in act) || act.id !== task.id) return task
  switch (act.action) {
    case 'move': return { ...task, status: act.status }
    case 'edit': {
      const next: BoardTask = { ...task }
      if (act.title !== undefined) next.title = act.title.trim()
      if (act.description !== undefined) next.description = act.description.trim()
      if (act.assignee) next.assignee = [...act.assignee]
      if (act.labels) next.labels = [...act.labels]
      if (act.priority !== undefined) next.priority = act.priority
      return next
    }
    case 'snooze': return { ...task, due: act.until.trim() }
    case 'check': return task.acceptance ? { ...task, acceptance: task.acceptance.map(c => (c.n === act.n ? { ...c, checked: act.checked } : c)) } : task
    case 'note': return { ...task, comments: [...task.comments, { author: HUMAN, created: '', body: act.text.trim() }] }
    case 'link': {
      const url = normalizeLinkUrl(act.url)
      if (!url) return task
      const have = task.links ?? []
      if (act.remove) { const next = have.filter(l => l.url !== url); return { ...task, links: next.length ? next : undefined } }
      const label = cleanLabel(act.label)
      const one = { url, ...(label ? { label } : {}) }
      return { ...task, links: have.some(l => l.url === url) ? have.map(l => (l.url === url ? one : l)) : [...have, one] }
    }
    default: return task
  }
}

/**
 * One change to a card, saved on the spot: it is shown at once (`show`), sent (`send` answers the
 * card as the daemon now has it), and shown again as the daemon has it. If the daemon refuses, the
 * card goes back to what it was and the reason is returned (null when it went through).
 */
export async function saveChange(o: {
  task: BoardTask
  action: BoardAction
  send: (act: BoardAction) => Promise<BoardTask | null>
  show: (t: BoardTask) => void
}): Promise<string | null> {
  o.show(applyAction(o.task, o.action))
  try {
    const saved = await o.send(o.action)
    if (saved) o.show(saved)
    return null
  } catch (e) {
    o.show(o.task)
    return e instanceof Error ? e.message : String(e)
  }
}

export interface Choice { label: string; /** The assignees this choice sets. */ value: string[]; on: boolean }

/**
 * Who a card can be given to, from its own page: the bot, you ("waiting on you"), nobody, and any
 * other bot it is already assigned to. The one the card has now is `on`.
 */
export function assigneeChoices(task: Pick<BoardTask, 'assignee'>, bot: string): Choice[] {
  const kinds = task.assignee.map(a => ({ a, kind: assigneeKind(a, bot) }))
  const others = kinds.filter(k => k.kind === 'other').map(k => k.a)
  const only = (kind: 'human' | 'self') => kinds.length > 0 && kinds.every(k => k.kind === kind)
  return [
    { label: bot, value: [`@${bot}`], on: only('self') },
    { label: 'You (waiting on you)', value: [HUMAN], on: only('human') },
    ...others.map(a => ({ label: a.replace(/^@/, ''), value: [a], on: kinds.length === 1 })),
    { label: 'Nobody', value: [], on: kinds.length === 0 },
  ]
}

/** The assignee as the properties block says it. */
export function assigneeWords(task: Pick<BoardTask, 'assignee'>, bot: string): string {
  if (!task.assignee.length) return 'Nobody'
  return task.assignee.map(a => (assigneeKind(a, bot) === 'human' ? 'You' : a.trim().replace(/^@/, ''))).join(', ')
}

/** Whether the card waits on the person by being assigned to them: the one rule (board-model.ts isWaitingOnYou), so a commitment they owe never does. */
export const waitingOnYou = (task: { assignee: readonly string[]; labels?: readonly string[] }, bot: string): boolean => isWaitingOnYou(task) && task.assignee.some(a => assigneeKind(a, bot) === 'human')

/** "2 of 5 done" for the criteria, or '' when the card has none. */
export function criteriaProgress(task: Pick<BoardTask, 'acceptance'>): string {
  const all = task.acceptance ?? []
  return all.length ? `${all.filter(c => c.checked).length} of ${all.length} done` : ''
}

/** How a status chip is drawn: finished, being worked on, or waiting. */
export function statusTone(status: string, statuses: string[]): 'done' | 'doing' | 'todo' {
  if (isDone(status, statuses)) return 'done'
  return /\b(in progress|doing|started|active|working)\b/i.test(status) ? 'doing' : 'todo'
}

/** The labels as typed in the box that edits them: comma separated. */
export const labelsText = (task: Pick<BoardTask, 'labels'>): string => task.labels.join(', ')
