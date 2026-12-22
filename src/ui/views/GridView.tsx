// The day and the week: hours down the side, and each run as a block with its name first. What is folded, grouped and hidden
// behind "+3", and where each block goes, is worked out in calendar-layout.ts; this draws it. The toolbar (Today, arrows,
// Day|Week|Month|List) lives in SchedulesPage. Nothing scrolls sideways: where seven days do not fit, as on a phone, the week is
// its days one under the other.

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import type { CalDay, Recurring } from '../api.ts'
import { botColor } from '../bot-identity.ts'
import { layoutDays, MIN_DAY_PX, planDay, problemCount, problemWord, type Block, type DayPlan } from '../calendar-layout.ts'
import { isRemoteBot } from '../chat-timeline.ts'
import { Link } from '../components/bot-parts.tsx'
import { clockIn, clockRangeIn } from '../schedule-zone.ts'
import { scheduleHref } from '../../lib/core/links.ts'
import { scheduleLabel } from '../../schedules/names.ts'

const WEEK_RAIL = 28
const DAY_RAIL = 40
const GAP = 2
/** Before the page is measured (and in a test): the width of a laptop's. */
const USUAL_WIDTH = 912

const botLabel = (bot: string) => bot.replace(/@.*$/, '')
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const dayName = (d: CalDay) => `${capital(d.weekday.toLowerCase())} ${d.day}`

function hourLabel(h: number): string {
  const n = h % 12 === 0 ? 12 : h % 12
  return `${n}${h < 12 ? 'a' : 'p'}`
}

function blockTime(b: Block, zone?: string): string {
  const times = b.runs.map(r => clockRangeIn(r.iso, r.endIso, zone))
  return times.every(t => t === times[0]) || b.window ? times[0]! : `${clockIn(b.runs[0]!.iso, zone)}–${clockIn(b.runs.at(-1)!.iso, zone)}`
}

/** Whose it is: the agent, or how many. */
const blockWho = (b: Block) => (b.bots.length > 1 ? plural(b.bots.length, 'agent') : b.runs.length > 1 ? `${botLabel(b.bots[0]!)}, ${plural(b.runs.length, 'run')}` : botLabel(b.bots[0]!))

interface Target { bot: string; schedule: string; note: string }

/** What a tap does: one schedule opens its page, several open a list of links. An agent on another computer has no page here. */
function Tap({ targets, label, title, className, style, children }: { targets: Target[]; label: string; title: string; className: string; style?: CSSProperties; children: ReactNode }) {
  const only = new Set(targets.map(t => t.bot)).size === 1 ? targets[0]! : null
  if (only && isRemoteBot(only.bot)) return <div title={title} className={className} style={style}>{children}</div>
  if (only) return <Link to={scheduleHref(only.bot, only.schedule)} aria-label={label} title={title} className={cn('text-fg', className)} style={style}>{children}</Link>
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} title={title} className={cn('cursor-pointer text-left text-fg', className)} style={style}>{children}</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto max-w-80">
        {targets.map((t, i) => <TargetItem key={i} t={t} />)}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function TargetItem({ t }: { t: Target }): ReactElement {
  const row = <>
    <span className="size-2 flex-none rounded-full bg-(--c)" style={{ '--c': botColor(t.bot) } as CSSProperties} aria-hidden />
    <span className="min-w-0 flex-1 truncate">{botLabel(t.bot)}</span>
    <span className="flex-none text-xs text-faint">{t.note}</span>
  </>
  if (isRemoteBot(t.bot)) return <DropdownMenuItem disabled>{row}</DropdownMenuItem>
  return <DropdownMenuItem asChild className="max-desk:min-h-11"><Link to={scheduleHref(t.bot, t.schedule)} className="text-fg">{row}</Link></DropdownMenuItem>
}

/** A block's words, colour and what a tap opens, for the grid and the list of days alike. */
function blockLook(b: Block, zone?: string) {
  const name = scheduleLabel(b.schedule)
  const time = blockTime(b, zone)
  const who = blockWho(b)
  const bad = b.problem ? problemWord(b.problem) : null
  return {
    name, time, who, bad,
    label: [name, bad, time, who].filter(Boolean).join(', '),
    title: `${name} · ${who}${bad ? ` · ${bad}` : ''}`,
    // One agent's colour; a block of several agents has none of theirs.
    color: bad ? 'var(--err)' : b.bots.length > 1 ? 'var(--text-dim)' : botColor(b.bots[0]!),
    targets: b.runs.map(r => ({ bot: r.bot, schedule: r.schedule, note: clockRangeIn(r.iso, r.endIso, zone) })),
  }
}

const LINE = 'flex w-full min-w-0 items-center gap-1 rounded-ctl px-1 py-0.5 text-left text-xs max-desk:min-h-11'

/** Above a day's hours: what failed all day long, what is always on, and the upkeep line. */
function DayTop({ day, plan, week, zone, fold, onDay, onUpkeep }: { day: CalDay; plan: DayPlan; week: boolean; zone?: string; fold: boolean; onDay: (key: string) => void; onUpkeep: (key: string) => void }) {
  const names = plan.always.map(a => scheduleLabel(a.schedule))
  return (
    <>
      {plan.failed.map(f => {
        const kinds = new Set(f.items.map(i => i.outcome))
        const what = kinds.size === 1 ? problemCount(f.count, f.items[0]!.outcome) : `${f.count} failed`
        const name = scheduleLabel(f.schedule)
        return (
          <Tap key={f.schedule} label={`${name}, ${what}`} title={`${name} · ${what}`} className={cn(LINE, 'bg-err/12')}
            targets={f.items.map(i => ({ bot: i.bot, schedule: f.schedule, note: `${problemCount(i.count, i.outcome)}, last ${clockIn(i.last, zone)}` }))}>
            <span className="min-w-0 truncate">{name}</span>
            <span className="flex-none text-err">· {what}</span>
          </Tap>
        )
      })}
      {week && names.length > 0 && (
        <button type="button" data-slot="cal-always" className={cn(LINE, 'cursor-pointer text-dim')} title={`always on this day: ${names.join(', ')}`} aria-label={`Always on: ${names.join(', ')}. Open ${dayName(day)}`} onClick={() => onDay(day.key)}>
          <span aria-hidden>∞</span><span className="min-w-0 truncate">{names.length === 1 ? names[0] : `${names.length} always on`}</span>
        </button>
      )}
      {!week && plan.always.map(a => {
        const name = scheduleLabel(a.schedule)
        const bots = new Set(a.items.map(i => i.bot)).size
        const about = `${bots === 1 ? botLabel(a.items[0]!.bot) : plural(bots, 'agent')} · ${plural(a.perDay, 'run')}`
        return (
          <Tap key={`${a.schedule}-${a.upkeep}`} label={`Always on: ${name}, ${about}`} title={`${name} · ${about}`} className={LINE}
            targets={a.items.map(i => ({ bot: i.bot, schedule: a.schedule, note: `${i.perDay} a day` }))}>
            <span className="text-faint" aria-hidden>∞</span><span className="min-w-0 truncate">{name}</span><span className="flex-none text-faint">{about}</span>
          </Tap>
        )
      })}
      {week && fold && plan.upkeep > 0 && (
        <button type="button" data-slot="cal-upkeep" data-testid="cal-upkeep" className={cn(LINE, 'cursor-pointer text-faint')} aria-label={`Upkeep, ${plural(plan.upkeep, 'run')}. Show them on ${dayName(day)}`} onClick={() => onUpkeep(day.key)}>
          <span className="truncate">Upkeep · {plural(plan.upkeep, 'run')}</span>
        </button>
      )}
    </>
  )
}

function DayHeading({ day, onDay }: { day: CalDay; onDay: (key: string) => void }) {
  const isToday = day.label === 'Today'
  return (
    <button type="button" data-slot="cal-day-heading" data-day={day.key} aria-label={`${isToday ? 'Today, ' : ''}${capital(day.weekday.toLowerCase())} ${day.month} ${day.day}`} className="flex w-full min-w-0 cursor-pointer items-center px-1 text-left max-desk:min-h-11" onClick={() => onDay(day.key)}>
      <span className={cn('truncate text-xs', isToday ? 'font-bold text-fg' : 'font-normal text-dim')}>{dayName(day)}</span>
    </button>
  )
}

/** The week where seven columns do not fit: its days one under the other, every name in full. */
function WeekList({ days, plans, zone, top, onDay }: { days: CalDay[]; plans: DayPlan[]; zone?: string; top: (i: number) => ReactNode; onDay: (key: string) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="cal-week" data-layout="list">
      {days.map((d, i) => (
        <section key={d.key} aria-label={dayName(d)} className="min-w-0 border-t border-line pt-1">
          <DayHeading day={d} onDay={onDay} />
          {plans[i]!.blocks.map(b => {
            const l = blockLook(b, zone)
            return (
              <Tap key={b.key} targets={l.targets} label={l.label} title={l.title}
                className="mb-1 flex min-h-11 w-full min-w-0 items-center gap-2 rounded-ctl border-l-3 border-l-(color:--c) bg-raised px-2 py-1 text-sm" style={{ '--c': l.color } as CSSProperties}>
                <span className="min-w-0 flex-1">
                  <span className="block [overflow-wrap:anywhere]">{l.name}</span>
                  <span className="block text-xs text-dim">{l.bad && <span className="text-err">{capital(l.bad)} · </span>}{l.time} · {l.who}</span>
                </span>
              </Tap>
            )
          })}
          {!plans[i]!.blocks.length && <div className="px-1 pb-1 text-xs text-faint">Nothing planned</div>}
          {top(i)}
        </section>
      ))}
    </div>
  )
}

function DayColumn({ day, laid, height, hours, width, zone, onDay }: {
  day: CalDay
  laid: ReturnType<typeof layoutDays>['days'][number]
  height: number
  hours: { hour: number; top: number }[]
  width: number
  zone?: string
  onDay: (key: string) => void
}) {
  const at = (lane: number, span: number, lanes: number) => ({ '--l': `calc(${(lane * 100) / lanes}% + 1px)`, '--w': `calc(${(span * 100) / lanes}% - 2px)` })
  return (
    <div
      className={cn('relative h-(--h) min-w-0 overflow-hidden rounded-ctl border border-line', day.label === 'Today' ? 'bg-[color-mix(in_srgb,var(--brand)_5%,transparent)]' : 'bg-surface')}
      style={{ '--h': `${height + 2}px` } as CSSProperties}
    >
      {hours.map(h => <div key={h.hour} className="absolute top-(--t) right-0 left-0 h-px bg-line-soft" style={{ '--t': `${h.top}px` } as CSSProperties} />)}
      {laid.placed.map(p => {
        const l = blockLook(p.block, zone)
        // Two short facts: in a narrow block the time is cut before the agent count is.
        const facts = p.block.bots.length > 1 && width / p.lanes < 110 ? [l.who, l.time] : [l.time, l.who]
        return (
          <Tap key={p.block.key} targets={l.targets} label={l.label} title={l.title}
            className="absolute top-(--t) left-(--l) block h-(--h) w-(--w) overflow-hidden rounded-[4px] border-0 border-l-3 border-l-(color:--c) bg-raised px-[2px] py-[2px] text-xs leading-[15px]"
            style={{ '--t': `${p.top}px`, '--h': `${p.height}px`, ...at(p.lane, 1, p.lanes), '--c': l.color } as CSSProperties}>
            <span className="line-clamp-(--n) [overflow-wrap:anywhere]" style={{ '--n': p.nameLines } as CSSProperties}>{l.name}</span>
            <span className="block overflow-hidden whitespace-nowrap text-dim">{l.bad && <span className="text-err">{capital(l.bad)} · </span>}{facts.join(' · ')}</span>
          </Tap>
        )
      })}
      {laid.more.map(m => (
        <button key={`more-${m.from}`} type="button" data-slot="cal-more" data-testid="cal-more" onClick={() => onDay(day.key)} aria-label={`${m.count} more on ${dayName(day)}${m.problem ? ', some did not run well' : ''}. Open the day`}
          className={cn('absolute top-(--t) left-(--l) h-[16px] w-(--w) cursor-pointer rounded-[4px] border-0 bg-muted px-1 text-left text-xs leading-[16px]', m.problem ? 'text-err' : 'text-dim')}
          style={{ '--t': `${m.top}px`, ...at(m.lane, m.span, m.lanes) } as CSSProperties}>
          +{m.count}
        </button>
      ))}
    </div>
  )
}

/**
 * One day, or a Sunday week, on the clock of `zone` (the computer's). `onDay` opens that day. `fold`: upkeep is one line in a
 * week, and behind a switch in a day (`showUpkeep`); a tap on the line, or the switch, asks for it with `onUpkeep`.
 */
export function TimeGrid({ days, recurring, mode, onDay, zone, fold = true, showUpkeep = false, onUpkeep = onDay, onShowUpkeep, firstWidth = USUAL_WIDTH }: {
  days: CalDay[]
  recurring: Recurring[]
  mode: 'day' | 'week'
  onDay: (key: string) => void
  zone?: string
  fold?: boolean
  showUpkeep?: boolean
  onUpkeep?: (key: string) => void
  onShowUpkeep?: (on: boolean) => void
  /** The width it is drawn for until it is measured. */
  firstWidth?: number
}) {
  const box = useRef<HTMLDivElement>(null)
  const [total, setTotal] = useState(firstWidth)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => { if (el.clientWidth) setTotal(el.clientWidth) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const week = mode === 'week'
  const width = week ? (total - WEEK_RAIL - GAP * 7) / 7 : total - DAY_RAIL - GAP
  const hide = fold && !(mode === 'day' && showUpkeep)
  const plans = useMemo(() => days.map(d => planDay(d, recurring, { fold: hide, zone })), [days, recurring, hide, zone])
  const laid = useMemo(() => layoutDays(plans.map(p => p.blocks), { width, week }), [plans, width, week])
  const top = (i: number) => <DayTop day={days[i]!} plan={plans[i]!} week={week} zone={zone} fold={fold} onDay={onDay} onUpkeep={onUpkeep} />
  const upkeep = plans[0]?.upkeep ?? 0

  return (
    <div ref={box} className="min-w-0 max-w-full">
      {mode === 'day' && fold && onShowUpkeep && upkeep > 0 && (
        <Label className="mb-2 w-fit cursor-pointer gap-2 text-xs font-normal text-dim max-desk:min-h-11">
          <Switch size="sm" checked={showUpkeep} onCheckedChange={onShowUpkeep} data-testid="show-upkeep" />
          Show upkeep · {plural(upkeep, 'run')}
        </Label>
      )}
      {week && width < MIN_DAY_PX
        ? <WeekList days={days} plans={plans} zone={zone} top={top} onDay={onDay} />
        : (
          <div className={cn('grid min-w-0 max-w-full gap-x-[2px] gap-y-1 overflow-x-hidden', week ? 'grid-cols-[28px_repeat(7,minmax(0,1fr))]' : 'grid-cols-[40px_minmax(0,1fr)]')} data-testid={week ? 'cal-week' : 'cal-day'} data-layout="grid">
            <div />
            {days.map((d, i) => <div key={d.key} className="min-w-0"><DayHeading day={d} onDay={onDay} />{top(i)}</div>)}
            <div className="relative">
              {laid.hours.map(h => <div key={h.hour} className="absolute top-(--t) right-0 pr-0.5 text-right font-mono text-xs leading-[14px] text-faint" style={{ '--t': `${h.top}px` } as CSSProperties}>{hourLabel(h.hour)}</div>)}
            </div>
            {days.map((d, i) => <DayColumn key={d.key} day={d} laid={laid.days[i]!} height={laid.height} hours={laid.hours} width={width} zone={zone} onDay={onDay} />)}
          </div>
        )}
    </div>
  )
}
