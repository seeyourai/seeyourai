// The capacity view: who ran, on what, how deep, and what it used. The summary is pure, so
// most cases are plain records and a fixed clock; the rest read a made-up transcript tree on
// disk (tools/capacity/example-tree.ts) with every mtime set from the same clock.
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { appendFileSync, chmodSync, mkdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createScanCache } from '../src/plan/agent-scan.ts'
import { readLines } from '../src/lib/core/read-lines.ts'
import { gatherCapacity, summarizeCapacity, windowStart, type AgentRecord } from '../src/plan/capacity.ts'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { writeExampleSession, type ExampleAgent } from '../tools/capacity/example-tree.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.parse('2026-12-02T14:53:00Z')
const MIN = 60_000
const H = 60 * MIN
const realFetch = globalThis.fetch

const rec = (o: Partial<AgentRecord> & { id: string }): AgentRecord => ({
  bot: 'helperbot', session: 'sess-0001-aaaa', agentType: 'general-purpose', description: null, requestedModel: null,
  model: 'claude-opus-5', depth: 1, parentId: null, startedAt: NOW - 20 * MIN, lastAt: NOW - 10 * MIN, running: false,
  buckets: [], ...o,
})
const tok = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({ input, output, cacheRead, cacheWrite })

describe('summarizeCapacity', () => {
  test('counts by model, depth and type, and splits tokens four ways', () => {
    const c = summarizeCapacity({
      now: NOW, window: 'hour',
      sessions: [{ bot: 'helperbot', session: 'sess-0001-aaaa', live: true, model: 'claude-fable-5' }],
      agents: [
        rec({ id: 'a1', buckets: [[NOW - 15 * MIN, tok(10, 100, 1000, 50)]] }),
        rec({ id: 'a2', model: 'claude-sonnet-5', agentType: 'Explore', buckets: [[NOW - 15 * MIN, tok(1, 10, 100, 5)]] }),
        rec({ id: 'a3', depth: 2, parentId: 'a1', buckets: [[NOW - 12 * MIN, tok(5, 50, 500, 25)]] }),
      ],
    })
    expect(c.totals.agents).toBe(3)
    expect(c.totals.tokens).toEqual(tok(16, 160, 1600, 80))
    expect(c.byModel.map(m => [m.model, m.agents])).toEqual([['claude-opus-5', 2], ['claude-sonnet-5', 1]])
    expect(c.byDepth.map(d => [d.depth, d.agents])).toEqual([[1, 2], [2, 1]])
    expect(c.byType).toEqual([{ type: 'general-purpose', agents: 2 }, { type: 'Explore', agents: 1 }])
    // Each ran 10 minutes, all inside the hour.
    expect(c.totals.agentMs).toBe(30 * MIN)
  })

  test('the window cuts tokens and agent-time out of a long agent', () => {
    const long = rec({
      id: 'long', startedAt: NOW - 5 * H, lastAt: NOW - 30 * MIN,
      buckets: [[NOW - 4 * H, tok(100, 100)], [NOW - 40 * MIN, tok(1, 2, 3, 4)]],
    })
    const old = rec({ id: 'old', startedAt: NOW - 3 * H, lastAt: NOW - 2 * H })
    const c = summarizeCapacity({ now: NOW, window: 'hour', sessions: [], agents: [long, old] })
    expect(c.totals.agents).toBe(1) // `old` ended before the hour began
    expect(c.totals.tokens).toEqual(tok(1, 2, 3, 4))
    expect(c.totals.agentMs).toBe(30 * MIN)
    expect(c.sessions[0]!.tree[0]!.runMs).toBe(4.5 * H) // its own run is shown whole
  })

  test('now is the running agents only, with their whole use', () => {
    const c = summarizeCapacity({
      now: NOW, window: 'now', sessions: [{ bot: 'helperbot', session: 'sess-0001-aaaa', live: true, model: 'claude-opus-5' }],
      agents: [rec({ id: 'run', running: true, buckets: [[NOW - 3 * H, tok(1, 1)]] }), rec({ id: 'done' })],
    })
    expect(c.since).toBeNull()
    expect(c.live).toEqual({ sessions: 1, agents: 1, byModel: [{ model: 'claude-opus-5', agents: 1 }] })
    expect(c.totals.tokens).toEqual(tok(1, 1))
    expect(c.takeaways[0]).toBe('1 sub-agent is running right now, under 1 bot.')
  })

  test('the peak is the most running at once, and an end and a start at one instant do not overlap', () => {
    const c = summarizeCapacity({
      now: NOW, window: 'today', sessions: [],
      agents: [
        rec({ id: 'p1', startedAt: NOW - 50 * MIN, lastAt: NOW - 20 * MIN }),
        rec({ id: 'p2', startedAt: NOW - 40 * MIN, lastAt: NOW - 30 * MIN }),
        rec({ id: 'p3', startedAt: NOW - 35 * MIN, lastAt: NOW - 25 * MIN }),
        rec({ id: 'p4', startedAt: NOW - 20 * MIN, lastAt: NOW - 10 * MIN }), // starts as p1 ends
      ],
    })
    expect(c.totals.peak).toEqual({ agents: 3, at: new Date(NOW - 35 * MIN).toISOString() })
  })

  test('a tree per session: children under parents, a cheap model spawning a dear one shown as a hand-off', () => {
    const c = summarizeCapacity({
      now: NOW, window: 'hour',
      sessions: [{ bot: 'helperbot', session: 'sess-0001-aaaa', live: true, model: 'claude-fable-5' }],
      agents: [
        rec({ id: 'b1', model: 'claude-sonnet-5', startedAt: NOW - 30 * MIN }),
        rec({ id: 'b2', depth: 2, parentId: 'b1', model: 'claude-opus-5', startedAt: NOW - 25 * MIN }),
        rec({ id: 'b3', depth: 3, parentId: 'b2', model: 'claude-haiku-4-5', startedAt: NOW - 20 * MIN }),
        rec({ id: 'orphan', depth: 2, parentId: 'gone', startedAt: NOW - 15 * MIN }),
      ],
    })
    const s = c.sessions[0]!
    expect(s.session).toBe('sess-000')
    expect(s.tree.map(n => n.id)).toEqual(['b1', 'orphan'])
    const b2 = s.tree[0]!.children[0]!
    expect([b2.id, b2.parentModel, b2.children[0]!.id]).toEqual(['b2', 'claude-sonnet-5', 'b3'])
    expect(s.tree[0]!.parentModel).toBe('claude-fable-5') // depth 1: the lead's model
    expect(c.handoffs).toContainEqual({ from: 'claude-sonnet-5', to: 'claude-opus-5', agents: 1 })
    expect(c.handoffs).toContainEqual({ from: 'claude-fable-5', to: 'claude-sonnet-5', agents: 1 })
  })

  test('takeaways are computed sentences', () => {
    const c = summarizeCapacity({
      now: NOW, window: 'today',
      sessions: [{ bot: 'helperbot', session: 'sess-0001-aaaa', live: false, model: 'claude-fable-5' }],
      agents: [
        rec({ id: 't1', startedAt: NOW - 40 * MIN, lastAt: NOW - 5 * MIN, buckets: [[NOW - 30 * MIN, tok(0, 0, 900, 0)]] }),
        rec({ id: 't2', startedAt: NOW - 30 * MIN, lastAt: NOW - 5 * MIN, buckets: [[NOW - 30 * MIN, tok(0, 0, 800, 0)]] }),
        rec({ id: 't3', model: 'claude-sonnet-5', depth: 2, parentId: 't1', startedAt: NOW - 20 * MIN, lastAt: NOW - 6 * MIN, buckets: [[NOW - 20 * MIN, tok(0, 0, 300, 0)]] }),
      ],
    })
    expect(c.takeaways).toEqual([
      'Most sub-agent tokens (85%) went to opus-5 at depth 1.',
      '3 sub-agents ran in parallel at the peak, of 3 in the window.',
      '3 of 3 sub-agents ran on a different model from the agent that started them, most often fable-5 → opus-5 (2).',
    ])
    expect(summarizeCapacity({ now: NOW, window: 'week', sessions: [], agents: [] }).takeaways).toEqual(['No sub-agents ran in this window.'])
  })

  test('today starts at local midnight', () => {
    const d = new Date(windowStart('today', NOW)!)
    expect([d.getHours(), d.getMinutes(), d.getSeconds()]).toEqual([0, 0, 0])
    expect(windowStart('now', NOW)).toBeNull()
  })
})

describe('reading the transcript tree', () => {
  let root: string
  const botDir = '/srv/demo/helperbot'
  const SESSION = '11111111-2222-4333-8444-555555555555'
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'syai-capacity-')) })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  const tree = (agents: ExampleAgent[]) => writeExampleSession({ root, botDir, session: SESSION, leadModel: 'claude-fable-5', agents, now: NOW })
  const gather = (window: 'now' | 'hour' | 'today' | 'week', cache = createScanCache()) =>
    gatherCapacity({ bots: [{ name: 'helperbot', dir: botDir, running: true }], window, now: NOW, root, cache })

  test('running vs finished: stop notes, the finished flag, nested stops and the zombie cutoff', async () => {
    tree([
      { id: 'live1', model: 'claude-opus-5', startAgo: 10 * MIN, runMs: 0, running: true },
      { id: 'done1', model: 'claude-opus-5', startAgo: 20 * MIN, runMs: 5 * MIN },
      // Older Claude Code: no finished flag, so only the stop in the lead says it ended.
      { id: 'olddone', model: 'claude-sonnet-5', startAgo: 25 * MIN, runMs: 5 * MIN, oldMeta: true },
      // A nested agent whose stop is in its parent agent's file, not the lead's.
      { id: 'parent', model: 'claude-opus-5', startAgo: 15 * MIN, runMs: 0, running: true },
      { id: 'nested', model: 'claude-haiku-4-5', parent: 'parent', startAgo: 14 * MIN, runMs: 3 * MIN, oldMeta: true },
      // Killed without a word an hour ago: a zombie, not a worker.
      { id: 'zombie', model: 'claude-opus-5', startAgo: 2 * H, runMs: 60 * MIN, killed: true },
    ])
    const c = await gather('today')
    const s = c.sessions[0]!
    expect(s.live).toBe(true)
    expect(s.model).toBe('claude-fable-5')
    const flat = (n: typeof s.tree): Array<[string, boolean, number]> => n.flatMap(x => [[x.id, x.running, x.depth] as [string, boolean, number], ...flat(x.children)])
    expect(flat(s.tree).sort()).toEqual([
      ['done1', false, 1], ['live1', true, 1], ['nested', false, 2], ['olddone', false, 1], ['parent', true, 1], ['zombie', false, 1],
    ])
    expect(c.live.agents).toBe(2)
    // The nested one hangs from its parent, found by the parent's Agent call (no parentAgentId).
    expect(s.tree.find(n => n.id === 'parent')!.children.map(n => n.id)).toEqual(['nested'])
    const now = await gather('now')
    expect(now.totals.agents).toBe(2)
  })

  test('tokens are counted once per message, and a poll reads only what was appended', async () => {
    const dir = tree([{ id: 'grow', model: 'claude-opus-5', startAgo: 10 * MIN, runMs: 0, running: true, turns: 2, usage: { input: 1, output: 10, cacheRead: 100, cacheWrite: 1000 } }])
    const cache = createScanCache()
    const first = await gather('hour', cache)
    expect(first.totals.tokens).toEqual(tok(2, 20, 200, 2000))
    // Append one more turn: only it is added.
    const file = join(dir, 'subagents', 'agent-grow.jsonl')
    const before = statSync(file).size
    appendFileSync(file, JSON.stringify({ type: 'assistant', timestamp: new Date(NOW - MIN).toISOString(), message: { id: 'msg_new', model: 'claude-opus-5', usage: { input_tokens: 5, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }) + '\n')
    // ...and half a line still being written, which must wait for its newline.
    appendFileSync(file, '{"type":"assistant","timestamp":"2026-12-02T14:52:30Z","message":{"id":"msg_half","usage":{"input_tokens":7')
    utimesSync(file, new Date(NOW), new Date(NOW))
    const second = await gather('hour', cache)
    expect(second.totals.tokens).toEqual(tok(7, 20, 200, 2000))
    appendFileSync(file, '}}}\n')
    utimesSync(file, new Date(NOW + 1), new Date(NOW + 1))
    const third = await gather('hour', cache)
    expect(third.totals.tokens.input).toBe(14)
    expect(statSync(file).size).toBeGreaterThan(before)
  })

  test('a file last written before the window is never opened', async () => {
    tree([{ id: 'ancient', model: 'claude-opus-5', startAgo: 30 * H, runMs: 5 * MIN }])
    const cache = createScanCache()
    const c = await gather('hour', cache)
    expect(c.totals.agents).toBe(0)
    expect(cache.size).toBe(0)
  })

  test('a running bot with no sub-agents is still a live session', async () => {
    tree([])
    const c = await gather('now')
    expect(c.live.sessions).toBe(1)
    expect(c.sessions).toHaveLength(1)
    expect(c.takeaways).toEqual(['No sub-agents are running right now; 1 agent session is live.'])
  })

  test('a large tree: what stays in memory does not grow with what was read', async () => {
    // 300 agent files, 120 KB of tool output each (~36 MB on disk).
    const agents: ExampleAgent[] = []
    for (let i = 0; i < 300; i++) {
      agents.push({ id: `big${i}`, model: i % 3 ? 'claude-opus-5' : 'claude-sonnet-5', parent: i >= 100 ? `big${i % 100}` : undefined, startAgo: 50 * MIN, runMs: 40 * MIN, turns: 4, padBytes: 30_000, usage: { output: 10 } })
    }
    tree(agents)
    const cache = createScanCache()
    Bun.gc(true)
    const heap0 = process.memoryUsage().heapUsed
    const c = await gather('today', cache)
    Bun.gc(true)
    const retained = process.memoryUsage().heapUsed - heap0
    expect(c.totals.agents).toBe(300)
    expect(c.totals.tokens.output).toBe(300 * 4 * 10)
    expect(c.byDepth.map(d => d.depth)).toEqual([1, 2])
    // 300 agents. Not the lead: every agent says it finished, so its stops are never needed.
    expect(cache.size).toBe(300)
    // Kept: a few numbers per file, never lines. 36 MB read, well under 8 MB held.
    expect(retained).toBeLessThan(8 * 1024 * 1024)
  })
})

describe('scanning one file', () => {
  let root: string
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'syai-scan-')) })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })
  const line = (o: object) => JSON.stringify(o) + '\n'
  const turn = (id: string, min: number, input: number, content: unknown[] = [{ type: 'text', text: 'ok' }]) =>
    line({ type: 'assistant', timestamp: new Date(NOW - min * MIN).toISOString(), message: { id, model: 'claude-opus-5', usage: { input_tokens: input, output_tokens: 0 }, content } })
  const stop = (taskId: string, min: number) =>
    line({ type: 'user', timestamp: new Date(NOW - min * MIN).toISOString(), message: { role: 'user', content: `<task-notification>\n<task-id>${taskId}</task-id>\n<status>completed</status>\n</task-notification>` } })
  const queued = (taskId: string, min: number) =>
    line({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(NOW - min * MIN).toISOString(), content: `<task-notification>\n<task-id>${taskId}</task-id>\n</task-notification>` })
  const scanNow = (cache: ReturnType<typeof createScanCache>, f: string, kind: 'agent' | 'lead' = 'agent') => cache.scan(f, kind, statSync(f))

  test('a file that could not be read is read again, and counted once', async () => {
    const f = join(root, 'agent-x.jsonl')
    writeFileSync(f, turn('m1', 3, 7))
    chmodSync(f, 0o000)
    const logged: string[] = []
    const cache = createScanCache(5000, l => logged.push(l))
    const failed = await scanNow(cache, f)
    expect([failed.turns, failed.offset]).toEqual([0, 0])
    await scanNow(cache, f) // still unreadable: not logged again
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('cannot read')
    chmodSync(f, 0o644) // same size, same mtime: only a stamped failure would skip it
    const ok = await scanNow(cache, f)
    expect(ok.turns).toBe(1)
    expect([...ok.buckets.values()].map(t => t.input)).toEqual([7])
    // A read that fails after a good one keeps the good one and folds nothing twice.
    appendFileSync(f, turn('m2', 2, 5))
    chmodSync(f, 0o000)
    expect((await scanNow(cache, f)).turns).toBe(1)
    chmodSync(f, 0o644)
    const again = await scanNow(cache, f)
    expect(again.turns).toBe(2)
    expect([...again.buckets.values()].reduce((n, t) => n + t.input, 0)).toBe(12)
    expect(logged).toHaveLength(2) // it recovered in between, so the second failure is news
  })

  test('an assistant turn that mentions a task id still counts', async () => {
    const f = join(root, 'agent-y.jsonl')
    writeFileSync(f,
      turn('m1', 3, 100, [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'grep "<task-id>" lead.jsonl' } }]) +
      turn('m2', 2, 7, [{ type: 'text', text: 'Found <task-id>abc</task-id> in it.' }]))
    const s = await scanNow(createScanCache(), f)
    expect(s.turns).toBe(2)
    expect([...s.buckets.values()].reduce((n, t) => n + t.input, 0)).toBe(107)
    expect(s.stops.size).toBe(0)
  })

  test('a stop comes from a task notification, never from a tool result that quotes one', async () => {
    const f = join(root, 'lead.jsonl')
    const quoted = `<task-notification>\n<task-id>live1</task-id>\n</task-notification>`
    writeFileSync(f,
      // A tool read a transcript and its output holds a notification: live1 is still running.
      line({ type: 'user', timestamp: new Date(NOW - 4 * MIN).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: quoted }] } }) +
      line({ type: 'user', timestamp: new Date(NOW - 4 * MIN).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: quoted }] }] } }) +
      // A prompt that names an id outside a notification stops nothing either.
      line({ type: 'user', timestamp: new Date(NOW - 4 * MIN).toISOString(), message: { role: 'user', content: 'what happened to <task-id>live2</task-id>?' } }) +
      stop('done1', 3) + queued('done2', 2) +
      line({ type: 'user', timestamp: new Date(NOW - MIN).toISOString(), message: { role: 'user', content: [{ type: 'text', text: `<task-notification>\n<task-id>done3</task-id>\n</task-notification>` }] } }))
    const s = await scanNow(createScanCache(), f, 'lead')
    expect([...s.stops.keys()].sort()).toEqual(['done1', 'done2', 'done3'])
    expect(s.stops.get('done2')).toBe(NOW - 2 * MIN)
  })
})

describe('readLines', () => {
  test('skips a line longer than the limit instead of holding it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'syai-lines-'))
    try {
      const f = join(root, 'big.jsonl')
      appendFileSync(f, 'one\n' + 'x'.repeat(9 * 1024 * 1024) + '\nthree\n')
      const seen: string[] = []
      const end = await readLines(f, 0, statSync(f).size, b => seen.push(b.length > 10 ? 'BIG' : b.toString()))
      expect(seen).toEqual(['one', 'three'])
      expect(end).toBe(statSync(f).size)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('GET /api/capacity', () => {
  let root: string
  const prev = process.env.CLAUDE_CONFIG_DIR
  const prevToken = process.env.CLAUDE_CODE_OAUTH_TOKEN
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'syai-capacity-route-'))
    process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
    setSystemTime(new Date(NOW))
  })
  afterEach(() => {
    setSystemTime()
    globalThis.fetch = realFetch
    if (prevToken === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = prevToken
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = prev
    rmSync(root, { recursive: true, force: true })
  })
  const call = async (q: string, init: RequestInit = {}, ctx: Parameters<typeof insightRoutes>[2] = {}) => {
    const home = join(root, 'home')
    const botsDir = join(root, 'bots')
    const url = new URL(`http://127.0.0.1/api/capacity${q}`)
    const r = await insightRoutes(new Request(url.href, init), url, ctx, {
      botsDir, seeyouraiHome: home, hasSession: async () => true, remote: {} as never,
      providerLimits: { pathEnv: root, userHome: home },
    })
    return { status: r!.status, body: await r!.json() as Record<string, unknown> }
  }
  const cachePlan = (pct: number) => {
    mkdirSync(join(root, 'home', 'cache'), { recursive: true })
    writeFileSync(join(root, 'home', 'cache', 'plan-limits.json'), JSON.stringify({ fiveHour: { pct: 12, resetsAt: null }, sevenDay: { pct, resetsAt: null }, limits: [], tightest: null, extraUsage: null, plan: 'max', fetchedAt: new Date(Date.now() - 3 * 3600_000).toISOString(), ageSeconds: 0, source: 'live', stale: false }))
  }
  // The live read, stubbed: an env token (so no keychain) and a fetch that counts its calls.
  const live = <T>(sevenDayPct: number, run: (calls: string[]) => Promise<T>): Promise<T> => {
    const calls: string[] = []
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'example-token'
    globalThis.fetch = (async (u: string | URL | Request) => {
      if (String(u).endsWith('/api/oauth/usage')) calls.push(String(u)) // the plan-name read is a separate call
      return Response.json({ five_hour: { utilization: 3 }, seven_day: { utilization: sevenDayPct } })
    }) as typeof fetch
    return run(calls)
  }

  test('the page reads only the cached meter, however old; Refresh reads it live once and updates the cache', async () => {
    cachePlan(40)
    await live(55, async calls => {
      const page = await call('?window=today')
      expect((page.body.plan as { sevenDay: { pct: number } }).sevenDay.pct).toBe(40) // 3 hours old, still not read live
      expect(calls).toEqual([])
      const r = await call('/plan', { method: 'POST' })
      expect(r.status).toBe(200)
      expect(r.body).toMatchObject({ ok: true, source: 'live', sevenDay: { pct: 55 } })
      expect(calls).toHaveLength(1)
      const after = await call('?window=today')
      expect((after.body.plan as { sevenDay: { pct: number } }).sevenDay.pct).toBe(55)
      expect(calls).toHaveLength(1)
    })
  })

  test('Refresh is a POST, and only from a device with full access', async () => {
    cachePlan(40)
    await live(55, async calls => {
      expect((await call('/plan')).status).toBe(405)
      expect((await call('/plan', { method: 'POST' }, { access: 'login' })).status).toBe(403)
      expect((await call('/plan', { method: 'POST' }, { access: 'host' })).status).toBe(403)
      expect(calls).toEqual([])
      expect((await call('/plan', { method: 'POST' }, { access: 'full' })).status).toBe(200)
      expect(calls).toHaveLength(1)
    })
  })

  test('a bad window is a 400', async () => {
    expect((await call('?window=year')).status).toBe(400)
  })

  test('answers with the summary and the cached plan meter', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const botDir = join(root, 'bots', 'helperbot')
    mkdirSync(join(botDir, 'schedules'), { recursive: true })
    writeExampleSession({ root: join(root, 'claude', 'projects'), botDir, session: 'aaaaaaaa-0000-4000-8000-000000000000', leadModel: 'claude-opus-5', now: Date.now(), agents: [{ id: 'r1', model: 'claude-opus-5', startAgo: MIN, runMs: 0, running: true }] })
    mkdirSync(join(root, 'home', 'cache'), { recursive: true })
    writeFileSync(join(root, 'home', 'cache', 'plan-limits.json'), JSON.stringify({ fiveHour: { pct: 12, resetsAt: null }, sevenDay: { pct: 40, resetsAt: null }, limits: [], tightest: null, extraUsage: null, plan: 'max', fetchedAt: new Date().toISOString(), ageSeconds: 0, source: 'live', stale: false }))
    const { status, body } = await call('?window=now')
    expect(status).toBe(200)
    expect((body.live as { agents: number }).agents).toBe(1)
    expect((body.plan as { ok: boolean; sevenDay: { pct: number } })).toMatchObject({ ok: true, sevenDay: { pct: 40 } })
  })
})
