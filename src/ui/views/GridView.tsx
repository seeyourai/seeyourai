// The day and the week: hour rows, and each run as a block. A window (until:) spans
// its hours; a point is a short block. The toolbar (Today, arrows, Day|Week|Month|List)
// lives in SchedulesPage. This grid has no sideways page scroll: a phone week uses
// seven equal columns.

import { useMemo, type CSSProperties } from 'react'
import type { CalDay, CalEvent, Recurring } from '../api.ts'
import { botColor } from '../bot-identity.ts'
import { parseLocalDate } from '../../lib/core/dates.ts'
import { wallDate } from '../schedule-zone.ts'
import { scheduleLabel } from '../../schedules/names.ts'
import { cn } from '@/lib/utils'

const HOUR_PX = 44
const POINT_PX = 26
const MIN_RANGE_PX = 20

interface Placed {
  ev: CalEvent
  top: number
  height: number
  lane: number
  lanes: number
}

function dayBounds(key: string): { start: Date; end: Date } | null {
  const p = parseLocalDate(key)
  if (!p) return null
  return { start: p.date, end: new Date(p.year, p.month - 1, p.day + 1) }
}

/** Where a run sits in this day's hour grid, clipped to the day and the visible hours. */
function blockOf(ev: CalEvent, dayKey: string, startHour: number, endHour: number, zone?: string): { top: number; height: number } | null {
  const bounds = dayBounds(dayKey)
  if (!bounds) return null
  const start = wallDate(ev.iso, zone)
  const end = ev.endIso ? wallDate(ev.endIso, zone) : new Date(start.getTime() + 60_000)
  const visStart = new Date(bounds.start.getFullYear(), bounds.start.getMonth(), bounds.start.getDate(), startHour, 0, 0, 0)
  const visEnd = new Date(bounds.start.getFullYear(), bounds.start.getMonth(), bounds.start.getDate(), Math.min(endHour, 24), 0, 0, 0)
  const aMs = Math.max(start.getTime(), bounds.start.getTime(), visStart.getTime())
  const bMs = Math.min(end.getTime(), bounds.end.getTime(), visEnd.getTime())
  if (bMs <= aMs) return null
  const a = new Date(aMs)
  const b = new Date(bMs)
  const pos = (d: Date, atEnd: boolean) => (atEnd ? Math.min(endHour, 24) : d.getHours() + d.getMinutes() / 60) - startHour
  const top = pos(a, false) * HOUR_PX
  const bottom = pos(b, b.getTime() >= bounds.end.getTime()) * HOUR_PX
  const height = Math.max(ev.endIso ? MIN_RANGE_PX : POINT_PX, bottom - top)
  return { top: Math.max(0, top), height }
}

function placeDay(events: CalEvent[], dayKey: string, startHour: number, endHour: number, zone?: string): Placed[] {
  const withBox = events
    .map(ev => ({ ev, box: blockOf(ev, dayKey, startHour, endHour, zone) }))
    .filter((x): x is { ev: CalEvent; box: { top: number; height: number } } => !!x.box)
    .sort((a, b) => a.box.top - b.box.top || b.box.height - a.box.height)
  const laneEnds: number[] = []
  const placed = withBox.map(({ ev, box }) => {
    let lane = laneEnds.findIndex(end => end <= box.top + 0.5)
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(0) }
    laneEnds[lane] = box.top + box.height
    return { ev, top: box.top, height: box.height, lane }
  })
  const lanes = Math.max(1, laneEnds.length)
  return placed.map(p => ({ ...p, lanes }))
}

function hourLabel(h: number): string {
  const n = h % 12 === 0 ? 12 : h % 12
  return `${n}${h < 12 ? 'a' : 'p'}`
}

function DayColumn({ day, startHour, endHour, recurringCount, onDay, compact, zone }: {
  day: CalDay
  startHour: number
  endHour: number
  recurringCount: number
  onDay: (key: string) => void
  compact: boolean
  zone?: string
}) {
  const placed = useMemo(() => placeDay(day.events, day.key, startHour, endHour, zone), [day.events, day.key, startHour, endHour, zone])
  const height = (endHour - startHour) * HOUR_PX
  const isToday = day.label === 'Today'

  return (
    <div className="min-w-0">
      <button type="button" data-slot="cal-day-heading" className="mb-1 flex w-full min-w-0 items-center justify-between gap-0.5 px-0.5 text-left" onClick={() => onDay(day.key)}>
        <span className={cn('truncate text-xs', isToday ? 'font-bold text-fg' : 'font-normal text-dim')}>
          {compact ? `${day.weekday.slice(0, 1)} ${day.day}` : `${day.weekday} ${day.day}`}
        </span>
        {recurringCount > 0 && <span className="text-xs text-faint" title="always-on routines firing this day">∞</span>}
      </button>
      <div
        className={`relative h-(--h) overflow-hidden rounded-ctl border border-line ${isToday ? 'bg-[color-mix(in_srgb,var(--brand)_5%,transparent)]' : 'bg-surface'}`}
        style={{ '--h': `${height}px` } as CSSProperties}
      >
        {Array.from({ length: endHour - startHour }, (_, i) => (
          <div key={i} className="absolute top-(--t) right-0 left-0 h-px bg-line-soft" style={{ '--t': `${i * HOUR_PX}px` } as CSSProperties} />
        ))}
        {placed.map((p, i) => {
          const w = 100 / p.lanes
          return (
            <div
              key={`${p.ev.iso}-${p.ev.schedule}-${i}`}
              title={`${scheduleLabel(p.ev.schedule)} · ${p.ev.bot}`}
              className="absolute top-(--t) left-(--l) h-(--h) w-(--w) overflow-hidden rounded-[4px] border-l-3 border-l-(color:--c) bg-raised px-0.5 py-0.5 text-xs leading-[1.15]"
              style={{ '--t': `${p.top}px`, '--h': `${p.height}px`, '--l': `calc(${p.lane * w}% + 1px)`, '--w': `calc(${w}% - 2px)`, '--c': botColor(p.ev.bot) } as CSSProperties}
            >
              <div className="truncate">{scheduleLabel(p.ev.schedule)}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Hour rows for one day or a Sunday week, on the clock of `zone` (the computer's). `onDay` opens that day. */
export function TimeGrid({ days, recurring, mode, onDay, zone }: {
  days: CalDay[]
  recurring: Recurring[]
  mode: 'day' | 'week'
  onDay: (key: string) => void
  zone?: string
}) {
  const span = days.flatMap(d => d.events.map(e => {
    const start = wallDate(e.iso, zone)
    const end = e.endIso ? wallDate(e.endIso, zone) : null
    const startH = e.continued ? 0 : start.getHours()
    const endH = !end ? startH + 1 : end.toDateString() !== start.toDateString() || e.continued ? 24 : end.getHours() + (end.getMinutes() > 0 ? 1 : 0)
    return [startH, Math.max(startH + 1, endH)] as const
  }))
  const startHour = span.length ? Math.min(6, ...span.map(s => s[0])) : 6
  const endHour = span.length ? Math.min(24, Math.max(22, ...span.map(s => s[1]))) : 22
  const cols = mode === 'day' ? 'grid-cols-[2.5rem_minmax(0,1fr)]' : 'grid-cols-[2rem_repeat(7,minmax(0,1fr))]'
  const recurringByDay = (key: string) => recurring.filter(r => r.daysActive.includes(key)).length

  return (
    <div className={`grid min-w-0 max-w-full gap-1 overflow-x-hidden ${cols}`} data-testid={mode === 'day' ? 'cal-day' : 'cal-week'}>
      <div className="pt-6">
        {Array.from({ length: endHour - startHour }, (_, i) => (
          <div key={i} className="h-[44px] -translate-y-[5px] pr-0.5 text-right font-mono text-xs text-faint">
            {hourLabel(startHour + i)}
          </div>
        ))}
      </div>
      {days.map(d => (
        <DayColumn key={d.key} day={d} startHour={startHour} endHour={endHour} recurringCount={recurringByDay(d.key)} onDay={onDay} compact={mode === 'week'} zone={zone} />
      ))}
    </div>
  )
}
