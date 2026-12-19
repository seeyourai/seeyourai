// An agent's own schedules at session start, and the missed-run check. Invented agent, temp folders, injected clock.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatGlance, glanceText, MAX_GLANCE_LINES, recordFired, scheduleGlance } from '../src/lib/bot/schedule-glance.ts'
import { upsertCheck } from '../src/lib/bot/schedule-check.ts'
import { schedulerDir, writeStore, type RunState } from '../src/lib/bot/schedule-runs.ts'
import { missedScheduleChecks } from '../src/lib/bot/skill-checks.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function setup(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'syai-glance-')))
  temps.push(root)
  const botDir = join(root, 'helperbot')
  await mkdir(join(botDir, 'schedules'), { recursive: true })
  for (const [n, t] of Object.entries(files)) await writeFile(join(botDir, 'schedules', n), t)
  return { home: join(root, 'home'), botDir, agent: 'helperbot' }
}

const at = (iso: string) => new Date(iso).getTime()
const monthly = '---\ncron: 0 9 7 * *\n---\n# Check demo flights\nLook at the demo fares.\n'

describe('schedule glance', () => {
  test('lists name, words, purpose and last fire; skips files with no cron', async () => {
    const o = await setup({ 'flights.md': monthly, 'note.md': '---\nat: 2027-01-01 09:00\n---\nOnce.\n' })
    recordFired(o.home, o.agent, 'flights', at('2026-12-07T14:00:00Z'))
    const e = scheduleGlance({ ...o, now: at('2026-12-12T12:00:00Z') })
    expect(e.map(x => x.name)).toEqual(['flights'])
    expect(e[0]!.purpose).toBe('Check demo flights')
    expect(e[0]!.missedSlot).toBeNull()
    const text = formatGlance(e)
    expect(text).toContain('flights: ')
    expect(text).toContain('last fired 2026-12-07')
    expect(text).not.toContain('MISSED')
  })

  test('a slot that passed after the last fire is missed; a late tick is not', async () => {
    const o = await setup({ 'flights.md': monthly })
    recordFired(o.home, o.agent, 'flights', at('2026-11-07T14:00:00Z'))
    const missed = scheduleGlance({ ...o, now: at('2026-12-12T12:00:00Z') })[0]!
    expect(missed.missedSlot).not.toBeNull()
    expect(formatGlance([missed])).toContain('MISSED')
    // the Dec 7 slot was only ten minutes ago: not missed yet
    const late = new Date(2026, 11, 7, 9, 10).getTime()
    expect(scheduleGlance({ ...o, now: late })[0]!.missedSlot).toBeNull()
  })

  test('never recorded is shown as such, not flagged', async () => {
    const o = await setup({ 'flights.md': monthly })
    const e = scheduleGlance({ ...o, now: at('2026-12-12T12:00:00Z') })[0]!
    expect(e.lastFired).toBeNull()
    expect(formatGlance([e])).toContain('not recorded')
    expect(e.missedSlot).toBeNull()
  })

  test('a paused schedule is not flagged', async () => {
    const o = await setup({ 'flights.md': monthly.replace('cron:', 'enabled: false\ncron:') })
    recordFired(o.home, o.agent, 'flights', at('2026-01-07T14:00:00Z'))
    expect(scheduleGlance({ ...o, now: at('2026-12-12T12:00:00Z') })[0]!.missedSlot).toBeNull()
  })

  test('capped, missed ones first, with "and N more"', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 20; i++) files[`s${String(i).padStart(2, '0')}.md`] = `---\ncron: 0 9 * * *\n---\nTask ${i}\n`
    const o = await setup(files)
    recordFired(o.home, o.agent, 's19', at('2026-12-01T14:00:00Z'))
    const text = formatGlance(scheduleGlance({ ...o, now: at('2026-12-12T12:00:00Z') }))
    expect(text.split('\n').length).toBeLessThanOrEqual(MAX_GLANCE_LINES)
    expect(text).toMatch(/and \d+ more/)
    expect(text.split('\n')[1]).toContain('s19')
  })

  test('a when: check that ran and found nothing covers its slot (no MISSED)', async () => {
    const o = await setup({ 'nightly.md': '---\ncron: 0 6 * * *\nwhen: test -f x\n---\nTidy up.\n' })
    recordFired(o.home, o.agent, 'nightly', at('2026-12-16T11:00:00Z'))
    const now = at('2026-12-17T15:00:00Z')
    const before = scheduleGlance({ ...o, now })[0]!
    expect(before.missedSlot).not.toBeNull()
    const due = at('2026-12-17T11:00:00Z')
    upsertCheck(o.home, o.agent, { id: 'c1', schedule: 'nightly', due, startedAt: due, state: 'nothing', finishedAt: due + 1000 }, now)
    const after = scheduleGlance({ ...o, now })[0]!
    expect(after.lastFired).toBe(due)
    expect(after.missedSlot).toBeNull()
    // a check that errored covers nothing
    upsertCheck(o.home, o.agent, { id: 'c1', schedule: 'nightly', due, startedAt: due, state: 'error', finishedAt: due + 1000 }, now)
    expect(scheduleGlance({ ...o, now })[0]!.missedSlot).not.toBeNull()
  })

  test('no schedules gives nothing; glanceText never throws', async () => {
    expect(formatGlance([])).toBe('')
    expect(glanceText({ home: '/nonexistent', agent: 'x', botDir: '/nonexistent' })).toBe('')
  })

  test('brain-check reports the missed run with a fix', async () => {
    const o = await setup({ 'flights.md': monthly })
    recordFired(o.home, o.agent, 'flights', at('2026-11-07T14:00:00Z'))
    const found = missedScheduleChecks({ home: o.home, botDir: o.botDir, builtIn: [], knows: () => true, now: at('2026-12-12T12:00:00Z') })
    expect(found).toHaveLength(1)
    expect(found[0]!.where).toBe('schedules/flights.md')
    expect(found[0]!.text).toContain('missed a run')
  })

  const manual = (o: { home: string; agent: string }, state: RunState, queuedAt: string) =>
    writeStore(schedulerDir(o.home, o.agent), { runs: [{ id: 'r1', schedule: 'flights', queuedAt: at(queuedAt), state, attempts: 1 }], alerts: [] })

  test('a manual run that finished after a missed slot clears the warning', async () => {
    const o = await setup({ 'flights.md': monthly })
    recordFired(o.home, o.agent, 'flights', at('2026-10-07T14:00:00Z'))
    const now = at('2026-12-12T12:00:00Z')
    expect(scheduleGlance({ ...o, now })[0]!.missedSlot).not.toBeNull()
    manual(o, 'processed', '2026-12-10T10:00:00Z')
    const e = scheduleGlance({ ...o, now })[0]!
    expect(e.missedSlot).toBeNull()
    expect(missedScheduleChecks({ home: o.home, botDir: o.botDir, builtIn: [], knows: () => true, now })).toHaveLength(0)
  })

  test('a manual run that failed, was lost or never arrived does not clear it', async () => {
    const o = await setup({ 'flights.md': monthly })
    recordFired(o.home, o.agent, 'flights', at('2026-10-07T14:00:00Z'))
    for (const state of ['failed', 'lost', 'missed'] as const) {
      manual(o, state, '2026-12-10T10:00:00Z')
      expect(scheduleGlance({ ...o, now: at('2026-12-12T12:00:00Z') })[0]!.missedSlot).not.toBeNull()
    }
  })

  test('a slot missed after the manual run still shows', async () => {
    const o = await setup({ 'flights.md': monthly })
    manual(o, 'processed', '2026-11-10T10:00:00Z')
    // the Dec 7 slot came after the manual run and never fired
    expect(scheduleGlance({ ...o, now: at('2026-12-12T12:00:00Z') })[0]!.missedSlot).not.toBeNull()
  })
})
