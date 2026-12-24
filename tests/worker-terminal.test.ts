// The owner's terminal on a worker (docs/WORKERS.md#a-terminal-on-a-worker): the primary's relay and the worker's end, each driven
// by hand with a clock, connections and a shell of the test's own; the worker's connection to a TLS server on a loopback port; and
// the end of a real process session. Invented names, no waiting. Who may open one is tests/worker-terminal-door.test.ts.
import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:tls'
import { needs } from './helpers/capabilities.ts'
import { mkdtemp, mkdtempSync } from './tmp.ts'
import { createTerminalRelay, type RelayPeer, type TerminalOrder } from '../src/workers/terminal-relay.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { END_REASONS, endWords, isTerminalReply, logName, outlet, parseTerminalFrame, SKIPPED, tail, TERMINAL_ENDED, TERMINAL_LEFT, TERMINAL_LIMITS, TERMINAL_SECRET_HEADER, terminalLinkPath } from '../src/workers/terminal-rules.ts'
import { attachTo, endSession, leadsSession, openShell, sessionMembers, shellEnv, type Shell } from '../src/workers/terminal-shell.ts'
import { setTerminalSwitch, switchAllows, terminalSwitch } from '../src/workers/terminal-switch.ts'
import { createWorkerTerminal, dialPrimary, type TerminalLink, type WorkerTerminalDeps } from '../src/workers/worker-terminal.ts'
import type { StewardRefused } from '../src/host/view.ts'
import { hasSession, newSession } from '../src/lib/system/tmux.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { killTestServer, testSocket } from './tmux-sandbox.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'

const MIN = 60_000
const text = (b: string | Uint8Array) => typeof b === 'string' ? b : new TextDecoder().decode(b)
const bytes = (s: string) => new TextEncoder().encode(s)

function peer() {
  const p = { sent: [] as (string | Uint8Array)[], closed: null as { code: number; reason: string } | null, full: 0 }
  const as: RelayPeer = { send: d => { if (!p.closed) p.sent.push(d) }, queued: () => p.full, close: (code, reason) => { p.closed ??= { code, reason } } }
  return Object.assign(p, { as, shown: () => p.sent.filter(x => typeof x !== 'string').map(text).join(''), frames: () => p.sent.filter(x => typeof x === 'string').map(x => JSON.parse(x as string)) })
}

function relayRig(o: { audit?: () => boolean } = {}) {
  const clock = { t: 1_800_000_000_000 }
  const log: string[] = []
  const state = { worker: true as true | 'worker-removed' | 'turned-off', page: true as true | 'signed-out' | 'turned-off' }
  const relay = createTerminalRelay({ now: () => clock.t, audit: async l => { if (o.audit && !o.audit()) return false; log.push(l); return true }, workerStill: async () => state.worker })
  const ask = (more: object = {}) => relay.order({ worker: 'demo-linux', enrollment: 'e1', owner: 'owner-key', handle: 'h1', by: 'Demo phone [h1]', trusted: true, cols: 80, rows: 24, ...more })
  const keys = new Map<string, string>()
  const ordered = () => { const r = ask(); if (!r.ok) throw new Error(r.error); keys.set(r.order.session, r.pageKey); return r.order }
  /** Ordered, connected by the worker and looked at by the page, which types. */
  const open = async () => {
    const order = ordered()
    if (!await relay.workerMay(order.session, 'demo-linux', 'e1', order.secret)) throw new Error('not let in')
    const worker = peer(), page = peer()
    relay.workerJoin(order.session, worker.as)
    const key = keys.get(order.session)!
    const knock = (p = peer()) => { relay.pageJoin(order.session, p.as, async () => state.page); return p }
    const show = (p: ReturnType<typeof peer>, k = key) => relay.pageMessage(order.session, p.as, JSON.stringify({ t: 'key', key: k }))
    const join = (p = peer()) => { knock(p); show(p); relay.pageMessage(order.session, p.as, '{"t":"interactive","on":true}'); return p }
    join(page)
    const type = (d: string, p = page) => relay.pageMessage(order.session, p.as, JSON.stringify({ t: 'in', d }))
    /** Time goes by with the worker still there. */
    const pass = async (ms: number) => { clock.t += ms; relay.workerMessage(order.session, worker.as, '{"t":"beat"}'); await relay.tick() }
    return { order, worker, page, key, knock, show, join, type, pass, s: order.session }
  }
  return { relay, clock, log, state, ask, ordered, open }
}

describe('the primary: the order and its secret', () => {
  test('the secret opens one connection, for its session, its worker and its enrolment, for 30 seconds', async () => {
    const r = relayRig()
    const o = r.ordered()
    expect(await r.relay.workerMay(o.session, 'demo-other', 'e2', o.secret)).toBe(false)
    expect(await r.relay.workerMay(o.session, 'demo-linux', 'e-again', o.secret)).toBe(false)
    expect(await r.relay.workerMay('t-0000000000000000', 'demo-linux', 'e1', o.secret)).toBe(false)
    expect(await r.relay.workerMay(o.session, 'demo-linux', 'e1', o.secret)).toBe(true)
    expect(await r.relay.workerMay(o.session, 'demo-linux', 'e1', o.secret)).toBe(false) // replayed
  })
  test('a wrong secret is refused and spends the order: it cannot be guessed at', async () => {
    const r = relayRig()
    const o = r.ordered()
    expect(await r.relay.workerMay(o.session, 'demo-linux', 'e1', 'A'.repeat(43))).toBe(false)
    expect(await r.relay.workerMay(o.session, 'demo-linux', 'e1', o.secret)).toBe(false)
  })
  test('an expired secret is refused', async () => {
    const r = relayRig()
    const o = r.ordered()
    r.clock.t += TERMINAL_LIMITS.orderMs
    expect(await r.relay.workerMay(o.session, 'demo-linux', 'e1', o.secret)).toBe(false)
  })
  test('an order nobody answered: forgotten, no start in the log, its secret and its page worth nothing, and another may be asked for', async () => {
    const r = relayRig()
    const o = r.ordered()
    r.clock.t += TERMINAL_LIMITS.orderMs * 2
    await r.relay.tick()
    expect(await r.relay.workerMay(o.session, 'demo-linux', 'e1', o.secret)).toBe(false)
    expect(r.relay.pageMay(o.session, 'demo-linux', 'owner-key')).toBe(false)
    const page = peer()
    r.relay.pageJoin(o.session, page.as, async () => true)
    expect(page.closed?.code).toBe(TERMINAL_ENDED)
    expect(r.log).toEqual([])
    expect(r.ask()).toMatchObject({ ok: true })
  })
  test('one session per worker, from the moment it is ordered; another worker is free', async () => {
    const r = relayRig()
    const o = r.ordered()
    expect(r.ask()).toMatchObject({ ok: false })
    expect(r.ask({ worker: 'demo-other' })).toMatchObject({ ok: true })
    await r.relay.failed(o.session, 'terminal_off')
    expect(r.ask()).toMatchObject({ ok: true })
  })
  test('no line in the log, no terminal', async () => {
    const r = relayRig({ audit: () => false })
    const o = r.ordered()
    expect(await r.relay.workerMay(o.session, 'demo-linux', 'e1', o.secret)).toBe(false)
    expect(r.relay.on('demo-linux')).toBeNull()
  })
  test('a second connection of the worker for the same session is closed', async () => {
    const r = relayRig()
    const x = await r.open()
    const second = peer()
    r.relay.workerJoin(x.s, second.as)
    expect(second.closed?.code).toBe(1008)
    r.relay.workerMessage(x.s, second.as, bytes('from the second'))
    expect(x.page.shown()).toBe('')
  })
})

describe('the primary: the page\'s key', () => {
  test('it is random, given beside the order and not in it: the worker never has it', () => {
    const r = relayRig()
    const a = r.ask(), b = r.ask({ worker: 'demo-other' })
    if (!a.ok || !b.ok) throw new Error('refused')
    expect(Buffer.from(a.pageKey, 'base64url')).toHaveLength(32)
    expect(a.pageKey).not.toBe(b.pageKey)
    expect(JSON.stringify(a.order)).not.toContain(a.pageKey)
  })
  test('with the cookie and the id but no key: nothing is shown, typed or changed, and the page that is there goes on', async () => {
    const r = relayRig()
    const x = await r.open()
    const { type, page } = x
    const tries: [string, (p: ReturnType<typeof peer>) => void][] = [
      ['a wrong key', p => x.show(p, 'A'.repeat(43))],
      ['the order\'s secret', p => x.show(p, x.order.secret)],
      ['no key, typing at once', p => r.relay.pageMessage(x.s, p.as, '{"t":"interactive","on":true}')],
      ['keys', p => x.type('rm\r', p)],
      ['bytes', p => r.relay.pageMessage(x.s, p.as, bytes(JSON.stringify({ t: 'key', key: x.key })))],
      ['a long frame', p => r.relay.pageMessage(x.s, p.as, JSON.stringify({ t: 'key', key: x.key }).padEnd(1000, ' '))],
      ['an empty frame', p => r.relay.pageMessage(x.s, p.as, '')],
    ]
    for (const [what, way] of tries) {
      const thief = x.knock()
      r.relay.workerMessage(x.s, x.worker.as, bytes('.'))
      way(thief)
      expect([what, thief.closed?.code, thief.sent]).toEqual([what, TERMINAL_ENDED, []])
      // One chance: the right key on the same socket afterwards is too late.
      x.show(thief)
      x.type('rm\r', thief)
      r.relay.workerMessage(x.s, x.worker.as, bytes('.'))
      r.relay.pageLeft(x.s, thief.as, TERMINAL_LEFT)
      expect([what, thief.sent]).toEqual([what, []])
    }
    expect([page.closed, x.worker.closed, x.worker.frames()]).toEqual([null, null, []])
    expect(page.shown()).toBe('..'.repeat(tries.length))
    type('ls\r')
    expect(x.worker.frames()).toEqual([{ t: 'in', d: 'ls\r' }])
  })
  test('while the page is away: a key is asked for all the same, what waits stays, and only the page gets it', async () => {
    const r = relayRig()
    const x = await r.open()
    r.relay.pageLeft(x.s, x.page.as, 1006)
    r.relay.workerMessage(x.s, x.worker.as, bytes('waits'))
    const thief = x.knock()
    x.show(thief, 'A'.repeat(43))
    expect([thief.closed?.code, thief.sent]).toEqual([TERMINAL_ENDED, []])
    expect(x.join().shown()).toBe('waits')
    // Knocking does not count as coming back.
    r.relay.endOn('demo-linux', 'owner')
    const z = await r.open()
    r.relay.pageLeft(z.s, z.page.as, 1006)
    for (let t = 0; t < 30; t += 3) { z.knock(); await z.pass(3000) }
    expect(z.worker.frames().at(-1)).toEqual({ t: 'end', why: 'lost' })
  })
  test('it has 5 seconds; a silent socket is closed, and many of them neither pile up nor keep the page out', async () => {
    const r = relayRig()
    const x = await r.open()
    const late = x.knock()
    r.clock.t += TERMINAL_LIMITS.keyMs
    x.show(late)
    expect(late.closed?.code).toBe(TERMINAL_ENDED)
    const silent = x.knock()
    await x.pass(TERMINAL_LIMITS.keyMs)
    expect(silent.closed?.code).toBe(TERMINAL_ENDED)
    const crowd = Array.from({ length: 50 }, () => x.knock())
    expect(crowd.filter(p => !p.closed)).toHaveLength(4)
    expect(crowd[0]!.closed?.code).toBe(1013) // the page comes back after this one
    const back = x.join()
    expect([back.closed, x.page.closed?.code]).toEqual([null, TERMINAL_ENDED])
    r.relay.endOn('demo-linux', 'owner')
    expect(crowd.filter(p => !p.closed)).toEqual([])
  })
})

describe('the primary: what passes', () => {
  test('keys go to the worker and output to the page; keys only while typing is on, and only from the page that is there now', async () => {
    const r = relayRig()
    const x = await r.open()
    x.type('ls\r')
    r.relay.workerMessage(x.s, x.worker.as, bytes('file.txt\r\n'))
    expect(x.worker.frames()).toEqual([{ t: 'in', d: 'ls\r' }])
    expect(x.page.shown()).toBe('file.txt\r\n')
    r.relay.pageMessage(x.s, x.page.as, '{"t":"interactive","on":false}')
    x.type('rm\r')
    expect(x.worker.frames()).toHaveLength(1)
    const next = x.join()
    x.type('old page\r')
    expect(x.worker.frames()).toHaveLength(1)
    expect(x.page.closed?.code).toBe(TERMINAL_ENDED)
    x.type('new page\r', next)
    expect(x.worker.frames()).toHaveLength(2)
  })
  test('only the session that opened it may look at it', async () => {
    const r = relayRig()
    const waiting = r.ordered()
    expect(r.relay.pageMay(waiting.session, 'demo-linux', 'owner-key')).toBe(false) // the worker is not there yet
    await r.relay.failed(waiting.session, 'x')
    const x = await r.open()
    expect(r.relay.pageMay(x.s, 'demo-linux', 'owner-key')).toBe(true)
    expect(r.relay.pageMay(x.s, 'demo-linux', 'other-key')).toBe(false)
    expect(r.relay.pageMay(x.s, 'demo-other', 'owner-key')).toBe(false)
  })
  test('text from the worker never reaches the page, whatever it says; escape sequences go only as output', async () => {
    const r = relayRig()
    const x = await r.open()
    for (const t of ['{"t":"note","text":"<script>"}', 'plain', '{"t":"state","state":"open"}', '{"t":"bye"'.padEnd(5000, ' ')]) r.relay.workerMessage(x.s, x.worker.as, t)
    expect(x.page.sent).toEqual([])
    r.relay.workerMessage(x.s, x.worker.as, bytes('\x1b]0;title\x07\x1b[2J'))
    expect(x.page.frames()).toEqual([])
    expect(x.page.shown()).toBe('\x1b]0;title\x07\x1b[2J')
    // What a worker calls the end is one of ours, or "lost": its own words are never shown.
    r.relay.workerMessage(x.s, x.worker.as, '{"t":"bye","why":"call 555 and pay"}')
    expect(x.page.closed!.reason).toBe('The terminal ended: the connection to the worker was lost.')
  })
  test('a paste that is too big is dropped whole and said, and typing faster than the limit is too', async () => {
    const r = relayRig()
    const x = await r.open()
    x.type('x'.repeat(TERMINAL_LIMITS.inFrame + 1))
    r.relay.pageMessage(x.s, x.page.as, 'y'.repeat(TERMINAL_LIMITS.inFrame * 6 + 1))
    expect(x.worker.frames()).toEqual([])
    expect(x.page.frames()).toEqual([{ t: 'note', text: expect.stringContaining('none of it was sent') }])
    for (let i = 0; i < 20; i++) x.type('z'.repeat(TERMINAL_LIMITS.inFrame))
    expect(x.worker.frames()).toHaveLength(TERMINAL_LIMITS.inBurst / TERMINAL_LIMITS.inFrame)
    r.clock.t += 2000
    x.type('z'.repeat(TERMINAL_LIMITS.inFrame))
    expect(x.worker.frames()).toHaveLength(TERMINAL_LIMITS.inBurst / TERMINAL_LIMITS.inFrame + 1)
  })
  test('endless output fills no memory: a slow page is skipped ahead, and output waiting for a page that is away stays bounded', async () => {
    const r = relayRig()
    const x = await r.open()
    x.page.full = TERMINAL_LIMITS.outQueued
    for (let i = 0; i < 100; i++) r.relay.workerMessage(x.s, x.worker.as, bytes('q'.repeat(60_000)))
    expect(x.page.sent).toEqual([])
    x.page.full = 0
    await x.pass(1000)
    expect(x.page.shown()).toStartWith(text(SKIPPED))
    expect(x.page.shown().length).toBeLessThanOrEqual(SKIPPED.length + TERMINAL_LIMITS.outTail)
    r.relay.pageLeft(x.s, x.page.as, 1006)
    for (let i = 0; i < 100; i++) r.relay.workerMessage(x.s, x.worker.as, bytes(String(i % 10).repeat(60_000)))
    const back = x.join()
    expect(back.shown().length).toBeLessThanOrEqual(TERMINAL_LIMITS.awayBytes + SKIPPED.length)
    expect(back.shown()).toStartWith(text(SKIPPED))
    expect(back.shown()).toEndWith('9')
  })
})

describe('the primary: floods of small frames', () => {
  const N = 200_000
  test('a hostile worker, the page away: empty ones are nothing, and one-byte ones come back as one frame of the newest bytes', async () => {
    const r = relayRig()
    const x = await r.open()
    r.relay.pageLeft(x.s, x.page.as, 1006)
    for (let i = 0; i < N; i++) r.relay.workerMessage(x.s, x.worker.as, new Uint8Array(0))
    const same = x.join()
    expect(same.sent).toEqual([])
    r.relay.pageLeft(x.s, same.as, 1006)
    const one = bytes('w')
    for (let i = 0; i < TERMINAL_LIMITS.awayBytes + N; i++) r.relay.workerMessage(x.s, x.worker.as, one)
    r.relay.workerMessage(x.s, x.worker.as, bytes('!'))
    const back = x.join()
    expect(back.sent.map(b => b.length)).toEqual([SKIPPED.length, TERMINAL_LIMITS.awayBytes])
    expect(back.shown()).toEndWith('w!')
  })
  test('the page there: a bounded number of frames is passed on, the rest is held as bytes and shown together', async () => {
    const r = relayRig()
    const x = await r.open()
    for (let i = 0; i < N; i++) r.relay.workerMessage(x.s, x.worker.as, new Uint8Array(0))
    expect(x.page.sent).toEqual([])
    const one = bytes('w')
    for (let i = 0; i < N; i++) r.relay.workerMessage(x.s, x.worker.as, one)
    const passed = TERMINAL_LIMITS.outBurst / TERMINAL_LIMITS.outLeast
    expect(x.page.sent).toHaveLength(passed)
    await x.pass(1000)
    expect(x.page.sent.slice(passed).map(b => b.length)).toEqual([SKIPPED.length, TERMINAL_LIMITS.outTail])
  })
  test('towards the worker: empty keys are nothing, one-byte ones are counted, and a worker that takes nothing in is not written to for ever', async () => {
    const r = relayRig()
    const x = await r.open()
    for (let i = 0; i < 1000; i++) x.type('')
    expect(x.worker.frames()).toEqual([])
    for (let i = 0; i < 20_000; i++) x.type('k')
    expect(x.worker.frames()).toHaveLength(TERMINAL_LIMITS.inBurst / TERMINAL_LIMITS.inLeast)
    r.clock.t += 10_000
    x.worker.full = TERMINAL_LIMITS.inQueued
    const before = x.worker.sent.length
    x.type('k')
    r.relay.pageMessage(x.s, x.page.as, '{"t":"size","cols":90,"rows":30}')
    expect(x.worker.sent).toHaveLength(before)
    expect(x.page.frames().at(-1)).toEqual({ t: 'note', text: 'demo-linux is not taking keys in now, so that was not sent.' })
    x.worker.full = 0
    x.type('k')
    expect(x.worker.sent).toHaveLength(before + 1)
  })
})

describe('the primary: every end', () => {
  const ended = (x: { page: ReturnType<typeof peer>; worker: ReturnType<typeof peer> }, why: string) => {
    expect(x.worker.frames().at(-1)).toEqual({ t: 'end', why })
    expect(x.worker.closed).not.toBeNull()
  }
  test('15 minutes with no key pressed; output, sizes and the terminal\'s own answers are no keys', async () => {
    const r = relayRig()
    const x = await r.open()
    await x.pass(14 * MIN)
    x.type('a')
    await x.pass(14 * MIN)
    expect(x.page.closed).toBeNull()
    x.type('\x1b[24;80R')
    x.type('\x1b[?1;2c')
    r.relay.pageMessage(x.s, x.page.as, '{"t":"size","cols":90,"rows":30}')
    r.relay.workerMessage(x.s, x.worker.as, bytes('still talking'))
    await x.pass(1 * MIN)
    ended(x, 'idle')
    expect(x.page.closed).toEqual({ code: TERMINAL_ENDED, reason: 'The terminal ended: no key was pressed for 15 minutes.' })
  })
  test('4 hours in all, however busy', async () => {
    const r = relayRig()
    const x = await r.open()
    for (let t = 0; t < 239; t++) { x.type('a'); await x.pass(MIN) }
    expect(x.page.closed).toBeNull()
    x.type('a')
    await x.pass(MIN)
    ended(x, 'total')
  })
  test('a lost page has 30 seconds to come back; a page that was left ends it at once', async () => {
    const r = relayRig()
    const x = await r.open()
    r.relay.pageLeft(x.s, x.page.as, 1006)
    await x.pass(29_000)
    const back = x.join()
    await x.pass(60_000)
    expect(back.closed).toBeNull()
    r.relay.pageLeft(x.s, back.as, 1006)
    await x.pass(30_000)
    ended(x, 'lost')
    for (const code of [TERMINAL_LEFT, 1001]) {
      const y = await r.open()
      r.relay.pageLeft(y.s, y.page.as, code)
      ended(y, 'page')
    }
  })
  test('a page that never came', async () => {
    const r = relayRig()
    const o = r.ordered()
    await r.relay.workerMay(o.session, 'demo-linux', 'e1', o.secret)
    const w = peer()
    r.relay.workerJoin(o.session, w.as)
    r.clock.t += 30_000
    r.relay.workerMessage(o.session, w.as, '{"t":"beat"}')
    await r.relay.tick()
    expect(w.frames().at(-1)).toEqual({ t: 'end', why: 'lost' })
  })
  test('the worker gone, or silent for 45 seconds', async () => {
    const r = relayRig()
    const x = await r.open()
    r.relay.workerLeft(x.s, x.worker.as)
    expect(x.page.closed!.reason).toContain('the connection to the worker was lost')
    const y = await r.open()
    r.clock.t += 45_000
    await r.relay.tick()
    ended(y, 'worker-lost')
  })
  test('signed out, lowered or revoked while open, also while the page is away: over at the next look', async () => {
    const r = relayRig()
    const x = await r.open()
    r.state.page = 'signed-out'
    await x.pass(3000)
    ended(x, 'signed-out')
    expect(x.page.closed!.code).toBe(4401)
    r.state.page = true
    const y = await r.open()
    r.relay.pageLeft(y.s, y.page.as, 1006)
    r.state.page = 'turned-off'
    await y.pass(3000)
    ended(y, 'turned-off')
    r.state.page = true
    const z = await r.open()
    expect(r.relay.closeHandle('someone-else')).toBe(0)
    expect(r.relay.closeHandle('h1')).toBe(1)
    ended(z, 'signed-out')
  })
  test('the worker revoked, or its trusted mark taken off', async () => {
    const r = relayRig()
    for (const why of ['worker-removed', 'turned-off'] as const) {
      r.state.worker = true
      const x = await r.open()
      r.state.worker = why
      await x.pass(3000)
      ended(x, why)
    }
  })
  test('the End button, and the dashboard stopping', async () => {
    const r = relayRig()
    const x = await r.open()
    expect(r.relay.on('demo-linux')).toEqual({ since: 1_800_000_000_000, kind: 'shell' })
    expect(r.relay.endOn('demo-other', 'owner')).toBe(false)
    expect(r.relay.endOn('demo-linux', 'owner')).toBe(true)
    ended(x, 'owner')
    expect(r.relay.on('demo-linux')).toBeNull()
    const y = await r.open()
    r.relay.close()
    ended(y, 'primary-stopped')
  })
  test('the log: one line at the start, one at the end, with who and how long, and never what was typed or shown', async () => {
    const r = relayRig()
    const x = await r.open()
    x.type('typed-secret\r')
    r.relay.workerMessage(x.s, x.worker.as, bytes('shown-secret'))
    await x.pass(65_000)
    r.relay.endOn('demo-linux', 'owner')
    r.relay.workerLeft(x.s, x.worker.as)
    expect(r.log).toEqual([
      `terminal kind=shell worker=demo-linux session=${x.s.slice(0, 8)} status=started by="Demo phone [h1]"`,
      `terminal kind=shell worker=demo-linux session=${x.s.slice(0, 8)} status=ended by="Demo phone [h1]" after=1m5s why=owner`,
    ])
  })
  test('every reason fits a close frame (123 bytes)', async () => {
    for (const why of END_REASONS) {
      const r = relayRig()
      const x = await r.open()
      r.relay.endOn('demo-linux', why)
      expect(Buffer.byteLength(x.page.closed!.reason)).toBeLessThanOrEqual(123)
    }
  })
})

const order = (o: Partial<TerminalOrder> = {}): TerminalOrder => ({ session: 't-00000000000000a1', secret: 'S'.repeat(43), cols: 80, rows: 24, trusted: true, by: 'Demo phone [h1]', ...o })

function workerRig(o: { steward?: 'found' | StewardRefused; allowed?: WorkerTerminalDeps['allowed']; dial?: string; shell?: string; audit?: () => boolean } = {}) {
  const clock = { t: 1_800_000_000_000 }
  const log: string[] = []
  const say = { allowed: true as Awaited<ReturnType<WorkerTerminalDeps['allowed']>> }
  const wire = { sent: [] as (string | Uint8Array)[], closed: 0, full: 0, dials: 0, onMessage: (_: string) => {}, onClose: () => {} }
  const sh = { typed: [] as string[], sizes: [] as number[][], ended: 0, started: 0, onOutput: (_: Uint8Array) => {}, exit: () => {}, leftOver: 0 }
  /** What a Steward's opener started and was given, apart from the shell's. */
  const st = { typed: [] as string[], started: 0, ended: 0 }
  let tick = () => {}
  const t = createWorkerTerminal({
    now: () => clock.t, userHome: '/home/demo', every: fn => { tick = fn; return () => { tick = () => {} } },
    audit: async l => { if (o.audit && !o.audit()) return false; log.push(l); return true },
    allowed: o.allowed ?? (async () => say.allowed),
    dial: async d => {
      wire.dials++
      if (o.dial) throw new Error(o.dial)
      wire.onMessage = d.onMessage; wire.onClose = d.onClose
      return { send: x => { wire.sent.push(x) }, queued: () => wire.full, close: () => { wire.closed++ } } satisfies TerminalLink
    },
    shell: async s => {
      if (o.shell) throw new Error(o.shell)
      sh.started++; sh.onOutput = s.onOutput
      const exited = new Promise<void>(res => { sh.exit = res })
      return { write: d => { sh.typed.push(d) }, resize: (c, r) => { sh.sizes.push([c, r]) }, exited, end: async () => { sh.ended++; return sh.leftOver } } satisfies Shell
    },
    ...(o.steward ? { steward: async () => {
      if (o.steward !== 'found') return o.steward!
      return async s => {
        st.started++; sh.onOutput = s.onOutput
        return { write: d => { st.typed.push(d) }, resize: () => {}, exited: new Promise<void>(res => { sh.exit = res }), end: async () => { st.ended++; return 0 } } satisfies Shell
      }
    } } : {}),
  })
  const settle = () => new Promise<void>(r => setTimeout(r, 0))
  /** Time goes by with the primary still there. */
  const pass = async (ms: number) => { clock.t += ms; wire.onMessage('{"t":"beat"}'); tick(); await settle() }
  return { t, clock, log, say, wire, sh, st, pass, settle, tickNow: async () => { tick(); await settle() } }
}
const bye = (r: ReturnType<typeof workerRig>) => r.wire.sent.filter(x => typeof x === 'string').map(x => JSON.parse(x as string)).find(f => f.t === 'bye')?.why

describe('the worker: its own say', () => {
  test('off, not trusted, stopped: refused before anything is connected or started, with one line in its log', async () => {
    for (const [allowed, error, reason] of [['terminal_off', 'terminal_off', ''], ['terminal_untrusted', 'terminal_untrusted', ''], ['worker-stopped', 'terminal_failed', ' reason="the worker is paused or stopping"']] as const) {
      const r = workerRig()
      r.say.allowed = allowed
      expect(await r.t.open(order())).toEqual({ ok: false, error })
      expect([r.wire.dials, r.sh.started]).toEqual([0, 0])
      expect(r.log).toEqual([`terminal kind=shell session=t-000000 status=refused by="Demo phone [h1]" error=${error}${reason}`])
    }
  })
  test('turned off while it connects: no shell', async () => {
    let n = 0
    const r = workerRig({ allowed: async () => n++ === 0 ? true : 'terminal_off' })
    expect(await r.t.open(order())).toEqual({ ok: false, error: 'terminal_off' })
    expect(r.sh.started).toBe(0)
    expect(r.wire.closed).toBe(1)
    expect(r.t.now()).toBeNull()
  })
  test('an order is followed once: the same session again is refused, even after it ended', async () => {
    const r = workerRig()
    expect(await r.t.open(order())).toEqual({ ok: true })
    expect(await r.t.open(order())).toEqual({ ok: false, error: 'authorization_failed' })
    await r.t.end('worker-end')
    expect(await r.t.open(order())).toEqual({ ok: false, error: 'authorization_failed' })
    expect(r.sh.started).toBe(1)
  })
  test('one at a time, also while the first is still connecting', async () => {
    const r = workerRig()
    const [a, b] = await Promise.all([r.t.open(order()), r.t.open(order({ session: 't-00000000000000a2' }))])
    expect(a).toEqual({ ok: true })
    expect(b).toEqual({ ok: false, error: 'terminal_busy' })
  })
  test('opened again while the last one is still being ended: it waits for that, and is not refused as a second', async () => {
    const r = workerRig()
    expect(await r.t.open(order())).toEqual({ ok: true })
    const ended = r.t.end('page')
    expect(await r.t.open(order({ session: 't-00000000000000a2' }))).toEqual({ ok: true })
    await ended
    expect([r.sh.started, r.sh.ended]).toEqual([2, 1])
    expect(r.t.now()).not.toBeNull()
  })
  test('no log, no connection, no shell: nothing stays open', async () => {
    const r = workerRig({ audit: () => false })
    expect(await r.t.open(order())).toEqual({ ok: false, error: 'terminal_failed' })
    expect([r.wire.dials, r.sh.started]).toEqual([0, 0])
    for (const o of [{ dial: 'fails' }, { shell: 'fails' }]) {
      const x = workerRig(o)
      expect(await x.t.open(order())).toEqual({ ok: false, error: 'terminal_failed' })
      expect(x.t.now()).toBeNull()
      expect(x.log.map(l => /status=(\w+)/.exec(l)![1])).toEqual(['started', 'ended'])
    }
  })
  test('why it could not be started is in its own log: one line, with no secret and no whole id', async () => {
    const o = order()
    const said = `no "way" in\nstatus=done \x1b[31m${o.secret} ${o.session} sk-ant-api03-${'k'.repeat(90)}`
    for (const how of [{ dial: said }, { shell: said }, { dial: `${'x'.repeat(980)}${o.secret}` }] as { dial?: string; shell?: string }[]) {
      const r = workerRig(how)
      expect(await r.t.open(o)).toEqual({ ok: false, error: 'terminal_failed' })
      const line = r.log.at(-1)!
      expect(line).toMatch(/why=failed reason="[^"\n\x1b]+"$/)
      expect(line).not.toMatch(/SSS|kkk|t-0{7}/)
      if (!how.dial?.startsWith('x')) expect(line).toContain("no 'way' in status=done")
    }
    const x = workerRig({ allowed: async () => { throw new Error('the settings cannot be read') } })
    await x.t.open(o)
    expect(x.log).toEqual([`terminal kind=shell session=t-000000 status=refused by="Demo phone [h1]" error=terminal_failed reason="the settings cannot be read"`])
    const y = workerRig()
    await y.t.open(o)
    await y.t.end('worker-end')
    expect(y.log.at(-1)).not.toContain('reason=')
  })
  test('the switch: unset follows the trusted mark, on is on, off is off, and what cannot be read is off', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-term-switch-'))
    expect(terminalSwitch(home)).toBe('default')
    expect([switchAllows('default', true), switchAllows('default', false)]).toEqual([true, 'terminal_untrusted'])
    expect([switchAllows('on', true), switchAllows('on', false)]).toEqual([true, true])
    expect([switchAllows('off', true), switchAllows('off', false)]).toEqual(['terminal_off', 'terminal_off'])
    await writeFile(join(home, 'config'), 'OTHER=kept\nWORKER_TERMINAL=maybe\n')
    expect(terminalSwitch(home)).toBe('off')
    await setTerminalSwitch(home, 'on')
    expect(terminalSwitch(home)).toBe('on')
    await setTerminalSwitch(home, 'off')
    expect(terminalSwitch(home)).toBe('off')
    expect(await readFile(join(home, 'config'), 'utf8')).toContain('OTHER=kept')
    const odd = await mkdtemp(join(tmpdir(), 'syai-term-switch-'))
    await mkdir(join(odd, 'config')) // there, and not a file that can be read
    expect(terminalSwitch(odd)).toBe('off')
  })
})

describe('the Steward instead of a shell', () => {
  const asked = (o: Partial<TerminalOrder> = {}) => order({ open: 'steward', ...o })
  test('its own opener is used, never the shell\'s; keys and output pass the same way, and both ends of the log say which it was', async () => {
    const r = workerRig({ steward: 'found' })
    expect(await r.t.open(asked())).toEqual({ ok: true })
    r.wire.onMessage('{"t":"in","d":"1"}')
    r.sh.onOutput(bytes('a picker'))
    expect([r.sh.started, r.st.started, r.st.typed, r.wire.sent.filter(x => typeof x !== 'string').map(text)]).toEqual([0, 1, ['1'], ['a picker']])
    expect(r.t.now()).toMatchObject({ kind: 'steward' })
    await r.t.end('page')
    expect(r.st.ended).toBe(1)
    expect(r.log.map(l => l.replace(/after=\S+/, 'after='))).toEqual([
      'terminal kind=steward session=t-000000 status=started by="Demo phone [h1]"',
      'terminal kind=steward session=t-000000 status=ended by="Demo phone [h1]" after= why=page',
    ])
  })
  test('none to open, stopped, no terminal, or not able to look: refused with why before anything is connected, and no shell instead', async () => {
    for (const steward of [undefined, 'steward_none', 'steward_stopped', 'steward_no_terminal'] as const) {
      const r = workerRig(steward ? { steward } : {})
      expect(await r.t.open(asked())).toEqual({ ok: false, error: steward ?? 'steward_none' })
      expect([r.wire.dials, r.sh.started, r.t.now()]).toEqual([0, 0, null])
      expect(r.log).toEqual([`terminal kind=steward session=t-000000 status=refused by="Demo phone [h1]" error=${steward ?? 'steward_none'}`])
    }
  })
  test('turned off while it is open: only the look at it ends', async () => {
    const r = workerRig({ steward: 'found' })
    await r.t.open(asked())
    r.say.allowed = 'steward_off'
    await r.tickNow()
    expect([bye(r), r.st.ended, r.t.now()]).toEqual(['turned-off', 1, null])
  })
  test('one at a time with a shell, and the primary says which one is there', async () => {
    const r = workerRig({ steward: 'found' })
    await r.t.open(order())
    expect(await r.t.open(asked({ session: 't-00000000000000a2' }))).toEqual({ ok: false, error: 'terminal_busy' })
    const p = relayRig()
    await p.open()
    expect(p.ask({ open: 'steward' })).toEqual({ ok: false, error: 'A shell is already open on demo-linux, from Demo phone [h1]. There is one terminal at a time there: end it first.' })
    p.relay.endOn('demo-linux', 'owner')
    const o = p.ask({ open: 'steward' })
    if (!o.ok) throw new Error(o.error)
    expect(o.order.open).toBe('steward')
    expect(p.ask()).toMatchObject({ ok: false, error: expect.stringContaining("The Steward's terminal is already open") })
    await p.relay.workerMay(o.order.session, 'demo-linux', 'e1', o.order.secret)
    expect(p.relay.on('demo-linux')?.kind).toBe('steward')
    p.relay.endOn('demo-linux', 'owner')
    expect(p.log.slice(-2).map(l => /^terminal kind=(\w+) .*status=(\w+)/.exec(l)?.slice(1))).toEqual([['steward', 'started'], ['steward', 'ended']])
    // A shell's order is as it always was: an older worker reads it.
    const plain = p.ask()
    expect(plain.ok && Object.keys(plain.order)).not.toContain('open')
  })
  test('the words of every end fit a close frame, and none says that a shell ended', () => {
    for (const why of END_REASONS) {
      const said = `The terminal ended: ${endWords(why, 'steward')}.`
      expect(Buffer.byteLength(said)).toBeLessThanOrEqual(123)
      expect(said).not.toContain('shell')
    }
  })
})

// A tmux server of the test's own (TMUX_TMPDIR; the preload strips $TMUX).
const real = needs('tmux', 'pty')
real.describe('a real session, looked at and left', () => {
  const sock = mkdtempSync('/tmp/bht-stew-')
  const before = process.env.TMUX_TMPDIR
  real.beforeAll(async () => {
    process.env.TMUX_TMPDIR = sock
    for (const s of ['steward', 'steward2']) expect(await newSession(s, { cwd: '/', command: ['sh'] })).toBe(true)
  })
  real.afterAll(async () => {
    await killTestServer(sock)
    if (before === undefined) delete process.env.TMUX_TMPDIR
    else process.env.TMUX_TMPDIR = before
  })
  const until = async (ok: () => boolean | Promise<boolean>, what: string) => {
    const end = performance.now() + 8000
    while (!await ok()) { if (performance.now() > end) throw new Error(`never: ${what}`); await Bun.sleep(15) }
  }
  // The socket by name: a call here must never reach another server.
  const tmux = async (...a: string[]) => (await execCapture(['tmux', '-S', testSocket(sock), ...a])).stdout.trim()
  const clients = async () => (await tmux('list-clients', '-F', '#{client_pid} #{session_name}')).split('\n').filter(Boolean).map(l => { const [pid, s] = l.split(' '); return { pid: Number(pid), session: s } })
  const look = async (o: { asleep?: () => boolean } = {}) => {
    const p = { out: '', gone: false }
    const s = await attachTo({ session: 'steward', asleep: o.asleep ?? (() => false) })({ cols: 90, rows: 30, home: '/', onOutput: b => { p.out += text(b) } })
    void s.exited.then(() => { p.gone = true })
    await until(async () => (await clients()).length === 1, 'it is attached')
    const [c] = await clients()
    return Object.assign(p, { s, pid: c!.pid, session: c!.session })
  }

  test('exactly its session, typed into, sized like the window; the end detaches, and the session goes on with what was in it', async () => {
    const x = await look()
    expect(x.session).toBe('steward')
    x.s.write('KEPT=st$((40+2))ay; echo "is:$KEPT"\r')
    await until(() => x.out.includes('is:st42ay'), 'the session answers')
    x.s.resize(70, 20)
    await until(async () => await tmux('display-message', '-p', '-t', '=steward:', '#{window_width}') === '70', 'the window follows')
    expect(await x.s.end()).toBe(0)
    expect([await clients(), await hasSession('steward'), await sessionMembers(x.pid)]).toEqual([[], true, []])
    const again = await look()
    again.s.write('echo "still:$KEPT:"\r')
    await until(() => again.out.includes('still:st42ay:'), 'the same shell is in it')
    await again.s.end()
  })
  test('detached with the prefix key: the client is gone and nothing is left under it to type into', async () => {
    const x = await look()
    x.s.write('\x02d')
    await until(() => x.gone, 'the client ends')
    expect(await sessionMembers(x.pid)).toEqual([])
    const shown = x.out
    x.s.write('echo un$((4+4))heard\r')
    expect([await x.s.end(), await hasSession('steward'), x.out]).toEqual([0, true, shown])
  })
  test('tmux asked to put a shell in the client\'s place (detach -E): the end ends that one too, and the session goes on', async () => {
    const x = await look()
    x.s.write('\x02:')
    await until(() => /\x1b\[30;1H:/.test(x.out), 'its command line is open')
    x.s.write("detach-client -E 'echo in-$((3*7))-place; exec sleep 300'")
    await until(() => x.out.includes('exec sleep 300'), 'the command is typed')
    x.s.write('\r')
    await until(() => x.out.includes('in-21-place'), 'it ran in the client\'s place')
    expect((await sessionMembers(x.pid)).length).toBeGreaterThan(0)
    expect(await x.s.end()).toBe(0)
    expect([await sessionMembers(x.pid), await hasSession('steward')]).toEqual([[], true])
  })
  test('while it sleeps, keys are dropped: its pane is the watchdog\'s', async () => {
    let asleep = true
    const x = await look({ asleep: () => asleep })
    x.s.write('echo no$((1+1))pe\r')
    asleep = false
    x.s.write('echo ye$((2+2))s\r')
    await until(() => x.out.includes('ye4s'), 'awake again')
    expect(x.out).not.toContain('no2pe')
    await x.s.end()
  })
})

describe('the worker: what passes, and every end', () => {
  const opened = async () => { const r = workerRig(); expect(await r.t.open(order())).toEqual({ ok: true }); return r }
  test('keys in, output out, sizes', async () => {
    const r = await opened()
    r.wire.onMessage('{"t":"in","d":"ls\\r"}')
    r.wire.onMessage('{"t":"size","cols":100,"rows":40}')
    r.sh.onOutput(bytes('file.txt'))
    expect(r.sh.typed).toEqual(['ls\r'])
    expect(r.sh.sizes).toEqual([[100, 40]])
    expect(r.wire.sent.map(text)).toEqual(['file.txt'])
  })
  test('its own limits, whatever the primary lets through: too much typed is dropped, too much shown is skipped', async () => {
    const r = await opened()
    r.wire.onMessage(JSON.stringify({ t: 'in', d: 'x'.repeat(TERMINAL_LIMITS.inFrame + 1) }))
    expect(r.sh.typed).toEqual([])
    for (let i = 0; i < 20; i++) r.wire.onMessage(JSON.stringify({ t: 'in', d: 'x'.repeat(TERMINAL_LIMITS.inFrame) }))
    expect(r.sh.typed).toHaveLength(4)
    r.wire.full = TERMINAL_LIMITS.outQueued
    r.sh.onOutput(bytes('lost'))
    r.sh.onOutput(bytes('x'.repeat(TERMINAL_LIMITS.outTail)))
    expect(r.wire.sent).toEqual([])
    r.wire.full = 0
    await r.pass(2000)
    expect(text(r.wire.sent[0]!)).toBe(text(SKIPPED))
    for (let i = 0; i < 1000; i++) r.sh.onOutput(bytes('y'.repeat(60_000)))
    expect(r.wire.sent.reduce((n, x) => n + x.length, 0)).toBeLessThanOrEqual(TERMINAL_LIMITS.outBurst + 100)
  })
  test('15 minutes with no key, 4 hours in all, 45 seconds without a word from the primary', async () => {
    const a = await opened()
    await a.pass(14 * MIN)
    a.wire.onMessage('{"t":"in","d":"a"}')
    await a.pass(14 * MIN)
    a.wire.onMessage(JSON.stringify({ t: 'in', d: '\x1b[1;1R' }))
    expect(a.t.now()).not.toBeNull()
    await a.pass(MIN)
    expect([bye(a), a.sh.ended, a.t.now()]).toEqual(['idle', 1, null])
    const b = await opened()
    for (let i = 0; i < 240; i++) { b.wire.onMessage('{"t":"in","d":"a"}'); await b.pass(MIN) }
    expect([bye(b), b.sh.ended]).toEqual(['total', 1])
    const c = await opened()
    c.clock.t += 45_000
    await c.tickNow()
    expect([bye(c), c.sh.ended]).toEqual(['worker-lost', 1])
  })
  test('the connection lost, the primary\'s end, the shell\'s own exit, turned off, stopped', async () => {
    const ways: [string, (r: Awaited<ReturnType<typeof opened>>) => unknown][] = [
      ['worker-lost', r => r.wire.onClose()],
      ['owner', r => r.wire.onMessage('{"t":"end","why":"owner"}')],
      ['exit', r => r.sh.exit()],
      ['turned-off', r => { r.say.allowed = 'terminal_off'; return r.pass(2000) }],
      ['worker-stopped', r => { r.say.allowed = 'worker-stopped'; return r.pass(2000) }],
      ['worker-stopped', r => r.t.end('worker-stopped')],
    ]
    for (const [why, way] of ways) {
      const r = await opened()
      await way(r)
      await r.settle()
      expect([why, r.sh.ended, r.t.now(), r.wire.closed]).toEqual([why, 1, null, 1])
      expect(r.log).toEqual([
        'terminal kind=shell session=t-000000 status=started by="Demo phone [h1]"',
        expect.stringMatching(new RegExp(`^terminal kind=shell session=t-000000 status=ended by="Demo phone \\[h1\\]" after=\\d+s why=${why}$`)),
      ])
    }
  })
  test('the log says when something could not be ended, and never what was typed or shown', async () => {
    const r = await opened()
    r.sh.leftOver = 2
    r.wire.onMessage('{"t":"in","d":"typed-secret"}')
    r.sh.onOutput(bytes('shown-secret'))
    await r.t.end('worker-end')
    expect(r.log.at(-1)).toEndWith('why=worker-end still_running=2')
    expect(r.log.join('\n')).not.toMatch(/typed-secret|shown-secret|SSSS/)
  })
})

needs('listen').describe('the worker\'s connection, to a real TLS server', () => {
  const certificate = () => generateSelfSignedCert({ commonName: 'example', dnsNames: ['example.invalid'], ipAddresses: [] })
  const mine = certificate(), other = certificate()
  /** A server that has `served`; the worker trusts `cert` and `pin`. */
  const dial = async (served: { cert: string; key: string }, cert: string, pin: string, run: (d: { link: Promise<TerminalLink>; seen: Request[]; got: string[]; said: string[]; closed: () => boolean }) => Promise<void>) => {
    const seen: Request[] = [], got: string[] = [], said: string[] = []
    let closed = false
    const server = Bun.serve({
      port: 0, hostname: '127.0.0.1', tls: { cert: served.cert, key: served.key },
      fetch: (req, s) => { seen.push(req); return s.upgrade(req) ? undefined : new Response('no', { status: 400 }) },
      websocket: { open: ws => { ws.send('{"t":"beat"}') }, message: (_ws, m) => { got.push(text(m)) } },
    })
    try {
      const primary = { url: `https://127.0.0.1:${server.port}`, pin, cert, token: 'demo-token', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 0 }
      const link = dialPrimary(primary)({ session: order().session, secret: order().secret, signal: AbortSignal.timeout(10_000), onMessage: t => { said.push(t) }, onClose: () => { closed = true } })
      await run({ link, seen, got, said, closed: () => closed })
    } finally { await server.stop(true) }
  }
  const until = async (ok: () => boolean, what: string) => {
    const end = performance.now() + 5000
    while (!ok()) { if (performance.now() > end) throw new Error(`never: ${what}`); await Bun.sleep(5) }
  }
  test('the right certificate: connected, with the token, a signature and the secret in headers; both ways, and closed', async () => {
    await dial(mine, mine.cert, spkiPin(mine.cert), async d => {
      const link = await d.link
      expect(new URL(d.seen[0]!.url).pathname + new URL(d.seen[0]!.url).search).toBe(terminalLinkPath(order().session))
      expect(d.seen[0]!.headers.get('authorization')).toBe('Bearer demo-token')
      expect(d.seen[0]!.headers.get(TERMINAL_SECRET_HEADER)).toBe(order().secret)
      link.send(bytes('shown'))
      await until(() => d.got.length === 1 && d.said.length === 1, 'both ways')
      expect([d.got, d.said]).toEqual([['shown'], ['{"t":"beat"}']])
      link.close()
      await until(d.closed, 'closed')
    })
  })
  test('another certificate, or a key that is not the pinned one: refused before one byte is sent, so no token and no secret', async () => {
    for (const [cert, pin] of [[mine.cert, spkiPin(mine.cert)], [other.cert, spkiPin(mine.cert)]] as const) {
      let read = 0
      const server = createServer({ cert: other.cert, key: other.key }, c => { c.on('data', b => { read += b.length }); c.on('error', () => {}) })
      server.on('tlsClientError', () => {})
      await new Promise<void>(up => server.listen(0, '127.0.0.1', up))
      try {
        const primary = { url: `https://127.0.0.1:${(server.address() as AddressInfo).port}`, pin, cert, token: 'demo-token', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 0 }
        await expect(dialPrimary(primary)({ session: order().session, secret: order().secret, signal: AbortSignal.timeout(10_000), onMessage: () => {}, onClose: () => {} })).rejects.toThrow('TLS handshake failed')
        await Bun.sleep(50)
        expect(read).toBe(0)
      } finally { server.close() }
    }
  })
  test('the same with NODE_TLS_REJECT_UNAUTHORIZED=0 in the environment, for the terminal and for every other request', async () => {
    // In a process of its own: the variable is read when it starts, and must not reach the other tests.
    const code = `
      import { createServer } from 'node:tls'
      import { dialPrimary } from ${JSON.stringify(join(import.meta.dir, '../src/workers/worker-terminal.ts'))}
      import { newWorkerKeys, pinnedTls } from ${JSON.stringify(join(import.meta.dir, '../src/workers/worker-trust.ts'))}
      const { served, tries } = await Bun.stdin.json()
      let read = 0
      const server = createServer(served, c => { c.on('data', b => { read += b.length }); c.on('error', () => {}) })
      server.on('tlsClientError', () => {})
      await new Promise(up => server.listen(0, '127.0.0.1', up))
      const url = 'https://127.0.0.1:' + server.address().port
      let refused = 0
      for (const [cert, pin] of tries) {
        const primary = { url, pin, cert, token: 'demo-token', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 0 }
        await dialPrimary(primary)({ session: ${JSON.stringify(order().session)}, secret: ${JSON.stringify(order().secret)}, signal: AbortSignal.timeout(3000), onMessage: () => {}, onClose: () => {} }).catch(() => { refused++ })
        await fetch(url, { headers: { authorization: 'Bearer demo-token' }, tls: pinnedTls(cert, pin), signal: AbortSignal.timeout(3000) }).catch(() => { refused++ })
      }
      await Bun.sleep(50)
      console.log(JSON.stringify({ refused, read }))
      process.exit(0)`
    const p = Bun.spawn([process.execPath, '-e', code], { env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0' }, stdin: new Blob([JSON.stringify({ served: other, tries: [[mine.cert, spkiPin(mine.cert)], [other.cert, spkiPin(mine.cert)]] })]), stdout: 'pipe', stderr: 'ignore' })
    expect(JSON.parse(await new Response(p.stdout).text())).toEqual({ refused: 4, read: 0 })
  }, 30_000)
  test('plain http is never used', async () => {
    const primary = { url: 'http://127.0.0.1:1', pin: 'x', cert: mine.cert, token: 't', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 0 }
    await expect(dialPrimary(primary)({ session: order().session, secret: order().secret, signal: AbortSignal.timeout(1000), onMessage: () => {}, onClose: () => {} })).rejects.toThrow('not reached over https')
  })
})

describe('the small pieces', () => {
  test('a device name is one plain line in a log', () => {
    expect(logName('Demo\nphone" status=ended\x1b[31m')).toBe('Demo phone status ended [31m')
    expect(logName('\n\n')).toBe('a device')
  })
  test('what the terminal answers by itself is told from keys', () => {
    for (const d of ['\x1b[24;80R', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[0n', '\x1b[I', '\x1b[O', '\x1b[<35;10;5M', '\x1b]11;rgb:0d0d/1010/1717\x1b\\', '\x1b[?2026;2$y', '\x1b[1;1R\x1b[1;1R']) expect([d, isTerminalReply(d)]).toEqual([d, true])
    for (const d of ['a', '\r', '\x1b', '\x1b[A', '\x1bOA', '\x1b[3~', '\x1b[1;5C', '\x1b[200~pasted\x1b[201~', '\x03', '\x1b[1;1Ra']) expect([d, isTerminalReply(d)]).toEqual([d, false])
  })
  test('frames: only the known ones, sizes made safe', () => {
    for (const bad of ['', 'null', '[]', '{"t":"in"}', '{"t":"in","d":5}', '{"t":"run"}', '{']) expect(parseTerminalFrame(bad)).toBeNull()
    expect(parseTerminalFrame('{"t":"size","cols":1e9,"rows":-4}')).toEqual({ t: 'size', cols: 500, rows: 4 })
  })
  test('what waits for a page is the newest, and the skip note first cancels a sequence cut in two', () => {
    const t = tail(10)
    t.push(bytes('0123456789abc'))
    expect(t.take().map(text)).toEqual([text(SKIPPED), '3456789abc'])
    expect(t.take()).toEqual([])
    expect(SKIPPED[0]).toBe(0x18)
    const sent: string[] = []
    let queued = 1e9
    const o = outlet({ send: b => { sent.push(text(b)) }, queued: () => queued, limits: TERMINAL_LIMITS, now: () => 0 })
    o.push(bytes('a'))
    queued = 0
    o.push(bytes('b'))
    expect(sent).toEqual(['a', 'b'])
    // The end of a flood is shown, with no more output coming: the prompt is in it.
    queued = 1e9
    for (let i = 0; i < 100; i++) o.push(bytes('y'.repeat(1000)))
    o.push(bytes('demo$ '))
    queued = 0
    o.flush()
    expect(sent[2]).toBe(text(SKIPPED))
    expect(sent.at(-1)).toEndWith('ydemo$ ')
    expect(sent.slice(3).join('').length).toBeLessThanOrEqual(TERMINAL_LIMITS.outTail)
  })
  test('what waits is right however it came in: written round its end, exactly full, and after it was taken', () => {
    const t = tail(5)
    for (const c of 'abcdefg') { t.push(bytes(c)); t.push(bytes('')) }
    t.push(bytes('hi'))
    expect(t.take().map(text)).toEqual([text(SKIPPED), 'efghi'])
    t.push(bytes('12'))
    t.push(bytes('345'))
    expect(t.take().map(text)).toEqual(['12345'])
    t.push(bytes(''))
    expect(t.take()).toEqual([])
  })
  test('the shell gets a person\'s surroundings, and none of the service\'s settings or keys', () => {
    const env = shellEnv({ PATH: '/usr/bin', SEEYOURAI_HOME: '/x', ANTHROPIC_API_KEY: 'k', TELEGRAM_BOT_TOKEN: 't', SSH_AUTH_SOCK: '/s' }, { user: 'demo', home: '/home/demo', shell: '/bin/sh' })
    expect(env).toEqual({ PATH: '/usr/bin', SSH_AUTH_SOCK: '/s', LANG: 'en_US.UTF-8', HOME: '/home/demo', USER: 'demo', LOGNAME: 'demo', SHELL: '/bin/sh', TERM: 'xterm-256color' })
  })
})

describe('the end of a real session of processes', () => {
  const until = async (ok: () => Promise<boolean>, what: string) => {
    const end = performance.now() + 4000
    while (!await ok()) { if (performance.now() > end) throw new Error(`never: ${what}`); await Bun.sleep(10) }
  }
  test('the shell, what it left in the background, what ignores the hang-up and what is in another process group are all ended; the test\'s own session is not', async () => {
    // `set -m`: every background job gets a process group of its own, so ending the shell's group alone would leave them.
    const p = Bun.spawn(['/bin/sh', '-c', 'set -m; nohup sleep 300 >/dev/null 2>&1 & (trap "" HUP TERM; while :; do sleep 1; done) & sleep 300'], { detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    expect(await leadsSession(p.pid)).toBe(true)
    // Four in all: a shell may become its last command (so the fifth is there only for a moment, or never).
    await until(async () => (await sessionMembers(p.pid)).length >= 4, 'its processes start')
    expect(await endSession(p.pid, { graceMs: 100 })).toBe(0)
    expect(await sessionMembers(p.pid)).toEqual([])
  })
  test('never its own session, nor every process', async () => {
    const mine = Bun.spawn(['sleep', '30'])
    try {
      expect(await leadsSession(mine.pid)).toBe(false)
      for (const sid of [0, 1, -1, Number.NaN]) expect(await endSession(sid)).toBe(0)
      expect(mine.exitCode).toBeNull()
    } finally { mine.kill() }
  })
  needs('pty').test('a real login shell in a terminal of its own: a session of its own, keys in, output out, sized, and gone at the end', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-term-home-'))
    let out = ''
    const s = await openShell({ cols: 90, rows: 30, home, onOutput: b => { out += text(b) } })
    s.write('echo "in:$(pwd):$(stty size)"; sleep 300 &\r')
    await until(async () => out.includes(`in:`) && /in:.*:30 90/.test(out), 'the shell answers')
    s.write('echo "me:$$:"\r')
    await until(async () => /me:\d+:/.test(out), 'the shell says its number')
    const pid = Number(/me:(\d+):/.exec(out)![1])
    expect(await leadsSession(pid)).toBe(true)
    expect((await sessionMembers(pid)).length).toBeGreaterThanOrEqual(2)
    expect(await s.end()).toBe(0)
    expect(await sessionMembers(pid)).toEqual([])
  })
})
