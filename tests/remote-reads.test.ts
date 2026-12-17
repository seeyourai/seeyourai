// The read-only Board, Schedules and Activity tabs of a bot on another computer: the proxy reads
// (remote-chat-proxy.ts board/boardFeed/calendar/scheduleRuns/events), the routes that reach
// them on this computer, and what a computer listed with --chat may read on the other side.
// The "peer" is an injected fetch: nothing leaves this process, and a timeout is a thrown
// TimeoutError, not a wait.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findPeer, type Fetch, type RemotePeer } from '../src/lib/channels/remote-bots.ts'
import { createRemoteChatProxy, REMOTE_READ_BYTES } from '../src/lib/channels/remote-chat-proxy.ts'
import { reachLine, reachProblem, remoteBoard, remoteCalendar, remoteEvents, remoteFeed, remoteScheduleRuns, REMOTE_READ_CAPS } from '../src/lib/channels/remote-reads.ts'
import { hostRoute } from '../src/lib/access/host-credential.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { mkdtemp } from './tmp'

const PEER: RemotePeer = { name: 'demo-host', ip: '127.0.0.1', port: 4300, reachable: true, self: false }
const ADDR = { bot: 'helperbot', host: 'demo-host', address: 'helperbot@demo-host' }
const FULL: RouteCtx = { access: 'full', via: 'session', signIn: true }
const CHAT_HOST: RouteCtx = { access: 'host', via: 'host', host: { name: 'demo-mac', aliases: [], chat: true }, signIn: true }
const MAIL_HOST: RouteCtx = { access: 'host', via: 'host', host: { name: 'demo-mac', aliases: [] }, signIn: true }
const LOGIN: RouteCtx = { access: 'login', via: 'login', signIn: true }

const TASK = { id: 'TASK-1', title: 'Water the plants', status: 'To Do', assignee: ['@helperbot'], labels: ['home'], dependencies: [], created: '2026-01-02', updated: '2026-01-02', description: 'Every morning', links: [{ url: 'https://example.com/plants' }, { url: 'javascript:alert(1)' }] }
const BOARD = { bot: 'helperbot', exists: true, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks: [TASK], ideas: [{ ...TASK, id: 'IDEA-1', title: 'A greenhouse' }] }
const FEED = { bot: 'helperbot', events: [{ ts: '2026-01-02T10:00:00Z', bot: 'helperbot', id: 'TASK-1', title: 'Water the plants', kind: 'added', by: 'bot' }], next: '2026-01-01T00:00:00Z' }
const rec = (bot: string, schedule: string) => ({ bot, schedule, cron: '0 8 * * *', human: 'daily 08:00', next: null, perDay: 1, sampleDay: 'fri', sampleIsToday: true, firstAt: '08:00', lastAt: '08:00', intervalMin: null, times: ['08:00'], daysActive: ['fri'] })
const CALENDAR = {
  days: [{ key: 'fri', label: 'Today', weekday: 'Fri', day: 2, month: 'Jan', events: [
    { iso: '2026-01-02T08:00:00Z', bot: 'helperbot', schedule: 'plant-check', cron: '0 8 * * *', human: 'daily 08:00', body: 'the whole instruction' },
    { iso: '2026-01-02T09:00:00Z', bot: 'buildbot', schedule: 'nightly-build', cron: '0 9 * * *', human: 'daily 09:00', body: 'x' },
  ] }],
  recurring: [rec('helperbot', 'plant-check'), rec('buildbot', 'nightly-build')],
  unfinished: [{ bot: 'buildbot', schedule: 'nightly-build', at: '2026-01-02T07:00:00Z', text: 'no reply' }],
  generatedAt: '2026-01-02T07:30:00Z',
}
const counts = (ran: number) => ({ ran, running: 0, noReply: 0, error: 0, missed: 0 })
const RUNS = {
  generatedAt: '2026-01-02T07:30:00Z', days: 7, lastDay: counts(9),
  bots: [
    { bot: 'helperbot', running: true, schedules: [{ name: 'plant-check', cron: '0 8 * * *', human: 'daily 08:00', last: { outcome: 'ran', at: '2026-01-02T08:00:05Z' }, counts: counts(7), lastDay: counts(1), recent: [] }] },
    { bot: 'buildbot', running: true, schedules: [{ name: 'nightly-build', cron: '0 9 * * *', human: 'daily 09:00', last: null, counts: counts(8), lastDay: counts(8), recent: [] }] },
  ],
}
const EVENTS = { generatedAt: '2026-01-02T07:30:00Z', events: [
  { ts: '2026-01-02T08:00:00Z', bot: 'helperbot', kind: 'mail-out', text: 'sent a note', peer: 'buildbot' },
  { ts: '2026-01-02T08:01:00Z', bot: 'buildbot', kind: 'mail-out', text: 'replied', peer: 'helperbot' },
] }

/** A peer that answers each path with `answer` and records what it was asked. */
function peer(answer: (url: URL) => Response | Promise<Response>) {
  const seen: { url: URL; method: string; headers: Headers }[] = []
  const fetch: Fetch = async (u, init) => {
    seen.push({ url: new URL(u), method: init?.method ?? 'GET', headers: new Headers(init?.headers) })
    return answer(new URL(u))
  }
  return { fetch, seen }
}
/** A peer that knows all five routes. */
const current = () => peer(u => {
  switch (u.pathname) {
    case '/api/bot/helperbot/board': return Response.json(BOARD)
    case '/api/bot/helperbot/board/feed': return Response.json(FEED)
    case '/api/calendar': return Response.json(CALENDAR)
    case '/api/schedules/runs': return Response.json(RUNS)
    case '/api/activity': return Response.json(EVENTS)
    default: return Response.json({ error: 'not found' }, { status: 404 })
  }
})
const proxyWith = (fetch: Fetch, peers: RemotePeer[] = [PEER]) => createRemoteChatProxy({ resolvePeer: async h => findPeer(h, peers), fetch })
type Read = 'board' | 'boardFeed' | 'calendar' | 'scheduleRuns' | 'events'
const PATHS: Record<Read, string> = {
  board: '/api/bot/helperbot%40demo-host/board',
  boardFeed: '/api/bot/helperbot%40demo-host/board/feed',
  calendar: '/api/calendar?bot=helperbot%40demo-host',
  scheduleRuns: '/api/schedules/runs?bot=helperbot%40demo-host',
  events: '/api/activity?bot=helperbot%40demo-host',
}
const READS = Object.keys(PATHS) as Read[]
const ask = (p: ReturnType<typeof proxyWith>, read: Read, qs = '', init?: RequestInit, addr = ADDR) => {
  const url = new URL(`http://this-host${PATHS[read]}${qs ? (PATHS[read].includes('?') ? '&' : '?') + qs : ''}`)
  return p[read](new Request(url.href, init), url, addr)
}
const json = async (r: Response) => (await r.json()) as Record<string, unknown>

describe('reading a remote bot through the proxy', () => {
  test('each read goes to the peer\'s own route for the bare bot, GET, as a host, with no cookie', async () => {
    const pe = current()
    const p = proxyWith(pe.fetch)
    for (const read of READS) {
      const r = await ask(p, read, '', { headers: { cookie: 'sya_session=SECRET', authorization: 'Bearer SECRET' } })
      expect([read, r.status]).toEqual([read, 200])
      expect(r.headers.get('cache-control')).toBe('no-store')
    }
    expect(pe.seen.map(s => s.url.pathname + s.url.search)).toEqual([
      '/api/bot/helperbot/board',
      '/api/bot/helperbot/board/feed',
      '/api/calendar?bot=helperbot',
      '/api/schedules/runs?bot=helperbot',
      '/api/activity?bot=helperbot',
    ])
    for (const s of pe.seen) {
      expect(s.url.host).toBe('127.0.0.1:4300')
      expect(s.method).toBe('GET')
      expect(s.headers.get('x-seeyourai-call')).toBe('host')
      expect(s.headers.get('cookie')).toBeNull()
      expect(s.headers.get('authorization')).toBeNull()
    }
  })

  test('the answers are relabelled to the address and kept to that one bot', async () => {
    const p = proxyWith(current().fetch)
    const board = await json(await ask(p, 'board'))
    expect(board.bot).toBe('helperbot@demo-host')
    expect((board.tasks as { id: string; links?: unknown[] }[])[0]!.links).toEqual([{ url: 'https://example.com/plants' }])
    expect((board.ideas as unknown[]).length).toBe(1)
    const feed = await json(await ask(p, 'boardFeed'))
    expect((feed.events as { bot: string }[]).map(e => e.bot)).toEqual(['helperbot@demo-host'])
    expect(feed.next).toBe('2026-01-01T00:00:00Z')
    const cal = await json(await ask(p, 'calendar'))
    const events = (cal.days as { events: { bot: string; schedule: string; body: string }[] }[])[0]!.events
    expect(events).toEqual([expect.objectContaining({ bot: 'helperbot@demo-host', schedule: 'plant-check', body: '' })])
    expect((cal.recurring as { bot: string }[]).map(r => r.bot)).toEqual(['helperbot@demo-host'])
    expect(cal.unfinished).toEqual([])
    const runs = await json(await ask(p, 'scheduleRuns'))
    expect((runs.bots as { bot: string }[]).map(b => b.bot)).toEqual(['helperbot@demo-host'])
    // The day's totals are that bot's, not the other computer's whole fleet's.
    expect(runs.lastDay).toEqual(counts(1))
    const acts = await json(await ask(p, 'events'))
    expect((acts.events as { bot: string; peer?: string }[]).map(e => [e.bot, e.peer])).toEqual([['helperbot@demo-host', 'buildbot'], ['buildbot', 'helperbot@demo-host']])
  })

  test('the query is made again here, checked and capped; a bad one asks no one', async () => {
    const pe = current()
    const p = proxyWith(pe.fetch)
    expect((await ask(p, 'boardFeed', 'limit=999&before=2026-01-02T10%3A00%3A00Z&id=TASK-1&x=1')).status).toBe(200)
    expect(Object.fromEntries(pe.seen[0]!.url.searchParams)).toEqual({ limit: '200', before: '2026-01-02T10:00:00Z', id: 'TASK-1' })
    expect((await ask(p, 'calendar', 'days=99')).status).toBe(200)
    expect(pe.seen[1]!.url.searchParams.get('days')).toBe('30')
    expect((await ask(p, 'scheduleRuns', 'days=30')).status).toBe(200)
    expect(pe.seen[2]!.url.searchParams.get('days')).toBe('7')
    expect((await ask(p, 'events', 'limit=5000')).status).toBe(200)
    expect(pe.seen[3]!.url.searchParams.get('limit')).toBe('1000')
    const before = pe.seen.length
    for (const [read, qs] of [['boardFeed', 'limit=0'], ['boardFeed', 'before=%3Cscript%3E'], ['boardFeed', 'id=..%2F..'], ['calendar', 'days=abc'], ['scheduleRuns', 'days=-1'], ['events', 'limit=1.5']] as const) {
      const r = await ask(p, read, qs)
      expect([read, qs, r.status]).toEqual([read, qs, 400])
    }
    for (const read of READS) for (const method of ['POST', 'PUT', 'DELETE']) expect([read, method, (await ask(p, read, '', { method })).status]).toEqual([read, method, 405])
    expect(pe.seen.length).toBe(before)
  })

  test('an older peer, a refusing one, one that is not answering: one calm line each, never the raw error', async () => {
    const line = async (answer: (u: URL) => Response | Promise<Response>, read: Read = 'board') => {
      const r = await ask(proxyWith(peer(answer).fetch), read)
      const b = await json(r)
      return { status: r.status, error: b.error, reach: b.reach }
    }
    // Older: no such route (404), its page instead of JSON, or with sign-in on its gate's words for a path no host may call.
    for (const read of READS) {
      expect(await line(() => Response.json({ error: 'not found' }, { status: 404 }), read)).toEqual({ status: 404, error: 'demo-host needs an update to show this.', reach: 'update' })
    }
    expect((await line(() => new Response('<!doctype html><title>x</title>', { headers: { 'content-type': 'text/html' } }))).reach).toBe('update')
    expect((await line(() => Response.json({ error: 'sign-in is required' }, { status: 401 }))).error).toBe('demo-host needs an update to show this.')
    // Refused: it knows the route but does not list this computer with --chat.
    expect(await line(() => Response.json({ error: "this computer is listed here for mail, not for chat" }, { status: 401 }))).toEqual({ status: 502, error: 'demo-host does not let this computer read this.', reach: 'refused' })
    expect((await line(() => Response.json({ error: 'not allowed from this device' }, { status: 403 }))).reach).toBe('refused')
    // Not answering: refused connection, a timeout, a 5xx, or not on the list at all.
    expect(await line(() => { throw new TypeError('connection refused') })).toEqual({ status: 502, error: 'demo-host is not answering.', reach: 'down' })
    expect(await line(() => { throw new DOMException('timed out', 'TimeoutError') })).toEqual({ status: 504, error: 'demo-host is not answering.', reach: 'down' })
    expect((await line(() => new Response('boom', { status: 500 }))).reach).toBe('down')
    const gone = await ask(proxyWith(current().fetch, []), 'board')
    expect([gone.status, (await json(gone)).error]).toEqual([404, 'demo-host is not answering.'])
    // The bot is no longer there.
    expect((await line(() => Response.json({ error: 'unknown agent: helperbot' }, { status: 404 }))).error).toBe('demo-host has no agent named helperbot any more.')
  })

  test('an oversized answer is refused, declared or streamed, and a long error page is read only so far', async () => {
    const cap = REMOTE_READ_BYTES.board
    const declared = await ask(proxyWith(peer(() => new Response('{}', { headers: { 'content-length': String(cap + 1) } })).fetch), 'board')
    expect(declared.status).toBe(502)
    const streamed = await ask(proxyWith(peer(() => new Response(new Blob(['x'.repeat(cap + 1)]).stream())).fetch), 'board')
    expect(streamed.status).toBe(502)
    expect((await json(streamed)).detail).toContain('larger board than this computer relays')
    const feed = await ask(proxyWith(peer(() => new Response(new Blob(['x'.repeat(REMOTE_READ_BYTES.feed + 1)]).stream())).fetch), 'boardFeed')
    expect(feed.status).toBe(502)
    const longError = await ask(proxyWith(peer(() => new Response(new Blob(['y'.repeat(5 * 1024 * 1024)]).stream(), { status: 500 })).fetch), 'events')
    expect([longError.status, (await json(longError)).reach]).toEqual([502, 'down'])
  })
})

describe('what a remote answer is cut to', () => {
  test('wrong shapes are dropped, not trusted', () => {
    expect(remoteBoard(null, 'a@b').tasks).toEqual([])
    expect(remoteBoard({ tasks: [null, 5, { id: 'x' }, { id: 'T', title: 't', status: 's', assignee: 'not-a-list' }] }, 'a@b').tasks).toEqual([expect.objectContaining({ id: 'T', assignee: [] })])
    expect(remoteFeed({ events: [{ ts: 't', id: 'i', title: 'x', kind: 'exploded' }] }, 'a@b').events).toEqual([])
    expect(remoteFeed({ events: [{ ts: 't', id: 'i', title: 'x', kind: 'added', by: 'root' }] }, 'a@b').events[0]!.by).toBe('unknown')
    expect(remoteScheduleRuns({ bots: [{ bot: 'helperbot', schedules: [{ name: 'n', last: { outcome: 'exploded', at: 't' } }] }] }, 'helperbot', 'a@b').bots[0]!.schedules[0]!.last).toBeNull()
    expect(remoteEvents({ events: [{ ts: 't', bot: 'b', kind: 'k' }] }, 'b', 'a@b').events).toEqual([])
    expect(remoteCalendar('nope', 'helperbot', 'a@b')).toEqual({ days: [], recurring: [], unfinished: [] })
  })
  test('lists are capped', () => {
    const many = Array.from({ length: REMOTE_READ_CAPS.tasks + 50 }, (_, i) => ({ id: `T-${i}`, title: 't', status: 'To Do' }))
    expect(remoteBoard({ tasks: many }, 'a@b').tasks.length).toBe(REMOTE_READ_CAPS.tasks)
    const lines = Array.from({ length: REMOTE_READ_CAPS.activityEvents + 5 }, () => ({ ts: 't', bot: 'b', kind: 'k', text: 'x' }))
    expect(remoteEvents({ events: lines }, 'b', 'a@b').events.length).toBe(REMOTE_READ_CAPS.activityEvents)
  })
  test('the reach decision and its words', () => {
    expect(reachProblem(502, 401, 'sign-in is required')).toBe('update')
    expect(reachProblem(502, 401, 'sign-in is required here. If you are another seeyourai host, ask to be listed')).toBe('refused')
    expect(reachProblem(404, 404, 'not found')).toBe('update')
    expect(reachProblem(404, undefined, "no reachable seeyourai host named 'x'")).toBe('down')
    expect(reachProblem(500, undefined, 'odd')).toBe('other')
    expect(reachLine('other', 'helperbot', 'demo-host')).toBe('demo-host could not show this just now.')
  })
})

describe('the routes on this computer', () => {
  let home = ''
  afterEach(async () => { if (home) await rm(home, { recursive: true, force: true }) })
  const setup = async (fetch: Fetch) => {
    home = await mkdtemp(join(tmpdir(), 'remote-reads-'))
    await mkdir(join(home, 'bots'), { recursive: true })
    return webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [PEER], remoteFetch: fetch })
  }
  const withBot = async () => {
    const dir = join(home, 'brains', 'helperbot')
    await mkdir(dir, { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\n`)
  }

  test('a signed-in device reads all five for bot@host, through the proxy', async () => {
    const pe = current()
    const web = await setup(pe.fetch)
    for (const read of READS) {
      const r = (await web(new Request(`http://h${PATHS[read]}`), FULL))!
      expect([read, r.status]).toEqual([read, 200])
    }
    // A raw @ is the same address.
    expect((await web(new Request('http://h/api/bot/helperbot@demo-host/board'), FULL))!.status).toBe(200)
    expect(pe.seen.length).toBe(6)
  })

  test('a login-only device or another computer may not relay to a third; a bad address asks no one', async () => {
    const pe = current()
    const web = await setup(pe.fetch)
    for (const read of READS) {
      expect([read, (await web(new Request(`http://h${PATHS[read]}`), LOGIN))!.status]).toEqual([read, 403])
      expect([read, (await web(new Request(`http://h${PATHS[read]}`), CHAT_HOST))!.status]).toEqual([read, 403])
    }
    for (const bad of ['/api/bot/bad%20bot%40demo-host/board', '/api/bot/a%40b%40c/board/feed', '/api/calendar?bot=helperbot%4010.0.0.1', '/api/activity?bot=a%40b%40c']) {
      expect([bad, (await web(new Request(`http://h${bad}`), FULL))!.status]).toEqual([bad, 400])
    }
    expect(pe.seen.length).toBe(0)
  })

  test('the peer side: a computer listed with --chat may GET one bot\'s board and its feed, and change nothing', async () => {
    const web = await setup(current().fetch)
    await withBot()
    const board = (await web(new Request('http://h/api/bot/helperbot/board'), CHAT_HOST))!
    expect(board.status).toBe(200)
    expect((await json(board)).bot).toBe('helperbot')
    expect((await web(new Request('http://h/api/bot/helperbot/board/feed?limit=5'), CHAT_HOST))!.status).toBe(200)
    const post = (await web(new Request('http://h/api/bot/helperbot/board', { method: 'POST', body: JSON.stringify({ action: 'add', title: 'x' }) }), CHAT_HOST))!
    expect(post.status).toBe(403)
    // Listed for mail only, or a login-only device: no.
    expect((await web(new Request('http://h/api/bot/helperbot/board'), MAIL_HOST))!.status).toBe(403)
    expect((await web(new Request('http://h/api/bot/helperbot/board'), LOGIN))!.status).toBe(403)
    // Not the merged feed of every bot.
    expect((await web(new Request('http://h/api/board/feed'), CHAT_HOST))!.status).toBe(403)
  })

  test('the peer side: calendar, runs and activity for ONE named bot only, and no instruction text', async () => {
    const web = await setup(current().fetch)
    await withBot()
    for (const p of ['/api/calendar?bot=helperbot', '/api/schedules/runs?bot=helperbot', '/api/activity?bot=helperbot']) {
      expect([p, (await web(new Request(`http://h${p}`), CHAT_HOST))!.status]).toEqual([p, 200])
      expect([p, (await web(new Request(`http://h${p}`), MAIL_HOST))!.status]).toEqual([p, 403])
    }
    for (const p of ['/api/calendar', '/api/schedules/runs', '/api/activity', '/api/activity?bot=', '/api/calendar?bot=a%2Fb']) {
      expect([p, (await web(new Request(`http://h${p}`), CHAT_HOST))!.status]).toEqual([p, 403])
    }
  })
})

describe('host credential: what --chat now covers', () => {
  const r = (m: string, p: string) => hostRoute(m, new URL(`http://100.64.0.1:4300${p}`))
  test('one bot\'s board and feed, and the three reads with a plain ?bot=, GET only', () => {
    for (const p of ['/api/bot/helperbot/board', '/api/bot/helperbot/board/feed', '/api/bot/helperbot/board/feed?limit=5',
      '/api/calendar?bot=helperbot', '/api/schedules/runs?bot=helperbot&days=7', '/api/activity?bot=helperbot&limit=10']) {
      expect([p, r('GET', p)]).toEqual([p, 'chat'])
    }
  })
  test('nothing more', () => {
    for (const [m, p] of [
      ['POST', '/api/bot/helperbot/board'], ['GET', '/api/bot/helperbot%40demo-host/board'], ['GET', '/api/board/feed'], ['GET', '/api/board/waiting'],
      ['GET', '/api/calendar'], ['GET', '/api/calendar?bot=helperbot%40demo-host'], ['GET', '/api/activity'], ['POST', '/api/activity?bot=helperbot'],
      ['GET', '/api/schedules'], ['GET', '/api/schedules/detail?bot=helperbot&name=x'], ['GET', '/api/bot/helperbot/board/x'],
    ] as const) {
      expect([m, p, r(m, p)]).toEqual([m, p, null])
    }
  })
})
