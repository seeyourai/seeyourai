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
import { api, describeRunView, lastDayLine, relative, type CalDay, type Calendar, type Recurring, type ScheduleRuns } from '../api.ts'
import { navigate, usePoll } from '../hooks.ts'
import { Panel } from '../components/basics.tsx'
import { BotPicture } from '../components/BotPicture.tsx'
import { Link } from '../components/bot-parts.tsx'
import { calendarWhere } from '../bot-calendar.ts'
import { clockIn, clockRangeIn, repeatLine, viewerHour12 } from '../schedule-zone.ts'
import { ZoneNote } from '../components/ZoneNote.tsx'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Item, ItemGroup } from '@/components/ui/item'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Section, SectionStack } from '../components/Section.tsx'
import { ScheduleFormModal, startForm, type FormTarget } from '../components/ScheduleForm.tsx'
import { scheduleHref } from '../../lib/core/links.ts'
import { isRemoteBot } from '../chat-timeline.ts'
import { scheduleLabel } from '../../schedules/names.ts'
import { botChips, botStillThere, listRows, nameMatches, readPrefs, rowIsProblem, runsOfBot, visibleRows, writePrefs, type ListFilter, type ListPrefs, type ListRow } from '../schedule-list.ts'

/** This browser's storage; none in a test or a private window (then nothing is remembered). */
const kv = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))

/** The tone of a run's words: the `run-*` names stay as marker classes the tests and media scenes look for. */
const RUN_TONE: Record<string, string> = { ok: 'run-ok text-ok', warn: 'run-warn text-warn', err: 'run-err text-err' }

/** A row's bot, by name: a bot on another computer without its computer (its own tab says which). */
const botLabel = (bot: string) => bot.replace(/@.*$/, '')

/** The mark that says a row opens a page: none for a bot on another computer (ScheduleLink). */
const Chevron = ({ bot }: { bot: string }) => (isRemoteBot(bot) ? null : <span className="go ml-1.5 flex-none text-lg leading-none text-faint group-hover/item:text-foreground" aria-hidden>›</span>)

/** A filter chip: a pill, thumb-sized on a phone; the one chosen (`aria-pressed`) is raised. */
const CHIP = 'h-7.5 gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-normal text-muted-foreground aria-pressed:border-line-strong aria-pressed:bg-muted aria-pressed:text-foreground max-desk:h-11'

/** A row of a list in a Card: the rows divided by a line, none after the last. */
const ROW = 'flex-nowrap rounded-none border-x-0 border-t-0 border-b-line-soft px-3 last:border-b-0'

/** The time a row is for, in the column at the left. */
const WHEN = 'w-auto shrink-0 whitespace-nowrap tabular-nums text-xs text-faint'

/**
 * A row that opens the schedule's own page (`row-link` marks it). A schedule of a bot on another computer has
 * no page here (its page reads and changes it on that computer), so its row is plain, not a link.
 */
function ScheduleLink({ bot, schedule, className, children }: { bot: string; schedule: string; className?: string; children: ReactNode }) {
  if (isRemoteBot(bot)) return <Item size="xs" className={className}>{children}</Item>
  return <Item asChild size="xs" className={cn('row-link text-foreground', className)}><Link to={scheduleHref(bot, schedule)}>{children}</Link></Item>
}

/** Rows in a Card, flush to its edges. */
const RowList = ({ children, testid }: { children: ReactNode; testid?: string }) => (
  <Card className="gap-0 py-0" data-testid={testid}><ItemGroup className="gap-0">{children}</ItemGroup></Card>
)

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
    <Card className="gap-0 px-4">
      <ScheduleLink bot={r.bot} schedule={r.schedule} className="-mx-1 justify-between px-1">
        <span className="flex min-w-0 items-center gap-2">
          <BotPicture bot={r.bot} size="xs" />
          <b className="run-name truncate">{scheduleLabel(r.schedule)}</b>
        </span>
        <span className="flex items-center gap-1.5">
          {r.next && <span className="tabular-nums text-xs text-faint">{relative(r.next)}</span>}
          <Chevron bot={r.bot} />
        </span>
      </ScheduleLink>
      <div className="mt-1.5 text-xs text-dim">{cadence(r)}</div>
      <div className="mt-1.5 font-mono text-xs text-faint">{r.cron}</div>

      {r.times.length > 0 && (
        <>
          <Button type="button" variant="ghost" size="xs" className="mt-2 -ml-2 w-fit text-xs text-info" aria-expanded={open} onClick={() => setOpen(o => !o)}>
            {open ? 'hide' : 'show'} {r.times.length} trigger time{r.times.length === 1 ? '' : 's'}
            {/* The server caps this list; say so rather than implying it is exhaustive. */}
            {r.perDay > r.times.length && ` (first ${r.times.length} of ${r.perDay})`}
          </Button>
          {open && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {r.times.map((t, i) => <Badge key={i} variant="outline">{t}</Badge>)}
            </div>
          )}
        </>
      )}
    </Card>
  )
}

export function Day({ day, alwaysOn, zone }: { day: CalDay; alwaysOn: Recurring[]; zone?: string }) {
  // A frequent routine can still be day-restricted, so only count the ones
  // whose active-days list actually includes this day.
  const firingHere = alwaysOn.filter(r => r.daysActive.includes(day.key))
  return (
    <div className="mt-[18px]">
      <div className="flex items-baseline gap-2.5">
        <b>{day.label}</b>
        <span className="text-xs text-faint">{day.weekday} {day.month} {day.day}</span>
      </div>

      {day.events.length === 0 ? (
        <div className="empty">
          No discrete routines scheduled
          {firingHere.length > 0 && (
            <> · <span className="muted">{firingHere.length} always-on routine{firingHere.length === 1 ? '' : 's'} firing through the day</span></>
          )}
        </div>
      ) : (
        <div className="mt-2">
          <RowList>
            {day.events.filter(e => !e.continued).map((e, i) => (
              <ScheduleLink bot={e.bot} schedule={e.schedule} className={ROW} key={`${e.iso}-${e.schedule}-${i}`}>
                <span className={WHEN}>{clockRangeIn(e.iso, e.endIso, zone)}</span>
                <BotPicture bot={e.bot} size="xs" />
                <span>{scheduleLabel(e.schedule)}</span>
                <span className="ml-auto text-xs text-faint">{botLabel(e.bot)}</span>
                <Chevron bot={e.bot} />
              </ScheduleLink>
            ))}
          </RowList>
        </div>
      )}
    </div>
  )
}

/** Runs that did not finish, newest first. */
export function NotDone({ items, zone }: { items: NonNullable<Calendar['unfinished']>; zone?: string }) {
  return (
    <Section title="Not done">
      <RowList>
        {items.map(r => (
          <ScheduleLink bot={r.bot} schedule={r.schedule} className={ROW} key={`${r.bot}-${r.schedule}`}>
            <span className={WHEN}>{clockIn(r.at, zone)}</span>
            <BotPicture bot={r.bot} size="xs" />
            <span>
              {scheduleLabel(r.schedule)} <span className="text-xs text-dim">{r.text}</span>
            </span>
            <span className="ml-auto text-xs text-faint">{botLabel(r.bot)}</span>
            <Chevron bot={r.bot} />
          </ScheduleLink>
        ))}
      </RowList>
    </Section>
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
  const problems = rows.filter(r => rowIsProblem(r) && (bot ?? chosen ?? r.bot) === r.bot).length
  return (
    <div className="flex flex-col gap-2" data-testid="schedule-filters">
      {!bot && chips.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show one agent">
          <Button type="button" variant="outline" className={CHIP} aria-pressed={chosen === null} onClick={() => onPrefs({ ...prefs, bot: null })}>
            All agents <span className="text-faint">{rows.length}</span>
          </Button>
          {chips.map(c => (
            <Button type="button" variant="outline" key={c.bot} className={CHIP} aria-pressed={chosen === c.bot} onClick={() => onPrefs({ ...prefs, bot: c.bot })}>
              <BotPicture bot={c.bot} size="xs" /> {c.bot} <span className="text-faint">{c.count}</span>
              {c.problems > 0 && <span className="min-w-4 rounded-full bg-err/18 px-[5px] text-center text-xs leading-4 font-bold text-err" title={`${c.problems} to look at`}>{c.problems}</span>}
            </Button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <Label className={cn(CHIP, 'cursor-pointer', prefs.problemsFirst && 'border-err/45')}>
          <Switch size="sm" checked={prefs.problemsFirst} data-testid="problems-first" onCheckedChange={on => onPrefs({ ...prefs, problemsFirst: on })} />
          <span className={cn('size-1.5 rounded-full', problems ? 'bg-err' : 'bg-line')} />
          Problems first <span className="text-faint">{problems}</span>
        </Label>
        <Input className="h-7.5 min-w-0 max-w-[280px] flex-[1_1_160px] rounded-full px-3 py-1 text-xs max-desk:h-11" type="search" value={query} placeholder="Filter by name" aria-label="Filter schedules by name"
          onChange={e => onQuery(e.target.value)} />
      </div>
    </div>
  )
}

export function RunHistory({ data, rows }: { data: ScheduleRuns; rows: ListRow[] }) {
  const t = data.lastDay
  const hour12 = viewerHour12()
  const problems = [
    t.missed && `${t.missed} missed`,
    t.noReply && `${t.noReply} no reply`,
    t.error && `${t.error} error${t.error === 1 ? '' : 's'}`,
    t.checkError && `${t.checkError} check error${t.checkError === 1 ? '' : 's'}`,
  ].filter(Boolean)
  return (
    <Section title={`Did they run? · last ${data.days} days`}>
      <Card className="gap-1.5 px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b className="runs-summary">{lastDayLine(t)}</b>
          {problems.length > 0 && <span className="text-xs text-warn">{problems.join(' · ')}</span>}
        </div>
        {rows.length === 0 && <div className="text-xs text-faint">No schedule matches.</div>}
        <ItemGroup className="-mx-4 w-auto gap-0">
          {rows.map(({ bot, name, last, paused, at, ran, missed, ended, invalid, human: serverHuman, checkStatus, builtIn }) => {
            const human = serverHuman === undefined ? undefined : repeatLine(serverHuman, hour12)
            const d = last && describeRunView(last)
            const tone = invalid || missed ? RUN_TONE.err : ran ? RUN_TONE.ok : paused || ended || !d ? 'text-faint' : d.tone && RUN_TONE[d.tone]
            return (
              <ScheduleLink bot={bot} schedule={name} className="run-row flex-nowrap rounded-none border-x-0 border-t-0 border-b-line-soft px-4 last:border-b-0" key={`${bot}-${name}`}>
                <BotPicture bot={bot} size="xs" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <b className="run-name truncate">{scheduleLabel(name)}</b>
                      {builtIn && <Badge variant="outline" data-testid="built-in-badge">built in</Badge>}
                      {paused && !builtIn && <Badge variant="outline" data-testid="paused-badge">paused</Badge>}
                      {paused && builtIn && <Badge variant="outline" data-testid="paused-badge">{builtIn.note.startsWith('Skipped') ? 'skipped' : 'off'}</Badge>}
                      {!paused && ran && <Badge variant="outline" data-testid="done-badge">done</Badge>}
                      {!paused && missed && <Badge variant="destructive" data-testid="missed-badge">missed</Badge>}
                      {!paused && ended && <Badge variant="outline" data-testid="ended-badge">ended</Badge>}
                      {!paused && at && !ran && !missed && <Badge variant="outline" data-testid="once-badge">once</Badge>}
                      {checkStatus === 'pending' && <Badge variant="warn" data-testid="check-approval-badge">Check needs your OK</Badge>}
                      {checkStatus === 'declined' && <Badge variant="outline" data-testid="check-declined-badge">Check declined</Badge>}
                    </span>
                    <span className="text-xs text-faint">{botLabel(bot)}</span>
                  </div>
                  <div className={cn('run-last mt-0.5 text-xs [overflow-wrap:anywhere]', tone)}>
                    {paused && builtIn ? builtIn.note
                      : paused ? 'paused: it does not run by itself'
                      : invalid ? <><span className="run-mark inline-block w-[1em] text-center font-bold">✕</span> {invalid}</>
                        : ran ? <><span className="run-mark inline-block w-[1em] text-center font-bold">✓</span> done · {human ?? at}</>
                          : missed ? <><span className="run-mark inline-block w-[1em] text-center font-bold">○</span> missed · {human ?? at}</>
                            : ended ? <><span className="run-mark inline-block w-[1em] text-center font-bold">·</span> Ended{human ? ` · ${human}` : ''}</>
                              : d ? <><span className="run-mark inline-block w-[1em] text-center font-bold">{d.mark}</span> {d.text}{last?.payload && <span className="text-faint"> · {last.payload}</span>}</>
                                : at && human ? human
                                  : `no runs in the last ${data.days} days`}
                  </div>
                  {builtIn?.enabled && <div className="mt-0.5 text-xs text-faint" data-testid="built-in-note">{builtIn.note}</div>}
                </div>
                <Chevron bot={bot} />
              </ScheduleLink>
            )
          })}
        </ItemGroup>
        <div className="text-xs text-faint">
          Missed: it was due but never reached the agent, so the agent or its computer was probably off.
          No reply: it reached the agent, which never answered.
          Checked, nothing new: a check ran first and found nothing, so the agent was left asleep.
          A check error means that check could not start, crashed, or ran out of time.
        </div>
      </Card>
    </Section>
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
    <SectionStack>
      {!remote && (
        <>
          <div className="flex items-center justify-end">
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
            <SectionStack>
              <ZoneNote zone={c0.zone ?? runs.data?.zone} />
              {scoped && mine.length > 0 && <RunHistory data={scoped} rows={shown} />}
              {!!c.unfinished?.length && <NotDone items={c.unfinished} zone={c0.zone} />}
              {c.recurring.length > 0 && (
                <Section title="Always on">
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-3">
                    {c.recurring.map((r, i) => <RecurringCard key={`${r.bot}-${r.schedule}-${i}`} r={r} />)}
                  </div>
                </Section>
              )}
              <Section title="Next 7 days" className="gap-0">
                {c.days.map(d => <Day key={d.key} day={d} alwaysOn={c.recurring} zone={c0.zone} />)}
              </Section>
            </SectionStack>
          )
        }}
      </Panel>
    </SectionStack>
  )
}
