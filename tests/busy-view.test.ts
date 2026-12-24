// What a computer's page says and draws about how busy it was (workers/busy-view.ts, ui/busy-chart.ts, components/ComputerBusy.tsx).
import { describe, expect, test } from 'bun:test'
import { createElement as h, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { busyDots, busyPaths, busyRuns, busyTicks, dotAt, dotWords, jobsTop } from '../src/ui/busy-chart.ts'
import { BUSY_SLOT_MS, busySentence, type BusyAnswer, type BusyPoint, COLLECTING } from '../src/workers/busy-view.ts'

// By a path worked out here: the page's code is checked by its own tsconfig, not this one's.
const ui = (f: string) => import(`../src/ui/${f}`)
const { BusyBars, BusyGraphs, BusyView } = (await ui('components/ComputerBusy.tsx')) as Record<'BusyBars' | 'BusyGraphs' | 'BusyView', FunctionComponent<Record<string, unknown>>>

const NOW = Date.UTC(2026, 11, 2, 12)
type P = Partial<Omit<BusyPoint, 't'>>
/** `n` points ending now, each by its place from the start; null = a gap. */
const made = (n: number, at: (i: number) => P | null): BusyPoint[] => Array.from({ length: n }, (_, i) => {
  const p = at(i)
  return p && { t: (NOW - (n - i) * BUSY_SLOT_MS) / 1000, c: 20, h: 25, m: 40, j: 0, ...p }
}).filter(p => p !== null)

describe('the sentence', () => {
  const day = 288
  const cases: [string, BusyPoint[], 1 | 7, string][] = [
    ['nothing yet', [], 1, COLLECTING],
    ['under an hour', made(11, () => ({ c: 100 })), 1, COLLECTING],
    ['the mockup', made(day, i => i < 84 ? { c: 99, j: 6 } : {}), 1, 'CPU was full for 7 of the last 24 hours, each time with 6 jobs running. Memory never ran short.'],
    ['quiet', made(day, i => i === 5 ? { c: 62 } : {}), 1, 'CPU was never full: 62% at most. Memory never ran short.'],
    ['full with nothing of ours running', made(day, i => i < 5 ? { c: 95 } : {}), 1, 'CPU was full for 25 minutes of the last 24 hours, with no jobs running. Memory never ran short.'],
    ['different numbers of jobs', made(day, i => i < 18 ? { c: 97, j: 2 + i % 3 } : {}), 1, 'CPU was full for 1.5 of the last 24 hours, with 2 to 4 jobs running. Memory never ran short.'],
    ['one hour, one job, memory short', made(day, i => i < 12 ? { c: 97, j: 1, m: 93 } : {}), 1, 'CPU was full for 1 hour of the last 24 hours, each time with 1 job running. Memory ran short for 1 hour of the last 24 hours.'],
    ['all day', made(day, () => ({ c: 100, j: 3 })), 1, 'CPU was full for all of the last 24 hours, each time with 3 jobs running. Memory never ran short.'],
    ['only part of it recorded', made(day, i => i < 180 ? null : i < 204 ? { c: 98, j: 4 } : {}), 1, 'CPU was full for 2 of the 9 hours recorded, each time with 4 jobs running. Memory never ran short.'],
    ['7 days', made(2016, i => i < 252 ? { c: 98, j: 6 } : {}), 7, 'CPU was full for 21 hours of the last 7 days, each time with 6 jobs running. Memory never ran short.'],
    ['no CPU figure', made(day, () => ({ c: undefined, h: undefined })), 1, 'Memory never ran short.'],
    ['just under the marks', made(day, () => ({ c: 94, m: 89 })), 1, 'CPU was never full: 94% at most. Memory never ran short.'],
  ]
  for (const [name, points, days, words] of cases) test(name, () => expect(busySentence(points, days)).toBe(words))
})

describe('the graphs', () => {
  const plot = { t0: NOW - 86_400_000, t1: NOW, width: 288, height: 100, max: 100 }

  test('a time without points cuts the line in every figure, also in the 7 days view', () => {
    const points = made(288, i => i >= 100 && i < 160 ? null : {})
    for (const figure of ['cpu', 'memory', 'jobs'] as const) {
      expect(busyRuns(busyDots(points, 1), figure).map(r => r.length)).toEqual([100, 128])
      expect(busyRuns(busyDots(points, 7), figure)).toHaveLength(2)
    }
    // One missing 5 minutes too, and a figure that was not measured only in its own graph.
    expect(busyRuns(busyDots(made(20, i => i === 10 ? null : {}), 1), 'cpu')).toHaveLength(2)
    const noCpu = busyDots(made(20, i => i === 10 ? { c: undefined } : {}), 1)
    expect([busyRuns(noCpu, 'cpu').length, busyRuns(noCpu, 'memory').length]).toEqual([2, 1])
  })

  test('7 days: at most a point per hour, with the highest value of the hour', () => {
    const points = made(2016, i => i === 1000 ? { c: 97, h: 100, m: 91, j: 8 } : {})
    const dots = busyDots(points, 7)
    expect(dots.length).toBeLessThanOrEqual(169)
    expect(dots.filter(d => d.cpu === 97 && d.peak === 100 && d.memory === 91 && d.jobs === 8)).toHaveLength(1)
  })

  test('jobs are steps, a percentage is a line, one lone point can still be seen, and nothing is drawn past now', () => {
    const two = busyDots(made(2, i => ({ j: i, c: i * 100 })), 1)
    expect(busyPaths(two, 'jobs', { ...plot, max: 2 }).line).toBe('M286.0 100.0L287.0 100.0L287.0 50.0L288.0 50.0')
    expect(busyPaths(two, 'cpu', plot).line).toBe('M286.0 100.0L286.5 100.0L287.5 0.0L288.0 0.0')
    expect(busyPaths(two.slice(0, 1), 'cpu', plot).end.x).toBe(287)
    const open = [{ t: NOW - 60_000, span: BUSY_SLOT_MS, cpu: 10, jobs: 0 }]
    expect(busyPaths(open, 'cpu', plot).end.x).toBe(288)
    expect([jobsTop([]), jobsTop(busyDots(made(1, () => ({ j: 7 })), 1))]).toEqual([2, 8])
  })

  test('the readout: the values there, the peak only when it says more, and a gap by its name', () => {
    const dots = busyDots(made(3, i => i === 1 ? null : { c: 60, h: i ? 100 : 62, j: 1 + i }), 1)
    expect(dotAt(dots, NOW - 1)).toBe(dots[1]!)
    expect(dotAt(dots, NOW - 1.5 * BUSY_SLOT_MS)).toBeNull()
    expect(dotWords(0, dots[1]!, 7)).toContain('CPU 60% (peak 100%) · memory 40% · 3 jobs')
    expect(dotWords(0, dots[0]!, 7)).toContain('CPU 60% · memory 40% · 1 job')
    expect(dotWords(NOW, null, 1)).toContain('no figures')
    expect(busyTicks(NOW - 86_400_000, NOW, 1, 4).length).toBeLessThanOrEqual(5)
    expect(busyTicks(NOW - 7 * 86_400_000, NOW, 7, 4).length).toBeGreaterThanOrEqual(7)
  })
})

describe('the page', () => {
  const data = (o: Partial<BusyAnswer> = {}): BusyAnswer => ({
    now: { at: NOW, cpuPct: 99, memoryPct: 67, memoryTotalBytes: 64 * 1024 ** 3, cores: 8 }, jobs: 6, atOnce: 10, limits: { cpuPct: 80, memoryPct: 80 },
    points: made(288, i => i >= 100 && i < 160 ? null : { c: 99, j: 6 }), ...o,
  })
  const page = (o: Partial<BusyAnswer> = {}) => renderToStaticMarkup(h(BusyView, { data: data(o), days: 1, now: NOW }))
  const graphs = (o: Partial<BusyAnswer> = {}) => renderToStaticMarkup(h(BusyGraphs, { data: data(o), days: 1, now: NOW, summary: 'In words.', startWidth: 800 }))

  test('the tiles say now, the cores, the gigabytes and the most jobs', () => {
    for (const words of ['99%', '8 cores', '67%', '43 of 64 GB', 'up to 10 at once', 'full']) expect(page()).toContain(words)
    const off = page({ now: null, atOnce: null, limits: null })
    for (const words of ['not known now', 'jobs are off here']) expect(off).toContain(words)
    expect(page({ points: [] })).toContain(COLLECTING)
  })

  test('the limit is this computer\'s own number, and absent where it has none', () => {
    expect(graphs({ limits: { cpuPct: 70, memoryPct: 70 } }).match(/no new jobs above 70%/g)).toHaveLength(1)
    expect(graphs({ limits: { cpuPct: 70, memoryPct: 85 } })).toContain('no new jobs above 85%')
    const none = graphs({ limits: null })
    expect(none).not.toContain('no new jobs')
    expect(none).not.toContain('stroke-dasharray')
  })

  test('a gap is two lines in each graph; a screen reader gets the words and a slider to move', () => {
    const html = graphs()
    expect(html.match(/data-run/g)).toHaveLength(6)
    expect(html).toContain('In words.')
    expect(html).toMatch(/role="slider"[^>]*tabindex="0"|tabindex="0"[^>]*role="slider"/i)
    expect(html).toContain('aria-valuetext')
  })

  test('the bars on the list: "full" from 95% CPU and 90% memory', () => {
    const bars = (cpuPct: number, memoryPct: number) => (renderToStaticMarkup(h(BusyBars, { now: { at: NOW, cpuPct, memoryPct, memoryTotalBytes: 1, cores: 1 } })).match(/full</g) ?? []).length
    expect([bars(94, 89), bars(95, 89), bars(94, 90), bars(100, 100)]).toEqual([0, 1, 1, 2])
  })
})
