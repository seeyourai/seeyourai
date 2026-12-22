// Did the schedules run: the header line of a run, what a transcript says after it, and the
// missed slots of a cron (schedules/history.ts). Transcripts are example JSONL in temp
// folders; the clock is passed in.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSchedulePrompt } from '../src/schedules/run.ts'
import { gatherScheduleRuns } from '../src/schedules/list.ts'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { tickStamp } from '../src/lib/core/dates.ts'
import {
  emptyFileRuns, foldRecord, historyFold, HISTORY_CACHE_BYTES, HISTORY_DAYS, MISSED_GRACE_MS, NO_REPLY_MS, outcomeOf, parseRunMarker, QUIET_MS, readRuns, runsOf, scheduleHistory, stampTime,
  type FileRun,
} from '../src/schedules/history.ts'
import { nodeTranscriptFs, TranscriptCache, type TranscriptFs } from '../src/lib/claude/transcript-cache.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { describeRunView, lastDayLine, took } from '../src/ui/format.ts'
import { mkdtempSync } from './tmp'

const MIN = 60_000
const DAY = 86_400_000
/** Local noon: the slots of "0 9 * * *" are 09:00 local, whatever the machine's zone. */
const NOW = new Date(2026, 0, 8, 12, 0).getTime()
const at9 = (daysAgo: number) => new Date(2026, 0, 8 - daysAgo, 9, 0).getTime()

// --- what Claude Code writes ---------------------------------------------------------

const iso = (ms: number) => new Date(ms).toISOString()
const header = (name: string, due: number, id?: string) => buildSchedulePrompt(name, 'Write the brief.', tickStamp(new Date(due)), id)
const typed = (name: string, due: number, t = due + 2000) =>
  ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: `\n\n<pasted_content id="1c97">\n${header(name, due)}\n</pasted_content>` }, timestamp: iso(t) })
const envelope = (name: string, due: number, id: string) =>
  `<channel source="scheduler" schedule="${name}" id="${id}" attempt="1" ts="${iso(due)}">\n${header(name, due)}\n</channel>`
const channel = (name: string, due: number, id: string, t = due + 2000) =>
  ({ type: 'user', isMeta: true, origin: { kind: 'channel', server: 'scheduler' }, message: { role: 'user', content: envelope(name, due, id) }, timestamp: iso(t) })
const midTurn = (name: string, due: number, t = due + 2000) =>
  ({ type: 'attachment', attachment: { type: 'queued_command', prompt: header(name, due), origin: { kind: 'human' } }, timestamp: iso(t) })
const says = (t: number, stop: string | null = 'end_turn', extra: object = {}) =>
  ({ type: 'assistant', message: { role: 'assistant', stop_reason: stop, content: [{ type: 'text', text: 'done' }] }, timestamp: iso(t), ...extra })
const loggedOut = (t: number) =>
  ({ type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, message: { role: 'assistant', stop_reason: 'stop_sequence', model: '<synthetic>', content: [{ type: 'text', text: 'Login expired · Please run /login' }] }, timestamp: iso(t) })
const human = (text: string, t: number) => ({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text }, timestamp: iso(t) })
const toolResult = (t: number) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] }, timestamp: iso(t) })
const turnEnded = (t: number) => ({ type: 'system', subtype: 'turn_duration', durationMs: 1, timestamp: iso(t) })

function fold(...recs: object[]): FileRun[] {
  const f = emptyFileRuns()
  for (const r of recs) foldRecord(f, r as Record<string, unknown>)
  return runsOf(f)
}

describe('the header line', () => {
  test('typed, as run-schedule builds it, with and without a run id', () => {
    const due = at9(0)
    expect(parseRunMarker(header('brief', due))).toEqual({ schedule: 'brief', stamp: tickStamp(new Date(due)), id: null, way: 'typed' })
    expect(parseRunMarker(header('brief', due, 'mabc-01'))).toEqual({ schedule: 'brief', stamp: tickStamp(new Date(due)), id: 'mabc-01', way: 'typed' })
    expect(parseRunMarker(`\n\n<pasted_content id="1c97">\n${header('brief', due)}`)?.schedule).toBe('brief')
    expect(stampTime(tickStamp(new Date(due)))).toBe(due)
  })

  test('a channel message names the schedule and the run', () => {
    expect(parseRunMarker(envelope('brief', at9(0), 'mabc-02'))).toEqual({ schedule: 'brief', stamp: tickStamp(new Date(at9(0))), id: 'mabc-02', way: 'channel' })
    // An envelope without the header line still says which schedule.
    expect(parseRunMarker('<channel source="scheduler" schedule="brief" id="x">\ndo it\n</channel>')).toEqual({ schedule: 'brief', stamp: null, id: 'x', way: 'channel' })
  })

  test('a quote of one, a mail envelope or a task note is not a run', () => {
    expect(parseRunMarker(`what does ${header('brief', at9(0))} mean?`)).toBeNull()
    expect(parseRunMarker(`<task-notification>\n<output>${header('brief', at9(0))}</output>`)).toBeNull()
    expect(parseRunMarker('<channel source="mail" from="x">[scheduled-tick] Time to run the "brief" schedule</channel>')).toBeNull()
  })
})

describe('what follows a run', () => {
  test('ran: answered, and the turn finished, with its duration', () => {
    const due = at9(1)
    const [run] = fold(typed('brief', due), says(due + 30_000, 'tool_use'), toolResult(due + 40_000), says(due + 2000 + 134_000))
    expect(outcomeOf(run!, NOW)).toMatchObject({ outcome: 'ran', durationMs: 134_000, way: 'typed', due: iso(due) })
  })

  test('the turn_duration record also ends it', () => {
    const due = at9(1)
    const [run] = fold(typed('brief', due), says(due + 9000, 'tool_use'), turnEnded(due + 12_000))
    expect(outcomeOf(run!, NOW)).toMatchObject({ outcome: 'ran', durationMs: 10_000 })
  })

  test('error: the answer IS an error, matched on its structure', () => {
    const due = at9(1)
    const [run] = fold(typed('brief', due), loggedOut(due + 3000))
    expect(outcomeOf(run!, NOW)).toMatchObject({ outcome: 'error', error: 'Login expired · Please run /login', errorKind: 'authentication_failed' })
    // Text that only talks about the error is an ordinary reply.
    const [ok] = fold(typed('brief', due), { ...says(due + 3000), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'error: "authentication_failed"' }] } })
    expect(outcomeOf(ok!, NOW).outcome).toBe('ran')
  })

  test('no reply: the session went on without answering it, or nothing came for a while', () => {
    const due = at9(1)
    const [skipped] = fold(typed('brief', due), human('hello?', due + 10 * MIN), says(due + 11 * MIN))
    expect(outcomeOf(skipped!, NOW).outcome).toBe('no-reply')
    const [silent] = fold(typed('brief', due))
    expect(outcomeOf(silent!, due + NO_REPLY_MS - MIN).outcome).toBe('running')
    expect(outcomeOf(silent!, due + 2000 + NO_REPLY_MS).outcome).toBe('no-reply')
  })

  test('answered but never finished: running while busy, then it stopped', () => {
    const due = at9(1)
    const [run] = fold(typed('brief', due), says(due + 60_000, 'tool_use'))
    expect(outcomeOf(run!, due + 5 * MIN).outcome).toBe('running')
    expect(outcomeOf(run!, due + 60_000 + QUIET_MS)).toMatchObject({ outcome: 'error', error: 'it stopped before it finished' })
  })

  test('interrupted', () => {
    const due = at9(1)
    const [run] = fold(typed('brief', due), says(due + 5000, 'tool_use'), { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, timestamp: iso(due + 6000) })
    expect(outcomeOf(run!, NOW)).toMatchObject({ outcome: 'error', error: 'it was interrupted' })
  })

  test('a channel run and a run taken into a running turn', () => {
    const due = at9(1)
    const [ch] = fold(channel('brief', due, 'mabc-03'), says(due + 9000))
    expect(outcomeOf(ch!, NOW)).toMatchObject({ outcome: 'ran', way: 'channel' })
    // Mid-turn: the turn that was running goes on, and its end is the run's end.
    const runs = fold(human('fix the tests', due - MIN), says(due, 'tool_use'), midTurn('brief', due), says(due + 4000, 'tool_use'), says(due + 9000))
    expect(runs).toHaveLength(1)
    expect(outcomeOf(runs[0]!, NOW)).toMatchObject({ outcome: 'ran', durationMs: 7000 })
  })

  test('two runs that came together share their turn', () => {
    const due = at9(1)
    const runs = fold(typed('brief', due, due + 1000), typed('digest', due, due + 2000), says(due + 9000))
    expect(runs.map(r => [r.schedule, outcomeOf(r, NOW).outcome])).toEqual([['brief', 'ran'], ['digest', 'ran']])
  })

  test("a sub-agent's records are not the session's", () => {
    const due = at9(1)
    const [run] = fold(typed('brief', due), { ...says(due + 3000), isSidechain: true })
    expect(run!.repliedMs).toBeUndefined()
  })
})

describe('reading transcripts', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'syai-schedhist-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const put = (file: string, ...recs: object[]) => appendFileSync(join(dir, file), recs.map(r => JSON.stringify(r) + '\n').join(''))

  test('only what was appended is read, and a reply that lands later updates the run', async () => {
    const cache = new TranscriptCache(historyFold)
    const due = at9(0)
    put('s.jsonl', human('hi', due - 3 * DAY), says(due - 3 * DAY + 1000), typed('brief', due))
    let [run] = await readRuns(dir, due + 5 * MIN, cache)
    expect(outcomeOf(run!, due + 5 * MIN).outcome).toBe('running')
    put('s.jsonl', says(due + 70_000))
    ;[run] = await readRuns(dir, due + 5 * MIN, cache)
    expect(outcomeOf(run!, due + 5 * MIN)).toMatchObject({ outcome: 'ran', durationMs: 68_000 })
  })

  test('a resumed session copies the run into a second file: one run', async () => {
    const due = at9(2)
    put('a.jsonl', typed('brief', due), says(due + 9000))
    put('b.jsonl', typed('brief', due), says(due + 9000), human('next', due + DAY))
    const runs = await readRuns(dir, NOW, new TranscriptCache(historyFold))
    expect(runs).toHaveLength(1)
  })

  // Ten bots, each with an every-minute schedule: a week is 100,800 runs. The dashboard's cache
  // holds them all, so the next poll reads nothing.
  test('a week of every-minute runs on ten bots stays cached between polls', async () => {
    let opens = 0
    const fs: TranscriptFs = { stat: nodeTranscriptFs.stat, open: p => { opens++; return nodeTranscriptFs.open(p) } }
    const cache = new TranscriptCache(historyFold, { maxFiles: 1024, maxWeight: HISTORY_CACHE_BYTES, fs })
    const minutes = HISTORY_DAYS * 1440
    const dirs: string[] = []
    for (let b = 0; b < 10; b++) {
      const d = join(dir, `bot${b}`)
      mkdirSync(d)
      const lines: string[] = []
      for (let i = minutes; i > 0; i--) {
        const due = NOW - i * MIN
        lines.push(JSON.stringify(typed('tick', due, due + 1000)), JSON.stringify(says(due + 3000)))
      }
      writeFileSync(join(d, 's.jsonl'), lines.join('\n') + '\n')
      dirs.push(d)
    }
    for (const d of dirs) expect(await readRuns(d, NOW, cache)).toHaveLength(minutes)
    expect(opens).toBe(10)
    for (const d of dirs) expect(await readRuns(d, NOW + MIN, cache)).toHaveLength(minutes - 1)
    expect(opens).toBe(10) // nothing was evicted, so nothing was read again
    const [run] = await readRuns(dirs[0]!, NOW + MIN, cache)
    expect(run).toEqual({ schedule: 'tick', stamp: tickStamp(new Date(NOW - (minutes - 1) * MIN)), id: null, way: 'typed', startMs: NOW - (minutes - 1) * MIN + 1000, lastMs: NOW - (minutes - 1) * MIN + 3000, repliedMs: NOW - (minutes - 1) * MIN + 3000, endMs: NOW - (minutes - 1) * MIN + 3000, closed: true })
  })

  test('a finished run keeps its rare fields: a run id, an error, a stamp that is not a time', () => {
    const due = at9(0)
    const runs = fold(
      channel('brief', due, 'mabc-01'), loggedOut(due + 3000),
      { ...typed('odd', due), message: { role: 'user', content: '[scheduled-tick soon] Time to run the "odd" schedule' } }, says(due + 9000),
    )
    expect(runs).toEqual([
      { schedule: 'brief', stamp: tickStamp(new Date(due)), id: 'mabc-01', way: 'channel', startMs: due + 2000, lastMs: due + 3000, repliedMs: due + 3000, error: 'Login expired · Please run /login', errorKind: 'authentication_failed', closed: true },
      { schedule: 'odd', stamp: 'soon', id: null, way: 'typed', startMs: due + 2000, lastMs: due + 9000, repliedMs: due + 9000, endMs: due + 9000, closed: true },
    ])
  })

  test('older than the window, and a missing folder: nothing', async () => {
    put('old.jsonl', typed('brief', NOW - 9 * DAY), says(NOW - 9 * DAY + 5000))
    expect(await readRuns(dir, NOW, new TranscriptCache(historyFold))).toEqual([])
    expect(await readRuns(join(dir, 'none'), NOW)).toEqual([])
  })
})

describe('missed slots', () => {
  const ran = (daysAgo: number): FileRun => ({ schedule: 'brief', stamp: tickStamp(new Date(at9(daysAgo))), id: null, way: 'typed', startMs: at9(daysAgo) + 2000, repliedMs: at9(daysAgo) + 5000, endMs: at9(daysAgo) + 60_000, lastMs: at9(daysAgo) + 60_000, closed: true })

  test('a slot with no run is missed; the last 24 hours are tallied apart', () => {
    const runs = [ran(0), ran(1), ran(3), ran(4), ran(5), ran(6)] // day 2 missing
    const [h] = scheduleHistory([{ name: 'brief', cron: '0 9 * * *' }], runs, NOW, 7)
    expect(h!.counts).toEqual({ ran: 6, running: 0, noReply: 0, error: 0, missed: 1 })
    expect(h!.lastDay).toEqual({ ran: 1, running: 0, noReply: 0, error: 0, missed: 0 })
    expect(h!.last).toMatchObject({ outcome: 'ran', at: iso(at9(0) + 2000) })
    expect(h!.recent.find(v => v.outcome === 'missed')?.at).toBe(iso(at9(2)))
  })

  test('not before the schedule existed, not inside the grace period, not for a manual schedule', () => {
    const born = at9(1) - MIN
    const [h] = scheduleHistory([{ name: 'brief', cron: '0 9 * * *', bornMs: born }], [], NOW, 7)
    expect(h!.counts.missed).toBe(2)
    const [fresh] = scheduleHistory([{ name: 'brief', cron: '0 9 * * *' }], [], at9(0) + MISSED_GRACE_MS - MIN, 1)
    expect(fresh!.counts.missed).toBe(0)
    const [manual] = scheduleHistory([{ name: 'brief', cron: null }], [ran(1)], NOW, 7)
    expect(manual!.counts).toMatchObject({ ran: 1, missed: 0 })
  })

  test('not before its start date, nor after its end date', () => {
    const day = (n: number) => { const d = new Date(at9(n)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
    const missed = (more: object) => scheduleHistory([{ name: 'trip', cron: '0 9 * * *', bornMs: at9(6) - MIN, ...more }], [], NOW, 7)[0]!.counts.missed
    const all = missed({})
    expect(all).toBeGreaterThan(3)
    expect(missed({ starts: day(-4) })).toBe(0)
    expect(missed({ starts: day(1) })).toBe(2)
    expect(missed({ ends: day(2) })).toBe(all - 2)
  })

  test('a header with no time counts for the slot it came in', () => {
    const loose = { ...ran(0), stamp: null }
    const [h] = scheduleHistory([{ name: 'brief', cron: '0 9 * * *', bornMs: at9(0) - MIN }], [loose], NOW, 1)
    expect(h!.counts).toMatchObject({ ran: 1, missed: 0 })
  })

  test('days is bounded to the history kept', () => {
    const [h] = scheduleHistory([{ name: 'brief', cron: '0 9 * * *' }], [], NOW, 30)
    expect(h!.counts.missed).toBe(7)
  })
})

describe('the words on the page', () => {
  test('each outcome', () => {
    const now = NOW
    expect(took(134_000)).toBe('2m 14s')
    expect(took(45_000)).toBe('45s')
    expect(describeRunView({ outcome: 'ran', at: iso(now - 2 * 3600_000), durationMs: 134_000 }, now)).toEqual({ mark: '✓', tone: 'ok', text: 'ran 2h 0m ago · took 2m 14s' })
    expect(describeRunView({ outcome: 'no-reply', at: iso(now - 3600_000) }, now).text).toBe('no reply · sent 1h 0m ago')
    expect(describeRunView({ outcome: 'error', at: iso(now - 60_000), error: 'Login expired' }, now).text).toBe('error: Login expired · 1m ago')
    expect(describeRunView({ outcome: 'missed', at: iso(now - 5 * 3600_000) }, now)).toMatchObject({ mark: '○', text: 'missed · was due 5h 0m ago' })
    expect(lastDayLine({ ran: 4, running: 0, noReply: 0, error: 0, missed: 1 })).toBe('Last 24 h: 4 of 5 ran')
    expect(lastDayLine({ ran: 0, running: 0, noReply: 0, error: 0, missed: 0 })).toBe('Last 24 h: nothing was due')
  })
})

describe('GET /api/schedules/runs', () => {
  let base: string
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'syai-schedruns-'))
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  // helperbot: "brief" ran this morning, "digest" was sent and never answered, "backup" never came.
  function example(): { botsDir: string; projects: string; now: number } {
    const botsDir = join(base, 'bots')
    const dir = join(botsDir, 'helperbot')
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
    for (const [name, cron] of [['brief', '0 9 * * *'], ['digest', '0 10 * * *'], ['backup', '0 3 * * *']]) {
      writeFileSync(join(dir, 'schedules', `${name}.md`), `---\ncron: "${cron}"\n---\nDo ${name}.\n`)
    }
    // A clock a day and a half after the files appeared, at local 12:00.
    const born = statSync(join(dir, 'schedules', 'brief.md'))
    const d = new Date((born.birthtimeMs > 0 ? born.birthtimeMs : born.mtimeMs) + 2 * DAY)
    d.setHours(12, 0, 0, 0)
    const now = d.getTime()
    const today = (h: number) => new Date(d).setHours(h, 0, 0, 0)
    const projects = join(base, 'projects')
    const tdir = join(projects, escapeCwd(dir))
    mkdirSync(tdir, { recursive: true })
    const recs = [typed('brief', today(9)), says(today(9) + 136_000), typed('digest', today(10))]
    writeFileSync(join(tdir, 'session.jsonl'), recs.map(r => JSON.stringify(r) + '\n').join(''))
    return { botsDir, projects, now }
  }

  test('each schedule has its last run, and the last 24 hours are summed', async () => {
    const { botsDir, projects, now } = example()
    const r = await gatherScheduleRuns({ botsDir, hasSession: async () => true, now: new Date(now), claudeProjectsDir: projects })
    expect(r.days).toBe(7)
    const bot = r.bots[0]!
    const last = Object.fromEntries(bot.schedules.map(s => [s.name, s.last?.outcome]))
    expect(last).toEqual({ backup: 'missed', brief: 'ran', digest: 'no-reply' })
    expect(bot.schedules.find(s => s.name === 'brief')!.last!.durationMs).toBe(134_000)
    expect(r.lastDay).toMatchObject({ ran: 1, noReply: 1, missed: 1 })
    expect(lastDayLine(r.lastDay)).toMatch(/^Last 24 h: 1 of \d ran$/)
  })

  test('the route answers, bounded in days and filtered by bot', async () => {
    const { botsDir, projects } = example()
    const was = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = join(projects, '..')
    // projectsRoot() is <CLAUDE_CONFIG_DIR>/projects.
    try {
      const get = async (q: string) => {
        const url = new URL(`http://127.0.0.1/api/schedules/runs${q}`)
        const res = await insightRoutes(new Request(url.href), url, {} as never, { botsDir, hasSession: async () => true, remote: {} as never })
        return (await res!.json()) as { days: number; bots: { bot: string }[] }
      }
      expect((await get('?days=99')).days).toBe(7)
      expect((await get('?days=1')).days).toBe(1)
      expect((await get('?bot=helperbot')).bots.map(b => b.bot)).toEqual(['helperbot'])
      expect((await get('?bot=nobody')).bots).toEqual([])
    } finally {
      if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = was
    }
  })
})
