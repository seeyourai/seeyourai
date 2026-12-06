// A card's page (components/TaskPage.tsx): what it works out before it draws (task-page.ts), the
// save-on-change behaviour against a fake daemon, and what a card draws as, with the properties
// where a thumb can reach them. Time is the test's; nothing sleeps.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Board, BoardAction, BoardTask } from '../src/lib/bot/board-model.ts'
import { applyAction, assigneeChoices, assigneeWords, criteriaProgress, saveChange, statusTone, waitingOnYou } from '../src/ui/task-page.ts'

const STATUSES = ['To Do', 'In Progress', 'Done']
const task = (o: Partial<BoardTask> = {}): BoardTask => ({ id: 'TASK-7', title: 'Choose the paint', status: 'To Do', assignee: ['@helperbot'], labels: ['home'], dependencies: [], created: '2026-12-05 09:00', updated: '2026-12-06 10:30', priority: 'medium', description: 'Pick one.', notes: '', comments: [], ...o })

describe('a change shown at once', () => {
  test('a move, an edit, a tick and a note change the card as the daemon will', () => {
    const t = task({ acceptance: [{ n: 1, text: 'a', checked: false }, { n: 2, text: 'b', checked: false }] })
    expect(applyAction(t, { action: 'move', id: 'TASK-7', status: 'Done' }).status).toBe('Done')
    expect(applyAction(t, { action: 'edit', id: 'TASK-7', title: '  New  ', priority: 'high', labels: ['x', 'y'], assignee: ['@human'], description: ' d ' })).toMatchObject({ title: 'New', priority: 'high', labels: ['x', 'y'], assignee: ['@human'], description: 'd' })
    expect(applyAction(t, { action: 'check', id: 'TASK-7', n: 2, checked: true }).acceptance!.map(c => c.checked)).toEqual([false, true])
    expect(applyAction(t, { action: 'note', id: 'TASK-7', text: ' hi ' }).comments).toEqual([{ author: '@human', created: '', body: 'hi' }])
  })
  test('a change to another card, or a change that is not a field, leaves it alone', () => {
    const t = task()
    expect(applyAction(t, { action: 'move', id: 'TASK-8', status: 'Done' })).toBe(t)
    expect(applyAction(t, { action: 'done', id: 'TASK-7' })).toBe(t)
    expect(applyAction(t, { action: 'add', title: 'x' })).toBe(t)
  })
})

describe('saving on change, against a fake daemon', () => {
  const run = async (send: (a: BoardAction) => Promise<BoardTask | null>, action: BoardAction) => {
    const shown: BoardTask[] = []
    const t = task()
    const error = await saveChange({ task: t, action, send, show: x => shown.push(x) })
    return { shown, error, t }
  }
  test('shown first, then as the daemon has it; no error', async () => {
    const sent: BoardAction[] = []
    const daemon = task({ status: 'In Progress', updated: '2026-12-06 11:00' })
    const { shown, error } = await run(async a => { sent.push(a); return daemon }, { action: 'move', id: 'TASK-7', status: 'In Progress' })
    expect(error).toBeNull()
    expect(sent).toEqual([{ action: 'move', id: 'TASK-7', status: 'In Progress' }])
    expect(shown.map(s => s.status)).toEqual(['In Progress', 'In Progress'])
    expect(shown[1]).toBe(daemon)
  })
  test('the change is on screen BEFORE the daemon has answered', async () => {
    let seenWhileSending: string | undefined
    const shown: BoardTask[] = []
    await saveChange({ task: task(), action: { action: 'edit', id: 'TASK-7', priority: 'high' }, show: x => shown.push(x), send: async () => { seenWhileSending = shown.at(-1)?.priority; return null } })
    expect(seenWhileSending).toBe('high')
  })
  test('refused: put back as it was, with the reason', async () => {
    const { shown, error, t } = await run(async () => { throw new Error('no lane called Nowhere') }, { action: 'move', id: 'TASK-7', status: 'Nowhere' })
    expect(error).toBe('no lane called Nowhere')
    expect(shown.map(s => s.status)).toEqual(['Nowhere', 'To Do'])
    expect(shown.at(-1)).toBe(t)
  })
  test('a daemon that answers no card keeps what was shown', async () => {
    const { shown, error } = await run(async () => null, { action: 'edit', id: 'TASK-7', title: 'Renamed' })
    expect(error).toBeNull()
    expect(shown).toHaveLength(1)
    expect(shown[0]!.title).toBe('Renamed')
  })
  test('a thrown non-Error is still told', async () => {
    const { error } = await run(async () => { throw 'boom' }, { action: 'note', id: 'TASK-7', text: 'x' })
    expect(error).toBe('boom')
  })
})

describe('the properties\' words', () => {
  test('who: the bot, you, another bot, nobody; and which one the card has', () => {
    const on = (a: string[]) => assigneeChoices({ assignee: a }, 'helperbot').filter(c => c.on).map(c => c.label)
    expect(on(['@helperbot'])).toEqual(['helperbot'])
    expect(on(['@human'])).toEqual(['You (waiting on you)'])
    expect(on([])).toEqual(['Nobody'])
    expect(on(['@researchbot'])).toEqual(['researchbot'])
    expect(assigneeChoices({ assignee: ['@human'] }, 'helperbot').find(c => c.label.startsWith('You'))!.value).toEqual(['@human'])
    expect(assigneeWords({ assignee: ['@human', '@researchbot'] }, 'helperbot')).toBe('You, researchbot')
    expect(assigneeWords({ assignee: [] }, 'helperbot')).toBe('Nobody')
    expect(waitingOnYou({ assignee: ['@owner'] }, 'helperbot')).toBe(true)
    expect(waitingOnYou({ assignee: ['@helperbot'] }, 'helperbot')).toBe(false)
  })
  test('progress and status tones', () => {
    expect(criteriaProgress({ acceptance: [{ n: 1, text: 'a', checked: true }, { n: 2, text: 'b', checked: false }] })).toBe('1 of 2 done')
    expect(criteriaProgress({})).toBe('')
    expect([statusTone('Done', STATUSES), statusTone('In Progress', STATUSES), statusTone('To Do', STATUSES)]).toEqual(['done', 'doing', 'todo'])
  })
})

// ---------------------------------------------------------------- drawn

const ui = (f: string) => import(`../src/ui/${f}`)
type ViewProps = { bot: string; board: Pick<Board, 'statuses' | 'tasks'>; task: BoardTask; act: (a: BoardAction) => Promise<boolean>; leave: (a: BoardAction) => Promise<void>; error?: string | null }
const { TaskView } = (await ui('components/TaskPage.tsx')) as { TaskView: (p: ViewProps) => ReactElement }
const draw = (t: BoardTask, o: Partial<ViewProps> = {}, others: BoardTask[] = []) =>
  renderToStaticMarkup(createElement(TaskView, { bot: 'helperbot', board: { statuses: STATUSES, tasks: [t, ...others] }, task: t, act: async () => true, leave: async () => {}, ...o }))

describe('the page', () => {
  test('read first: title, id, status, priority, properties, description rendered, no raw form', () => {
    const h = draw(task({ description: '## Plan\n\nPick **one** of the [samples](https://x.test/s).', acceptance: [{ n: 1, text: 'Painted', checked: true }, { n: 2, text: 'Cleaned up', checked: false }] }))
    expect(h).toContain('data-testid="task-page"')
    expect(h).toMatch(/<h1 class="[^"]*" data-testid="task-title">/)
    expect(h).toContain('Choose the paint')
    expect(h).toContain('TASK-7')
    expect(h).toContain('>Queue</span>') // the board's word for To Do
    expect(h).toContain('data-priority="medium"')
    expect(h).toContain('<h3 class="md-h">Plan</h3>')
    expect(h).toContain('<strong>one</strong>')
    expect(h).toContain('href="https://x.test/s"')
    // not an always-open form: no textarea for the description, no title box until tapped
    expect(h).not.toMatch(/<textarea[^>]*aria-label="Description"/)
    expect(h).not.toMatch(/<textarea[^>]*aria-label="Title"/)
    expect(h).toContain('>Edit</button>')
  })
  test('the properties come before the description in the page, so on a phone they sit under the title', () => {
    const h = draw(task())
    expect(h.indexOf('data-testid="task-props"')).toBeLessThan(h.indexOf('data-testid="task-description"'))
    expect(h.indexOf('data-testid="task-title"')).toBeLessThan(h.indexOf('data-testid="task-props"'))
  })
  test('every property is a button that opens its choices; closed, none are drawn', () => {
    const h = draw(task())
    for (const p of ['status', 'priority', 'assignee', 'labels']) expect(h).toContain(`data-prop="${p}"`)
    expect(h.match(/<button type="button" data-slot="property-toggle" class="[^"]*" aria-expanded="false"/g)).toHaveLength(4)
    expect(h).not.toContain('role="listbox"')
  })
  test('created and updated dates are there', () => {
    const h = draw(task())
    expect(h).toContain('Created')
    expect(h).toContain('Updated')
  })
  test('waiting on you is said at the top', () => {
    expect(draw(task({ assignee: ['@human'] }))).toContain('Waiting on you')
    expect(draw(task())).not.toContain('data-testid="task-waiting"')
  })
  test('acceptance criteria are checkboxes, ticked as they are; a card with none has no such block', () => {
    const h = draw(task({ acceptance: [{ n: 1, text: 'Painted', checked: true }, { n: 2, text: 'Cleaned up', checked: false }] }))
    expect(h).toContain('data-testid="task-criteria"')
    expect(h).toContain('1 of 2 done')
    expect(h.match(/type="checkbox"/g)).toHaveLength(2)
    expect(h.match(/checked=""/g)).toHaveLength(1)
    expect(draw(task())).not.toContain('task-criteria')
  })
  test('the card\'s feed is there, with a two-way choice at its end: message the bot (first) or add a note', () => {
    const h = draw(task())
    expect(h).toContain('data-testid="task-feed"')
    expect(h.indexOf('data-testid="task-feed"')).toBeLessThan(h.indexOf('data-testid="task-reach"'))
    expect(h).toContain('>Message helperbot</button>')
    expect(h).toContain('>Add a note</button>')
    expect(h.indexOf('>Message helperbot<')).toBeLessThan(h.indexOf('>Add a note<'))
    // The message box is the one open; its help line says nothing is saved on the task.
    expect(h).toContain('placeholder="Message helperbot about this…"')
    expect(h).toContain('Sent to helperbot in chat. Not saved on this task.')
    expect(h).not.toContain('placeholder="Add a note…"')
    // Nothing has been sent yet: no conversation.
    expect(h).not.toContain('task-conversation')
  })
  test('the actions the old form had are kept: mark done, send back (only from the queue), the queue steps', () => {
    // The menu is closed in a static render; the queue steps are always in the properties.
    expect(draw(task())).toContain('data-testid="queue-steps"')
    expect(draw(task())).toContain('aria-label="More actions"')
    expect(draw(task({ status: 'In Progress' }))).not.toContain('data-testid="queue-steps"')
  })
  test('a refusal is shown', () => {
    expect(draw(task(), { error: 'no lane called Nowhere' })).toContain('no lane called Nowhere')
  })
  test('text from a card is text, never markup', () => {
    const h = draw(task({ title: '<img src=x onerror=alert(1)>', labels: ['<b>x</b>'] }))
    expect(h).not.toContain('<img')
    expect(h).not.toContain('<b>x</b>')
  })
})
