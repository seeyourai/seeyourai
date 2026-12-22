// A queued job does not wait for ever; a question in plain text is not "done"; Ctrl-C detaches; a sleeping worker is
// warned about at submit; one displayStatus reads old and new records the same. Invented names, an injected clock,
// no sleeps.
import { awayWarning, detachedLine, statusLine } from '../src/workers/job-words.ts'
import { describe, expect, test } from 'bun:test'
import { runJobCli } from '../src/workers/job-cli.ts'
import { noticeKind } from '../src/workers/job-notice.ts'
import { PACKAGE_TTL_MS } from '../src/link/agent-package.ts'
import { claim, finish, newJob, QUEUE_TTL_MS, seenLine, sweep, type Job } from '../src/workers/job-store.ts'
import { displayStatus, endsWithQuestion, statusWords, withRunRecord } from '../src/workers/run-record.ts'
import { jobWords } from '../src/ui/run-now.ts'
import { runState } from '../src/ui/run-rows.ts'

const T0 = Date.UTC(2026, 11, 12, 19, 5, 0)
const H = 3_600_000
const W = 'demo-linux'
const queued = (o: Partial<Parameters<typeof newJob>[0]> = {}): Job => newJob({ id: 'j-abc123', worker: W, prompt: 'x', ...o }, T0)
const running = (): Job => {
  const c = claim(queued(), W, 'h', T0 + 1)
  if (!c.ok) throw new Error(c.error)
  return c.job
}
const ended = (j: Job, result: string, extra: Partial<Parameters<typeof finish>[2]> = {}): Job => {
  const r = finish(j, W, { status: 'done', result, exitCode: 0, ...extra }, T0 + 5000)
  if (!r.ok) throw new Error(r.error)
  return r.job
}

describe('a queued job expires', () => {
  test('the default is 3 hours', () => {
    expect(QUEUE_TTL_MS).toBe(PACKAGE_TTL_MS)
    const j = queued()
    expect(sweep(j, T0 + 3 * H, true, null).status).toBe('queued')
    const out = sweep(j, T0 + 3 * H + 1, true, null)
    expect(out).toMatchObject({ status: 'failed', outcome: 'failed' })
    expect(out.reason).toBe('no worker took it in 3h: no worker connected')
  })
  test('it names the worker and when it was last seen', () => {
    const out = sweep(queued(), T0 + 3 * H + 1, true, T0 + 3 * H + 1 - (2 * H + 10 * 60_000))
    expect(out.reason).toBe('no worker took it in 3h: demo-linux last seen 2h 10m ago')
    expect(seenLine(W, T0 - 5 * 60_000, T0)).toBe('demo-linux last seen 5m ago')
  })
  test('a shorter or longer wait is honoured, never over 24 hours', () => {
    const short = queued({ queueTimeoutSec: 600 })
    expect(short.queueTimeoutSec).toBe(600)
    expect(sweep(short, T0 + 600_000, true).status).toBe('queued')
    expect(sweep(short, T0 + 600_001, true).reason).toBe('no worker took it in 10m: no worker connected')
    expect(queued({ queueTimeoutSec: 99 * 3600 }).queueTimeoutSec).toBe(24 * 3600)
  })
  test('a claimed job is not a queued one: the clock of the queue stops when a worker takes it', () => {
    expect(sweep({ ...running(), beatAt: T0 + 4 * H }, T0 + 4 * H + 1000, true).status).toBe('claimed')
  })
})

describe('a question in plain text is not a clean "done"', () => {
  test('without the done tool, a result that ends on a question is flagged', () => {
    expect(ended(running(), 'I changed the page. Which colour do you want?').unansweredQuestion).toBe(true)
    expect(ended(running(), 'Painted it teal.').unansweredQuestion).toBeUndefined()
    expect(endsWithQuestion('Which colour?')).toBe(true)
  })
  test('not flagged when it asked through the ask tool, or ended blocked', () => {
    const asked = { ...running(), questions: [{ id: 'q1', text: 'which?', at: T0 }] } as unknown as Job
    expect(ended(asked, 'Which colour?').unansweredQuestion).toBeUndefined()
    expect(ended(running(), 'Which colour?', { blocked: true }).unansweredQuestion).toBeUndefined()
  })
  test('a failed job is not flagged', () => {
    const r = finish(running(), W, { status: 'failed', result: 'Why?', exitCode: 1 }, T0 + 5000)
    expect(r.ok && r.job.unansweredQuestion).toBeFalsy()
  })
  test('job list, job status, the run state and the card line all say so', () => {
    const j = ended(running(), 'Which colour?')
    expect(statusWords(j)).toBe('done, ended asking a question')
    expect(statusLine(j)).toContain('j-abc123  done, ended asking a question  on demo-linux')
    expect(runState(withRunRecord(j))).toEqual({ text: 'Done, ended asking a question', tone: 'warn' })
    expect(jobWords(j, T0 + 9000)).toStartWith('Done, ended asking a question on demo-linux')
    expect(statusWords(ended(running(), 'Done.'))).toBe('done')
  })
})

describe('Ctrl-C on an attached run', () => {
  const routes = (calls: string[]) => async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url)
    calls.push(`${init?.method ?? 'GET'} ${u.pathname}`)
    if (u.pathname === '/api/jobs') return Response.json({ job: queued() }, { status: 201 })
    return new Promise<Response>(() => {}) // a long poll that never answers
  }
  test('prints how to look at or stop the job and exits 130', async () => {
    const out: string[] = []
    const hook: { press: (() => void) | null } = { press: null }
    let unhooked = false
    const run = runJobCli(['run', '--on', W, 'do it'], {
      home: '/h', port: 1, env: {}, cwd: '/', write: s => { out.push(s) }, owner: async () => 'ours' as const, fetch: routes([]), now: () => T0, waitS: 0,
      onInterrupt: h => { hook.press = h; return () => { unhooked = true } },
    })
    while (!hook.press) await Promise.resolve() // yield until the run has hooked in
    hook.press()
    expect(await run).toBe(130)
    expect(out.join('')).toContain(`${detachedLine('j-abc123')}\n`)
    expect(detachedLine('j-abc123')).toBe('detached; the job is still running: seeyourai job status j-abc123 · seeyourai job cancel j-abc123')
    expect(unhooked).toBe(true)
  })
})

describe('--queue-timeout and a sleeping worker', () => {
  const run = async (args: string[], made: Job, after?: Job) => {
    const out: string[] = []
    const bodies: Record<string, unknown>[] = []
    const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      const u = new URL(url)
      if (u.pathname === '/api/jobs') { bodies.push(JSON.parse(String(init?.body))); return Response.json({ job: made }, { status: 201 }) }
      const j = after ?? made
      return Response.json({ job: j, events: [], next: 0 })
    }
    const err: string[] = []
    const code = await runJobCli(args, { home: '/h', port: 1, env: {}, cwd: '/', write: s => { out.push(s) }, writeErr: s => { err.push(s) }, owner: async () => 'ours' as const, fetch, now: () => T0, waitS: 0 })
    return { code, text: out.join(''), err: err.join(''), bodies }
  }
  test('the flag rides in the body; over 24h or under 10s is refused', async () => {
    const r = await run(['run', '--on', W, '--queue-timeout', '45m', '--detach', 'x'], queued())
    expect(r.bodies[0]).toMatchObject({ queueTimeoutSec: 2700 })
    const long = await run(['run', '--on', W, '--queue-timeout', '24h', '--detach', 'x'], queued())
    expect(long.bodies[0]).toMatchObject({ queueTimeoutSec: 86400 })
    for (const bad of ['25h', '5s', 'soon']) {
      const b = await run(['run', '--on', W, '--queue-timeout', bad, '--detach', 'x'], queued())
      expect(b.code).toBe(1)
      expect(b.bodies).toEqual([])
    }
  })
  test('an expired queued job ends an attached run with exit 1 and the reason line', async () => {
    const dead = sweep(queued(), T0 + 3 * H + 1, true, T0 - 60_000)
    const r = await run(['run', '--on', W, 'x'], queued(), dead)
    expect(r.code).toBe(1)
    expect(r.text).toContain('failed: no worker took it in 3h: demo-linux last seen')
  })
  test('a worker that is not connected is named before following, with when it gives up', async () => {
    const away = { ...queued(), workerAway: { lastSeen: T0 - 2 * H } } as Job
    expect(awayWarning(away, T0)).toBe('demo-linux last seen 2h ago; queued until it connects (gives up after 3h)')
    expect(awayWarning({ ...away, queueTimeoutSec: 1800 } as Job, T0)).toContain('gives up after 30m')
    expect(awayWarning({ ...queued(), workerAway: { lastSeen: null } } as Job, T0)).toContain('demo-linux not seen since this computer started; queued until it connects')
    expect(awayWarning(queued(), T0)).toBeNull()
    const done = { ...away, status: 'done' } as Job
    const r = await run(['run', '--on', W, 'x'], away, done)
    expect(r.text.indexOf('queued until it connects')).toBeGreaterThanOrEqual(0)
    expect(r.text.indexOf('queued until it connects')).toBeLessThan(r.text.indexOf('--- output from worker'))
    const detached = await run(['run', '--on', W, '--detach', 'x'], away)
    expect(detached.err).toContain('queued until it connects')
    expect(detached.text).toBe('j-abc123\n')
  })
})

describe('one displayStatus', () => {
  const legacy = { status: 'cancelled', reason: 'timed out after 1800s' }
  test('a legacy timeout cancel reads as failed, a real cancel stays cancelled', () => {
    expect(displayStatus(legacy)).toBe('failed')
    expect(displayStatus({ status: 'cancelled', reason: 'cancelled' })).toBe('cancelled')
    expect(displayStatus({ status: 'failed', reason: 'timed out after 60s' })).toBe('failed')
    expect(displayStatus({ status: 'done' })).toBe('done')
  })
  test('the CLI, the dashboard record, the notice and the run box read an old record like a new one', () => {
    const old = { ...queued(), ...legacy, endedAt: T0 + 1 } as Job
    const fresh = { ...queued(), status: 'failed', reason: 'timed out after 1800s', endedAt: T0 + 1 } as Job
    expect(statusLine(old)).toContain('failed (timed out after 1800s)')
    expect(withRunRecord(old).outcome).toBe('failed')
    expect(withRunRecord(old).outcome).toBe(withRunRecord(fresh).outcome)
    expect(noticeKind(old, [])).toBe(noticeKind(fresh, []))
    expect(jobWords(old, T0)).toStartWith('Failed on demo-linux')
  })
})
