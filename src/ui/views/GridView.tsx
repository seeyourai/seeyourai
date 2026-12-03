// Grid: the week as seven day columns and hour rows, each scheduled firing placed at its
// time and colored by bot. Drawn by hand, with no calendar library: /api/calendar already
// carries ISO times, and the bundle stays free of it.

import { useMemo } from 'react'
import { api, clock, type CalDay, type CalEvent } from '../api.ts'
import { botColor } from '../bot-identity.ts'
import { usePoll } from '../hooks.ts'
import { Panel } from '../components/basics.tsx'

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
    <div style={{ flex: 1, minWidth: 116 }}>
      <div className="row between" style={{ marginBottom: 6, padding: '0 2px' }}>
        <span className="small" style={{ fontWeight: isToday ? 700 : 400, color: isToday ? 'var(--text)' : 'var(--text-dim)' }}>
          {day.weekday} {day.day}
        </span>
        {recurringCount > 0 && <span className="tag" title="always-on routines firing this day">{recurringCount}∞</span>}
      </div>
      <div
        style={{
          position: 'relative',
          height,
          background: isToday ? 'rgba(249,115,22,.035)' : 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-sm)',
        }}
      >
        {/* hour gridlines */}
        {Array.from({ length: endHour - startHour }, (_, i) => (
          <div key={i} style={{ position: 'absolute', top: i * HOUR_PX, left: 0, right: 0, height: 1, background: 'var(--border-soft)' }} />
        ))}
        {/* event blocks */}
        {placed.map((p, i) => {
          const w = 100 / p.lanes
          return (
            <div
              key={`${p.ev.iso}-${p.ev.schedule}-${i}`}
              title={`${clock(p.ev.iso)} · ${p.ev.schedule} · ${p.ev.bot}`}
              style={{
                position: 'absolute',
                top: Math.max(0, p.top),
                left: `calc(${p.lane * w}% + 2px)`,
                width: `calc(${w}% - 4px)`,
                height: BLOCK_PX,
                background: 'var(--raised)',
                borderLeft: `3px solid ${botColor(p.ev.bot)}`,
                borderRadius: 4,
                padding: '2px 5px',
                overflow: 'hidden',
                fontSize: 10.5,
                lineHeight: 1.15,
                cursor: 'default',
              }}
            >
              <div className="mono-sm faint" style={{ fontSize: 9 }}>{clock(p.ev.iso)}</div>
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.ev.schedule}</div>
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
          <>
            <div className="h2">This week</div>
            <div style={{ overflowX: 'auto' }}>
              <div className="row" style={{ gap: 6, alignItems: 'flex-start', minWidth: 760 }}>
                {/* hour gutter */}
                <div style={{ flex: 'none', width: 40, paddingTop: 26 }}>
                  {Array.from({ length: endHour - startHour }, (_, i) => (
                    <div key={i} style={{ height: HOUR_PX, fontSize: 9, color: 'var(--text-faint)', fontFamily: 'var(--mono)', textAlign: 'right', paddingRight: 4, transform: 'translateY(-5px)' }}>
                      {((startHour + i) % 12 === 0 ? 12 : (startHour + i) % 12) + (startHour + i < 12 ? 'a' : 'p')}
                    </div>
                  ))}
                </div>
                {cal.days.map(d => (
                  <DayColumn key={d.key} day={d} startHour={startHour} endHour={endHour} recurringCount={recurringByDay(d.key)} />
                ))}
              </div>
            </div>
            <div className="tiny faint" style={{ marginTop: 10 }}>
              Discrete firings are placed at their time. The <b>N∞</b> chip counts always-on routines
              firing throughout that day — see Schedule for their cadence.
            </div>
          </>
        )
      }}
    </Panel>
  )
}
