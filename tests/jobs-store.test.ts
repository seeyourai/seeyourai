// Jobs on worker computers, the pure parts (docs/WORKERS.md): every state a job can be in, what
// cancel does in each, a lost worker, a timeout, repeated and oversized event batches, and what
// gets written on a card (notes and links only, joined, at most once a minute).

import { describe, expect, test } from 'bun:test'
import {
  CANCEL_GRACE_MS, claim, cleanEvent, dialsOf, exitCodeFor, finish, HEARTBEAT_LOST_MS, MAX_EVENT_BYTES, MAX_JOB_EVENT_BYTES, newJob,
  requestCancel, sweep, takeEvents, type Job, type JobEvent,
} from '../src/workers/job-store.ts'
import { cardBrief, NOTE_EVERY_MS, planCard } from '../src/workers/job-card.ts'
import { runLine } from '../src/ui/run-rows.ts'
import { linksIn, parseStreamLine } from '../src/workers/stream-events.ts'

const T0 = 1_700_000_000_000
const W = 'worker-box'
const queued = (o: Partial<Parameters<typeof newJob>[0]> = {}) => newJob({ id: 'j-abc123', worker: W, prompt: 'build it', ...o }, T0)
const ok = <T>(s: { ok: true; job: T } | { ok: false; error: string }): T => {
  if (!s.ok) throw new Error(s.error)
  return s.job
}
const claimed = (o?: Partial<Parameters<typeof newJob>[0]>) => ok(claim(queued(o), W, 'hash', T0 + 1000))
const running = (o?: Partial<Parameters<typeof newJob>[0]>) => ok(takeEvents(claimed(o), W, 1, [{ type: 'progress', text: 'hi' }], T0 + 2000)).job

describe('a local model costs nothing', () => {
  test('an ollama job that reports a cost is stored without one, tokens kept', () => {
    const d = ok(finish(running({ harness: 'ollama' }), W, { status: 'done', costUsd: 0.05, tokens: { input: 10, output: 5 } }, T0 + 9))
    expect(d.costUsd).toBeUndefined()
    expect(d.tokens).toMatchObject({ input: 10, output: 5 })
    expect(runLine(d)).toContain('free (local)')
    expect(ok(finish(running(), W, { status: 'done', costUsd: 0.05 }, T0 + 9)).costUsd).toBe(0.05)
  })
})

describe('the states of a job', () => {
  test('queued → claimed → running → done, and only by its own worker', () => {
    const q = queued()
    expect(q).toMatchObject({ status: 'queued', timeoutSec: 1800, seq: 0, events: 0 })
    expect(claim(q, 'other-box', 'h', T0)).toMatchObject({ ok: false, status: 404 })
    const c = ok(claim(q, W, 'h', T0 + 1))
    expect(c).toMatchObject({ status: 'claimed', claimedAt: T0 + 1, beatAt: T0 + 1, jobKeyHash: 'h' })
    expect(claim(c, W, 'h', T0 + 2)).toMatchObject({ ok: false })
    const r = ok(takeEvents(c, W, 1, [{ type: 'progress', text: 'working' }], T0 + 5)).job
    expect(r).toMatchObject({ status: 'running', startedAt: T0 + 5, seq: 1, events: 1 })
    const d = ok(finish(r, W, { status: 'done', result: 'all good', exitCode: 0 }, T0 + 9))
    expect(d).toMatchObject({ status: 'done', endedAt: T0 + 9, result: 'all good', exitCode: 0 })
    expect(d.jobKeyHash).toBeUndefined()
    expect(d.reason).toBeUndefined()
    expect(finish(d, W, { status: 'done' }, T0 + 10)).toMatchObject({ ok: false })
    expect(finish(q, W, { status: 'done' }, T0)).toMatchObject({ ok: false })
    expect(finish(r, 'other-box', { status: 'done' }, T0)).toMatchObject({ ok: false, status: 404 })
  })

  test('a failed worker report keeps its short reason: one line, 200 characters, text only', () => {
    expect(ok(finish(running(), W, { status: 'failed', reason: 'stopped: Claude Code loaded more than it was asked to (an MCP server was loaded: x)' }, T0 + 9)).reason).toBe('stopped: Claude Code loaded more than it was asked to (an MCP server was loaded: x)')
    expect(ok(finish(running(), W, { status: 'failed', reason: `a\nb\t${'z'.repeat(300)}` }, T0 + 9)).reason).toHaveLength(200)
    expect(ok(finish(running(), W, { status: 'failed', reason: { not: 'text' } }, T0 + 9)).reason).toBe('the job failed')
    expect(ok(finish(running(), W, { status: 'failed', reason: '  ' }, T0 + 9)).reason).toBe('the job failed')
    expect(ok(finish(running(), W, { status: 'done', reason: 'ignored' }, T0 + 9)).reason).toBeUndefined()
  })
  test('a status the worker makes up is a failure; a timeout is clamped', () => {
    expect(ok(finish(running(), W, { status: 'great' }, T0 + 9))).toMatchObject({ status: 'failed', reason: 'the job failed' })
    expect(queued({ timeoutSec: 1 }).timeoutSec).toBe(10)
    expect(queued({ timeoutSec: 99_999 }).timeoutSec).toBe(7200)
    expect(queued({ timeoutSec: Number.NaN }).timeoutSec).toBe(1800)
  })

  test('exit codes for job run: 0 done, 130 cancelled, 1 otherwise', () => {
    expect([exitCodeFor('done'), exitCodeFor('cancelled'), exitCodeFor('failed'), exitCodeFor('running')]).toEqual([0, 130, 1, 1])
  })
})

describe('cancel, in every state', () => {
  test('queued: it ends at once', () => {
    expect(requestCancel(queued(), T0 + 5)).toMatchObject({ status: 'cancelled', endedAt: T0 + 5, reason: 'cancelled' })
  })
  test('claimed and running: the worker is told on its next reply, and its end counts as cancelled', () => {
    for (const j of [claimed(), running()]) {
      const c = requestCancel(j, T0 + 3000)
      expect(c).toMatchObject({ status: j.status, cancelRequested: true, cancelAt: T0 + 3000 })
      expect(requestCancel(c, T0 + 4000)).toBe(c)
      expect(ok(takeEvents(c, W, 9, [], T0 + 3500)).cancel).toBe(true)
      expect(ok(finish(c, W, { status: 'failed' }, T0 + 4000))).toMatchObject({ status: 'cancelled', reason: 'cancelled' })
      // A job that got done before it heard stays done.
      expect(ok(finish(c, W, { status: 'done' }, T0 + 4000)).status).toBe('done')
    }
  })
  test('ended: nothing changes', () => {
    const d = ok(finish(running(), W, { status: 'done' }, T0 + 9))
    expect(requestCancel(d, T0 + 10)).toBe(d)
  })
  test('a worker that never says it stopped: ended anyway a minute later', () => {
    const c = requestCancel(running(), T0 + 3000)
    const beat = ok(takeEvents(c, W, 2, [], T0 + 3000 + CANCEL_GRACE_MS)).job
    expect(sweep(beat, T0 + 3000 + CANCEL_GRACE_MS, true).status).toBe('running')
    expect(sweep(beat, T0 + 3001 + CANCEL_GRACE_MS, true)).toMatchObject({ status: 'cancelled', reason: 'cancelled' })
  })
})

describe('time: lost workers, timeouts, revoked workers', () => {
  test('no heartbeat for a minute: worker lost', () => {
    const r = running()
    expect(sweep(r, T0 + 2000 + HEARTBEAT_LOST_MS, true)).toBe(r)
    expect(sweep(r, T0 + 2001 + HEARTBEAT_LOST_MS, true)).toMatchObject({ status: 'failed', reason: 'the worker disconnected' })
    // A queued job waits for its worker however long.
    const q = queued()
    expect(sweep(q, T0 + 10 * HEARTBEAT_LOST_MS, true)).toBe(q)
  })
  test('a repeated batch still counts as a heartbeat', () => {
    const r = running()
    const again = ok(takeEvents(r, W, 1, [{ type: 'progress', text: 'hi' }], T0 + 50_000))
    expect(again.take).toEqual([])
    expect(again.job).toMatchObject({ seq: 1, events: 1, beatAt: T0 + 50_000 })
  })
  test('past its timeout: asked to stop, then failed if it does not', () => {
    const r = running({ timeoutSec: 60 })
    const fresh = ok(takeEvents(r, W, 2, [], T0 + 61_500)).job
    const t = sweep(fresh, T0 + 61_500, true)
    expect(t).toMatchObject({ status: 'running', cancelRequested: true, reason: 'timed out after 60s' })
    const beat = ok(takeEvents(t, W, 3, [], T0 + 61_500 + CANCEL_GRACE_MS)).job
    expect(sweep(beat, T0 + 61_501 + CANCEL_GRACE_MS, true)).toMatchObject({ status: 'failed', reason: 'timed out after 60s' })
    // And if it does report (the worker killed it on the cancel, so it says cancelled, exit 130), the end is FAILED, exit 1, "timed out".
    const ended = ok(finish(t, W, { status: 'cancelled', exitCode: 130, result: '' }, T0 + 62_000))
    expect(ended).toMatchObject({ status: 'failed', reason: 'timed out after 60s', exitCode: 1, outcome: 'failed' })
    expect(exitCodeFor(ended.status)).toBe(1)
  })
  test('a plain cancel is still cancelled, and a timed-out job that finished done stays done', () => {
    const r = running({ timeoutSec: 60 })
    const c = requestCancel(r, T0 + 3000)
    expect(c.timedOut).toBeUndefined()
    expect(ok(finish(c, W, { status: 'cancelled', exitCode: 130 }, T0 + 4000))).toMatchObject({ status: 'cancelled', reason: 'cancelled', exitCode: 130 })
    const t = sweep(ok(takeEvents(r, W, 2, [], T0 + 61_500)).job, T0 + 61_500, true)
    expect(ok(finish(t, W, { status: 'done', result: 'made it' }, T0 + 62_000))).toMatchObject({ status: 'done' })
  })
  test('a timed-out job whose worker never reports is failed with exit 1 after the grace', () => {
    const t = sweep(ok(takeEvents(running({ timeoutSec: 60 }), W, 2, [], T0 + 61_500)).job, T0 + 61_500, true)
    const beat = ok(takeEvents(t, W, 3, [], T0 + 61_500 + CANCEL_GRACE_MS)).job
    expect(sweep(beat, T0 + 61_501 + CANCEL_GRACE_MS, true)).toMatchObject({ status: 'failed', exitCode: 1 })
  })
  test('its worker was revoked: failed, in any open state', () => {
    for (const j of [queued(), claimed(), running()]) expect(sweep(j, T0 + 5000, false)).toMatchObject({ status: 'failed', reason: 'worker revoked' })
  })
})

describe('events from the worker', () => {
  test('a batch must follow a claim, have a number, and only new numbers add events', () => {
    expect(takeEvents(queued(), W, 1, [], T0)).toMatchObject({ ok: false })
    expect(takeEvents(claimed(), W, 0, [{ type: 'note', text: 'n' }], T0)).toMatchObject({ ok: false, status: 400 })
    expect(takeEvents(claimed(), W, -1, [], T0)).toMatchObject({ ok: false, status: 400 })
    expect(takeEvents(claimed(), W, 1.5, [], T0)).toMatchObject({ ok: false, status: 400 })
    expect(takeEvents(claimed(), 'other-box', 1, [], T0)).toMatchObject({ ok: false, status: 404 })
    const r = running()
    const two = ok(takeEvents(r, W, 5, [{ type: 'tool', text: 'Bash' }, { type: 'note', text: 'n' }], T0 + 3000))
    expect(two.take.length).toBe(2)
    expect(two.job).toMatchObject({ seq: 5, events: 3 })
    expect(ok(takeEvents(two.job, W, 4, [{ type: 'note', text: 'late' }], T0 + 3001)).take).toEqual([])
  })
  test('unknown types, empty text, non-web links and oversized events are dropped', () => {
    expect(cleanEvent({ type: 'shell', text: 'rm' })).toBeNull()
    expect(cleanEvent({ type: 'progress', text: '   ' })).toBeNull()
    expect(cleanEvent({ type: 'link', url: 'javascript:alert(1)' })).toBeNull()
    expect(cleanEvent({ type: 'link', url: 'file:///etc/passwd' })).toBeNull()
    expect(cleanEvent({ type: 'progress', text: 'x'.repeat(MAX_EVENT_BYTES) })).toBeNull()
    expect(cleanEvent({ type: 'link', url: 'https://example.com/pr/1', label: '  the\n PR ', extra: 1 })).toEqual({ type: 'link', url: 'https://example.com/pr/1', label: 'the PR' })
    expect(cleanEvent({ type: 'progress', text: 'fine', secret: 'x' })).toEqual({ type: 'progress', text: 'fine' })
  })
  test('a job keeps at most 1 MB of events, and says it was cut', () => {
    let j = running()
    const big = { type: 'progress', text: 'y'.repeat(7000) }
    for (let s = 2; s < 200; s++) j = ok(takeEvents(j, W, s, [big, big], T0 + 3000)).job
    expect(j.eventBytes).toBeLessThanOrEqual(MAX_JOB_EVENT_BYTES)
    expect(j.truncated).toBe(true)
    const after = ok(takeEvents(j, W, 500, [big], T0 + 4000))
    expect(after.take).toEqual([])
  })
  test('a batch after the end tells the worker to stop and stores nothing', () => {
    const d = ok(finish(running(), W, { status: 'done' }, T0 + 9))
    expect(ok(takeEvents(d, W, 99, [{ type: 'note', text: 'x' }], T0 + 10))).toMatchObject({ take: [], cancel: true })
  })
})

describe('claude stream-json lines', () => {
  test('words are progress, tool calls are tools, the result is the answer with its links', () => {
    expect(parseStreamLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Looking' }, { type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } })))
      .toEqual({ kind: 'events', events: [{ type: 'progress', text: 'Looking' }, { type: 'tool', text: '$ ls' }] })
    expect(parseStreamLine(JSON.stringify({ type: 'result', subtype: 'success', result: 'Opened https://example.com/pr/7.' })))
      .toEqual({ kind: 'result', ok: true, text: 'Opened https://example.com/pr/7.', events: [{ type: 'link', url: 'https://example.com/pr/7' }] })
    expect(parseStreamLine(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, result: '' })))
      .toMatchObject({ kind: 'result', ok: false, events: [{ type: 'error' }] })
    for (const l of ['', 'not json', '{"type":"system","subtype":"init"}', '{"type":"user"}', 'null']) expect(parseStreamLine(l)).toEqual({ kind: 'none' })
    expect(linksIn('a http://a.example b https://b.example c https://c.example d https://d.example').length).toBe(3)
  })
})

describe('antigravity stream-json lines', () => {
  test('step_update text_delta is progress, result is the answer with its links, init is ignored', () => {
    expect(parseStreamLine(JSON.stringify({ event: 'init', conversation_id: 'c1', init: { cwd: '/tmp' } }))).toEqual({ kind: 'none' })
    expect(parseStreamLine(JSON.stringify({ event: 'step_update', step_update: { step_index: 0, state: 'DONE', step_type: 'user_input' } }))).toEqual({ kind: 'none' })
    expect(parseStreamLine(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Checking files' } })))
      .toEqual({ kind: 'events', events: [{ type: 'progress', text: 'Checking files' }], piece: 'Checking files', step: 1 })
    expect(parseStreamLine(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: '\n' } })))
      .toEqual({ kind: 'events', events: [], piece: '\n', step: 1 })
    expect(parseStreamLine(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'Done, see https://example.com/pr/9.\n' } })))
      .toEqual({ kind: 'result', ok: true, text: 'Done, see https://example.com/pr/9.\n', events: [{ type: 'link', url: 'https://example.com/pr/9' }] })
    expect(parseStreamLine(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'not signed in' } })))
      .toEqual({ kind: 'result', ok: false, text: 'not signed in', events: [{ type: 'error', text: 'antigravity reported ERROR: not signed in' }] })
  })
})

describe('the card', () => {
  const withCard = (j: Job): Job => ({ ...j, card: { bot: 'helperbot', id: 'TASK-7', written: 0, noteAt: 0, started: false, closed: false } })
  const apply = (j: Job, events: JobEvent[], now: number) => {
    const p = planCard(j, events, now)
    return { actions: p?.actions ?? [], job: p ? { ...j, card: p.card } : j }
  }
  test('only notes and links, joined, at most once a minute, closed once', () => {
    let j = withCard(claimed())
    const ev: JobEvent[] = [{ type: 'progress', text: 'Reading the code' }, { type: 'tool', text: 'Bash' }, { type: 'note', text: 'Found the cause' }]
    let r = apply(j, ev, T0 + NOTE_EVERY_MS)
    expect(r.actions).toEqual([
      { action: 'note', id: 'TASK-7', text: 'Started on worker-box, job j-abc123. (Claude Code · billing unknown)' },
      { action: 'note', id: 'TASK-7', text: 'Found the cause' },
    ])
    j = r.job
    // Within the minute: waits, then goes on joined.
    ev.push({ type: 'progress', text: 'Writing a test' }, { type: 'note', text: 'Ran the tests' }, { type: 'link', url: 'https://example.com/pr/9' })
    r = apply(j, ev, T0 + NOTE_EVERY_MS + 10)
    expect(r.actions).toEqual([])
    r = apply(j, ev, T0 + 2 * NOTE_EVERY_MS)
    expect(r.actions).toEqual([
      { action: 'note', id: 'TASK-7', text: 'Ran the tests' },
      { action: 'link', id: 'TASK-7', url: 'https://example.com/pr/9', label: 'job j-abc123' },
    ])
    j = r.job
    expect(apply(j, ev, T0 + 9 * NOTE_EVERY_MS).actions).toEqual([])
    // The end: whatever is left, then one closing note that proposes, never moves.
    ev.push({ type: 'note', text: 'Last words' })
    const done = { ...ok(finish({ ...j, status: 'running' }, W, { status: 'done', result: 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7' }, T0 + 3 * NOTE_EVERY_MS)), card: j.card }
    r = apply(done, ev, T0 + 3 * NOTE_EVERY_MS + 1)
    expect(r.actions.map(a => a.action)).toEqual(['note', 'note'])
    const closing = (r.actions[1] as { text: string }).text
    expect(closing).toStartWith('Job j-abc123 on worker-box finished; it proposes this card is done (check before moving it).')
    expect(closing).toContain('Full log: seeyourai job logs j-abc123')
    expect(r.job.card).toMatchObject({ closed: true, written: ev.length })
    expect(planCard(r.job, ev, T0 + 10 * NOTE_EVERY_MS)).toBeNull()
    for (const a of r.actions) expect(['note', 'link']).toContain(a.action)
  })
  test('given only the events its card does not have yet, the plan is the same', () => {
    const kinds: JobEvent[] = [{ type: 'note', text: 'A note' }, { type: 'progress', text: 'Reading' }, { type: 'link', url: 'https://example.com/pr/9' }]
    const events = Array.from({ length: 12 }, (_, i) => kinds[(i * 7) % 3]!)
    for (const status of ['running', 'done'] as const) for (let written = 0; written <= 13; written++) for (const wait of [10, 2 * NOTE_EVERY_MS]) {
      const j = { ...withCard(claimed()), status, card: { ...withCard(claimed()).card!, started: true, written, noteAt: T0 } } as Job
      const whole = planCard(j, events, T0 + wait)
      expect(planCard(j, events.slice(written), T0 + wait, written)?.actions).toEqual(whole?.actions)
      if (written <= events.length) expect(planCard(j, events.slice(written), T0 + wait, written)).toEqual(whole)
    }
  })
  test('progress-only events put nothing on the card', () => {
    const j = { ...withCard(claimed()), card: { ...withCard(claimed()).card!, started: true } }
    const ev: JobEvent[] = [{ type: 'progress', text: 'Unpacked the agent package' }, { type: 'progress', text: 'Let me read.' }]
    const p = planCard(j, ev, T0 + 5 * NOTE_EVERY_MS)!
    expect(p.actions).toEqual([])
    expect(p.card.written).toBe(2)
  })
  test('a note that repeats the result is dropped; the closing note is bounded', () => {
    const long = Array.from({ length: 20 }, (_, i) => `line ${i + 1} ${'x'.repeat(200)}`).join('\n')
    const base = withCard(claimed())
    const j = { ...ok(finish({ ...base, status: 'running' }, W, { status: 'done', result: `Fixed it.\n${long}` }, T0 + 5)), card: { ...base.card!, started: true } }
    const ev: JobEvent[] = [{ type: 'note', text: 'Fixed it.' }, { type: 'note', text: 'Opened a PR' }]
    const r = apply(j, ev, T0 + 6)
    const texts = r.actions.map(a => (a as { text: string }).text)
    expect(texts.length).toBe(2)
    expect(texts[0]).toBe('Opened a PR')
    const closing = texts[1]!
    expect(closing).toContain('Fixed it.')
    expect(closing).toContain('Full log: seeyourai job logs j-abc123')
    expect(closing.length).toBeLessThan(900)
    expect(closing).not.toContain('line 6 ')
  })
  test('cancelled before a worker took it: no "started" note, one closing note', () => {
    const c = withCard(requestCancel(queued(), T0 + 5))
    const r = apply(c, [], T0 + 6)
    expect(r.actions).toEqual([{ action: 'note', id: 'TASK-7', text: 'Job j-abc123 on worker-box was cancelled. (Claude Code · billing unknown)\n\nFull log: seeyourai job logs j-abc123' }])
  })
  test('failed: the reason is on the closing note', () => {
    const f = withCard(sweep(running(), T0 + 5000, false))
    expect((apply({ ...f, card: { ...f.card!, started: true } }, [], T0 + 6).actions[0] as { text: string }).text).toStartWith('Job j-abc123 on worker-box failed (worker revoked).')
  })
  test('the brief a card job is sent', () => {
    expect(cardBrief({ id: 'TASK-7', title: 'Fix the login', description: 'It fails.\n', acceptance: [{ text: 'tests pass', checked: false }] }, ' and open a PR '))
      .toBe('Task TASK-7: Fix the login\n\nDescription:\nIt fails.\n\nAcceptance criteria:\n- [ ] tests pass\n\nand open a PR')
  })
})

describe('job dials', () => {
  test('defaults: not interactive, a task, sandboxed', () => {
    expect(dialsOf(newJob({ id: 'j-dials001', worker: 'demo-linux', prompt: 'p' }, 0))).toEqual({ interactive: false, lifetime: 'task', trust: 'sandboxed' })
  })
  test('an instance job is open; explicit dials are kept', () => {
    const j = newJob({ id: 'j-dials002', worker: 'demo-linux', prompt: 'p', instance: 'i-00000001' }, 0)
    expect(j.lifetime).toBe('open')
    expect(dialsOf({ ...j, interactive: true, trust: 'brain' })).toEqual({ interactive: true, lifetime: 'open', trust: 'brain' })
  })
  test("an old record that says 'persistent' reads as open", () => {
    expect(dialsOf({ lifetime: 'persistent' }).lifetime).toBe('open')
    const old = JSON.parse('{"lifetime":"persistent"}') as Job
    expect(dialsOf(old).lifetime).toBe('open')
  })
})

describe('limit events', () => {
  test('a limit event is a flag with an optional reset time, never words', () => {
    expect(cleanEvent({ type: 'limit' })).toEqual({ type: 'limit' })
    expect(cleanEvent({ type: 'limit', resetsAt: 1_800_000_000_000, text: 'ignored' })).toEqual({ type: 'limit', resetsAt: 1_800_000_000_000 })
    expect(cleanEvent({ type: 'limit', resetsAt: 'soon' })).toEqual({ type: 'limit' })
  })
})
