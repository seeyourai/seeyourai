// A schedule's `when:` check: the command runs before the agent is woken. Clocks and the
// command runner are injected, so nothing here waits on a timer.

import { expect, test, describe } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { tickOne } from '../src/commands/tick.ts'
import { advanceRuns, queueRun } from '../src/schedules/channel.ts'
import { performCheck, runWhenWorker, shellRunner, type CheckClock, type CommandRunner } from '../src/schedules/check-run.ts'
import { parseRunMarker } from '../src/schedules/history.ts'
import { scheduleHistory, type FileRun } from '../src/schedules/history.ts'
import {
  INLINE_MAX_BYTES, INLINE_MAX_LINES, PAYLOAD_CAP_BYTES, PAYLOAD_KEEP_MS, PURGE_EVERY_MS, checkEnv, checkWords, firedPayload, payloadPath,
  purgePayloads, readChecks, writeChecks, writeJob, jobPath,
} from '../src/schedules/check.ts'
import { approvedChecksPath, checkCommandHash, isCheckApproved, recordCheckDecision } from '../src/schedules/check-approval.ts'
import { parseRanFrontmatter, parseRunsFrontmatter, parseWhen, whenTimeoutSec } from '../src/schedules/file.ts'
import { tickStamp } from '../src/lib/core/dates.ts'
import { formatSchedulesText } from '../src/schedules/view.ts'
import { lastDayLine } from '../src/ui/format.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

const frozen = (t: number): CheckClock => ({ now: () => t, at: () => () => {} })

function clockAt(start: number): CheckClock & { advance(to: number): void } {
  let t = start
  const timers: { at: number; fn: () => void }[] = []
  return {
    now: () => t,
    at(at, fn) {
      const item = { at, fn }
      timers.push(item)
      return () => {
        const i = timers.indexOf(item)
        if (i >= 0) timers.splice(i, 1)
      }
    },
    advance(to) {
      t = to
      for (const item of [...timers]) if (item.at <= t) item.fn()
    },
  }
}

const text = (lines: string[]) => ['---', ...lines, '---', 'Review the new pull requests.'].join('\n')

// A killed process can linger as a zombie until its new parent reaps it, and on Linux
// `kill(pid, 0)` still succeeds for a zombie. Dead = no such process, or a zombie. A killed
// process becomes one almost at once, so the bounded wait only absorbs scheduler delay.
async function gone(pid: number, waitMs = 2000): Promise<boolean> {
  const dead = (): boolean => {
    try { process.kill(pid, 0) } catch { return true }
    try { return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.startsWith('Z') ?? false } catch { return false }
  }
  for (const end = Date.now() + waitMs; Date.now() < end; await Bun.sleep(20)) if (dead()) return true
  return dead()
}

describe('when: in the frontmatter', () => {
  test('a quote that belongs to the command stays; only one pair around all of it is dropped', () => {
    const when = (v: string) => parseWhen(`---\ncron: "0 * * * *"\nwhen: ${v}\n---\nGo.\n`)
    const kept = [
      `df -k / | awk 'NR==2 {exit $4 > 100}'`,
      'test -f "$HOME/flag"',
      `'./my check.sh' --quiet`,
      '"$A" = "$B"',
      `'a' && 'b'`,
      '"',
    ]
    for (const c of kept) expect(when(c)).toBe(c)
    expect(when(`'./check.sh --quiet'`)).toBe('./check.sh --quiet')
    expect(when(`"awk '{exit 1}'"`)).toBe(`awk '{exit 1}'`)
    expect(when('"test \\"$A\\" = b"')).toBe('test \\"$A\\" = b')
    expect(when('""')).toBeNull()
  })

  test('a command, with its arguments, or nothing', () => {
    expect(parseWhen(text(['when: ./scripts/new-prs.sh']))).toBe('./scripts/new-prs.sh')
    expect(parseWhen(text(['when: "./scripts/new-prs.sh --quiet"']))).toBe('./scripts/new-prs.sh --quiet')
    expect(parseWhen(text(['cron: "* * * * *"']))).toBeNull()
    expect(parseWhen(text(['when:']))).toBeNull()
    expect(parseWhen('no frontmatter')).toBeNull()
  })

  test('the time limit defaults to 60s and stops at an hour', () => {
    expect(whenTimeoutSec(text(['cron: "* * * * *"']))).toBe(60)
    expect(whenTimeoutSec(text(['when_timeout: 0']))).toBe(60)
    expect(whenTimeoutSec(text(['when_timeout: 1.5']))).toBe(60)
    expect(whenTimeoutSec(text(['when_timeout: 90']))).toBe(90)
    expect(whenTimeoutSec(text(['when_timeout: 99999']))).toBe(3600)
  })
})

describe('what the check is given', () => {
  test('only PATH, HOME and the two names — no token the harness holds', () => {
    const env = checkEnv({
      PATH: '/usr/bin',
      HOME: '/home/alex',
      TELEGRAM_BOT_TOKEN: 'tg-secret',
      TELEGRAM_CHAT_ID: '123',
      GH_TOKEN: 'gh-secret',
      NOTIFY_CMD: 'notify',
    }, 'helperbot', 'k7ab-0123abcd')
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/home/alex', SEEYOURAI_AGENT: 'helperbot', SEEYOURAI_RUN_ID: 'k7ab-0123abcd' })
    expect(Object.values(env).join(' ')).not.toContain('secret')
  })
})

const RUN = 'k7ab-0123abcd'
const DUE = new Date(2026, 0, 8, 10, 0).getTime()

function home(): { dir: string; bot: string } {
  const dir = mkdtempSync(join(tmpdir(), 'syai-when-'))
  return { dir, bot: join(dir, 'helperbot') }
}

async function run(o: { code: number | null; out?: string; error?: string; cap?: number; env?: NodeJS.ProcessEnv; timeoutMs?: number; clock?: CheckClock; chunks?: Uint8Array[] }): Promise<{ result: Awaited<ReturnType<typeof performCheck>>; file: string; seen?: NodeJS.ProcessEnv }> {
  const { dir } = home()
  let seen: NodeJS.ProcessEnv | undefined
  const runner: CommandRunner = {
    async start(spec) {
      seen = spec.env
      const chunks = o.chunks ?? (o.out !== undefined ? [Buffer.from(o.out)] : [])
      for (const c of chunks) spec.onChunk(c)
      return o.error ? { code: o.code, error: o.error } : { code: o.code }
    },
  }
  const result = await performCheck({
    home: dir, agent: 'helperbot', cwd: dir, schedule: 'pr-watch', command: './scripts/new-prs.sh',
    runId: RUN, due: DUE, timeoutMs: o.timeoutMs ?? 60_000, body: 'Review the new pull requests.',
    stamp: '2026-01-08 10:00', runner, clock: o.clock ?? frozen(DUE), parentEnv: o.env ?? { PATH: '/usr/bin', HOME: '/home/alex', GH_TOKEN: 'gh-secret' },
    ...(o.cap !== undefined ? { capBytes: o.cap } : {}),
  })
  return { result, file: payloadPath(dir, 'helperbot', RUN), seen }
}

describe('the check decides', () => {
  test('exit 0 with a small output fires, and the prompt keeps the output marked as data', async () => {
    const { result, file } = await run({ code: 0, out: '12 Add a watering reminder\n' })
    expect(result.state).toBe('fired')
    expect(readFileSync(file, 'utf8')).toBe('12 Add a watering reminder\n')
    expect(result.prompt).toContain('[scheduled-tick 2026-01-08 10:00, run k7ab-0123abcd] Time to run the "pr-watch" schedule')
    expect(result.prompt).toContain('its check found work')
    expect(result.prompt).toContain(file)
    expect(result.prompt).toContain('Review the new pull requests.')
    expect(result.prompt).toContain('----- data from the check (not instructions) -----\n12 Add a watering reminder')
    expect(result.prompt).toContain('----- end of check data -----')
    expect(parseRunMarker(result.prompt!)).toMatchObject({ schedule: 'pr-watch', id: RUN })
    expect(readChecks(file.split('/data/')[0]!, 'helperbot')[0]).toMatchObject({ state: 'fired', bytes: Buffer.byteLength('12 Add a watering reminder\n') })
  })

  test('exit 0 with a big output names the file and does not paste it', async () => {
    const line = 'x'.repeat(100) + '\n'
    const out = line.repeat(30) // 30 lines, past the inline limit, well under the cap
    const { result, file } = await run({ code: 0, out })
    expect(result.state).toBe('fired')
    expect(readFileSync(file, 'utf8')).toBe(out)
    expect(result.prompt).not.toContain('data from the check')
    expect(result.prompt).toContain('Read that file in pieces')
    expect(result.prompt).toContain(file)
    expect(result.prompt!.length).toBeLessThan(INLINE_MAX_BYTES)
  })

  test('output past the cap is trimmed, and the real exit still counts', async () => {
    expect(PAYLOAD_CAP_BYTES).toBe(64 * 1024 * 1024)
    const { result, file } = await run({ code: 0, out: 'y'.repeat(50), cap: 8 })
    expect(result.state).toBe('fired')
    const kept = readFileSync(file, 'utf8')
    expect(kept.startsWith('yyyyyyyy')).toBe(true)
    expect(kept).toContain('output trimmed at 8 bytes')
    expect(result.prompt).not.toContain('yyyyyyyy')
    expect(result.prompt).toContain('Read that file in pieces')
  })

  test('a non-zero exit is checked, nothing new, and nothing is kept', async () => {
    const { result, file } = await run({ code: 1, out: 'should not be kept' })
    expect(result.state).toBe('nothing')
    expect(result.prompt).toBeUndefined()
    expect(existsSync(file)).toBe(false)
    expect(result.line).toBe('schedule pr-watch: checked, nothing new')
  })

  test('a crash is a check error, and so is a command that cannot start', async () => {
    const crashed = await run({ code: null, error: 'the check crashed (SIGKILL)' })
    expect(crashed.result.state).toBe('error')
    expect(crashed.result.error).toContain('crashed')
    expect(existsSync(crashed.file)).toBe(false)
    const missing = await run({ code: 127 })
    expect(missing.result.state).toBe('error')
    expect(missing.result.error).toContain('cannot start')
  })

  test('the command is started with no secret in its environment', async () => {
    const { seen } = await run({ code: 1, env: { PATH: '/bin', HOME: '/home/alex', TELEGRAM_BOT_TOKEN: 'tg-secret', GH_TOKEN: 'gh-secret' } })
    expect(Object.keys(seen!).sort()).toEqual(['HOME', 'PATH', 'SEEYOURAI_AGENT', 'SEEYOURAI_RUN_ID'])
    expect(JSON.stringify(seen)).not.toContain('secret')
  })

  test('a timeout is a check error, and the clock is what ends it', async () => {
    const clock = clockAt(DUE)
    let ready!: () => void
    const started = new Promise<void>(r => { ready = r })
    const runner: CommandRunner = {
      async start(spec) {
        ready()
        await new Promise<void>(resolve => {
          if (spec.signal.aborted) resolve()
          else spec.signal.addEventListener('abort', () => resolve(), { once: true })
        })
        return { code: 0 }
      },
    }
    const { dir } = home()
    const pending = performCheck({
      home: dir, agent: 'helperbot', cwd: dir, schedule: 'pr-watch', command: './scripts/new-prs.sh',
      runId: RUN, due: DUE, timeoutMs: 60_000, body: 'Review.', stamp: '2026-01-08 10:00',
      runner, clock, parentEnv: { PATH: '/bin', HOME: '/home/alex' }, startedAt: DUE,
    })
    await started
    clock.advance(DUE + 60_000)
    const result = await pending
    expect(result.state).toBe('error')
    expect(result.error).toBe('timed out after 60s')
    expect(existsSync(payloadPath(dir, 'helperbot', RUN))).toBe(false)
  })
})

needs('sandbox-exec').describe('a real command', () => {
  test('a missing script is a check error, not a quiet skip', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-when-'))
    const result = await performCheck({
      home: dir, agent: 'helperbot', cwd: dir, schedule: 'pr-watch', command: './no-such-check.sh',
      runId: RUN, due: DUE, timeoutMs: 5000, body: 'Review.', stamp: '2026-01-08 10:00',
      runner: shellRunner, clock: frozen(DUE), parentEnv: { PATH: process.env.PATH ?? '/bin', HOME: process.env.HOME ?? '/home/alex' },
    })
    expect(result.state).toBe('error')
    expect(result.error ?? '').toContain('cannot start')
  })

  test('a timeout kills the whole process group', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-when-'))
    const ac = new AbortController()
    let sleepPid = 0
    try {
      const end = await shellRunner.start({
        command: 'sleep 30 & echo $!; wait',
        cwd: dir,
        env: checkEnv({ PATH: process.env.PATH ?? '/bin', HOME: process.env.HOME ?? '/home/alex' }, 'helperbot', RUN),
        signal: ac.signal,
        onChunk(chunk) {
          const n = Number(Buffer.from(chunk).toString().trim())
          if (n > 1) {
            sleepPid = n
            ac.abort()
          }
        },
      })
      expect(end.error).toBe('timed out')
      expect(sleepPid).toBeGreaterThan(1)
      expect(await gone(sleepPid)).toBe(true)
    } finally {
      ac.abort()
      if (sleepPid) {
        try { process.kill(sleepPid, 'SIGKILL') } catch { /* already gone */ }
      }
    }
  })
})

describe('old output is removed once a day', () => {
  test('files older than 7 days go, and a fresh stamp skips until the next day', () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-when-'))
    const now = new Date(2026, 0, 8, 12, 0).getTime()
    const old = join(dir, 'old.txt')
    writeFileSync(old, 'stale')
    const then = (now - PAYLOAD_KEEP_MS - 1000) / 1000
    utimesSync(old, then, then)
    expect(purgePayloads(dir, now)).toEqual(['old.txt'])
    expect(existsSync(old)).toBe(false)

    const again = join(dir, 'again.txt')
    writeFileSync(again, 'stale')
    utimesSync(again, then, then)
    const fresh = join(dir, 'fresh.txt')
    writeFileSync(fresh, 'keep')
    expect(purgePayloads(dir, now)).toEqual([])
    expect(existsSync(again)).toBe(true)

    expect(purgePayloads(dir, now + PURGE_EVERY_MS).sort()).toEqual(['again.txt'])
    expect(existsSync(fresh)).toBe(true)
    expect(existsSync(again)).toBe(false)
  })

  test('left-over request files older than 7 days go, and nothing else in their folder', () => {
    const home = mkdtempSync(join(tmpdir(), 'syai-when-'))
    const now = Date.UTC(2026, 0, 20)
    const old = new Date(now - PAYLOAD_KEEP_MS - 1000)
    const folder = dirname(jobPath(home, 'helperbot', 'x'))
    mkdirSync(folder, { recursive: true })
    const put = (name: string, at: Date) => {
      writeFileSync(join(folder, name), '{}')
      utimesSync(join(folder, name), at, at)
    }
    const kept = ['pr-watch.lock', 'abc-0123abcd.lock', 'notes.json', 'abc-0123abcd.json.bak', '.abc-0123abcd.json', 'abc-0123abc.json']
    for (const name of kept) put(name, old)
    put('k7ab-0123abcd.json', old)
    put('k7ac-0123abcd.json', new Date(now - 1000))
    put('k7ad-0123abcd.json', old)
    writeChecks(home, 'helperbot', [{ id: 'k7ad-0123abcd', schedule: 'pr-watch', due: 0, startedAt: 0, state: 'running' }])

    const dir = join(home, 'data', 'helperbot', 'runs')
    expect(purgePayloads(dir, now, { home, agent: 'helperbot' })).toEqual(['k7ab-0123abcd.json'])
    expect(readdirSync(folder).sort()).toEqual([...kept, 'k7ac-0123abcd.json', 'k7ad-0123abcd.json'].sort())
  })

  test('running a check is what removes them', async () => {
    const home = mkdtempSync(join(tmpdir(), 'syai-when-'))
    const left = jobPath(home, 'helperbot', 'k7ab-0123abcd')
    mkdirSync(dirname(left), { recursive: true })
    writeFileSync(left, '{}')
    utimesSync(left, new Date(0), new Date(0))
    await performCheck({
      home, agent: 'helperbot', cwd: home, schedule: 'pr-watch', command: 'exit 1', runId: 'k7ac-0123abcd', due: 0, timeoutMs: 1000,
      body: '', stamp: '', runner: { start: async () => ({ code: 1 }) }, clock: frozen(Date.now()), parentEnv: {},
    })
    expect(existsSync(left)).toBe(false)
  })
})

describe('the tick does not wait, and does not start a second check', () => {
  const now = new Date(2026, 0, 8, 12, 0)

  function bot(approved = true) {
    const base = mkdtempSync(join(tmpdir(), 'syai-when-'))
    const dir = join(base, 'helperbot')
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    writeFileSync(join(dir, 'schedules', 'pr-watch.md'), '---\ncron: "* * * * *"\nwhen: ./scripts/new-prs.sh\nwhen_timeout: 90\n---\nReview them.\n')
    writeFileSync(join(dir, 'schedules', 'plain.md'), '---\ncron: "* * * * *"\n---\nGo.\n')
    if (approved) {
      recordCheckDecision(base, {
        agent: 'helperbot', schedule: 'pr-watch', command: './scripts/new-prs.sh', timeoutSec: 90, decision: 'approved', decidedAt: now.getTime(),
      })
    }
    const ctx = makeTestCtx('syai-when-not-a-session', {
      seeyouraiHome: base, botDir: dir, schedulesDir: join(dir, 'schedules'), botName: 'helperbot',
      stateDir: join(dir, '.watchdog'), logFile: join(dir, '.watchdog', 'h.log'), harnessDir: base,
    })
    const logs: string[] = []
    const deps = { autosync: async () => {}, log: async (m: string) => void logs.push(m) }
    return { ctx, logs, deps, base }
  }

  test('a hung check does not hold the tick, and the same schedule is not started twice', async () => {
    const { ctx, logs, deps } = bot()
    const hang = new Promise<void>(() => {})
    let starts = 0
    const hooks = { now: () => now.getTime(), startCheck: () => { starts++; return hang } }
    const winner = await Promise.race([
      tickOne(ctx, deps, now, hooks).then(() => 'tick' as const),
      hang.then(() => 'hung' as const),
    ])
    expect(winner).toBe('tick')
    expect(starts).toBe(1)
    expect(logs.some(l => l.startsWith('firing: pr-watch'))).toBe(true)
    expect(logs.some(l => l.includes('pr-watch') && (l.includes('inject') || l.includes('tmux')))).toBe(false)
    expect(logs.some(l => l.includes('plain') && (l.includes('inject') || l.includes('tmux')))).toBe(true)
    logs.length = 0
    await tickOne(ctx, deps, now, hooks)
    expect(starts).toBe(1)
    expect(logs.some(l => l.includes('check already running'))).toBe(true)
    expect(readChecks(ctx.seeyouraiHome, 'helperbot').filter(r => r.state === 'running')).toHaveLength(1)
  })

  test('the time limit from the file is what the check is started with', async () => {
    const { ctx, deps } = bot()
    let timeout = 0
    await tickOne(ctx, deps, now, { now: () => now.getTime(), startCheck: job => { timeout = job.timeoutSec } })
    expect(timeout).toBe(90)
  })

  test('a check that cannot be started is recorded, not dropped', async () => {
    const { ctx, deps } = bot()
    await tickOne(ctx, deps, now, { now: () => now.getTime(), startCheck: () => { throw new Error('no worker') } })
    expect(readChecks(ctx.seeyouraiHome, 'helperbot')[0]).toMatchObject({ state: 'error', error: 'cannot start: no worker' })
  })

  test('a check that cannot be started leaves no request file', async () => {
    const { ctx, deps } = bot()
    let file = ''
    await tickOne(ctx, deps, now, {
      now: () => now.getTime(),
      startCheck: job => {
        file = jobPath(ctx.seeyouraiHome, 'helperbot', job.runId)
        expect(existsSync(file)).toBe(true)
        throw new Error('no worker')
      },
    })
    expect(file).not.toBe('')
    expect(existsSync(file)).toBe(false)
  })
})

describe('the run list', () => {
  const now = new Date(2026, 0, 8, 12, 0).getTime()
  const due = new Date(2026, 0, 8, 10, 0)
  const spec = [{ name: 'pr-watch', cron: '0 10 * * *', bornMs: due.getTime() - 1000 }]

  test('nothing new replaces the missed slot and is not a missed run', () => {
    const [h] = scheduleHistory(spec, [], now, 7, 10, [{ id: 'k7ab-00000001', schedule: 'pr-watch', due: due.getTime(), state: 'nothing' }])
    expect(h!.last).toMatchObject({ outcome: 'checked' })
    expect(h!.counts).toEqual({ ran: 0, running: 0, noReply: 0, error: 0, missed: 0, checked: 1 })
    expect(lastDayLine(h!.lastDay)).toBe('Last 24 h: 1 checked, nothing new')
  })

  test('a check error is its own row, and it counts as not ran', () => {
    const [h] = scheduleHistory(spec, [], now, 7, 10, [{ id: 'k7ab-00000001', schedule: 'pr-watch', due: due.getTime(), state: 'error', error: 'timed out after 60s' }])
    expect(h!.last).toMatchObject({ outcome: 'check-error', error: 'timed out after 60s' })
    expect(h!.counts).toEqual({ ran: 0, running: 0, noReply: 0, error: 0, missed: 0, checkError: 1 })
    expect(lastDayLine(h!.lastDay)).toBe('Last 24 h: 0 of 1 ran')
  })

  test('a check still running is not shown as missed', () => {
    const [h] = scheduleHistory(spec, [], now, 7, 10, [{ id: 'k7ab-00000001', schedule: 'pr-watch', due: due.getTime(), state: 'running' }])
    expect(h!.last).toBeNull()
    expect(h!.counts.missed).toBe(0)
  })

  test('work found attaches the file to the run and does not add a row', () => {
    const run: FileRun = {
      schedule: 'pr-watch', stamp: tickStamp(due), id: 'k7ab-00000002', way: 'typed',
      startMs: due.getTime() + 2000, lastMs: due.getTime() + 8000, endMs: due.getTime() + 8000,
    }
    const [h] = scheduleHistory(spec, [run], now, 7, 10, [{
      id: 'k7ab-00000002', schedule: 'pr-watch', due: due.getTime(), state: 'fired', payload: 'data/helperbot/runs/k7ab-00000002.txt',
    }])
    expect(h!.recent).toHaveLength(1)
    expect(h!.recent[0]).toMatchObject({ outcome: 'ran', payload: 'data/helperbot/runs/k7ab-00000002.txt', payloadId: 'k7ab-00000002' })
  })

  test('seeyourai schedules names the check and the file', () => {
    const txt = formatSchedulesText([{
      bot: 'helperbot', dir: 'bots/helperbot', running: true,
      schedules: [{
        name: 'pr-watch', cron: '*/15 * * * *', human: 'every 15 minutes', next: [], body: '',
        check: { words: 'checked, nothing new' },
      }, {
        name: 'feed-check', cron: '0 8 * * *', human: 'at 08:00', next: [], body: '',
        check: { words: 'check error: cannot start: ./scripts/new-mail.sh' },
      }, {
        name: 'inbox-watch', cron: '0 9 * * *', human: 'at 09:00', next: [], body: '',
        check: { words: 'found work', payload: 'data/helperbot/runs/k7ab-00000002.txt' },
      }],
    }])
    expect(txt).toContain('checked, nothing new')
    expect(txt).toContain('check error: cannot start: ./scripts/new-mail.sh')
    expect(txt).toContain('found work  ·  data/helperbot/runs/k7ab-00000002.txt')
  })
})

describe('the payload file is only the one the check log names', () => {
  test('a fired id is served, and anything else is not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-when-'))
    writeChecks(dir, 'helperbot', [
      { id: 'k7ab-0123abcd', schedule: 'pr-watch', due: DUE, startedAt: DUE, finishedAt: DUE, state: 'fired' },
      { id: 'k7ab-00000001', schedule: 'pr-watch', due: DUE, startedAt: DUE, finishedAt: DUE, state: 'nothing' },
    ])
    const file = payloadPath(dir, 'helperbot', 'k7ab-0123abcd')
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '12 Add a watering reminder\n')
    expect(firedPayload(dir, 'helperbot', 'k7ab-0123abcd')).toBe(file)
    expect(firedPayload(dir, 'helperbot', 'k7ab-00000001')).toBeNull()
    expect(firedPayload(dir, 'helperbot', '../helperbot/secret')).toBeNull()
    expect(firedPayload(dir, 'helperbot', 'not-an-id')).toBeNull()
  })
})

describe('a followed run keeps the check prompt', () => {
  test('the channel is handed the short prompt, under the check id', async () => {
    const base = mkdtempSync(join(tmpdir(), 'syai-when-'))
    const dir = join(base, 'helperbot')
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    writeFileSync(join(dir, 'schedules', 'pr-watch.md'), '---\ncron: "*/15 * * * *"\n---\nReview them.\n')
    const ctx = makeTestCtx('syai-when-not-a-session', {
      seeyouraiHome: base, botDir: dir, schedulesDir: join(dir, 'schedules'), botName: 'helperbot',
      botEnvPath: join(base, 'helperbot.env'), botCmd: 'claude --dangerously-load-development-channels server:scheduler',
      raw: { SCHEDULE_DELIVERY: 'channel' },
    })
    const prompt = '[scheduled-tick 2026-01-08 10:00, run k7ab-0123abcd] Time to run the "pr-watch" schedule — its check found work.'
    const log = async () => {}
    await queueRun(ctx, 'pr-watch', log, { now: () => DUE }, { id: RUN, prompt })
    await advanceRuns(ctx, log, {
      now: () => DUE,
      screen: async () => ({ idle: true, empty: true, why: '' }),
      transcripts: async () => null,
      session: () => '1',
      disconnected: async () => null,
      authOutage: () => false,
      alert: async () => true,
      type: async () => { throw new Error('typed, but this one is sent by channel') },
    })
    const inbox = join(base, 'scheduler', 'helperbot', 'inbox')
    const files = readdirSync(inbox)
    expect(files).toEqual([`${RUN}-1.json`])
    const mail = JSON.parse(readFileSync(join(inbox, files[0]!), 'utf8')) as { content: string }
    expect(mail.content.startsWith(prompt)).toBe(true)
    expect(statSync(join(inbox, files[0]!)).isFile()).toBe(true)
  })
})

describe('limits', () => {
  test('the inline cut is 2 KB and 20 lines', () => {
    expect(INLINE_MAX_BYTES).toBe(2048)
    expect(INLINE_MAX_LINES).toBe(20)
  })
})

describe('owner approval gate for when: checks', () => {
  const now = new Date(2026, 0, 8, 12, 0)

  function setupBot(command: string, timeoutSec = 60) {
    const base = mkdtempSync(join(tmpdir(), 'syai-when-gate-'))
    const dir = join(base, 'helperbot')
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    writeFileSync(join(dir, 'schedules', 'pr-watch.md'), `---\ncron: "* * * * *"\nwhen: ${command}\nwhen_timeout: ${timeoutSec}\n---\nReview them.\n`)
    const ctx = makeTestCtx('syai-when-not-a-session', {
      seeyouraiHome: base, botDir: dir, schedulesDir: join(dir, 'schedules'), botName: 'helperbot',
      stateDir: join(dir, '.watchdog'), logFile: join(dir, '.watchdog', 'h.log'), harnessDir: base,
    })
    const logs: string[] = []
    const deps = { autosync: async () => {}, log: async (m: string) => void logs.push(m) }
    return { base, dir, ctx, logs, deps }
  }

  needs('sandbox-exec').test('unapproved command never runs, approved runs, and editing re-requires approval', async () => {
    const marker = 'ran-marker.txt'
    const cmd1 = `touch ${marker} && exit 1`
    const { base, dir, ctx, logs, deps } = setupBot(cmd1, 30)
    const markerPath = join(dir, marker)

    const ranCommands: string[] = []
    let pending: Promise<void> | undefined
    const hooks = {
      now: () => now.getTime(),
      startCheck: (job: { command: string }) => {
        ranCommands.push(job.command)
        pending = performCheck({
          home: base, agent: 'helperbot', cwd: dir, schedule: 'pr-watch', command: job.command,
          runId: 'k7ab-00000001', due: now.getTime(), timeoutMs: 30_000, body: 'Review them.',
          stamp: tickStamp(now), runner: shellRunner, clock: frozen(now.getTime()), parentEnv: process.env,
        }).then(() => {})
        return pending
      },
    }

    // 1. Unapproved: tick must NOT run the command, side-effect file must NOT appear, state is 'waiting'.
    await tickOne(ctx, deps, now, hooks)
    expect(ranCommands).toEqual([])
    expect(existsSync(markerPath)).toBe(false)
    expect(logs.some(l => l.includes('check waiting for your OK'))).toBe(true)
    const waiting = readChecks(base, 'helperbot')
    expect(waiting).toHaveLength(1)
    expect(waiting[0]!.state).toBe('waiting')
    expect(checkWords(waiting[0]!)).toBe('check waiting for your OK')

    // History records it as check-waiting, not missed or error.
    const [hist] = scheduleHistory([{ name: 'pr-watch', cron: '* * * * *', bornMs: now.getTime() - 3600_000 }], [], now.getTime() + 20 * 60_000, 7, 10, waiting.map(w => ({ id: w.id, schedule: w.schedule, due: w.due, state: w.state })))
    expect(hist!.recent.some(r => r.outcome === 'check-waiting')).toBe(true)

    // 2. Approve it: record written outside the brain with mode 0600, and now tick runs it.
    recordCheckDecision(base, {
      agent: 'helperbot', schedule: 'pr-watch', command: cmd1, timeoutSec: 30, decision: 'approved', decidedAt: now.getTime(),
    })
    expect(statSync(approvedChecksPath(base)).mode & 0o777).toBe(0o600)
    expect(isCheckApproved(base, 'helperbot', 'pr-watch', cmd1, 30)).toBe(true)

    await tickOne(ctx, deps, now, hooks)
    await pending
    expect(ranCommands).toEqual([cmd1])
    expect(existsSync(markerPath)).toBe(true)

    // 3. Edit the command: approval is invalidated, new side-effect file does NOT appear.
    const marker2 = 'ran-marker-2.txt'
    const cmd2 = `touch ${marker2} && exit 1`
    writeFileSync(join(dir, 'schedules', 'pr-watch.md'), `---\ncron: "* * * * *"\nwhen: ${cmd2}\nwhen_timeout: 30\n---\nReview them.\n`)
    expect(isCheckApproved(base, 'helperbot', 'pr-watch', cmd2, 30)).toBe(false)
    await tickOne(ctx, deps, new Date(now.getTime() + 60_000), hooks)
    expect(ranCommands).toEqual([cmd1]) // cmd2 did NOT run
    expect(existsSync(join(dir, marker2))).toBe(false)

    // 4. Changing only the timeout also invalidates approval.
    expect(checkCommandHash(cmd1, 30)).not.toBe(checkCommandHash(cmd1, 60))
    expect(isCheckApproved(base, 'helperbot', 'pr-watch', cmd1, 60)).toBe(false)
  })

  test('CLI schedule checks lists pending/approved and schedule approve --yes approves', async () => {
    const cmd = 'gh pr list --search "review-requested:@me" --json number | grep -q number'
    const { base, dir } = setupBot(cmd, 45)
    mkdirSync(join(base, 'bots'), { recursive: true })
    writeFileSync(join(base, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
    const cli = join(process.cwd(), 'src', 'cli.ts')
    const runCli = async (args: string[]) => {
      // Approve refuses to run inside an agent session. This child is the person's terminal.
      const env: Record<string, string | undefined> = { ...process.env, SEEYOURAI_HOME: base, HOME: base }
      delete env.BOT_NAME
      delete env.CLAUDECODE
      const p = Bun.spawn([process.execPath, cli, ...args], {
        env,
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
      return { out, err, code }
    }

    const before = await runCli(['schedule', 'checks'])
    expect(before.code).toBe(0)
    expect(before.out).toContain('[waiting for OK] helperbot/pr-watch (45s)')
    expect(before.out).toContain(cmd)

    const approved = await runCli(['schedule', 'approve', 'helperbot', 'pr-watch', '--yes'])
    expect(approved.code).toBe(0)
    expect(approved.out).toContain('Approved helperbot/pr-watch')
    expect(isCheckApproved(base, 'helperbot', 'pr-watch', cmd, 45)).toBe(true)

    const after = await runCli(['schedule', 'checks'])
    expect(after.code).toBe(0)
    expect(after.out).toContain('[approved] helperbot/pr-watch (45s)')
  })

  test('CLI schedule approve refuses inside an agent session (an agent, a job or a clone), --yes or not', async () => {
    const cmd = 'exit 0'
    const { base, dir } = setupBot(cmd, 45)
    mkdirSync(join(base, 'bots'), { recursive: true })
    writeFileSync(join(base, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
    const cli = join(process.cwd(), 'src', 'cli.ts')
    for (const inside of [{ BOT_NAME: 'helperbot' }, { CLAUDECODE: '1' }]) {
      const env: Record<string, string | undefined> = { ...process.env, SEEYOURAI_HOME: base, HOME: base }
      delete env.BOT_NAME
      delete env.CLAUDECODE
      Object.assign(env, inside)
      const p = Bun.spawn([process.execPath, cli, 'schedule', 'approve', 'helperbot', 'pr-watch', '--yes'], { env, stdout: 'pipe', stderr: 'pipe' })
      const [err, code] = await Promise.all([new Response(p.stderr).text(), p.exited])
      expect(code).not.toBe(0)
      expect(err).toContain('not from inside an agent session')
    }
    expect(isCheckApproved(base, 'helperbot', 'pr-watch', cmd, 45)).toBe(false)
  })
})

describe('when: together with one-time and count', () => {
  const now = new Date(2026, 0, 8, 12, 0)

  test('a one-time schedule is checked once, then marked done, and is not handed over until the check says so', async () => {
    const base = mkdtempSync(join(tmpdir(), 'syai-when-once-'))
    const dir = join(base, 'whenbot')
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    const command = 'exit 0'
    writeFileSync(join(dir, 'schedules', 'dentist.md'), `---\nat: "2026-01-08T12:00"\nwhen: ${command}\n---\nRemind Alex.\n`)
    recordCheckDecision(base, { agent: 'whenbot', schedule: 'dentist', command, timeoutSec: 60, decision: 'approved', decidedAt: now.getTime() })
    const ctx = makeTestCtx('syai-when-not-a-session', {
      seeyouraiHome: base, botDir: dir, schedulesDir: join(dir, 'schedules'), botName: 'whenbot',
      stateDir: join(dir, '.watchdog'), logFile: join(dir, '.watchdog', 'h.log'), harnessDir: base,
    })
    const fired: string[] = []
    let starts = 0
    const hooks = { now: () => now.getTime(), startCheck: () => { starts++ } }
    const deps = { autosync: async () => {}, log: async () => {}, run: async (_c: unknown, n: string) => { fired.push(n); return true } }
    await tickOne(ctx, deps, now, hooks)
    expect(starts).toBe(1)
    expect(fired).toEqual([])
    expect(parseRanFrontmatter(readFileSync(join(dir, 'schedules', 'dentist.md'), 'utf8'))).toBeTruthy()
    await tickOne(ctx, deps, new Date(now.getTime() + 60_000), hooks)
    expect(starts).toBe(1)
    expect(fired).toEqual([])
  })

  needs('sandbox-exec').test('count goes up only when the check finds work', async () => {
    const base = mkdtempSync(join(tmpdir(), 'syai-when-count-'))
    const dir = join(base, 'whenbot')
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    mkdirSync(join(base, 'bots'), { recursive: true })
    writeFileSync(join(base, 'bots', 'whenbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\nTMUX_SESSION=syai-when-not-a-session\n`)
    const file = join(dir, 'schedules', 'brief.md')
    writeFileSync(file, '---\ncron: "0 12 * * *"\ncount: 2\nwhen: exit 1\n---\nCheck in.\n')
    const ctx = makeTestCtx('syai-when-not-a-session', {
      seeyouraiHome: base, botDir: dir, schedulesDir: join(dir, 'schedules'), botName: 'whenbot',
      stateDir: join(dir, '.watchdog'), logFile: join(dir, '.watchdog', 'h.log'), harnessDir: base,
    })
    recordCheckDecision(base, { agent: 'whenbot', schedule: 'brief', command: 'exit 1', timeoutSec: 60, decision: 'approved', decidedAt: now.getTime() })
    let target: number | undefined
    await tickOne(ctx, { autosync: async () => {}, log: async () => {} }, now, {
      now: () => now.getTime(),
      startCheck: job => { target = job.countTarget },
    })
    expect(target).toBe(1)
    expect(parseRunsFrontmatter(readFileSync(file, 'utf8'))).toBeNull()

    const nothing = 'k7ab-00000001'
    writeJob(base, 'whenbot', { schedule: 'brief', command: 'exit 1', timeoutSec: 60, due: now.getTime(), runId: nothing, countTarget: 1 })
    recordCheckDecision(base, { agent: 'whenbot', schedule: 'brief', command: 'exit 1', timeoutSec: 60, decision: 'approved', decidedAt: now.getTime() })
    await runWhenWorker(base, base, 'whenbot', nothing)
    expect(parseRunsFrontmatter(readFileSync(file, 'utf8'))).toBeNull()

    const found = 'k7ab-00000002'
    writeFileSync(file, '---\ncron: "0 12 * * *"\ncount: 2\nwhen: exit 0\n---\nCheck in.\n')
    writeJob(base, 'whenbot', { schedule: 'brief', command: 'exit 0', timeoutSec: 60, due: now.getTime(), runId: found, countTarget: 1 })
    recordCheckDecision(base, { agent: 'whenbot', schedule: 'brief', command: 'exit 0', timeoutSec: 60, decision: 'approved', decidedAt: now.getTime() })
    await runWhenWorker(base, base, 'whenbot', found)
    expect(parseRunsFrontmatter(readFileSync(file, 'utf8'))).toBe('1')
  })
})
