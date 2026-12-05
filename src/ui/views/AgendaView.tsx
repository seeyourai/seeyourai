// Schedule — did the routines run (the last 7 days, read from the transcripts), then the next
// seven days of firings, plus the always-on ones.
//
// Why an always-on section: a day with a routine firing 30 times must not render
// as "No routines scheduled" just because frequent routines are summarised
// separately from discrete
// ones. An empty-looking day must say what is actually running.

import { useState } from 'react'
import { api, clock, describeRunView, lastDayLine, relative, type CalDay, type Recurring, type ScheduleRuns } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Panel } from '../components/basics.tsx'
import { BotDot } from '../components/bot-badges.tsx'
import { calendarFor } from '../bot-calendar.ts'

function cadence(r: Recurring): string {
  const parts: string[] = []
  if (r.perDay > 1) parts.push(`${r.perDay}× ${r.sampleIsToday ? 'today' : 'a day'}`)
  if (r.intervalMin) {
    const m = r.intervalMin
    parts.push(m === 60 ? 'every hour' : m % 60 === 0 ? `every ${m / 60}h` : `every ${m} min`)
  } else if (r.perDay > 1) {
    parts.push('irregular spacing')
  }
  if (r.firstAt && r.lastAt && r.firstAt !== r.lastAt) parts.push(`${r.firstAt} – ${r.lastAt}`)
  return parts.join(' · ')
}

function RecurringCard({ r }: { r: Recurring }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card">
      <div className="row between">
        <div className="row" style={{ gap: 8 }}>
          <BotDot bot={r.bot} />
          <b>{r.schedule}</b>
        </div>
        {r.next && <span className="tiny faint mono-sm">{relative(r.next)}</span>}
      </div>
      <div className="small muted" style={{ marginTop: 6 }}>{cadence(r)}</div>
      <div className="tiny faint mono-sm" style={{ marginTop: 6 }}>{r.cron}</div>

      {r.times.length > 0 && (
        <>
          <div className="tiny linkish" style={{ marginTop: 8 }} onClick={() => setOpen(o => !o)}>
            {open ? 'hide' : 'show'} {r.times.length} trigger time{r.times.length === 1 ? '' : 's'}
            {/* The server caps this list; say so rather than implying it is exhaustive. */}
            {r.perDay > r.times.length && ` (first ${r.times.length} of ${r.perDay})`}
          </div>
          {open && (
            <div className="chips" style={{ marginTop: 8 }}>
              {r.times.map((t, i) => <span key={i} className="tag">{t}</span>)}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Day({ day, alwaysOn }: { day: CalDay; alwaysOn: Recurring[] }) {
  // A frequent routine can still be day-restricted, so only count the ones
  // whose active-days list actually includes this day.
  const firingHere = alwaysOn.filter(r => r.daysActive.includes(day.key))
  return (
    <div style={{ marginTop: 18 }}>
      <div className="row" style={{ gap: 10, alignItems: 'baseline' }}>
        <b>{day.label}</b>
        <span className="small faint">{day.weekday} {day.month} {day.day}</span>
      </div>

      {day.events.length === 0 ? (
        <div className="empty">
          No discrete routines scheduled
          {firingHere.length > 0 && (
            <> · <span className="muted">{firingHere.length} always-on routine{firingHere.length === 1 ? '' : 's'} firing through the day</span></>
          )}
        </div>
      ) : (
        <div className="card list" style={{ marginTop: 8 }}>
          {day.events.map((e, i) => (
            <div className="item" key={`${e.iso}-${e.schedule}-${i}`}>
              <span className="when">{clock(e.iso)}</span>
              <BotDot bot={e.bot} />
              <span>{e.schedule}</span>
              <span className="small faint" style={{ marginLeft: 'auto' }}>{e.bot}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function RunHistory({ data }: { data: ScheduleRuns }) {
  const rows = data.bots.flatMap(b => b.schedules.map(s => ({ bot: b.bot, s })))
  if (!rows.length) return null
  const t = data.lastDay
  const problems = [t.missed && `${t.missed} missed`, t.noReply && `${t.noReply} no reply`, t.error && `${t.error} error${t.error === 1 ? '' : 's'}`].filter(Boolean)
  return (
    <>
      <div className="h2">Did they run? · last {data.days} days</div>
      <div className="card">
        <div className="row between" style={{ flexWrap: 'wrap' }}>
          <b className="runs-summary">{lastDayLine(t)}</b>
          {problems.length > 0 && <span className="small" style={{ color: 'var(--warn)' }}>{problems.join(' · ')}</span>}
        </div>
        <div className="list" style={{ marginTop: 6 }}>
          {rows.map(({ bot, s }) => {
            const d = s.last && describeRunView(s.last)
            return (
              <div className="item run-row" key={`${bot}-${s.name}`}>
                <BotDot bot={bot} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row between" style={{ gap: 8 }}>
                    <b className="run-name">{s.name}</b>
                    <span className="small faint">{bot}</span>
                  </div>
                  <div className={`small run-last ${d ? (d.tone ? `run-${d.tone}` : '') : 'faint'}`}>
                    {d ? <><span className="run-mark">{d.mark}</span> {d.text}</> : `no runs in the last ${data.days} days`}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
        <div className="tiny faint" style={{ marginTop: 8 }}>
          Missed: it was due but never reached the bot, so the bot or its computer was probably off.
          No reply: it reached the bot, which never answered.
        </div>
      </div>
    </>
  )
}

/** One bot's runs, its last-24-hours line counted over its own schedules only. */
function runsFor(data: ScheduleRuns, bot: string): ScheduleRuns {
  const bots = data.bots.filter(b => b.bot === bot)
  const lastDay = { ran: 0, running: 0, noReply: 0, error: 0, missed: 0 }
  for (const s of bots.flatMap(b => b.schedules)) {
    for (const k of Object.keys(lastDay) as (keyof typeof lastDay)[]) lastDay[k] += s.lastDay[k]
  }
  return { ...data, bots, lastDay }
}

/** `bot`: only that bot's routines (its page's Schedules tab). */
export function AgendaView({ bot }: { bot?: string } = {}) {
  const state = usePoll(() => api.calendar().then(c => (bot ? calendarFor(c, bot) : c)), 30_000, [bot])
  const runs = usePoll(() => api.scheduleRuns().then(r => (bot ? runsFor(r, bot) : r)), 60_000, [bot])
  return (
    <Panel state={state} what="Reading schedules">
      {cal => (
        <>
          {runs.data && <RunHistory data={runs.data} />}
          {!!cal.unfinished?.length && (
            <>
              <div className="h2">Not done</div>
              <div className="card list">
                {cal.unfinished.map(r => (
                  <div className="item" key={`${r.bot}-${r.schedule}`}>
                    <span className="when">{clock(r.at)}</span>
                    <BotDot bot={r.bot} />
                    <span>
                      {r.schedule} <span className="small muted">{r.text}</span>
                    </span>
                    <span className="small faint" style={{ marginLeft: 'auto' }}>{r.bot}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          {cal.recurring.length > 0 && (
            <>
              <div className="h2">Always on</div>
              <div className="grid cols2">
                {cal.recurring.map((r, i) => <RecurringCard key={`${r.bot}-${r.schedule}-${i}`} r={r} />)}
              </div>
            </>
          )}
          <div className="h2">Next 7 days</div>
          {cal.days.map(d => <Day key={d.key} day={d} alwaysOn={cal.recurring} />)}
        </>
      )}
    </Panel>
  )
}
