// Grid: the week as seven day columns and hour rows, each scheduled firing placed at its
// time and colored by bot. Drawn by hand, with no calendar library: /api/calendar already
// carries ISO times, and the bundle stays free of it.

import { useMemo, type CSSProperties } from 'react'
import { api, clock, type CalDay, type CalEvent } from '../api.ts'
import { botColor } from '../bot-identity.ts'
import { usePoll } from '../hooks.ts'
import { Panel } from '../components/basics.tsx'
import { Badge } from '@/components/ui/badge'
import { Section } from '../components/Section.tsx'
import { cn } from '@/lib/utils'

const HOUR_PX = 44
const BLOCK_PX = 26

interface Placed {
  ev: CalEvent
  top: number
  lane: number
  lanes: number
}

// Lane-pack a day's fires so ones close in time sit side by side instead of
// overlapping. Fires are instants, so two collide when their fixed-height blocks
// would overlap vertically; greedy first-fit keeps it stable and simple.
function placeDay(events: CalEvent[], startHour: number): Placed[] {
  const withTop = events
    .map(ev => {
      const d = new Date(ev.iso)
      return { ev, top: (d.getHours() + d.getMinutes() / 60 - startHour) * HOUR_PX }
    })
    .sort((a, b) => a.top - b.top)

  const laneEnds: number[] = [] // bottom-most y used by each lane so far
  const placed = withTop.map(({ ev, top }) => {
    let lane = laneEnds.findIndex(end => end <= top)
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(0) }
    laneEnds[lane] = top + BLOCK_PX
    return { ev, top, lane }
  })
  const lanes = Math.max(1, laneEnds.length)
  return placed.map(p => ({ ...p, lanes }))
}

function DayColumn({ day, startHour, endHour, recurringCount }: {
  day: CalDay
  startHour: number
  endHour: number
  recurringCount: number
}) {
  const placed = useMemo(() => placeDay(day.events, startHour), [day.events, startHour])
  const height = (endHour - startHour) * HOUR_PX
  const isToday = day.label === 'Today'

  return (
    <div className="flex-1 min-w-[116px]">
      <div className="mb-1.5 flex items-center justify-between px-0.5">
        <span className={cn('text-xs', isToday ? 'font-bold text-fg' : 'font-normal text-dim')}>
          {day.weekday} {day.day}
        </span>
        {recurringCount > 0 && <Badge variant="outline" title="always-on routines firing this day">{recurringCount}∞</Badge>}
      </div>
      <div
        className={`relative h-(--h) border border-line rounded-ctl ${isToday ? 'bg-[color-mix(in_srgb,var(--brand)_5%,transparent)]' : 'bg-surface'}`}
        style={{ '--h': `${height}px` } as CSSProperties}
      >
        {/* hour gridlines */}
        {Array.from({ length: endHour - startHour }, (_, i) => (
          <div key={i} className="absolute top-(--t) left-0 right-0 h-px bg-line-soft" style={{ '--t': `${i * HOUR_PX}px` } as CSSProperties} />
        ))}
        {/* event blocks */}
        {placed.map((p, i) => {
          const w = 100 / p.lanes
          return (
            <div
              key={`${p.ev.iso}-${p.ev.schedule}-${i}`}
              title={`${clock(p.ev.iso)} · ${p.ev.schedule} · ${p.ev.bot}`}
              className="absolute top-(--t) left-(--l) w-(--w) h-[26px] bg-raised border-l-3 border-l-(color:--c) rounded-[4px] py-0.5 px-[5px] overflow-hidden text-[10.5px] leading-[1.15] cursor-default"
              style={{ '--t': `${Math.max(0, p.top)}px`, '--l': `calc(${p.lane * w}% + 2px)`, '--w': `calc(${w}% - 4px)`, '--c': botColor(p.ev.bot) } as CSSProperties}
            >
              <div className="font-mono text-[9px] text-faint">{clock(p.ev.iso)}</div>
              <div className="overflow-hidden text-ellipsis whitespace-nowrap">{p.ev.schedule}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function GridView() {
  const state = usePoll(() => api.calendar(), 30_000)
  return (
    <Panel state={state} what="Reading the week">
      {cal => {
        const hours = cal.days.flatMap(d => d.events.map(e => new Date(e.iso).getHours()))
        // Window fits the events, clamped so a normal day still looks normal.
        const startHour = hours.length ? Math.min(6, Math.min(...hours)) : 6
        const endHour = hours.length ? Math.max(22, Math.max(...hours) + 1) : 22
        const recurringByDay = (key: string) => cal.recurring.filter(r => r.daysActive.includes(key)).length

        return (
          <Section title="This week">
            <div className="overflow-x-auto">
              <div className="flex min-w-[760px] items-start gap-1.5">
                {/* hour gutter */}
                <div className="flex-none w-10 pt-6.5">
                  {Array.from({ length: endHour - startHour }, (_, i) => (
                    <div key={i} className="h-[44px] text-[9px] text-faint font-mono text-right pr-1 -translate-y-[5px]">
                      {((startHour + i) % 12 === 0 ? 12 : (startHour + i) % 12) + (startHour + i < 12 ? 'a' : 'p')}
                    </div>
                  ))}
                </div>
                {cal.days.map(d => (
                  <DayColumn key={d.key} day={d} startHour={startHour} endHour={endHour} recurringCount={recurringByDay(d.key)} />
                ))}
              </div>
            </div>
            <div className="mt-0.5 text-[11px] text-faint">
              Discrete firings are placed at their time. The <b>N∞</b> chip counts always-on routines
              firing throughout that day — see Schedule for their cadence.
            </div>
          </Section>
        )
      }}
    </Panel>
  )
}
