// "Tell me if it goes quiet" (lib/system/quiet-watch.ts, commands/quiet-watch-routes.ts): another computer notices
// when one goes quiet and tells the owner once. A fake clock (`at`, minutes from a fixed noon in UTC) and a fake sender.
// The numbers in the describe names are the points of the spec they pin. Names are invented.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  cleanName, createQuietWatch, FLAP_MS, NAME_MAX, readQuietWatchState, type QuietCheck,
} from '../src/lib/system/quiet-watch.ts'
import type { AlertClock } from '../src/lib/claude/auth-health.ts'
import { saveKnownComputers, setWatch, rememberSeen, type KnownComputer } from '../src/lib/system/known-computers.ts'
import { createRemoteServices } from '../src/commands/remote-services.ts'
import type { PeerRecord } from '../src/commands/discover.ts'
import { quietWatchRoutes, quietWatchTick } from '../src/commands/quiet-watch-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { ownerAlertSender, ownerReach } from '../src/commands/owner-notice-send.ts'
import { quietWatchWords } from '../src/ui/quiet-watch-words.ts'
import { mkdtempSync } from './tmp'

const NOON = Date.UTC(2026, 11, 18, 12, 0)
const at = (min: number) => NOON + min * 60_000
const NO_QUIET: AlertClock = { timeZone: 'UTC', quietStartMin: 0, quietEndMin: 0 }
const NIGHT: AlertClock = { timeZone: 'UTC', quietStartMin: 22 * 60, quietEndMin: 7 * 60 }

const computer = (name: string, o: Partial<KnownComputer> = {}): KnownComputer =>
  ({ name, ip: '192.0.2.9', port: 4300, bots: [], lastSeen: new Date(NOON).toISOString(), watch: true, ...o })

function rig(o: { clock?: AlertClock; file?: string; sendOk?: () => boolean } = {}) {
  const file = o.file ?? join(mkdtempSync('/tmp/quiet-watch-'), 'quiet-watch.json')
  const sent: string[] = []
  const logs: string[] = []
  const watch = createQuietWatch({
    file,
    send: async text => { if (o.sendOk && !o.sendOk()) return false; sent.push(text); return true },
    clock: () => o.clock ?? NO_QUIET,
    log: l => logs.push(l),
  })
  return { file, sent, logs, watch }
}

/** A check where this computer sees itself, and `answered` answered. */
const facts = (known: KnownComputer[], answered: string[], o: Partial<QuietCheck> = {}): QuietCheck =>
  ({ known, answered: ['demo-host', ...answered], selfSeen: true, self: 'demo-host', ...o })

/** Checks once a minute from `from` to `to` (inclusive), each with what `answers(min)` says answered. */
async function run(w: ReturnType<typeof rig>['watch'], known: KnownComputer[], from: number, to: number, answers: (min: number) => string[], o: Partial<QuietCheck> = {}) {
  for (let m = from; m <= to; m++) await w.check(facts(known, answers(m), o), at(m))
}

describe('2. quiet = 15 minutes without an answer and at least 3 failed checks in a row', () => {
  test('one minute short of 15 says nothing; at 15 it says it once', async () => {
    const r = rig()
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 30, m => (m < 10 ? ['demo-mac'] : []))
    // Last answered at minute 9: quiet from minute 24 on, and only once.
    expect(r.sent).toEqual(['demo-mac has not answered since 12:09 PM. Seen from demo-host; you will hear once more when it answers again.'])
  })

  test('long silent, but fewer than 3 failed checks in a row: nothing yet', async () => {
    const r = rig()
    // This computer has been up for an hour, not watching it; then the switch goes on for one long silent.
    const off = [computer('demo-mac', { watch: undefined, lastSeen: new Date(at(-120)).toISOString() })]
    await run(r.watch, off, 0, 60, () => [])
    const on = [computer('demo-mac', { lastSeen: new Date(at(-120)).toISOString() })]
    await r.watch.check(facts(on, []), at(61))
    await r.watch.check(facts(on, []), at(62))
    expect(r.sent).toEqual([])
    await r.watch.check(facts(on, []), at(63))
    expect(r.sent).toHaveLength(1)
  })

  test('answering once resets the count', async () => {
    const r = rig()
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 40, m => (m % 10 === 0 ? ['demo-mac'] : []))
    expect(r.sent).toEqual([])
  })
})

describe('3. never blame the other computer for this one\'s trouble', () => {
  test('just started: it waits a full window, even for a computer long silent', async () => {
    const r = rig()
    const known = [computer('demo-mac', { lastSeen: new Date(at(-600)).toISOString() })]
    await run(r.watch, known, 0, 14, () => [])
    expect(r.sent).toEqual([])
    await r.watch.check(facts(known, []), at(15))
    expect(r.sent).toHaveLength(1)
    expect(r.sent[0]).toContain('has not answered since 2:00 AM')
  })

  test('woke from sleep: it waits a full window again, and logs one line', async () => {
    const r = rig()
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 5, () => ['demo-mac'])
    // Asleep for an hour; it wakes and demo-mac does not answer yet.
    await run(r.watch, known, 65, 79, () => [])
    expect(r.sent).toEqual([])
    expect(r.logs.filter(l => l.includes('did not check for'))).toHaveLength(1)
    await r.watch.check(facts(known, []), at(80))
    expect(r.sent).toHaveLength(1)
  })

  test('cannot see itself on the tailnet: nothing said, one log line, and a full window after it can again', async () => {
    const r = rig()
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 5, () => ['demo-mac'])
    await run(r.watch, known, 6, 40, () => [], { selfSeen: false, answered: [] })
    expect(r.sent).toEqual([])
    expect(r.logs.filter(l => l.includes('does not see itself'))).toHaveLength(1)
    // Its last miss was at minute 40: a full window from there.
    await run(r.watch, known, 41, 54, () => [])
    expect(r.sent).toEqual([])
    await r.watch.check(facts(known, []), at(55))
    expect(r.sent).toHaveLength(1)
  })

  test('nothing else it normally reaches answers either: nothing said, one log line', async () => {
    const r = rig()
    const known = [computer('demo-mac'), computer('demo-linux', { watch: undefined })]
    await run(r.watch, known, 0, 5, () => ['demo-mac', 'demo-linux'])
    await run(r.watch, known, 6, 60, () => [])
    expect(r.sent).toEqual([])
    expect(r.logs.filter(l => l.includes('neither does anything else'))).toHaveLength(1)
  })

  test('the others answer: it is the quiet one', async () => {
    const r = rig()
    const known = [computer('demo-mac'), computer('demo-linux', { watch: undefined })]
    await run(r.watch, known, 0, 30, m => (m < 5 ? ['demo-mac', 'demo-linux'] : ['demo-linux']))
    expect(r.sent).toHaveLength(1)
  })

  test('only two computers, and this one loses its own internet: the other is not blamed afterwards', async () => {
    let online = true
    const r = rig({ sendOk: () => online })
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 60, m => { online = m < 10 || m > 50; return online ? ['demo-mac'] : [] })
    expect(r.sent).toEqual([])
    expect(r.logs.filter(l => l.includes('may have been the one cut off'))).toHaveLength(1)
    // The next real silence is told.
    await run(r.watch, known, 61, 90, () => [])
    expect(r.sent).toHaveLength(1)
  })

  test('a message that fails at first and gets through later: the back line still comes', async () => {
    let online = false
    const r = rig({ sendOk: () => online })
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 60, m => { online = m > 30; return m < 5 || m > 50 ? ['demo-mac'] : [] })
    expect(r.sent).toHaveLength(2)
    expect(r.sent[1]).toContain('demo-mac is back')
  })

  test('a computer not seen for days is not one it "normally reaches"', async () => {
    const r = rig()
    const known = [computer('demo-mac'), computer('demo-laptop', { watch: undefined, lastSeen: new Date(at(-5 * 24 * 60)).toISOString() })]
    await run(r.watch, known, 0, 30, m => (m < 5 ? ['demo-mac'] : []))
    expect(r.sent).toHaveLength(1)
  })
})

describe('4. one message when quiet, one when back, never repeated', () => {
  test('the pair, with the times and how long', async () => {
    const r = rig()
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 400, m => (m < 32 || m >= 399 ? ['demo-mac'] : []))
    expect(r.sent).toEqual([
      'demo-mac has not answered since 12:31 PM. Seen from demo-host; you will hear once more when it answers again.',
      'demo-mac is back. It was quiet from 12:31 PM to 6:39 PM (6 h).',
    ])
  })

  test('a daemon restart repeats nothing, and still says when it is back', async () => {
    const first = rig()
    const known = [computer('demo-mac')]
    await run(first.watch, known, 0, 30, m => (m < 5 ? ['demo-mac'] : []))
    expect(first.sent).toHaveLength(1)
    const again = rig({ file: first.file })
    await run(again.watch, known, 31, 90, () => [])
    expect(again.sent).toEqual([])
    await again.watch.check(facts(known, ['demo-mac']), at(91))
    expect(again.sent).toEqual(['demo-mac is back. It was quiet from 12:04 PM to 1:31 PM (1 h).'])
    expect(readQuietWatchState(first.file).quiet).toEqual({})
  })

  test('a computer that flaps gets at most one pair per 6 hours', async () => {
    const r = rig()
    const known = [computer('demo-mac')]
    // Quiet for 20 minutes out of every hour, for 12 hours.
    await run(r.watch, known, 0, 12 * 60, m => (m % 60 < 40 ? ['demo-mac'] : []))
    const quiet = r.sent.filter(t => t.includes('has not answered'))
    const back = r.sent.filter(t => t.includes('is back'))
    expect(quiet.length).toBe(back.length)
    expect(quiet.length).toBe(2)
    expect(r.logs.some(l => l.includes('not told'))).toBe(true)
    expect(FLAP_MS).toBe(6 * 60 * 60_000)
  })

  test('two checks at once (a slow probe) tell it once', async () => {
    const r = rig()
    const known = [computer('demo-mac')]
    // Last answered at minute 9: due at minute 24.
    await run(r.watch, known, 0, 23, m => (m < 10 ? ['demo-mac'] : []))
    expect(r.sent).toEqual([])
    await Promise.all([r.watch.check(facts(known, []), at(24)), r.watch.check(facts(known, []), at(24))])
    await r.watch.check(facts(known, []), at(25))
    expect(r.sent).toHaveLength(1)
  })

  test('a send that reaches no one is tried again, and not marked told', async () => {
    let ok = false
    const r = rig({ sendOk: () => ok })
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 30, m => (m < 5 ? ['demo-mac'] : []))
    expect(r.sent).toEqual([])
    expect(r.logs.filter(l => l.includes('could not reach the owner'))).toHaveLength(1)
    ok = true
    await r.watch.check(facts(known, []), at(31))
    expect(r.sent).toHaveLength(1)
    await r.watch.check(facts(known, []), at(32))
    expect(r.sent).toHaveLength(1)
  })
})

describe('5. quiet hours hold the message', () => {
  // Noon + 11 h = 23:00 UTC, inside 22:00-07:00.
  test('quiet at night: told when the quiet hours end', async () => {
    const r = rig({ clock: NIGHT })
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 659, () => ['demo-mac'])
    await run(r.watch, known, 660, 1139, () => [])
    expect(r.sent).toEqual([])
    await r.watch.check(facts(known, []), at(1140)) // 07:00
    expect(r.sent).toEqual(['demo-mac has not answered since Dec 18, 10:59 PM. Seen from demo-host; you will hear once more when it answers again.'])
  })

  test('quiet and back in the night: only the one "was quiet" line in the morning', async () => {
    const r = rig({ clock: NIGHT })
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 1140, m => (m < 692 || m >= 1019 ? ['demo-mac'] : []))
    expect(r.sent).toEqual(['demo-mac is back. It was quiet from Dec 18, 11:31 PM to 4:59 AM (5 h).'])
  })

  test('told before the night, back in it: the back line waits for the morning', async () => {
    const r = rig({ clock: NIGHT })
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 1140, m => (m < 560 || m >= 720 ? ['demo-mac'] : []))
    expect(r.sent).toHaveLength(2)
    expect(r.sent[1]).toBe('demo-mac is back. It was quiet from Dec 18, 9:19 PM to 12:00 AM (3 h).')
  })
})

describe('6. only facts', () => {
  test('no "crashed", "off" or "down" in what it says', async () => {
    const r = rig()
    const known = [computer('demo-mac')]
    await run(r.watch, known, 0, 100, m => (m < 5 || m > 90 ? ['demo-mac'] : []))
    expect(r.sent).toHaveLength(2)
    for (const t of r.sent) expect(t).not.toMatch(/crash|\boff\b|\bdown\b|dead|broken/i)
  })
})

describe('7. two computers may watch a third', () => {
  test('each says it, without coordinating', async () => {
    const a = rig(), b = rig()
    const known = [computer('demo-mac')]
    await run(a.watch, known, 0, 30, m => (m < 5 ? ['demo-mac'] : []))
    for (let m = 0; m <= 30; m++) await b.watch.check({ ...facts(known, m < 5 ? ['demo-mac'] : []), answered: ['demo-linux', ...(m < 5 ? ['demo-mac'] : [])], self: 'demo-linux' }, at(m))
    expect(a.sent).toHaveLength(1)
    expect(b.sent).toHaveLength(1)
    expect(b.sent[0]).toContain('Seen from demo-linux')
  })
})

describe('8. a name from another computer is untrusted text', () => {
  test('cleaned and capped', async () => {
    expect(cleanName('demo\u0007-mac\n\u202e')).toBe('demo-mac')
    expect(cleanName('x'.repeat(500))).toHaveLength(NAME_MAX)
    expect(cleanName('\u0000')).toBe('a computer')
    const r = rig()
    const known = [computer('demo-\u001b[31mmac')]
    await run(r.watch, known, 0, 30, m => (m < 5 ? ['demo-\u001b[31mmac'] : []))
    expect(r.sent[0]!.startsWith('demo-[31mmac has not answered')).toBe(true)
  })
})

describe('9. hidden, forgotten and switched-off computers are not watched', () => {
  test('off by default: a computer without the switch is never told about', async () => {
    const r = rig()
    await run(r.watch, [computer('demo-mac', { watch: undefined })], 0, 60, m => (m < 5 ? ['demo-mac'] : []))
    expect(r.sent).toEqual([])
  })

  test('hidden: not watched, even with the switch on', async () => {
    const r = rig()
    await run(r.watch, [computer('demo-mac', { hidden: true })], 0, 60, () => [])
    expect(r.sent).toEqual([])
  })

  test('switched off while quiet: its back line is never sent, and what was kept is dropped', async () => {
    const r = rig()
    const on = [computer('demo-mac')]
    await run(r.watch, on, 0, 30, m => (m < 5 ? ['demo-mac'] : []))
    expect(r.sent).toHaveLength(1)
    await r.watch.prune([computer('demo-mac', { watch: undefined })])
    expect(readQuietWatchState(r.file).quiet).toEqual({})
    await run(r.watch, on, 31, 35, () => ['demo-mac'])
    expect(r.sent).toHaveLength(1)
  })

  test('the switch survives being seen again, and a forget takes it away', () => {
    const watched = setWatch([computer('demo-mac', { watch: undefined })], 'DEMO-MAC', true)
    expect(watched.found).toBe(true)
    expect(watched.known[0]!.watch).toBe(true)
    const seen = rememberSeen(watched.known, [{ name: 'demo-mac', ip: '192.0.2.10', port: 4300 }], at(30))
    expect(seen.known[0]!.watch).toBe(true)
    expect(setWatch(seen.known, 'demo-mac', false).known[0]!.watch).toBeUndefined()
  })
})

// --- the route and the daemon's step

function home(): string {
  return mkdtempSync('/tmp/quiet-watch-home-')
}

async function services(h: string, found: () => PeerRecord[]) {
  await saveKnownComputers(h, [computer('demo-mac', { watch: undefined }), computer('demo-box', { watch: undefined, hidden: true })])
  return createRemoteServices({ port: 4300, seeyouraiHome: h, findComputers: async () => found(), remotePeers: async () => [] })
}

const OWNER: RouteCtx = { access: 'full', via: 'session', scope: 'owner', signIn: true }
const call = (remote: Awaited<ReturnType<typeof services>>, h: string, ctx: RouteCtx, body?: unknown, headers: Record<string, string> = {}) => {
  // Dialled by address, as another computer's daemon calls.
  const req = new Request('http://192.0.2.1:4300/api/peers/watch', body === undefined ? { headers } : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })
  return quietWatchRoutes(req, new URL(req.url), ctx, { seeyouraiHome: h, botsDir: join(h, 'bots'), remote })
}

describe('1 and 9. the switch: off by default, the owner at this dashboard only', () => {
  test('off for every computer until the owner turns it on; then on, and kept in computers.json', async () => {
    const h = home()
    const remote = await services(h, () => [])
    const got = await (await call(remote, h, OWNER))!.json() as { watching: string[]; afterMin: number; reach: { telegram: boolean } }
    expect(got.watching).toEqual([])
    expect(got.afterMin).toBe(15)
    expect(got.reach.telegram).toBe(false)
    expect((await call(remote, h, OWNER, { name: 'demo-mac', on: true }))!.status).toBe(200)
    expect(((await (await call(remote, h, OWNER))!.json()) as { watching: string[] }).watching).toEqual(['demo-mac'])
    const again = createRemoteServices({ port: 4300, seeyouraiHome: h, findComputers: async () => [], remotePeers: async () => [] })
    expect(again.computers.remembered().find(c => c.name === 'demo-mac')?.watch).toBe(true)
  })

  test('refused to a member, a device below Owner, a device without full access, and another computer', async () => {
    const h = home()
    const remote = await services(h, () => [])
    const refused = [
      { access: 'full', via: 'session', scope: 'member', signIn: true },
      { access: 'full', via: 'session', scope: 'full', signIn: true },
      { access: 'talk', via: 'session', scope: 'chat', signIn: true },
      { access: 'full', via: 'host', host: { name: 'demo-linux', aliases: [] } },
    ] as RouteCtx[]
    for (const ctx of refused) {
      expect((await call(remote, h, ctx))!.status).toBe(403)
      expect((await call(remote, h, ctx, { name: 'demo-mac', on: true }))!.status).toBe(403)
    }
    // Another computer's call header, whatever the gate made of it.
    expect((await call(remote, h, OWNER, undefined, { host: '192.0.2.1:4300', 'x-seeyourai-call': 'host' }))!.status).toBe(403)
    expect(remote.computers.remembered().some(c => c.watch)).toBe(false)
  })

  test('a hidden computer cannot be watched; an unknown one is said', async () => {
    const h = home()
    const remote = await services(h, () => [])
    expect((await call(remote, h, OWNER, { name: 'demo-box', on: true }))!.status).toBe(409)
    expect((await call(remote, h, OWNER, { name: 'demo-nowhere', on: true }))!.status).toBe(404)
    expect((await call(remote, h, OWNER, { name: 'demo-mac', on: 'yes' }))!.status).toBe(400)
  })
})

describe('2. the daemon\'s step reuses the probe, and makes none when nothing is watched', () => {
  test('no switch on: no probe', async () => {
    const h = home()
    let probes = 0
    const remote = await services(h, () => { probes++; return [] })
    const r = rig()
    expect(await quietWatchTick(remote.computers, r.watch)).toEqual([])
    expect(probes).toBe(0)
  })

  test('a switch on: the probe\'s answer is judged', async () => {
    const h = home()
    let t = NOON
    let probes = 0
    const self: PeerRecord = { name: 'demo-host', ip: '192.0.2.1', os: 'macOS', port: 4300, reachable: true, self: true }
    const mac: PeerRecord = { name: 'demo-mac', ip: '192.0.2.2', os: 'macOS', port: 4300, reachable: true }
    let macUp = true
    await saveKnownComputers(h, [computer('demo-mac')])
    const remote = createRemoteServices({ port: 4300, seeyouraiHome: h, now: () => t, findComputers: async () => { probes++; return macUp ? [self, mac] : [self] }, remotePeers: async () => [] })
    const r = rig()
    for (let m = 0; m <= 30; m++) {
      t = at(m)
      macUp = m < 5
      await quietWatchTick(remote.computers, r.watch)
    }
    expect(probes).toBe(31)
    expect(r.sent).toHaveLength(1)
  })
})

describe('the path to the owner', () => {
  function setUp(h: string, o: { chatId?: boolean; token?: boolean }) {
    if (o.chatId) writeFileSync(join(h, 'config'), 'TELEGRAM_ADMIN_CHAT_ID=12345\n')
    mkdirSync(join(h, 'bots'), { recursive: true })
    if (o.token) writeFileSync(join(h, 'bots', 'helperbot.env'), 'TELEGRAM_BOT_TOKEN=example-token\n')
  }

  test('the alert channel (Telegram to the owner\'s own chat, from an agent here with a token) and push to Owner devices', async () => {
    const h = home()
    setUp(h, { chatId: true, token: true })
    const told: string[] = []
    const pushed: string[] = []
    const send = ownerAlertSender({
      seeyouraiHome: h, botsDir: join(h, 'bots'), title: 'Computers', url: '/machines',
      push: { notifyHandles: async (_h, m) => { pushed.push(m.body); return 0 } },
      telegram: async (token, chatId, text) => { told.push(`${token}|${chatId}|${text}`); return true },
    })
    expect(await send('demo-mac has not answered since 12:32 AM.')).toBe(true)
    expect(told).toEqual(['example-token|12345|demo-mac has not answered since 12:32 AM.'])
    expect(pushed).toEqual(['demo-mac has not answered since 12:32 AM.'])
    expect(await ownerReach({ seeyouraiHome: h, botsDir: join(h, 'bots') })).toEqual({ telegram: true, pushDevices: 0 })
  })

  test('nothing set up: it reaches no one, and the switch says why', async () => {
    const h = home()
    setUp(h, { token: true })
    const send = ownerAlertSender({ seeyouraiHome: h, botsDir: join(h, 'bots'), title: 'Computers', url: '/machines', push: { notifyHandles: async () => 0 }, telegram: async () => true })
    expect(await send('x')).toBe(false)
    const reach = await ownerReach({ seeyouraiHome: h, botsDir: join(h, 'bots') })
    expect(reach.telegram).toBe(false)
    const words = quietWatchWords('demo-mac', { watching: [], afterMin: 15, self: 'demo-host', reach })
    expect(words.cannot).toStartWith('demo-host cannot send you a message yet: no Telegram id for you is set')
  })

  test('the words say who tells them, after how long, for an always-on computer, and where the switch is kept', () => {
    const { text, cannot } = quietWatchWords('demo-mac', { watching: ['demo-mac'], afterMin: 15, self: 'demo-host', reach: { telegram: true, pushDevices: 1 } })
    expect(cannot).toBeNull()
    expect(text).toContain('demo-host sends you one message by Telegram and a notification (1 Owner device), and one when it is back')
    expect(text).toContain("if demo-mac doesn't answer for 15 minutes")
    expect(text).toContain('always on: a laptop that sleeps would set it off')
    expect(text).toContain("This switch is demo-host's own")
  })
})
