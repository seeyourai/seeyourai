// The schedule form: what its state turns into (the cron line, the words, the problems), and the markup
// of its fields, the page's actions and a paused schedule's list row and page, rendered on the server.

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { blankForm, formCron, formFromCron, formProblem, promptSize, setAdvanced } from '../src/ui/schedule-form.ts'
import { listRows } from '../src/ui/schedule-list.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { ScheduleFields } = (await ui('components/ScheduleForm.tsx')) as { ScheduleFields: (p: Record<string, unknown>) => ReactElement }
const { ScheduleActions } = (await ui('components/ScheduleActions.tsx')) as { ScheduleActions: (p: Record<string, unknown>) => ReactElement }
const { Detail } = (await ui('views/ScheduleDetailView.tsx')) as { Detail: (p: Record<string, unknown>) => ReactElement }
const agenda = (await ui('views/AgendaView.tsx')) as { RunHistory: (p: Record<string, unknown>) => ReactElement }
const draw = (e: ReactElement) => renderToStaticMarkup(e)
const NOW = new Date(2026, 11, 7, 10, 0)

describe('the form state', () => {
  test('each simple choice makes its cron line and its words', () => {
    const f = blankForm('helperbot')
    expect(formCron(f)).toEqual({ cron: '0 9 * * *', words: 'Every day at 09:00' })
    expect(formCron({ ...f, kind: 'weekdays', time: '07:30' })).toEqual({ cron: '30 7 * * 1-5', words: 'Every weekday at 07:30' })
    expect(formCron({ ...f, kind: 'minutes', every: 10 })).toEqual({ cron: '*/10 * * * *', words: 'Every 10 minutes' })
    expect(formCron({ ...f, kind: 'hourly', minute: 45 })).toEqual({ cron: '45 * * * *', words: 'Every hour at :45' })
    expect(formCron({ ...f, kind: 'weekly', days: [6, 1], time: '18:05' })).toEqual({ cron: '5 18 * * 1,6', words: 'Every Monday and Saturday at 18:05' })
  })
  test('a time left empty, or no day chosen, is a problem and not a line', () => {
    const f = blankForm('helperbot')
    expect(formCron({ ...f, time: '' })).toHaveProperty('problem')
    expect(formCron({ ...f, kind: 'weekly', days: [] })).toEqual({ problem: 'Pick at least one day.' })
  })
  test('Advanced: the typed line is what is saved, checked, and spaces are tidied', () => {
    const f = { ...blankForm('helperbot'), advanced: true, cron: '  */20   9-17 * * 1-5 ' }
    expect(formCron(f)).toEqual({ cron: '*/20 9-17 * * 1-5', words: '*/20 9-17 * * 1-5' })
    expect(formCron({ ...f, cron: '61 * * * *' })).toHaveProperty('problem')
  })
  test('the switch keeps the line the simple choices make, and goes back only when the line is one', () => {
    const f = { ...blankForm('helperbot'), kind: 'weekdays' as const, time: '07:30' }
    const on = setAdvanced(f, true)
    expect(on).toMatchObject({ advanced: true, cron: '30 7 * * 1-5' })
    expect(setAdvanced({ ...on, cron: '30 7 * * 1-5' }, false)).toMatchObject({ advanced: false, kind: 'weekdays', time: '07:30' })
    expect(setAdvanced({ ...on, cron: '*/7 * * * *' }, false)).toMatchObject({ advanced: false, kind: 'weekdays' })
  })
  test('an existing cron fills the form: a simple choice, or Advanced', () => {
    const base = blankForm('helperbot')
    expect(formFromCron(base, '0 8 * * 1,3')).toMatchObject({ advanced: false, kind: 'weekly', days: [1, 3], time: '08:00' })
    expect(formFromCron(base, '*/5 * * * *')).toMatchObject({ kind: 'minutes', every: 5 })
    expect(formFromCron(base, '0 9 1 * *')).toMatchObject({ advanced: true, cron: '0 9 1 * *' })
    expect(formFromCron(base, null)).toMatchObject({ advanced: true, cron: '' })
  })
  test('what stops a save, in the order the form reads', () => {
    const ok = { ...blankForm('helperbot'), title: 'Brief', prompt: 'Do it.' }
    expect(formProblem(ok, 'create', NOW)).toBeNull()
    expect(formProblem({ ...ok, bot: '' }, 'create', NOW)).toBe('Pick the agent.')
    expect(formProblem({ ...ok, title: ' ' }, 'create', NOW)).toBe('Give the schedule a title.')
    expect(formProblem({ ...ok, title: '' }, 'edit', NOW)).toBeNull()
    expect(formProblem({ ...ok, prompt: ' ' }, 'create', NOW)).toBe('Write what the agent should do.')
    expect(formProblem({ ...ok, prompt: 'x'.repeat(15_001) }, 'create', NOW)).toBe('The prompt is too long to save.')
  })
  test('the counter is quiet, then warns from 12 KB, then says it cannot be saved', () => {
    expect(promptSize('abc')).toMatchObject({ tone: 'ok', bytes: 3 })
    expect(promptSize('x'.repeat(12_001)).tone).toBe('warn')
    expect(promptSize('x'.repeat(15_000)).tone).toBe('warn')
    expect(promptSize('é'.repeat(8_000))).toMatchObject({ tone: 'over', bytes: 16_000 })
  })
})

describe('the markup', () => {
  const preview = { words: 'Every weekday at 07:30', next: [{ label: 'Tue, Dec 8, 07:30' }, { label: 'Wed, Dec 9, 07:30' }, { label: 'Thu, Dec 10, 07:30' }], zone: 'Europe/Example' }
  const fields = (value: object, mode = 'create', pv: unknown = preview) => draw(h(ScheduleFields, { value: { ...blankForm('helperbot'), ...value }, onChange() {}, mode, bots: ['helperbot', 'researchbot'], preview: pv }))

  test('a new schedule: bot, title, when, prompt, and the plain-words preview with the next three times and the zone', () => {
    const m = fields({ kind: 'weekdays', time: '07:30', prompt: 'Hello' })
    for (const part of ['data-testid="sf-bot"', 'id="sf-title"', 'data-testid="sf-kind"', 'id="sf-time"', 'id="sf-prompt"', 'data-testid="sf-advanced"']) expect(m).toContain(part)
    expect(m).toContain('Every weekday at 07:30')
    expect(m).toContain('Next: Tue, Dec 8, 07:30 · Wed, Dec 9, 07:30 · Thu, Dec 10, 07:30')
    expect(m).toContain('(Europe/Example)')
    expect(m).toContain('0.0 KB of 15.0 KB')
    expect(m).not.toContain('id="sf-cron"')
    // shadcn's parts, not hand-made ones
    for (const slot of ['data-slot="select-trigger"', 'data-slot="switch"', 'data-slot="textarea"', 'data-slot="input"', 'data-slot="label"']) expect(m).toContain(slot)
  })
  test('the choice shows its own field: minutes, hourly, days of the week', () => {
    expect(fields({ kind: 'minutes' })).toContain('id="sf-every"')
    expect(fields({ kind: 'hourly' })).toContain('id="sf-minute"')
    const w = fields({ kind: 'weekly', days: [1, 3] })
    expect(w).toContain('aria-label="Days"')
    expect(w.match(/aria-pressed="true"/g)).toHaveLength(2)
    expect(w.match(/aria-pressed="false"/g)).toHaveLength(5)
  })
  test('Advanced reveals the cron field and hides the simple ones', () => {
    const m = fields({ advanced: true, cron: '*/5 * * * *' })
    expect(m).toContain('id="sf-cron"')
    expect(m).toContain('value="*/5 * * * *"')
    expect(m).not.toContain('id="sf-time"')
  })
  test('an edit has no bot or title field; a problem with the line shows in place of the preview; a long prompt warns', () => {
    const m = fields({ prompt: 'x'.repeat(13_000) }, 'edit', { error: '61 is outside 0 to 59 for the minute part.' })
    expect(m).not.toContain('sf-bot')
    expect(m).not.toContain('id="sf-title"')
    expect(m).toContain('61 is outside 0 to 59')
    expect(m).toContain('text-warn')
  })

  const detail = (extra: object = {}) => ({
    generatedAt: NOW.toISOString(), bot: 'helperbot', running: true, name: 'brief', file: 'schedules/brief.md', lead: null, cron: '0 7 * * *', paused: false,
    human: 'Every day at 07:00', next: [], delivery: 'type', settings: [], prompt: 'Do it.', truncated: false, size: 40, days: 7,
    counts: { ran: 0, running: 0, noReply: 0, error: 0, missed: 0 }, lastDay: { ran: 0, running: 0, noReply: 0, error: 0, missed: 0 }, runs: [], ...extra,
  })
  test('the page\'s actions: Edit, Run now, the switch, and Delete in the menu; Run now is off for a bot that is not running', () => {
    const on = draw(h(ScheduleActions, { d: detail(), onChanged() {}, onRemoved() {} }))
    for (const part of ['data-testid="edit-schedule"', 'data-testid="run-now"', 'data-testid="pause-switch"', 'data-testid="schedule-menu"']) expect(on).toContain(part)
    expect(on).toContain('Runs by itself')
    expect(on).not.toMatch(/data-testid="run-now"[^>]*disabled/)
    const off = draw(h(ScheduleActions, { d: detail({ running: false, paused: true }), onChanged() {}, onRemoved() {} }))
    expect(off).toContain('Paused')
    expect(off).toContain('helperbot is not running, so it cannot be sent this now.')
    expect(off).toMatch(/disabled=""[^>]*data-testid="run-now"|data-testid="run-now"[^>]*disabled/)
  })
  test('a paused schedule\'s page says so, in the title row and in When it runs, and shows no next time', () => {
    const m = draw(h(Detail, { d: detail({ paused: true }) }))
    expect(m).toContain('data-testid="paused-badge"')
    expect(m).toContain('Every day at 07:00 (paused)')
    expect(m).toContain('None while it is paused')
    expect(draw(h(Detail, { d: detail() }))).not.toContain('paused-badge')
  })
  test('a paused one in the list has the badge and says it does not run by itself', () => {
    const none = { ran: 0, running: 0, noReply: 0, error: 0, missed: 0 }
    const data = { generatedAt: NOW.toISOString(), days: 7, lastDay: none, bots: [{ bot: 'helperbot', running: true, schedules: [{ name: 'brief', last: null, counts: none, lastDay: none, paused: true }, { name: 'tidy', last: null, counts: none, lastDay: none }] }] }
    const m = draw(h(agenda.RunHistory, { data, rows: listRows(data) }))
    expect(m.match(/data-testid="paused-badge"/g)).toHaveLength(1)
    expect(m).toContain('paused: it does not run by itself')
    expect(m).toContain('no runs in the last 7 days')
  })
})
