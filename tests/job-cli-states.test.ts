// What `job status`, `job list` and a live `job run` say about a job's state: who can answer a blocked job, what a queued
// one waits for, local time with a zone, no doubled or generic reasons, the commits line once. Invented names; the zone is
// passed in and no test sleeps.
import { describe, expect, test } from 'bun:test'
import { aheadOf, blockedLines, questionLines, durationWords, localTime, resultWithoutCommitsNote, runJobCli, statusLine } from '../src/commands/job-cli.ts'
import { jobHeader } from '../src/lib/jobs/agent-package.ts'
import { newJob, type Job } from '../src/lib/jobs/job-store.ts'
import { openQuestions } from '../src/ui/job-detail.ts'
import { placedWords, sameQuestion, supersededBy, waitingQuestions, withRunRecord } from '../src/lib/jobs/run-record.ts'

const T0 = Date.UTC(2026, 11, 12, 19, 5, 0) // 14:05 in New York
const TZ = 'America/New_York'
const job = (o: Partial<Job> = {}): Job => ({ ...newJob({ id: 'j-abc123', worker: 'demo-linux', prompt: 'x' }, T0), ...o })
const ask = { id: 'q1', text: 'which one?', at: T0 } as unknown as NonNullable<Job['questions']>[number]

describe('status line', () => {
  test('local time with its zone, how long it took, the first line of the result', () => {
    expect(localTime(T0, TZ)).toBe('2026-12-12 14:05 EST')
    expect(durationWords(192_000)).toBe('3m 12s')
    const l = statusLine(job({ status: 'done', startedAt: T0 + 1000, endedAt: T0 + 193_000, result: '\nAdded the page.\nMore detail.' }), { tz: TZ })
    expect(l).toContain('j-abc123  done  on demo-linux  2026-12-12 14:05 EST  3m 12s')
    expect(l).toContain('"Added the page."')
    expect(l).not.toContain('More detail')
  })
  test('a running job counts up to now', () => {
    expect(statusLine(job({ status: 'running', startedAt: T0 }), { tz: TZ, now: T0 + 65_000 })).toContain('1m 05s')
  })
  test('no doubled "cancelled (cancelled)", no "failed (the job failed)"', () => {
    expect(statusLine(job({ status: 'cancelled', reason: 'cancelled' }), { tz: TZ })).toContain('j-abc123  cancelled  on')
    const generic = statusLine(job({ status: 'failed', reason: 'the job failed' }), { tz: TZ })
    expect(generic).not.toContain('the job failed')
    expect(statusLine(job({ status: 'failed', reason: 'the job failed' }), { tz: TZ, lastError: 'npm test:  3 failed' })).toContain('failed (npm test: 3 failed)')
    expect(statusLine(job({ status: 'failed', reason: 'timed out after 60s' }), { tz: TZ })).toContain('failed (timed out after 60s)')
  })
  test('a queued job says what it waits for', () => {
    expect(statusLine(job(), { tz: TZ, ahead: 'j-first1' })).toContain('queued (behind j-first1 on demo-linux)')
    expect(statusLine({ ...job(), workerAway: { lastSeen: null } } as Job, { tz: TZ, ahead: 'j-first1' })).toContain('queued (waiting for demo-linux to connect, not seen since this computer started)')
    // The worker's age is worked out from now, every time it is shown.
    const away = { ...job(), workerAway: { lastSeen: T0 - 3 * 60_000 } } as Job
    expect(statusLine(away, { tz: TZ, now: T0 })).toContain('(waiting for demo-linux to connect, last seen 3m ago)')
    expect(statusLine(away, { tz: TZ, now: T0 + 75 * 60_000 })).toContain('(waiting for demo-linux to connect, last seen 1h 18m ago)')
    const running = job({ id: 'j-run111', status: 'running' })
    const second = job({ id: 'j-two222', createdAt: T0 + 5 })
    expect(aheadOf(second, [running, second])).toBe('j-run111')
    expect(aheadOf(second, [job(), second])).toBe('j-abc123')
    expect(aheadOf(job(), [job()])).toBeUndefined()
  })
})

describe('a placement note shown later', () => {
  test('a note stored with an age (an older record) loses it, and the worker\'s state is put in the past', () => {
    const old = 'Best available: demo-linux, because it is not connected (last seen 3m ago), so the job waits in its queue until it is back'
    expect(placedWords(old)).toBe('Best available: demo-linux, because it was not connected when the job was placed, so the job waits in its queue until it is back')
    expect(placedWords(placedWords(old))).toBe(placedWords(old))
    expect(placedWords('Best available: demo-linux, because it has not connected yet, so the job waits')).toContain('it had not connected yet when the job was placed')
    expect(placedWords('Best available: demo-mac, because it is the least busy')).toBe('Best available: demo-mac, because it is the least busy')
  })
})

describe('a blocked job says how to answer', () => {
  test('an agent started it: who was told, and the exact command', () => {
    const l = blockedLines(job({ status: 'running', startedBy: 'helperbot', questions: [ask] }))
    expect(l).toEqual(['blocked: helperbot started this job and was told. It answers with: seeyourai job answer j-abc123 "…"'])
  })
  test('no agent started it: only the owner can answer', () => {
    const l = blockedLines(job({ status: 'running', startedByOwner: true, questions: [ask] }))[0]!
    expect(l).toContain('only the owner can answer, from the dashboard or a signed-in terminal')
    expect(l).toContain('seeyourai job answer j-abc123 "…"')
  })
  test('nothing when no question is open or the job ended', () => {
    expect(blockedLines(job({ status: 'running' }))).toEqual([])
    expect(blockedLines(job({ status: 'running', questions: [{ ...ask, answer: 'a' } as typeof ask] }))).toEqual([])
    expect(blockedLines(job({ status: 'done', questions: [ask] }))).toEqual([])
  })
})

describe('the CLI', () => {
  const fakeApi = (routes: Record<string, (u: URL) => unknown>) => async (url: string) => {
    const u = new URL(url)
    const r = routes[u.pathname]
    return r ? Response.json(r(u)) : Response.json({ error: 'no' }, { status: 404 })
  }
  const run = async (args: string[], routes: Record<string, (u: URL) => unknown>) => {
    const out: string[] = []
    const code = await runJobCli(args, { home: '/h', port: 1, env: {}, cwd: '/', write: s => { out.push(s) }, owner: async () => 'ours' as const, fetch: fakeApi(routes), tz: TZ, now: () => T0, waitS: 0 })
    return { code, text: out.join('') }
  }

  test('a dashboard that is up but slow is called busy, never "not running"; a cut connection says so, not a bare ECONNRESET', async () => {
    const say = async (o: Partial<Parameters<typeof runJobCli>[1]>) => {
      const out: string[] = []
      const code = await runJobCli(['list'], { home: '/h', port: 4300, env: {}, cwd: '/', write: s => { out.push(s) }, owner: async () => 'ours' as const, tz: TZ, now: () => T0, waitS: 0, ...o })
      return { code, text: out.join('') }
    }
    const busy = await say({ owner: async () => 'busy' as const })
    expect(busy.code).toBe(1)
    expect(busy.text).toContain('the dashboard on port 4300 is running but too busy to answer')
    expect(busy.text).not.toContain('not running')
    const reset = Object.assign(new Error('The socket connection was closed unexpectedly.'), { code: 'ECONNRESET' })
    const cut = await say({ fetch: async () => { throw reset } })
    expect(cut.text).toBe('seeyourai: the dashboard on port 4300 closed the connection before it answered GET /api/jobs (ECONNRESET): it is running but busy; try again in a minute\n')
    const gone = await say({ fetch: async () => { throw Object.assign(new Error('Unable to connect. Is the computer able to access the url?'), { code: 'ConnectionRefused' }) } })
    expect(gone.text).toContain('stopped while answering GET /api/jobs')
  })

  test('list is newest first and stops at --limit (default 20)', async () => {
    const jobs = Array.from({ length: 25 }, (_, i) => job({ id: `j-job${String(i).padStart(3, '0')}`, createdAt: T0 + i * 1000, status: 'done' }))
    const all = await run(['list'], { '/api/jobs': () => ({ jobs }) })
    const lines = all.text.trim().split('\n')
    expect(lines[0]).toStartWith('j-job024')
    expect(lines.filter(l => l.startsWith('j-')).length).toBe(20)
    expect(lines.at(-1)).toContain('5 older jobs not shown')
    const three = await run(['list', '--limit', '3'], { '/api/jobs': () => ({ jobs }) })
    expect(three.text.split('\n').filter(l => l.startsWith('j-')).length).toBe(3)
    expect((await run(['list', '--limit', '0'], { '/api/jobs': () => ({ jobs }) })).code).toBe(1)
  })

  test('status snapshot of a blocked job and of a failed one', async () => {
    const blocked = job({ status: 'running', startedAt: T0, startedBy: 'helperbot', questions: [ask], asked: [] })
    const s1 = await run(['status', 'j-abc123'], { '/api/jobs/j-abc123': () => ({ job: blocked }) })
    expect(s1.text).toContain('BLOCKED on 1 question')
    expect(s1.text).toContain('  blocked: helperbot started this job and was told. It answers with: seeyourai job answer j-abc123 "…"')
    const failed = job({ status: 'failed', reason: 'the job failed', startedAt: T0, endedAt: T0 + 5000 })
    const s2 = await run(['status', 'j-abc123'], { '/api/jobs/j-abc123': () => ({ job: failed }), '/api/jobs/j-abc123/events': () => ({ job: failed, events: [{ type: 'error', text: 'tests failed' }], next: 1 }) })
    expect(s2.text).toContain('failed (tests failed)')
  })

  test('status and logs take a clone id and show its job', async () => {
    const j = job({ status: 'running', startedAt: T0 })
    const routes = { '/api/instances': () => ({ instances: [{ id: 'i-0a1b2c3d', agent: 'gardenbot', job: 'j-abc123' }, { id: 'i-00000000', agent: 'gardenbot' }] }), '/api/jobs/j-abc123': () => ({ job: j }), '/api/jobs/j-abc123/events': () => ({ job: j, events: [], next: 0 }) }
    expect((await run(['status', 'i-0a1b2c3d'], routes)).text).toContain('j-abc123  running')
    expect((await run(['logs', 'i-0a1b2c3d'], routes)).text).toContain('j-abc123')
    expect((await run(['status', 'i-00000000'], routes)).code).toBe(1)
  })

  test('a finished repo job says "commits ready" and the failure reason once', async () => {
    const done = job({ status: 'done', bundle: { bytes: 1, commits: 2, sha256: 'x', branches: [], at: T0 }, result: 'All set.\n\n[2 commits came back with this job: seeyourai job fetch j-abc123]' })
    expect(resultWithoutCommitsNote(done)).toBe('All set.')
    const ev = (j: Job) => ({ '/api/jobs/j-abc123/events': () => ({ job: j, events: [], next: 0 }) })
    const a = await run(['logs', 'j-abc123', '--follow'], ev(done))
    expect(a.text.match(/2 commits ready/g)?.length).toBe(1)
    expect(a.text.match(/came back with this job/g)).toBeNull()
    const bad = job({ status: 'failed', reason: 'claude exited 1: no network', result: 'claude exited 1: no network' })
    const b = await run(['logs', 'j-abc123', '--follow'], ev(bad))
    expect(b.text.match(/claude exited 1: no network/g)?.length).toBe(1)
  })

  test('a live run tells who can answer, once', async () => {
    const blocked = job({ status: 'running', questions: [ask], startedByOwner: true })
    let n = 0
    const ended = job({ status: 'done', questions: [{ ...ask, answer: 'a' } as typeof ask], result: 'ok' })
    const r = await run(['logs', 'j-abc123', '--follow'], { '/api/jobs/j-abc123/events': () => ({ job: n++ < 2 ? blocked : ended, events: [], next: n }) })
    expect(r.text.match(/only the owner can answer/g)?.length).toBe(1)
  })
})

describe('the header of a repo job', () => {
  test('says commits on HEAD come back by themselves, even detached', () => {
    const h = jobHeader('helperbot', { now: T0, repo: true })
    expect(h).toContain('every commit on its HEAD comes back')
    expect(h).toContain('detached')
    expect(jobHeader('helperbot', { now: T0 })).not.toContain('HEAD')
  })
})

describe('questions when a job ends', () => {
  test('an unanswered question is open while the job runs and closed once it is done, failed or cancelled', () => {
    expect(questionLines(job({ status: 'running', questions: [ask] })).join('\n')).toContain('(open)')
    for (const status of ['done', 'failed', 'cancelled'] as const) {
      const text = questionLines(job({ status, questions: [ask] })).join('\n')
      expect(text).toContain('(unanswered, job ended)')
      expect(text).not.toContain('(open)')
    }
  })
})

describe('a job that reported it could not finish', () => {
  const blockedJob = () => job({ status: 'done', outcome: 'blocked', result: 'Could not reach the repo.', endedAt: T0 })
  test('shows as blocked, and exits non-zero', async () => {
    const { exitCodeFor } = await import('../src/lib/jobs/job-store.ts')
    expect(statusLine(blockedJob(), { tz: TZ })).toContain('j-abc123  blocked  on demo-linux')
    expect(exitCodeFor('done', 'blocked')).toBe(1)
    expect(exitCodeFor('done', 'done')).toBe(0)
    expect(exitCodeFor('done')).toBe(0)
  })
  test('a done job with no outcome stays done (no guessing from the text)', () => {
    expect(statusLine(job({ status: 'done', result: 'I could not do it.' }), { tz: TZ })).toContain('j-abc123  done  on')
  })
  test('the card note says it ended blocked', async () => {
    const { planCard } = await import('../src/lib/jobs/job-card.ts')
    const j = job({ status: 'done', outcome: 'blocked', result: 'Could not reach the repo.', card: { id: 'HELP-1', bot: 'helperbot' } } as Partial<Job>)
    const plan = planCard(j, [], T0)
    const text = plan?.actions.map(x => ('text' in x ? x.text : '')).join('\n') ?? ''
    expect(text).toContain('ended blocked')
    expect(text).not.toContain('proposes this card is done')
  })
})

describe('the final result is printed once', () => {
  test('events that only repeat the result are dropped', async () => {
    const { withoutResultEcho } = await import('../src/commands/job-cli.ts')
    const j = job({ status: 'done', result: 'All good.\n' })
    const ev = [{ type: 'text', text: 'working' }, { type: 'text', text: 'All good.' }, { type: 'tool', text: 'done: All good.' }, { type: 'error', text: 'All good.' }] as never[]
    expect(withoutResultEcho(ev, j).map(e => (e as { type: string }).type)).toEqual(['text', 'error'])
    expect(withoutResultEcho(ev, job({ status: 'running' }))).toHaveLength(4)
  })
})

describe('a question the job asked again', () => {
  const q = (id: string, text: string, answer?: string) => ({ id, text, askedAt: T0, ...(answer !== undefined ? { answer, answeredBy: 'helperbot' } : {}) }) as NonNullable<Job['questions']>[number]
  const first = 'Card DEMO-7 catalog question: the card says list the new puzzle in the Winter row (public), but the registry says new games stay internalOnly until the free account wall ships. Public or internalOnly?'
  const again = 'Card DEMO-7 catalog question: the card says list the new puzzle in the Winter row (public), but the registry says new games stay internalOnly until the free account wall ships. Which one, public or internalOnly?'

  test('answered as a near-duplicate, the first ask no longer blocks the job', () => {
    const j = job({ status: 'running', questions: [q('q1', first), q('q2', again, 'internalOnly')] })
    expect(sameQuestion(first, again)).toBe(true)
    expect(supersededBy(j.questions, j.questions![0]!)?.id).toBe('q2')
    expect(waitingQuestions(j)).toEqual([])
    expect(statusLine(j, { tz: TZ })).not.toContain('BLOCKED')
    expect((withRunRecord(j) as Job & { blocked?: true }).blocked).toBeUndefined()
    expect(blockedLines(j)).toEqual([])
    // The record keeps it as it was, marked superseded.
    expect(questionLines(j).join('\n')).toContain('(superseded: the job asked it again as q2, which is answered)')
  })

  test('an alarm is never superseded, however close the answered question that follows it', () => {
    const j = job({ status: 'running', questions: [
      { ...q('q1', 'What is the password for the staging database admin account?'), alarm: true },
      q('q2', 'What is the name for the staging database admin account?', 'dbadmin'),
    ] })
    expect(supersededBy(j.questions, j.questions![0]!)).toBeUndefined()
    expect(waitingQuestions(j).map(x => x.id)).toEqual(['q1'])
    expect(openQuestions(j).map(x => x.id)).toEqual(['q1']) // still in "Waiting on you" on the dashboard
    expect(statusLine(j, { tz: TZ })).toContain('BLOCKED on 1 question')
    expect((withRunRecord(j) as Job & { blocked?: true }).blocked).toBe(true)
    expect(questionLines(j).join('\n')).toContain('q1 ALARM (asked for a secret)')
    expect(questionLines(j).join('\n')).toContain('    (open)')
  })

  test('a question that differs in one word that matters is not the same question', () => {
    expect(sameQuestion('Should I delete the prod database? yes/no', 'Should I delete the staging database? yes/no')).toBe(false)
    const j = job({ status: 'running', questions: [q('q1', 'Should I delete the prod database? yes/no'), q('q2', 'Should I delete the staging database? yes/no', 'yes')] })
    expect(waitingQuestions(j).map(x => x.id)).toEqual(['q1'])
    expect(statusLine(j, { tz: TZ })).toContain('BLOCKED on 1 question')
  })

  test('a different question answered later leaves the first one blocking', () => {
    const j = job({ status: 'running', questions: [q('q1', first), q('q2', 'Should the button on the results screen be blue or green?', 'blue')] })
    expect(waitingQuestions(j).map(x => x.id)).toEqual(['q1'])
    expect(statusLine(j, { tz: TZ })).toContain('BLOCKED on 1 question')
    expect((withRunRecord(j) as Job & { blocked?: true }).blocked).toBe(true)
  })

  test('an unanswered ask again supersedes nothing', () => {
    const j = job({ status: 'running', questions: [q('q1', first), q('q2', again)] })
    expect(statusLine(j, { tz: TZ })).toContain('BLOCKED on 2 questions')
  })
})
