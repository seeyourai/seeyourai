// Schedule — did the routines run (the last 7 days, read from the transcripts), then the next
// seven days of firings, plus the always-on ones. Every schedule named anywhere on the page is a
// link to its own page (ScheduleDetailView), except a bot on another computer's (ScheduleLink). Above
// them: a bot filter (not on a bot's own tab), the problems-first order and a filter by name.
//
// Why an always-on section: a day with a routine firing 30 times must not render
// as "No routines scheduled" just because frequent routines are summarised
// separately from discrete
// ones. An empty-looking day must say what is actually running.

import { useMemo, useState, type ReactNode } from 'react'
import { safeKV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import { api, clock, describeRunView, lastDayLine, relative, type CalDay, type Calendar, type Recurring, type ScheduleRuns } from '../api.ts'
import { navigate, usePoll } from '../hooks.ts'
import { Panel } from '../components/basics.tsx'
import { BotPicture } from '../components/BotPicture.tsx'
import { Link } from '../components/bot-parts.tsx'
import { calendarWhere } from '../bot-calendar.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScheduleFormModal, startForm, type FormTarget } from '../components/ScheduleForm.tsx'
import { scheduleHref } from '../links.ts'
import { isRemoteBot } from '../chat-timeline.ts'
import { botChips, botStillThere, isProblem, listRows, nameMatches, readPrefs, runsOfBot, visibleRows, writePrefs, type ListFilter, type ListPrefs, type ListRow } from '../schedule-list.ts'

/** This browser's storage; none in a test or a private window (then nothing is remembered). */
const kv = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))

/** A row's bot, by name: a bot on another computer without its computer (its own tab says which). */
const botLabel = (bot: string) => bot.replace(/@.*$/, '')

/** The mark that says a row opens a page: none for a bot on another computer (ScheduleLink). */
const Chevron = ({ bot }: { bot: string }) => (isRemoteBot(bot) ? null : <span className="go" aria-hidden>›</span>)

/**
 * A row that opens the schedule's own page. A schedule of a bot on another computer has no page
 * here (its page reads and changes it on that computer), so its row is plain, not a link.
 */
function ScheduleLink({ bot, schedule, className, children }: { bot: string; schedule: string; className: string; children: ReactNode }) {
  if (isRemoteBot(bot)) return <div className={className.replace(/\brow-link\b/, '').trim()}>{children}</div>
  return <Link to={scheduleHref(bot, schedule)} className={className}>{children}</Link>
}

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

export function RecurringCard({ r }: { r: Recurring }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card">
      <ScheduleLink bot={r.bot} schedule={r.schedule} className="row between row-link">
        <span className="row gap-2 min-w-0">
          <BotPicture bot={r.bot} size="xs" />
          <b className="run-name">{r.schedule}</b>
        </span>
        <span className="row gap-1.5">
          {r.next && <span className="tiny faint mono-sm">{relative(r.next)}</span>}
          <Chevron bot={r.bot} />
        </span>
      </ScheduleLink>
      <div className="small muted mt-1.5">{cadence(r)}</div>
      <div className="tiny faint mono-sm mt-1.5">{r.cron}</div>

      {r.times.length > 0 && (
        <>
          <div className="tiny linkish mt-2" onClick={() => setOpen(o => !o)}>
            {open ? 'hide' : 'show'} {r.times.length} trigger time{r.times.length === 1 ? '' : 's'}
            {/* The server caps this list; say so rather than implying it is exhaustive. */}
            {r.perDay > r.times.length && ` (first ${r.times.length} of ${r.perDay})`}
          </div>
          {open && (
            <div className="chips mt-2">
              {r.times.map((t, i) => <span key={i} className="tag">{t}</span>)}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export function Day({ day, alwaysOn }: { day: CalDay; alwaysOn: Recurring[] }) {
  // A frequent routine can still be day-restricted, so only count the ones
  // whose active-days list actually includes this day.
  const firingHere = alwaysOn.filter(r => r.daysActive.includes(day.key))
  return (
    <div className="mt-[18px]">
      <div className="row gap-2.5 items-baseline">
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
        <div className="card list mt-2">
          {day.events.map((e, i) => (
            <ScheduleLink bot={e.bot} schedule={e.schedule} className="item row-link" key={`${e.iso}-${e.schedule}-${i}`}>
              <span className="when">{clock(e.iso)}</span>
              <BotPicture bot={e.bot} size="xs" />
              <span>{e.schedule}</span>
              <span className="small faint ml-auto">{botLabel(e.bot)}</span>
              <Chevron bot={e.bot} />
            </ScheduleLink>
          ))}
        </div>
      )}
    </div>
  )
}

/** Runs that did not finish, newest first. */
export function NotDone({ items }: { items: NonNullable<Calendar['unfinished']> }) {
  return (
    <>
      <div className="h2">Not done</div>
      <div className="card list">
        {items.map(r => (
          <ScheduleLink bot={r.bot} schedule={r.schedule} className="item row-link" key={`${r.bot}-${r.schedule}`}>
            <span className="when">{clock(r.at)}</span>
            <BotPicture bot={r.bot} size="xs" />
            <span>
              {r.schedule} <span className="small muted">{r.text}</span>
            </span>
            <span className="small faint ml-auto">{botLabel(r.bot)}</span>
            <Chevron bot={r.bot} />
          </ScheduleLink>
        ))}
      </div>
    </>
  )
}

/** Above the list: which bot (all-bots page only), problems first, and words in the name. */
export function Filters({ rows, bot, prefs, query, onPrefs, onQuery }: {
  rows: ListRow[]
  /** On a bot's own tab: no bot filter. */
  bot?: string
  prefs: ListPrefs
  query: string
  onPrefs: (p: ListPrefs) => void
  onQuery: (q: string) => void
}) {
  const chips = botChips(rows)
  const chosen = botStillThere(prefs.bot, rows)
  const problems = rows.filter(r => isProblem(r.last) && (bot ?? chosen ?? r.bot) === r.bot).length
  return (
    <div className="sched-filters" data-testid="schedule-filters">
      {!bot && chips.length > 1 && (
        <div className="chips" role="group" aria-label="Show one bot">
          <button type="button" className={`chip ${chosen === null ? 'on' : ''}`} aria-pressed={chosen === null} onClick={() => onPrefs({ ...prefs, bot: null })}>
            All bots <span className="faint">{rows.length}</span>
          </button>
          {chips.map(c => (
            <button type="button" key={c.bot} className={`chip ${chosen === c.bot ? 'on' : ''}`} aria-pressed={chosen === c.bot} onClick={() => onPrefs({ ...prefs, bot: c.bot })}>
              <BotPicture bot={c.bot} size="xs" /> {c.bot} <span className="faint">{c.count}</span>
              {c.problems > 0 && <span className="min-w-4 px-[5px] rounded-full bg-[rgba(239,68,68,.18)] text-err text-[10.5px] font-bold text-center leading-4" title={`${c.problems} to look at`}>{c.problems}</span>}
            </button>
          ))}
        </div>
      )}
      <div className="chips">
        <button type="button" className={`chip ${prefs.problemsFirst ? 'on act-problems-on' : ''}`} role="switch" aria-checked={prefs.problemsFirst}
          data-testid="problems-first" onClick={() => onPrefs({ ...prefs, problemsFirst: !prefs.problemsFirst })}>
          <span className={`dot ${problems ? 'bg-err' : 'bg-line'}`} />
          Problems first <span className="faint">{problems}</span>
        </button>
        <input className="field sched-search" type="search" value={query} placeholder="Filter by name" aria-label="Filter schedules by name"
          onChange={e => onQuery(e.target.value)} />
      </div>
    </div>
  )
}

export function RunHistory({ data, rows }: { data: ScheduleRuns; rows: ListRow[] }) {
  const t = data.lastDay
  const problems = [t.missed && `${t.missed} missed`, t.noReply && `${t.noReply} no reply`, t.error && `${t.error} error${t.error === 1 ? '' : 's'}`].filter(Boolean)
  return (
    <>
      <div className="h2">Did they run? · last {data.days} days</div>
      <div className="card">
        <div className="row between flex-wrap">
          <b className="runs-summary">{lastDayLine(t)}</b>
          {problems.length > 0 && <span className="small text-warn">{problems.join(' · ')}</span>}
        </div>
        {rows.length === 0 && <div className="faint small mt-2">No schedule matches.</div>}
        <div className="list mt-1.5">
          {rows.map(({ bot, name, last, paused }) => {
            const d = last && describeRunView(last)
            return (
              <ScheduleLink bot={bot} schedule={name} className="item run-row row-link" key={`${bot}-${name}`}>
                <BotPicture bot={bot} size="xs" />
                <div className="min-w-0 flex-1">
                  <div className="row between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <b className="run-name">{name}</b>
                      {paused && <Badge variant="dashed" data-testid="paused-badge">paused</Badge>}
                    </span>
                    <span className="small faint">{botLabel(bot)}</span>
                  </div>
                  <div className={`small run-last ${paused ? 'faint' : d ? (d.tone ? `run-${d.tone}` : '') : 'faint'}`}>
                    {paused ? 'paused: it does not run by itself' : null}
                    {paused ? null : d ? <><span className="run-mark">{d.mark}</span> {d.text}</> : `no runs in the last ${data.days} days`}
                  </div>
                </div>
                <Chevron bot={bot} />
              </ScheduleLink>
            )
          })}
        </div>
        <div className="tiny faint mt-2">
          Missed: it was due but never reached the bot, so the bot or its computer was probably off.
          No reply: it reached the bot, which never answered.
        </div>
      </div>
    </>
  )
}

/**
 * `bot`: only that bot's routines (its page's Schedules tab). `readOnly`: a bot on another
 * computer, read from there: no New schedule, rows that do not open a page, and a line saying
 * where to change them.
 */
export function AgendaView({ bot, readOnly = false }: { bot?: string; readOnly?: boolean } = {}) {
  // The bot filter and the order are remembered on this device; the words are not.
  const [prefs, setPrefsState] = useState<ListPrefs>(() => readPrefs(kv))
  const [query, setQuery] = useState('')
  const setPrefs = (p: ListPrefs) => { setPrefsState(p); writePrefs(kv, p) }
  // A bot on another computer is asked for its own only (this computer's list does not have it).
  const remote = readOnly && !!bot
  const cal = usePoll(() => api.calendar(remote ? bot : undefined), remote ? 60_000 : 30_000, [remote ? bot : ''])
  const runs = usePoll(() => api.scheduleRuns(7, remote ? bot : undefined), 60_000, [remote ? bot : ''])

  const all = useMemo(() => (runs.data ? listRows(runs.data) : []), [runs.data])
  // A bot's own tab is that bot, whatever was chosen on the all-bots page.
  const only = bot ?? botStillThere(prefs.bot, all)
  const filter: ListFilter = { bot: only, query, problemsFirst: prefs.problemsFirst }
  const shown = visibleRows(all, filter)
  const scoped = runs.data && (only ? runsOfBot(runs.data, only) : runs.data)
  const mine = bot ? all.filter(r => r.bot === bot) : all
  const keep = (x: { bot: string; schedule?: string }) => (!only || x.bot === only) && nameMatches(x.schedule ?? '', query)

  // The schedule form: on a bot's own tab for that bot, on the all-bots page for any of them.
  const [form, setForm] = useState<FormTarget | null>(null)
  const botNames = runs.data ? runs.data.bots.map(b => b.bot) : []
  const openNew = () => setForm({ mode: 'create', bots: botNames, initial: startForm(botNames, bot ?? only ?? undefined) })

  return (
    <>
      {!remote && (
        <>
          <div className="mb-3 flex items-center justify-end">
            <Button size="sm" onClick={openNew} disabled={!botNames.length} data-testid="new-schedule">New schedule</Button>
          </div>
          <ScheduleFormModal target={form} onClose={() => setForm(null)} onSaved={done => { setForm(null); navigate(scheduleHref(done.bot, done.name)) }} />
        </>
      )}
      {mine.length > 0 && <Filters rows={mine} bot={bot} prefs={prefs} query={query} onPrefs={setPrefs} onQuery={setQuery} />}
      <Panel state={cal} what="Reading schedules" remote={remote}>
        {c0 => {
          const c = calendarWhere(c0, keep)
          return (
            <>
              {scoped && mine.length > 0 && <RunHistory data={scoped} rows={shown} />}
              {!!c.unfinished?.length && <NotDone items={c.unfinished} />}
              {c.recurring.length > 0 && (
                <>
                  <div className="h2">Always on</div>
                  <div className="grid cols2">
                    {c.recurring.map((r, i) => <RecurringCard key={`${r.bot}-${r.schedule}-${i}`} r={r} />)}
                  </div>
                </>
              )}
              <div className="h2">Next 7 days</div>
              {c.days.map(d => <Day key={d.key} day={d} alwaysOn={c.recurring} />)}
            </>
          )
        }}
      </Panel>
    </>
  )
}
