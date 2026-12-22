// Schedules as a calendar: Day, Week, Month, and List. Week is the address with no
// query. Each view has its own address (?view=&date=), so a day can be linked.
// Month is the date-picker calendar with a dot on days that have a run. Day and
// week are TimeGrid. List is the agenda, still read from now.

import { useState } from 'react'
import { api, type Calendar } from '../api.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { localDateKey } from '../../lib/core/dates.ts'
import { parseScheduleQuery, scheduleAddress, shiftDate, viewRange, viewTitle, type CalView } from '../schedule-address.ts'
import { useBots } from '../useBotList.ts'
import { Panel } from '../components/basics.tsx'
import { ScheduleFormModal, startForm, type FormTarget } from '../components/ScheduleForm.tsx'
import { Button } from '@/components/ui/button'
import { Calendar as MonthCalendar, CalendarDayButton } from '@/components/ui/calendar'
import { AgendaView } from './AgendaView.tsx'
import { TimeGrid } from './GridView.tsx'
import { hasOwnWork, readShowUpkeep, writeShowUpkeep } from '../calendar-layout.ts'
import { deviceKV } from '../chat-seen.ts'
import { ZoneNote } from '../components/ZoneNote.tsx'

const VIEWS: { id: CalView; label: string }[] = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'list', label: 'List' },
]

function MonthGrid({ cal, date, onDay }: { cal: Calendar; date: string; onDay: (key: string) => void }) {
  const [year, month] = date.split('-').map(Number)
  const monthDate = new Date(year!, (month ?? 1) - 1, 1)
  const dots = new Set<string>()
  for (const d of cal.days) if (d.events.length) dots.add(d.key)
  return (
    <MonthCalendar
      mode="single"
      month={monthDate}
      onMonthChange={() => {}}
      hideNavigation
      showOutsideDays
      className="w-full max-w-full p-0 [--cell-size:2.25rem]"
      classNames={{ root: 'w-full max-w-full', month_caption: 'hidden', nav: 'hidden', months: 'w-full max-w-full' }}
      onSelect={d => { if (d) onDay(localDateKey(d)) }}
      components={{
        DayButton: props => {
          const key = localDateKey(props.day.date)
          return (
            <CalendarDayButton {...props}>
              <span>{props.day.date.getDate()}</span>
              {dots.has(key) && <span className="size-1 rounded-full bg-primary" data-testid="cal-dot" />}
            </CalendarDayButton>
          )
        },
      }}
    />
  )
}

function CalendarBody({ bot, readOnly, view, date, onDay }: {
  bot?: string
  readOnly: boolean
  view: CalView
  date: string
  onDay: (key: string) => void
}) {
  const range = viewRange(view, date)
  const remote = readOnly && !!bot
  // Whether the day shows upkeep is remembered on this browser. The week always folds it; a tap on its line turns it on.
  const [showUpkeep, setShow] = useState(() => readShowUpkeep(deviceKV))
  const setShowUpkeep = (on: boolean) => { setShow(on); writeShowUpkeep(deviceKV, on) }
  const state = usePoll(
    () => api.calendar(remote ? bot : bot, { from: range.from, days: range.days }),
    remote ? 60_000 : 30_000,
    [remote ? bot : (bot ?? ''), range.from, String(range.days)],
  )
  return (
    <Panel state={state} what="Reading the calendar">
      {cal => view === 'month'
        ? <MonthGrid cal={cal} date={date} onDay={onDay} />
        : <>
            <ZoneNote zone={cal.zone} className="mb-2 text-xs text-faint" />
            <TimeGrid days={cal.days} recurring={cal.recurring} mode={view === 'day' ? 'day' : 'week'} onDay={onDay} zone={cal.zone}
              fold={!bot || hasOwnWork(cal.days, cal.recurring)} showUpkeep={showUpkeep} onShowUpkeep={setShowUpkeep}
              onUpkeep={key => { setShowUpkeep(true); onDay(key) }} />
          </>}
    </Panel>
  )
}

/**
 * `bot`: that agent's Schedules tab. `readOnly`: a bot on another computer.
 * The new-schedule button is on Day, Week, and Month. List draws its own.
 */
export function SchedulesPage({ bot, readOnly = false }: { bot?: string; readOnly?: boolean } = {}) {
  const path = usePathname()
  const search = path.includes('?') ? path.slice(path.indexOf('?') + 1) : ''
  const { view, date } = parseScheduleQuery(search)
  const base = bot ? botTabHref(bot, 'schedules') : '/schedules'
  const go = (nextView: CalView, nextDate: string) => navigate(scheduleAddress(base, nextView, nextDate))
  const bots = useBots()
  const names = bot ? [bot.includes('@') ? '' : bot].filter(Boolean) : (bots.data?.bots.map(b => b.bot) ?? [])
  const [form, setForm] = useState<FormTarget | null>(null)

  return (
    <div className="min-w-0 max-w-full overflow-x-hidden">
      {!bot && <h1 className="page">Schedules</h1>}
      <div className="mb-3 flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" data-testid="cal-today" onClick={() => go(view, localDateKey(new Date()))}>Today</Button>
        <Button type="button" size="icon" variant="outline" aria-label="Previous" data-testid="cal-prev" onClick={() => go(view, shiftDate(view, date, -1))}>‹</Button>
        <Button type="button" size="icon" variant="outline" aria-label="Next" data-testid="cal-next" onClick={() => go(view, shiftDate(view, date, 1))}>›</Button>
        <h2 className="min-w-0 truncate text-base font-semibold">{viewTitle(view, date)}</h2>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Calendar view" data-testid="cal-view">
          {VIEWS.map(v => (
            <Button key={v.id} type="button" size="sm" variant={v.id === view ? 'default' : 'outline'} aria-pressed={v.id === view} onClick={() => go(v.id, date)}>{v.label}</Button>
          ))}
        </div>
      </div>
      {view !== 'list' && !readOnly && (
        <div className="mb-3 flex justify-end">
          <Button size="sm" onClick={() => setForm({ mode: 'create', bots: names, initial: startForm(names, bot) })} disabled={!names.length} data-testid="new-schedule">New schedule</Button>
          <ScheduleFormModal target={form} onClose={() => setForm(null)} onSaved={done => { setForm(null); navigate(`/schedules/${encodeURIComponent(done.bot)}/${encodeURIComponent(done.name)}`) }} />
        </div>
      )}
      {view === 'list'
        ? <AgendaView bot={bot} readOnly={readOnly} />
        : <CalendarBody bot={readOnly ? bot : bot} readOnly={readOnly} view={view} date={date} onDay={key => go('day', key)} />}
    </div>
  )
}
