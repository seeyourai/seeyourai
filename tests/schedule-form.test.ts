// The schedule form: what its state turns into (the cron line, the words, the problems), and the markup
// of its fields, the page's actions and a paused schedule's list row and page, rendered on the server.

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { blankForm, formCron, formFromCron, formProblem, promptSize, setCustomKind, setRepeat } from '../src/ui/schedule-form.ts'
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
    const f = blankForm('helperbot', NOW)
    expect(formCron(f, NOW)).toEqual({ cron: '0 9 * * *', words: 'Every day at 09:00' })
    expect(formCron({ ...f, repeat: 'weekdays', time: '07:30' }, NOW)).toEqual({ cron: '30 7 * * 1-5', words: 'Every weekday at 07:30' })
    expect(formCron({ ...f, repeat: 'weekly', starts: '2026-12-08', time: '08:00' }, NOW)).toEqual({ cron: '0 8 * * 2', words: 'Every Tuesday at 08:00' })
    expect(formCron({ ...f, repeat: 'monthly', starts: '2026-12-15', time: '09:30' }, NOW)).toEqual({ cron: '30 9 15 * *', words: 'Monthly on day 15 at 09:30' })
    expect(formCron({ ...f, repeat: 'custom', customKind: 'minutes', every: 10 }, NOW)).toEqual({ cron: '*/10 * * * *', words: 'Every 10 minutes' })
    expect(formCron({ ...f, repeat: 'custom', customKind: 'hourly', minute: 45 }, NOW)).toEqual({ cron: '45 * * * *', words: 'Every hour at :45' })
    expect(formCron({ ...f, repeat: 'custom', customKind: 'everyDays', everyDays: 3, time: '10:00' }, NOW)).toEqual({ cron: '0 10 */3 * *', words: 'Every 3 days at 10:00' })
    expect(formCron({ ...f, repeat: 'custom', customKind: 'weekly', days: [6, 1], time: '18:05' }, NOW)).toEqual({ cron: '5 18 * * 1,6', words: 'Every Monday and Saturday at 18:05' })
  })
  test('a time left empty, or no day chosen, is a problem and not a line', () => {
    const f = blankForm('helperbot', NOW)
    expect(formCron({ ...f, time: '' }, NOW)).toHaveProperty('problem')
    expect(formCron({ ...f, repeat: 'custom', customKind: 'weekly', days: [] }, NOW)).toEqual({ problem: 'Pick at least one day.' })
  })
  test('Custom cron: the typed line is what is saved, checked, and spaces are tidied', () => {
    const f = { ...blankForm('helperbot', NOW), repeat: 'custom' as const, customKind: 'cron' as const, cron: '  */20   9-17 * * 1-5 ' }
    expect(formCron(f, NOW)).toEqual({ cron: '*/20 9-17 * * 1-5', words: '*/20 9-17 * * 1-5' })
    expect(formCron({ ...f, cron: '61 * * * *' }, NOW)).toHaveProperty('problem')
  })
  test('switching to Custom cron keeps the line, and switching back restores the structured control when it fits', () => {
    const f = { ...blankForm('helperbot', NOW), repeat: 'weekdays' as const, time: '07:30' }
    const custom = setRepeat(f, 'custom', NOW)
    expect(custom).toMatchObject({ repeat: 'custom', cron: '30 7 * * 1-5' })
    const raw = setCustomKind({ ...custom, customKind: 'weekly' }, 'cron', NOW)
    expect(raw).toMatchObject({ repeat: 'custom', customKind: 'cron', cron: '30 7 * * 1-5' })
    expect(setCustomKind({ ...raw, cron: '5 18 * * 1,6' }, 'weekly', NOW)).toMatchObject({ repeat: 'custom', customKind: 'weekly', days: [1, 6], time: '18:05' })
    expect(setCustomKind({ ...raw, cron: '*/7 * * * *' }, 'weekly', NOW)).toMatchObject({ repeat: 'custom', customKind: 'weekly' })
  })
  test('an existing cron fills the form: a preset or Custom', () => {
    const base = blankForm('helperbot', NOW)
    expect(formFromCron(base, '0 8 * * 1,3')).toMatchObject({ repeat: 'custom', customKind: 'weekly', days: [1, 3], time: '08:00' })
    expect(formFromCron(base, '*/5 * * * *')).toMatchObject({ repeat: 'custom', customKind: 'minutes', every: 5 })
    expect(formFromCron(base, '0 9 * * 2', { starts: '2026-12-08' })).toMatchObject({ repeat: 'weekly', starts: '2026-12-08', time: '09:00' })
    expect(formFromCron(base, '0 9 15 * *', { starts: '2026-12-15' })).toMatchObject({ repeat: 'monthly', starts: '2026-12-15', time: '09:00' })
    expect(formFromCron(base, '0 9 1 * *')).toMatchObject({ repeat: 'custom', customKind: 'cron', cron: '0 9 1 * *' })
    expect(formFromCron(base, null)).toMatchObject({ repeat: 'custom', customKind: 'cron', cron: '' })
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
    const m = fields({ repeat: 'weekdays', time: '07:30', prompt: 'Hello' })
    for (const part of ['data-testid="sf-bot"', 'id="sf-title"', 'data-testid="sf-repeat"', 'data-testid="sf-starts"', 'id="sf-time"', 'data-testid="sf-ends-mode"', 'id="sf-prompt"']) expect(m).toContain(part)
    expect(m).toContain('Every weekday at 07:30')
    expect(m).toContain('Next: Tue, Dec 8, 07:30 · Wed, Dec 9, 07:30 · Thu, Dec 10, 07:30')
    expect(m).toContain('(Europe/Example)')
    expect(m).toContain('0.0 KB of 15.0 KB')
    expect(m).not.toContain('id="sf-cron"')
    // shadcn's parts, not hand-made ones
    for (const slot of ['data-slot="select-trigger"', 'data-slot="textarea"', 'data-slot="input"', 'data-slot="label"']) expect(m).toContain(slot)
  })
  test('the custom choice shows its own field: minutes, hourly, every N days, days of the week', () => {
    expect(fields({ repeat: 'custom', customKind: 'minutes' })).toContain('id="sf-every"')
    expect(fields({ repeat: 'custom', customKind: 'hourly' })).toContain('id="sf-minute"')
    expect(fields({ repeat: 'custom', customKind: 'everyDays' })).toContain('id="sf-every-days"')
    const w = fields({ repeat: 'custom', customKind: 'weekly', days: [1, 3] })
    expect(w).toContain('aria-label="Days"')
    expect(w.match(/aria-pressed="true"/g)).toHaveLength(2)
    expect(w.match(/aria-pressed="false"/g)).toHaveLength(5)
  })
  test('Custom cron reveals the cron field and hides the time-of-day field', () => {
    const m = fields({ repeat: 'custom', customKind: 'cron', cron: '*/5 * * * *' })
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
    expect(m).toContain('Every day at 7:00 AM (paused)')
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
