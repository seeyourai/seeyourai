// `worker inspect` (workers/worker-inspect.ts): a read-only look at an enrolled worker, over the signed command path.
// The answer is capped and redacted on both computers; only the owner may ask; a worker on an older release is told
// to update instead of being left waiting. Invented names, an injected clock, no sleeps. The real worker's side
// (runWorker answering it, the CLI printing it) is in workers.test.ts.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createWorkerCommandService, parseCommandClaim, parseCommandSpec, type WorkerCommandKind, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { boundInspect, INSPECT_LINE_MAX, INSPECT_MAX_BYTES, inspectLines, inspectRefusal, lastLines, parseWorkerInspect, type WorkerInspect } from '../src/workers/worker-inspect.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

// Shaped like real credentials, made up for the test.
const ANTHROPIC = `sk-ant-api03-${'x'.repeat(40)}`
const GITHUB = `ghp_${'A1b2'.repeat(9)}`

const sample = (o: Partial<WorkerInspect> = {}): WorkerInspect => ({
  version: '2026.12.1', disk: { totalBytes: 500e9, freeBytes: 120e9 }, jobRunning: false, paused: false,
  uptimeSec: 7200, agents: [{ name: 'helperbot', status: 'RUNNING' }], log: ['2026-12-01T00:00:00.000Z id=c-0123456789 action=info status=done'],
  collectedAt: 1_800_000_000_000, ...o,
})

const info = (o: Partial<WorkerInfo> = {}): WorkerInfo => ({
  version: '2026.12.1', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4,
  memory: { totalBytes: 8e9, freeBytes: 4e9 }, disk: null,
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false },
  agents: [], uptimeSec: 60, collectedAt: 1_800_000_000_000, ...o,
})

describe('the answer is redacted and capped', () => {
  test('secrets in log lines are masked, control characters removed, long lines cut', () => {
    const out = boundInspect(sample({ log: [
      `calling with ANTHROPIC_API_KEY=${ANTHROPIC}`,
      `pushed with ${GITHUB}`,
      'TOKEN=abc123 and Authorization: Bearer abcdefghijklmnop',
      'red \u001b[31mtext\u001b[0m and a bell \u0007',
      'y'.repeat(5000),
    ] }))
    const all = out.log.join('\n')
    expect(all).not.toContain(ANTHROPIC)
    expect(all).not.toContain(GITHUB)
    expect(all).not.toContain('abc123')
    expect(all).not.toContain('abcdefghijklmnop')
    expect(all).not.toContain('\u001b')
    expect(all).not.toContain('\u0007')
    expect(out.log[4]!.length).toBeLessThanOrEqual(INSPECT_LINE_MAX)
    // Bounding twice changes nothing: the primary checks again what the worker already bounded.
    expect(boundInspect(out)).toEqual(out)
  })

  test('at most 50 lines, and never more than 16 KB: oldest lines go first, then agents', () => {
    const log = Array.from({ length: 500 }, (_, k) => `line ${k} ${'z'.repeat(390)}`)
    const agents = Array.from({ length: 1000 }, (_, k) => ({ name: `agent-${k}-${'q'.repeat(100)}`, status: 'STOPPED' }))
    const out = boundInspect(sample({ log, agents }))
    expect(Buffer.byteLength(JSON.stringify(out))).toBeLessThanOrEqual(INSPECT_MAX_BYTES)
    expect(out.truncated).toBe(true)
    expect(out.log.length).toBeLessThanOrEqual(50)
    // The log goes first: with this many agents none of it is left, and the agents are cut too.
    expect(out.log).toEqual([])
    expect(out.agents.length).toBeGreaterThan(0)
    expect(out.agents.length).toBeLessThan(200)
    // With the log alone over the cap, what is kept is its newest end.
    const logOnly = boundInspect(sample({ log }))
    expect(Buffer.byteLength(JSON.stringify(logOnly))).toBeLessThanOrEqual(INSPECT_MAX_BYTES)
    expect(logOnly.truncated).toBe(true)
    expect(logOnly.log.length).toBeGreaterThan(10)
    expect(logOnly.log.length).toBeLessThan(50)
    expect(logOnly.log.at(-1)).toStartWith('line 499 ')
    const small = boundInspect(sample({ log: log.slice(-30).map(l => l.slice(0, 50)) }))
    expect(small.log).toHaveLength(30)
    expect(small.truncated).toBeUndefined()
  })

  test('the primary re-checks an answer from another machine: wrong shapes refused, secrets masked again, capped', () => {
    for (const bad of [null, [], 'text', { ...sample(), version: 7 }, { ...sample(), jobRunning: 'no' }, { ...sample(), agents: [{ name: 1 }] },
      { ...sample(), log: [1] }, { ...sample(), disk: { totalBytes: -1, freeBytes: 0 } }, { ...sample(), uptimeSec: Number.NaN }]) {
      expect(parseWorkerInspect(bad)).toBeNull()
    }
    // A worker that sends its log unredacted and oversize still yields a bounded, masked answer here.
    const raw = { ...sample(), extra: 'dropped', log: Array.from({ length: 2000 }, () => `key ${ANTHROPIC} ${'w'.repeat(1000)}`) }
    const parsed = parseWorkerInspect(raw)!
    expect(parsed).not.toHaveProperty('extra')
    expect(JSON.stringify(parsed)).not.toContain(ANTHROPIC)
    expect(Buffer.byteLength(JSON.stringify(parsed))).toBeLessThanOrEqual(INSPECT_MAX_BYTES)
  })

  test('the tail of a log: a first line cut by the read is dropped', () => {
    expect(lastLines('tial line\nfirst\n\nsecond\n', 50, true)).toEqual(['first', 'second'])
    expect(lastLines('whole\nnext\n', 1, false)).toEqual(['next'])
  })

  test('printed plainly', () => {
    const text = inspectLines('demo-linux', sample({ selfCheck: { status: 'passed', version: '2026.12.1' }, jobRunning: true })).join('\n')
    expect(text).toContain('Worker: demo-linux')
    expect(text).toContain('Self-check: passed on v2026.12.1')
    expect(text).toContain('Job: one is running')
    expect(text).toContain('helperbot (running)')
    expect(text).toContain('action=info status=done')
  })
})

describe('the command takes nothing from the asker', () => {
  test('inspect is a kind with no arguments', () => {
    expect(parseCommandSpec({ kind: 'inspect' })).toEqual({ kind: 'inspect' })
    // A path or a line count is not part of it: dropped, never sent.
    expect(parseCommandSpec({ kind: 'inspect', path: '/etc', lines: 500 })).toEqual({ kind: 'inspect' })
    expect(parseCommandSpec({ kind: 'inspect', agent: 'helperbot', action: 'stop' })).toBeNull()
  })
})

async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'syai-inspect-'))
  temps.push(home)
  const dir = authDir(home)
  const inv = await createInvite(dir, 'demo-linux')
  if (!inv.ok) throw new Error(inv.error)
  const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  const clock = { t: 1_800_000_000_000 }
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => clock.t })
  const workerCommands = createWorkerCommandService({ home, authDirPath: dir, now: () => clock.t, log: () => {} })
  const worker = { name: 'demo-linux', tokenHash: got.worker.tokenHash }
  const call = async (path: string, ctx: Record<string, unknown>, method = 'GET', body?: unknown) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })
    return (await jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, jobs, identify: async () => null, workerCommands, now: () => clock.t, log: () => {} }))!
  }
  const ownerCtx = { access: 'full', via: 'session', scope: 'owner', signIn: true }
  const workerCtx = { via: 'worker', signIn: true, worker }
  const askInspect = (wait: number, ctx: Record<string, unknown> = ownerCtx) => call(`/api/workers/demo-linux/inspect?wait=${wait}`, ctx, 'POST', {})
  /** A fake worker: takes the next offer and answers it with `result`, or (old release) takes it and never answers. */
  const fakeWorker = async (answer: { result: unknown } | 'ignore') => {
    const offer = await (await call('/api/worker/commands/next?wait=10', workerCtx)).json() as { command: { id: string; kind: string }; deliveryNonce: string }
    if (answer === 'ignore') return offer
    const auth = await call(`/api/worker/commands/${offer.command.id}`, workerCtx, 'POST', { nonce: 'a'.repeat(32), command: offer.command, deliveryNonce: offer.deliveryNonce })
    expect(auth.status).toBe(200)
    const fin = await call(`/api/worker/commands/${offer.command.id}/finish`, workerCtx, 'POST', { nonce: offer.deliveryNonce, ok: true, result: answer.result })
    expect(fin.status).toBe(200)
    return offer
  }
  return { home, clock, workerCommands, worker, call, askInspect, fakeWorker, ownerCtx }
}

describe('what a worker is offered', () => {
  const SPECS: Record<WorkerCommandKind, Record<string, unknown>[]> = {
    info: [{}], restart: [{}], resume: [{}], inspect: [{}],
    agent: [{ agent: 'helperbot', action: 'stop' }],
    update: [{}, { version: '2026.12.2', source: 'example/repo' }],
    'claude-account': [{ account: 'a-0123abcd' }],
    'claude-accounts': [
      { change: { do: 'use', id: 'a-0123abcd' } }, { change: { do: 'off', id: 'a-0123abcd' } }, { change: { do: 'order', ids: ['a-0123abcd', 'first'] } },
      { change: { do: 'name', id: 'a-0123abcd', name: 'second plan' } }, { change: { do: 'next', on: true } },
    ],
    'claude-login': [
      { signIn: { do: 'start', login: `s-${'0'.repeat(32)}`, account: 'a-0123abcd' } }, { signIn: { do: 'start', login: `s-${'0'.repeat(32)}`, add: 'second plan' } },
      { signIn: { do: 'code', login: `s-${'0'.repeat(32)}`, code: 'made-up#code' } }, { signIn: { do: 'look', login: `s-${'0'.repeat(32)}` } }, { signIn: { do: 'cancel', login: `s-${'0'.repeat(32)}` } },
    ],
    'keep-tailscale': [{ keep: 'always' }, { keep: 'after-restart' }, { keep: 'off' }],
    terminal: [{ session: 't-0123456789abcdef', secret: 's'.repeat(43), cols: 80, rows: 24, trusted: true, by: 'owner' }],
  }
  for (const [kind, specs] of Object.entries(SPECS)) {
    for (const spec of specs) test(`${kind}${Object.keys(spec).length ? ` with ${kind === 'claude-accounts' ? JSON.stringify(spec.change) : Object.keys(spec).join(', ')}` : ''}${'keep' in spec ? ` ${spec.keep}` : ''}${'signIn' in spec ? ` ${JSON.stringify(spec.signIn)}` : ''}: every field arrives, and the worker can read it`, async () => {
      const r = await rig()
      try {
        const asked = parseCommandSpec({ kind, ...spec })
        if (!asked) throw new Error('the example is not a valid command')
        await r.workerCommands.reportInfo('demo-linux', info({ commands: ['inspect', 'claude-account', 'claude-accounts', 'claude-login', 'keep-tailscale', 'terminal', 'terminal-steward'] }), r.worker.tokenHash)
        const sent = await r.workerCommands.enqueue({ worker: 'demo-linux', ...asked })
        if (!sent.ok) throw new Error(sent.error)
        const offer = await r.fakeWorker('ignore')
        expect(offer.command as unknown).toEqual({ id: sent.command.id, ...asked })
        expect(parseCommandClaim(offer.command)).toEqual({ id: sent.command.id, ...asked })
      } finally { r.workerCommands.close() }
    })
  }
})

describe('asking a worker', () => {
  test('a worker that knows inspect answers; the owner gets the bounded, redacted answer', async () => {
    const r = await rig()
    try {
      await r.workerCommands.reportInfo('demo-linux', info({ commands: ['inspect'] }), r.worker.tokenHash)
      const asked = r.askInspect(10)
      const answered = r.fakeWorker({ result: { ...sample(), log: [`token=${ANTHROPIC}`, ...Array.from({ length: 300 }, () => 'v'.repeat(300))] } })
      const res = await asked
      const offer = await answered
      expect(offer.command).toEqual({ id: expect.stringMatching(/^c-/), kind: 'inspect' })
      expect(res.status).toBe(200)
      const body = await res.json() as { inspect: WorkerInspect; command: { kind: string; status: string } }
      expect(body.command).toMatchObject({ kind: 'inspect', status: 'done' })
      expect(JSON.stringify(body.inspect)).not.toContain(ANTHROPIC)
      expect(Buffer.byteLength(JSON.stringify(body.inspect))).toBeLessThanOrEqual(INSPECT_MAX_BYTES)
      expect(body.inspect.log.length).toBeLessThanOrEqual(50)
    } finally { r.workerCommands.close() }
  })

  test('an answer that is not an inspect answer is refused, not shown', async () => {
    const r = await rig()
    try {
      await r.workerCommands.reportInfo('demo-linux', info({ commands: ['inspect'] }), r.worker.tokenHash)
      const asked = r.askInspect(10)
      await r.fakeWorker({ result: { files: ['/etc/passwd'] } })
      const res = await asked
      expect(res.status).toBe(502)
      expect((await res.json() as { error: string }).error).toContain('could not read')
    } finally { r.workerCommands.close() }
  })

  test('only the owner may ask: this computer’s programs (an agent), a lower session, another computer and a worker are refused', async () => {
    const r = await rig()
    try {
      await r.workerCommands.reportInfo('demo-linux', info({ commands: ['inspect'] }), r.worker.tokenHash)
      for (const ctx of [
        { access: 'full', via: 'loopback', signIn: true },
        { access: 'full', via: 'perimeter', signIn: false },
        { access: 'full', via: 'session', scope: 'full', signIn: true },
        { access: 'no-terminal', via: 'session', scope: 'no-terminal', signIn: true },
        { access: 'host', via: 'host', signIn: true },
        { via: 'worker', signIn: true, worker: r.worker },
      ]) {
        const res = await r.askInspect(0, ctx)
        expect(res.status).toBe(403)
      }
      // Nothing was queued by any of them: the worker is offered nothing.
      expect((await r.call('/api/worker/commands/next?wait=0', { via: 'worker', signIn: true, worker: r.worker })).status).toBe(204)
      // GET is not how it is asked.
      expect((await r.call('/api/workers/demo-linux/inspect', r.ownerCtx)).status).toBe(405)
    } finally { r.workerCommands.close() }
  })

  test('a worker on an older release is told to update, at once, and is offered nothing', async () => {
    const r = await rig()
    try {
      // Never reported: said so plainly.
      const unseen = await r.askInspect(10)
      expect(unseen.status).toBe(409)
      expect((await unseen.json() as { error: string }).error).toContain('has not reported')
      // Its report lists no `inspect`: an older release.
      await r.workerCommands.reportInfo('demo-linux', info({ version: '2026.11.30' }), r.worker.tokenHash)
      const old = await r.askInspect(10)
      expect(old.status).toBe(409)
      expect((await old.json() as { error: string }).error).toBe('demo-linux is on an older release (v2026.11.30) that cannot be inspected. Update it first: seeyourai worker update demo-linux')
      expect((await r.call('/api/worker/commands/next?wait=0', { via: 'worker', signIn: true, worker: r.worker })).status).toBe(204)
      expect(inspectRefusal('demo-linux', { version: '1.0.0', commands: ['inspect'] })).toBeNull()
    } finally { r.workerCommands.close() }
  })

  test('a worker that takes the offer but never answers (an older release) ends with "update it", and does not block what comes next', async () => {
    const r = await rig()
    try {
      // Its last report said it knows inspect (say it was rolled back since): the offer goes out, and nothing comes back.
      await r.workerCommands.reportInfo('demo-linux', info({ commands: ['inspect'] }), r.worker.tokenHash)
      const taken = r.fakeWorker('ignore')
      const res = await r.askInspect(0.5)
      await taken
      expect(res.status).toBe(504)
      expect((await res.json() as { error: string }).error).toContain('probably on an older release. Update it: seeyourai worker update demo-linux')
      // Withdrawn: the next poll gets nothing, so a later command is not stuck behind it.
      expect((await r.call('/api/worker/commands/next?wait=0', { via: 'worker', signIn: true, worker: r.worker })).status).toBe(204)
    } finally { r.workerCommands.close() }
  })
})
