// How busy a computer is: CPU, memory and jobs now, and a graph of the last 24 hours or 7 days (workers/busy-history.ts keeps
// it). `ComputerBusy` is the section on a computer's page, `BusyBars` the two thin bars on the Computers list.

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { api } from '../api.ts'
import { busyDots, busyPaths, busyRuns, busyTicks, busyX, busyY, dotAt, dotWords, jobsTop, type BusyDot, type BusyFigure, type Plot } from '../busy-chart.ts'
import { bytes } from '../format.ts'
import { usePoll } from '../hooks.ts'
import { busySentence, cpuFull, jobSpaceLines, memoryFull, type BusyAnswer, type BusyDays, type BusyNow } from '../../workers/view.ts'
import { ErrorBox } from './basics.tsx'
import { Section } from './Section.tsx'

/** "▲ full": a shape and a word, so the colour is never alone. */
const Full = () => <span className="whitespace-nowrap font-medium text-warn"><span aria-hidden>▲ </span>full</span>

function BarRow({ label, pct, full, room }: { label: string; pct: number; full: boolean; /** Leave the space of "▲ full", so both bars are as long. */ room: boolean }) {
  return (
    <div className="grid grid-cols-[52px_1fr_auto] items-center gap-2 text-xs tabular-nums">
      <span className="text-dim">{label}</span>
      <span aria-hidden className="h-1 overflow-hidden rounded-full bg-raised">
        <span className={cn('block h-full w-(--w) rounded-full', full ? 'bg-warn' : 'bg-dim')} style={{ '--w': `${Math.max(1.5, pct)}%` } as CSSProperties} />
      </span>
      <span className={cn('flex justify-end gap-1.5', room ? 'min-w-[74px]' : 'min-w-8')}>{full && <Full />}<span>{pct}%</span></span>
    </div>
  )
}

/** CPU and memory of one computer on the list, over the last 5 minutes. */
export function BusyBars({ now }: { now: BusyNow }) {
  const cpu = cpuFull(now.cpuPct), memory = memoryFull(now.memoryPct)
  return (
    <div className="mt-2 flex flex-col gap-1.5" data-testid="computer-busy-bars">
      {now.cpuPct !== undefined && <BarRow label="CPU" pct={now.cpuPct} full={cpu} room={cpu || memory} />}
      <BarRow label="Memory" pct={now.memoryPct} full={memory} room={cpu || memory} />
    </div>
  )
}

function Tile({ label, value, detail, full = false }: { label: string; value: string; detail: string | null; full?: boolean }) {
  return (
    <Card className="gap-0 py-3">
      <CardContent className="px-3 desk:px-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs text-dim"><span>{label}</span>{full && <Full />}</div>
        <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
        <div className="mt-0.5 text-xs text-dim tabular-nums">{detail ?? '\u00a0'}</div>
      </CardContent>
    </Card>
  )
}

function Tiles({ data }: { data: BusyAnswer }) {
  const { now, jobs, atOnce } = data
  const used = now ? now.memoryPct / 100 * now.memoryTotalBytes : 0
  return (
    <div className="grid grid-cols-3 gap-2 desk:gap-3" data-testid="busy-now">
      <Tile label="CPU" value={now?.cpuPct === undefined ? '–' : `${now.cpuPct}%`} detail={now ? `${now.cores} ${now.cores === 1 ? 'core' : 'cores'}` : 'not known now'} full={cpuFull(now?.cpuPct)} />
      <Tile label="Memory" value={now ? `${now.memoryPct}%` : '–'} detail={now ? ofGb(used, now.memoryTotalBytes) : 'not known now'} full={memoryFull(now?.memoryPct)} />
      <Tile label="Jobs" value={String(jobs)} detail={atOnce === null ? 'jobs are off here' : `up to ${atOnce} at once`} />
    </div>
  )
}

const GB = 1024 ** 3
/** "43 of 64 GB"; the app's own words for a computer with less than 1 GB. */
const ofGb = (used: number, total: number): string => total < GB ? `${bytes(used)} of ${bytes(total)}` : `${Math.round(used / GB)} of ${Math.round(total / GB)} GB`

/** The width of the numbers at the left of every graph. */
const GUTTER = 40
const HEIGHT: Record<BusyFigure, number> = { cpu: 92, memory: 92, jobs: 56 }

function Graph({ title, note, figure, dots, plot, limit, marked }: { title: string; note?: ReactNode; figure: BusyFigure; dots: readonly BusyDot[]; plot: Plot; limit?: number; marked: BusyDot | null }) {
  const runs = busyRuns(dots, figure).map(r => ({ key: r[0]!.t, ...busyPaths(r, figure, plot) }))
  const last = runs.at(-1)
  const v = marked?.[figure]
  const unit = figure === 'jobs' ? '' : '%'
  return (
    <div data-testid={`busy-graph-${figure}`}>
      <div className="flex items-center justify-between gap-3 text-xs"><span className="font-medium">{title}</span>{note}</div>
      {/* 6 px above and below, so a line at 0 or 100% and its number are never cut. */}
      <svg aria-hidden width={GUTTER + plot.width + 6} height={plot.height + 12} className="mt-1 block max-w-full">
        <g transform={`translate(${GUTTER} 6)`}>
          {[0, plot.max / 2, plot.max].map(t => (
            <g key={t}>
              <line x1={0} x2={plot.width} y1={busyY(t, plot)} y2={busyY(t, plot)} stroke="var(--border)" strokeWidth={1} />
              <text x={-8} y={busyY(t, plot)} textAnchor="end" dominantBaseline="central" fontSize={11} fill="var(--text-dim)">{t}{unit}</text>
            </g>
          ))}
          <g className="text-brand">
            {runs.map(r => (
              <g key={r.key} data-run>
                <path d={r.area} fill="currentColor" opacity={0.13} />
                <path d={r.line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              </g>
            ))}
            {limit !== undefined && <line x1={0} x2={plot.width} y1={busyY(limit, plot)} y2={busyY(limit, plot)} stroke="var(--text-dim)" strokeWidth={1} strokeDasharray="4 4" />}
            {last && <circle cx={last.end.x} cy={last.end.y} r={4} fill="currentColor" stroke="var(--card)" strokeWidth={2} />}
            {marked && v !== undefined && <circle cx={busyX(Math.min(marked.t + marked.span / 2, plot.t1), plot)} cy={busyY(v, plot)} r={4} fill="currentColor" stroke="var(--card)" strokeWidth={2} />}
          </g>
        </g>
      </svg>
    </div>
  )
}

const LimitNote = ({ pct }: { pct: number }) => (
  <span className="flex items-center gap-1.5 text-dim" data-testid="busy-limit">
    <svg aria-hidden width={18} height={2}><line x1={0} x2={18} y1={1} y2={1} stroke="currentColor" strokeDasharray="4 3" /></svg>
    no new jobs above {pct}%
  </span>
)

/** The three graphs on one time axis, with one line through all of them where they are pointed at. */
export function BusyGraphs({ data, days, now = Date.now(), summary, startWidth = 0 }: { data: BusyAnswer; days: BusyDays; now?: number; summary: string; /** For a test, which has no layout. */ startWidth?: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(startWidth)
  const [at, setAt] = useState<number | null>(null)
  const about = useId()
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  const dots = busyDots(data.points, days)
  const t1 = now, t0 = now - days * 24 * 60 * 60_000
  // 6 px at the right keep the dot at "now" whole.
  const across = Math.max(0, width - GUTTER - 6)
  const plot = (figure: BusyFigure): Plot => ({ t0, t1, width: across, height: HEIGHT[figure], max: figure === 'jobs' ? jobsTop(dots) : 100 })
  const time = plot('cpu')
  const marked = at === null ? null : dotAt(dots, at)
  const markX = at === null ? 0 : GUTTER + busyX(marked ? Math.min(marked.t + marked.span / 2, t1) : at, time)

  const point = (e: PointerEvent<HTMLDivElement>) => {
    if (!across) return
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left - GUTTER
    setAt(t0 + Math.max(0, Math.min(1, x / across)) * (t1 - t0 - 1))
  }
  const key = (e: KeyboardEvent) => {
    const i = marked ? dots.indexOf(marked) : dots.findLastIndex(d => d.t <= (at ?? t1))
    const to = e.key === 'ArrowLeft' ? (at === null ? i : i - (marked ? 1 : 0)) : e.key === 'ArrowRight' ? (at === null ? i : i + 1) : e.key === 'Home' ? 0 : e.key === 'End' ? dots.length - 1 : null
    if (e.key === 'Escape') setAt(null)
    if (to === null) return
    e.preventDefault()
    const d = dots[Math.max(0, Math.min(dots.length - 1, to))]
    if (d) setAt(d.t)
  }
  const ticks = busyTicks(t0, t1, days, Math.floor(across / 64))
  const said = at === null ? null : dotWords(at, marked, days)
  return (
    <Card>
      <CardContent>
        <p id={about} className="sr-only">{summary} The arrow keys move through the graph.</p>
        <div className="mb-3 min-h-4 text-xs leading-4 text-dim tabular-nums" data-testid="busy-readout">{said ?? 'Point at or touch the graphs for the figures at that time.'}</div>
        <div ref={box} role="slider" tabIndex={0} aria-label="CPU, memory and jobs over time" aria-describedby={about}
          aria-valuemin={t0} aria-valuemax={t1} aria-valuenow={at ?? t1} aria-valuetext={said ?? 'now'}
          onPointerDown={point} onPointerMove={point} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}
          className="relative flex touch-pan-y flex-col gap-3 rounded-sm outline-offset-6 outline-ring select-none focus-visible:outline-2" data-testid="busy-graphs">
          {width > 0 && <>
            <Graph title="CPU" figure="cpu" dots={dots} plot={plot('cpu')} marked={marked} limit={data.limits?.cpuPct} note={data.limits && <LimitNote pct={data.limits.cpuPct} />} />
            {/* Its own number only where it differs from the one just above. */}
            <Graph title="Memory" figure="memory" dots={dots} plot={plot('memory')} marked={marked} limit={data.limits?.memoryPct} note={data.limits && data.limits.memoryPct !== data.limits.cpuPct && <LimitNote pct={data.limits.memoryPct} />} />
            <div>
              <Graph title="Jobs running" figure="jobs" dots={dots} plot={plot('jobs')} marked={marked} />
              <svg aria-hidden width={width} height={16} className="block" data-testid="busy-times">
                {ticks.map(k => {
                  const x = GUTTER + busyX(k.t, time)
                  // One too close to an edge to be whole is left out.
                  return x < GUTTER + 8 || x > width - 18 ? null : <text key={k.t} x={x} y={12} textAnchor="middle" fontSize={11} fill="var(--text-dim)">{k.words}</text>
                })}
              </svg>
            </div>
            {at !== null && <div aria-hidden className="pointer-events-none absolute top-5 bottom-4 left-(--x) w-px bg-line-strong" style={{ '--x': `${markX}px` } as CSSProperties} data-testid="busy-mark" />}
          </>}
        </div>
      </CardContent>
    </Card>
  )
}

/** What the section shows, once read. */
export function BusyView({ data, days, now }: { data: BusyAnswer; days: BusyDays; now?: number }) {
  const sentence = busySentence(data.points, days)
  return (
    <div className="flex flex-col gap-2 desk:gap-3">
      <p className="m-0 text-sm" data-testid="busy-sentence">{sentence}</p>
      <Tiles data={data} />
      {data.jobSpace && (
        <div className="text-sm text-dim [overflow-wrap:anywhere]" data-testid="job-space">
          {jobSpaceLines(data.jobSpace).map(line => <p key={line} className="m-0">{line}</p>)}
        </div>
      )}
      <BusyGraphs data={data} days={days} now={now} summary={sentence} />
    </div>
  )
}

/** The section on a computer's page. `name`: a worker's, or `this-computer`. */
export function ComputerBusy({ name }: { name: string }) {
  const [days, setDays] = useState<BusyDays>(1)
  const poll = usePoll(() => api.computerBusy(name, days).then(data => ({ data, days })), 60_000, [name, days])
  // An older dashboard, or one that keeps no history, has nothing to show here.
  if (!poll.data) return poll.error && !/not found|not kept here/i.test(poll.error) ? <Section title="How busy it is"><ErrorBox error={poll.error} /></Section> : null
  return (
    <Section title="How busy it is" testid="computer-busy" action={
      <Tabs value={String(days)} onValueChange={v => setDays(v === '7' ? 7 : 1)}>
        <TabsList aria-label="Show the last" className="h-9 max-desk:h-11 pointer-coarse:h-11">
          <TabsTrigger value="1" className="px-3">24 hours</TabsTrigger>
          <TabsTrigger value="7" className="px-3">7 days</TabsTrigger>
        </TabsList>
      </Tabs>}>
      <BusyView data={poll.data.data} days={poll.data.days} />
    </Section>
  )
}
