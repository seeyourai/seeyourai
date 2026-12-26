// A PERSON'S DEVICE, EVERY ROUTE (docs/WHO-CAN-TALK.md#people).
//
// A device the owner approved for a person (Alex, who may reach helperbot and nothing else) is held to its own list
// (access/member-policy) by the gate, before any route runs. This walks every route the daemon names, every method,
// with Alex's cookie; and checks the routes that answer a member with their own data (chats, the feed, push, who am I).
//
// Two kinds of test:
//   - IN PROCESS (most of them): the real gate (createGate) and the real routes (webRoute), called with Request objects.
//     No port is bound, so they run anywhere.
//   - REAL DAEMON (the last describe): the same thing over HTTP, and the chat socket. These bind a port.
//
// Names are invented: Alex (the member), Blake (a second person), helperbot (Alex's agent), gardenbot (not Alex's).

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { appendMessage, readThread } from '../src/chat/store.ts'
import { saveAttachment } from '../src/chat/attachments.ts'
import type { ChatFeed, FeedItem, FeedPage } from '../src/chat/feed.ts'
import { hasFullAccess, requireFull } from '../src/access/require.ts'
import { feedForPerson } from '../src/notifications/notify-routes.ts'
import { createPush, type PushSender } from '../src/notifications/push.ts'

import { peopleOf, sessionsOf, webRoute } from '../src/commands/web-routes.ts'
import { authRequire } from '../src/access/auth-cli.ts'
import { authDir, createSession, loadAuth, saveAuth, signInMode, updateAuth } from '../src/access/auth-store.ts'
import { createDeviceRequestStore, mintPersonSession } from '../src/access/device-requests.ts'
import { createGate, type Admitted } from '../src/access/gate.ts'
import { MEMBER_RULES, memberAllows } from '../src/access/member-policy.ts'
import { addPerson, removePerson, setOwnerPerson, updatePerson } from '../src/access/people.ts'
import { ROUTE_SCOPE_RULES } from '../src/access/scope-policy.ts'
import type { BotNames } from '../src/agents/resolve.ts'
import { parseSender } from '../src/access/sender.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { channelEnvelope } from '../channels/web/inject.ts'
import { everyRoute, SURFACE } from './fixtures/route-inventory.ts'
import { mkdtemp } from './tmp'

const homes: string[] = []
const stoppers: (() => void)[] = []
afterEach(async () => { for (const stop of stoppers.splice(0)) stop(); for (const h of homes.splice(0)) await rm(h, { recursive: true, force: true }) })

const NOW = Date.now()
const DAY = 86_400_000
const id32 = (c: string) => `agent_${c.repeat(32)}`
const BOTS: BotNames[] = [
  { name: 'helperbot', id: id32('a'), username: 'helperbot' },
  { name: 'gardenbot', id: id32('b'), username: 'gardenbot' },
]
const BASE = 'https://127.0.0.1:4300'
const PEER = '192.0.2.7'
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Demo Phone) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'

const fakeVoice = {
  config: {}, availability: () => ({ transcribe: { ok: true, missing: [], early: true }, speak: { ok: false, missing: [], voice: '', voices: [], engines: {} } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), render: async () => ({ wav: new Uint8Array(), engine: 'piper' }), pending: 0, close: async () => {},
} as unknown as VoiceService

/** A feed that answers a page we set, and remembers what it was asked. */
function fakeFeed(): ChatFeed & { page: FeedPage; asked: { kinds?: boolean }[] } {
  const f = {
    page: { cursor: 'e.1', items: [] } as FeedPage,
    asked: [] as { kinds?: boolean }[],
    // A long read (the push pump's) waits until it is aborted, like the real feed; a short one answers at once.
    read: async (q: { kinds?: boolean; waitMs?: number; signal?: AbortSignal }) => {
      if ((q.waitMs ?? 0) > 0) { await new Promise<void>(res => { if (q.signal?.aborted) res(); else q.signal?.addEventListener('abort', () => res()) }); return { cursor: 'e.0', items: [] } as FeedPage }
      f.asked.push({ kinds: q.kinds }); return f.page
    },
    scan: async () => {}, stats: () => ({ running: false, bots: 0, files: 0, items: 0, waiting: 0 }), stop: () => {},
  }
  return f as unknown as ChatFeed & { page: FeedPage; asked: { kinds?: boolean }[] }
}

const item = (o: Partial<FeedItem> & Pick<FeedItem, 'bot' | 'thread'>): FeedItem => ({ seq: 1, botLabel: o.bot, id: 'aaaa1111', ts: '2030-01-01T00:00:00Z', text: 'hello', ...o })

/** Everything on disk: two agents, Alex (helperbot), Blake (gardenbot), Alex's phone signed in, and an owner session. */
async function setup() {
  const home = await mkdtemp(join(tmpdir(), 'syai-member-access-'))
  homes.push(home)
  const dir = authDir(home)
  await mkdir(join(home, 'bots'), { recursive: true })
  for (const b of BOTS) {
    await mkdir(join(home, 'brains', b.name, 'memory'), { recursive: true })
    await writeFile(join(home, 'bots', `${b.name}.env`), `BOT_ID=${b.id}\nBOT_DIR=${join(home, 'brains', b.name)}\nBOT_CMD=true\n`)
  }
  await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: 'x' })
  const alex = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS, NOW)
  const blake = await addPerson(dir, { name: 'Blake', agents: ['gardenbot'] }, BOTS, NOW)
  if (!alex.ok || !blake.ok) throw new Error('person')
  const phone = async (personId: string, name = 'demo-phone') => {
    const store = createDeviceRequestStore(dir)
    const made = await store.request({ ip: '192.0.2.11', name, device: 'Chrome on Android', shortSignIn: null, https: true }, NOW)
    if (made.kind !== 'created') throw new Error('request')
    await store.decide(made.request.id, 'approved-member', NOW, undefined, undefined, { personId })
    const c = await store.claim(made.request.id, made.secret, NOW)
    if (c.kind !== 'approved') throw new Error('claim')
    const m = (await mintPersonSession(dir, c.request, { shortSignIn: false, ttlMs: 90 * DAY, now: NOW, secure: true }))!
    return { token: m.token, handle: made.request.id }
  }
  const alexPhone = await phone(alex.person.id)
  const blakePhone = await phone(blake.person.id, 'demo-tablet')
  const ownerToken = (await createSession(dir, 'PIN (demo)', { meta: { method: 'PIN' } }))!
  return { home, dir, alex: alex.person, blake: blake.person, alexToken: alexPhone.token, alexHandle: alexPhone.handle, blakeToken: blakePhone.token, ownerToken, phone }
}
type Setup = Awaited<ReturnType<typeof setup>>

/** The real gate and the real routes, in process. */
async function rig(o: { feed?: ReturnType<typeof fakeFeed>; send?: PushSender } = {}) {
  const s = await setup()
  const feed = o.feed ?? fakeFeed()
  const sent: { endpoint: string; payload: { bot: string; thread: string; id: string; kind?: string } }[] = []
  const push = createPush({
    dir: join(s.home, 'push'), feed, log: () => {}, later: () => {},
    send: o.send ?? (async (sub, payload) => { sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) }); return { status: 201 } }),
    sessions: sessionsOf(s.dir), people: peopleOf(s.home),
  })
  stoppers.push(() => push.stop())
  const web = webRoute({
    port: 0, seeyouraiHome: s.home, hasSession: async () => false, remotePeers: async () => [], voice: fakeVoice, chatFeed: feed, push,
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
  })
  const gate = createGate({
    authDirPath: s.dir, botsHome: s.home, peerAccess: { trustLoopback: true, extraCidrs: '192.0.2.0/24' }, loginOnly: { cidrs: [] },
    verifyHost: async () => ({ kind: 'unknown' }), tokenOf: req => new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1],
    logRefusal: () => {}, log: () => {},
  })
  type Init = { method?: string; body?: unknown; headers?: Record<string, string>; raw?: FormData | string; held?: boolean; /** Ask the gate only: do not run the route (a page builds the bundle, a logout ends the session). */ gateOnly?: boolean }
  const make = (path: string, token: string | null, i: Init = {}) => new Request(`${BASE}${path}`, {
    method: i.method ?? 'GET',
    headers: { host: '127.0.0.1:4300', 'user-agent': ANDROID, ...(token ? { cookie: `${SESSION_COOKIE}=${token}` } : {}), ...(i.body !== undefined ? { 'content-type': 'application/json' } : {}), ...i.headers },
    ...(i.body !== undefined ? { body: JSON.stringify(i.body) } : i.raw !== undefined ? { body: i.raw } : {}),
  })
  /** The gate, then (when it lets the call in) the route. */
  const call = async (path: string, token: string | null, i: Init = {}) => {
    const req = make(path, token, i)
    const g = await gate(req, new URL(req.url), PEER, i.held ? { held: true } : undefined)
    if ('response' in g) return { gated: true as const, res: g.response, admitted: undefined }
    if (i.gateOnly) return { gated: false as const, res: new Response(null, { status: 204 }), admitted: g as Admitted }
    const res = (await web(make(path, token, i), { peerIp: PEER, ...g })) ?? new Response('not found', { status: 404 })
    return { gated: false as const, res, admitted: g as Admitted }
  }
  const json = async (r: Response) => (await r.json()) as Record<string, any>
  return { ...s, feed, push, sent, gate, call, json, make }
}
type Rig = Awaited<ReturnType<typeof rig>>
const asAlex = (r: Rig) => r.alexToken

/** Refused by the gate: 403 with the member reason, or a redirect to the messenger for a page. */
const refused = (c: { gated: boolean; res: Response }) => c.gated && (c.res.status === 403 || (c.res.status === 302 && c.res.headers.get('location') === '/'))

// ------------------------------------------------------------------ every route has a member decision

/**
 * What a member's device may do on every path the daemon's route code names (tests/fixtures/route-inventory.ts reads
 * them out of the source). `allow` = at least one method is let through for Alex, as in access/member-policy;
 * `deny` = every method is refused. A route added later is in the inventory and NOT here, so the test below fails until
 * someone decides, for a member, on purpose.
 */
const MEMBER_DECISIONS: Record<string, 'allow' | 'deny'> = {
  "/": 'allow',
  "//api/devices": 'deny',
  "/LOGIN": 'allow',
  "/access": 'allow',
  "/machines": 'allow',
  "/usage": 'allow',
  "/anything-else": 'allow',
  "/api/": 'deny',
  "/api/access": 'allow',
  "/api/access/": 'deny',
  "/api/access/hosts": 'deny',
  "/api/access/hosts/": 'deny',
  "/api/access/https-only": 'deny',
  "/api/access/logout-all": 'deny',
  "/api/access/pin": 'deny',
  "/api/access/profile": 'deny',
  "/api/access/recovery-code": 'deny',
  "/api/access/remote-signin": 'deny',
  "/api/access/require-signin": 'deny',
  "/api/access/terminal": 'deny',
  "/api/activity": 'deny',
  "/api/api-keys": 'deny',
  "/api/app/v1": 'deny',
  "/api/applog": 'allow',
  "/api/avatar/eyebot-stills.webp": 'deny',
  "/api/avatar/eyebot.vrm": 'deny',
  "/api/board/feed": 'deny',
  "/api/board/usage": 'deny',
  "/api/board/waiting": 'deny',
  "/api/board/work": 'deny',
  "/api/bot-asset": 'deny',
  "/api/bot-file": 'deny',
  "/api/bot-files": 'deny',
  "/api/bot-inventory": 'deny',
  "/api/bot-skill-sources": 'deny',
  "/api/bot-why-sources": 'deny',
  "/api/bot-states": 'deny',
  "/api/bot/": 'deny',
  "/api/bot/alphabot%40otherhost/activity": 'deny',
  "/api/bot/alphabot%40otherhost/board": 'deny',
  "/api/bot/alphabot%40otherhost/board/feed": 'deny',
  "/api/bot/alphabot/activity": 'deny',
  "/api/bot/alphabot/avatar": 'deny',
  "/api/bot/alphabot/avatar-still": 'deny',
  "/api/bot/alphabot/avatar/reset": 'deny',
  "/api/bot/alphabot/billing": 'deny',
  "/api/bot/alphabot/board": 'deny',
  "/api/bot/alphabot/board/feed": 'deny',
  "/api/bot/alphabot/canvas": 'deny',
  "/api/bot/alphabot/canvas/action": 'deny',
  "/api/bot/alphabot/config": 'deny',
  "/api/bot/alphabot/harness": 'deny',
  "/api/bot/alphabot/harness/preflight": 'deny',
  "/api/bot/alphabot/harness/switch": 'deny',
  "/api/bot/alphabot/helpers": 'deny',
  "/api/bot/alphabot/history": 'deny',
  "/api/bot/alphabot/interrupt": 'deny',
  "/api/bot/alphabot/model": 'deny',
  "/api/bot/alphabot/note-picker": 'deny',
  "/api/bot/alphabot/permission-mode": 'deny',
  "/api/bot/alphabot/picture": 'deny',
  "/api/bot/alphabot/picture-image": 'deny',
  "/api/bot/alphabot/provider": 'deny',
  "/api/bot/alphabot/provider/models": 'deny',
  "/api/bot/alphabot/remove": 'deny',
  "/api/bot/alphabot/restart": 'deny',
  "/api/bot/alphabot/restart-when-idle": 'deny',
  "/api/bot/alphabot/send-command": 'deny',
  "/api/bot/alphabot/start": 'deny',
  "/api/bot/alphabot/state": 'deny',
  "/api/bot/alphabot/stop": 'deny',
  "/api/bot/alphabot/telegram": 'deny',
  "/api/bots": 'deny',
  "/api/bots/restart-stale-when-idle": 'deny',
  "/api/buzz": 'deny',
  "/api/calendar": 'deny',
  "/api/capacity": 'deny',
  "/api/capacity/plan": 'deny',
  "/api/chat/alphabot": 'deny',
  "/api/chat/alphabot%40otherhost/threads": 'deny',
  "/api/chat/alphabot/attach": 'deny',
  "/api/chat/alphabot/attachments/a.png": 'deny',
  "/api/chat/alphabot/threads": 'deny',
  "/api/chat/alphabot/threads/voice": 'deny',
  "/api/chat/alphabot/threads/voice/send": 'deny',
  "/api/chat/search": 'deny',
  "/api/daemon-service": 'deny',
  "/api/devices": 'deny',
  "/api/devices/": 'deny',
  "/api/devices/app-version": 'allow',
  "/api/devices/approve": 'deny',
  "/api/devices/capability": 'deny',
  "/api/devices/deny": 'deny',
  "/api/devices/grant-owner": 'deny',
  "/api/devices/names": 'deny',
  "/api/devices/remove-local-passkey": 'deny',
  "/api/devices/rename": 'deny',
  "/api/devices/request/": 'deny',
  "/api/devices/request/x": 'deny',
  "/api/devices/requests/": 'deny',
  "/api/devices/revoke": 'deny',
  "/api/devices/revoke-owners": 'deny',
  "/api/devices/scope": 'deny',
  "/api/devices/short-signin/add": 'deny',
  "/api/devices/short-signin/init": 'deny',
  "/api/devices/short-signin/remove": 'deny',
  "/api/devices/status/..": 'deny',
  "/api/fleet": 'deny',
  "/api/identity": 'deny',
  "/api/inbox": 'deny',
  "/api/keep-tailscale": 'deny',
  "/api/links": 'deny',
  "/api/machine": 'deny',
  "/api/mail": 'deny',
  "/api/mailgraph": 'deny',
  "/api/mailgraph/send": 'deny',
  "/api/me": 'allow',
  "/api/new-bot": 'deny',
  "/api/new-bot/models": 'deny',
  "/api/new-bot/plan": 'deny',
  "/api/notify/feed": 'allow',
  "/api/notify/read": 'allow',
  "/api/notify/settings": 'deny',
  "/api/peers": 'deny',
  "/api/peers/forget": 'deny',
  "/api/peers/hide": 'deny',
  "/api/peers/unhide": 'deny',
  "/api/peers/watch": 'deny',
  "/api/people": 'deny',
  "/api/people/": 'deny',
  "/api/people/per_aaaaaaaaaaaaaaaaaaaaaaaaaa": 'deny',
  "/api/people/per_aaaaaaaaaaaaaaaaaaaaaaaaaa/remove": 'deny',
  "/api/plan-meter": 'deny',
  "/api/usage/window": 'deny',
  "/api/push/": 'deny',
  "/api/push/key": 'allow',
  "/api/push/subscribe": 'allow',
  "/api/push/unsubscribe": 'allow',
  "/api/schedules": 'deny',
  "/api/schedules/detail": 'deny',
  "/api/schedules/payload": 'deny',
  "/api/schedules/runs": 'deny',
  "/api/speech": 'allow',
  "/api/speech/cancel": 'deny',
  "/api/speech/setup": 'deny',
  "/api/telemetry": 'deny',
  "/api/terminal": 'deny',
  "/api/terminal-access": 'deny',
  "/api/terminal/": 'deny',
  "/api/terminal/alphabot": 'deny',
  "/api/terminal/alphabot/kill": 'deny',
  "/api/terminal/alphabot/send": 'deny',
  "/api/terminal/sessions": 'deny',
  "/api/terminal/spawn": 'deny',
  "/api/usage": 'deny',
  "/api/voice": 'allow',
  "/api/voice/": 'deny',
  "/api/voice/speak": 'allow',
  "/api/voice/speed": 'deny',
  "/api/voice/transcribe": 'deny',
  "/approve": 'allow',
  "/auth/": 'deny',
  "/auth/local/": 'deny',
  "/auth/login/begin": 'allow',
  "/auth/login/finish": 'allow',
  "/auth/logout": 'allow',
  "/auth/password/": 'deny',
  "/auth/pin": 'allow',
  "/auth/register/begin": 'deny',
  "/auth/register/finish": 'deny',
  "/auth/state/x": 'deny',
  "/bot/alphabot": 'allow',
  "/bot/alphabot/clone/i-3f9a0c21": 'allow',
  "/bot/alphabot/task/task-1": 'allow',
  "/buddy.js": 'allow',
  "/candidates": 'allow',
  "/canvas.js": 'allow',
  "/config": 'allow',
  "/favicon.ico": 'allow',
  "/fleet": 'allow',
  "/health": 'allow',
  "/healthz/x": 'allow',
  "/highlight.js": 'allow',
  "/icon.svg/x": 'allow',
  "/idle-fit": 'allow',
  "/index.html": 'allow',
  "/login%2f..%2fapi/fleet": 'deny',
  "/login/": 'allow',
  "/login/..%2fapi%2ffleet": 'deny',
  "/login/../api/fleet": 'deny',
  "/login;/api/fleet": 'allow',
  "/mail": 'allow',
  "/manifest.webmanifest": 'allow',
  "/mcp": 'deny',
  "/mcp/": 'deny',
  "/mcp/x": 'deny',
  "/new": 'allow',
  "/next.js": 'allow',
  "/restart": 'allow',
  "/restart-when-idle": 'allow',
  "/schedules": 'allow',
  "/send-command": 'allow',
  "/sw.js": 'allow',
  "/talk": 'allow',
  "/talk/alphabot": 'allow',
  "/terminal": 'allow',
  "/ws/chat/alphabot%40otherhost/voice": 'deny',
  "/ws/chat/alphabot/voice": 'deny',
  "/xterm.js": 'allow',
}

/** Which methods an `allow` path takes for a member. Pages and assets (everything outside /api/, /ws/, /auth/ and /mcp) take GET and HEAD. */
const ALLOWED_METHODS: Record<string, readonly string[]> = {
  '/api/access': ['GET'], '/api/me': ['GET'], '/api/notify/feed': ['GET'], '/api/voice': ['GET'], '/api/speech': ['GET'], '/api/push/key': ['GET'],
  '/api/voice/speak': ['POST'], '/api/notify/read': ['POST'], '/api/push/subscribe': ['POST'], '/api/push/unsubscribe': ['POST'], '/api/applog': ['POST'], '/api/devices/app-version': ['POST'],
  // The sign-in surface.
  '/auth/login/begin': ['GET', 'HEAD', 'POST'], '/auth/login/finish': ['GET', 'HEAD', 'POST'], '/auth/logout': ['GET', 'HEAD', 'POST'], '/auth/pin': ['GET', 'HEAD', 'POST'],
  '/manifest.webmanifest': ['GET', 'HEAD', 'POST'], '/login': ['GET', 'HEAD', 'POST'], '/auth/state': ['GET', 'HEAD', 'POST'], '/auth/password': ['GET', 'HEAD', 'POST'],
  '/api/devices/request': ['GET', 'HEAD', 'POST'], '/api/devices/status': ['GET', 'HEAD', 'POST'],
}
const isPage = (p: string) => !/^\/(?:api|ws|auth|mcp)(?:\/|$)/.test(p) && !ALLOWED_METHODS[p]
const allowedMethods = (p: string, decision: 'allow' | 'deny'): readonly string[] => decision === 'deny' ? [] : isPage(p) ? ['GET', 'HEAD'] : (ALLOWED_METHODS[p] ?? [])
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

/** Every ROUTE_SCOPE_RULES rule, and what a member gets of it (a new scope rule also needs a member decision). */
const MEMBER_RULE_REVIEW: Record<string, string> = {
  'agent reports': 'refused: a report is not tied to a person and can hold what the owner said',
  'terminal API': 'refused: Terminal is Full and above',
  'terminal access check': 'refused: Terminal',
  'terminal websocket': 'refused: Terminal',
  'open a terminal on a worker': 'refused: the owner\'s alone',
  'worker terminal websocket': 'refused: the owner\'s alone',
  'undo an agent\'s change to jobs at once': 'refused: how many jobs a computer runs is the owner\'s',
  'sign in a Claude account on a worker': 'refused: the owner\'s alone',
  'how busy a computer is': 'refused: a computer\'s CPU and memory are the owner\'s to see',
  'agent send-command (tmux)': 'refused: types into an agent',
  'instances list': 'refused: not a member thing',
  'end an instance': 'refused: owner',
  'computers let in': 'refused: owner',
  'access trust settings': 'refused: owner',
  'people the owner lets in': 'refused: owner',
  'device management': 'refused: owner',
  'fingerprint key status': 'refused: owner',
  'fingerprint key enrol and proof': 'refused: owner',
  'remove a fingerprint key': 'refused: owner',
  "the agent's brain changes": 'refused: owner',
  'memory held for the owner': 'refused: owner',
  'the owner\'s view of the brain': 'refused: owner',
  'withdraw a proposed rule': 'refused: owner',
  'a new version of a proposal': 'refused: the agent\'s own, from this computer',
  "approve a schedule's check": 'refused: owner',
  'passkey enrolment': 'refused: owner',
  'MCP endpoint': 'refused: Full and above',
  'agent browser live view websocket': 'refused: Full and above',
  'agent browser routes': 'refused: Full and above',
  'agent context breakdown': 'refused: reads an agent\'s inside',
  'agent full history (chat, channels and work sessions)': 'refused: reads an agent\'s inside',
  healthz: 'refused: answered before the gate, to everyone, with no data (not a member route)',
  'auth state': 'allowed: sign-in surface',
  logout: 'allowed: sign-in surface',
  'sign-in credential checks': 'allowed: sign-in surface',
  'device pairing request/status': 'allowed: sign-in surface',
  'device app version report': 'allowed: device app version report',
  'client error log': 'allowed: client error log',
  'chat API': 'allowed: chat thread list and create',
  'chat websocket': 'allowed: chat websocket',
  'voice API': 'allowed: voice availability',
  'speech setup status': 'allowed: speech setup status',
  'agent canvas state': 'refused: the canvas is shared with the owner (a later slice)',
  'agent canvas tap': 'refused: the canvas is shared with the owner (a later slice)',
  'access summary': 'allowed: access summary (trimmed)',
  'who I am and my agents': 'allowed: who I am and my agents',
  'fleet and machine info': 'refused: lists every agent and the computer',
  'dashboard telemetry': 'refused: names every agent',
  'release and app info': 'refused: not a member thing',
  'read-only agent files': 'refused: reads an agent\'s files',
  'read-only schedules': 'refused: names every agent',
  'read-only boards': 'refused: names every agent',
  'read-only mail and peers': 'refused: mail between agents',
  'read-only notifications': 'allowed: message feed (filtered for the person)',
  'what this person has read': 'allowed: what I have read (their own marks)',
  'avatar assets': 'refused: not needed (the messenger shows a picture)',
  'read-only agent activity and board': 'refused: an agent\'s inside',
  'agent image picture': 'allowed: agent picture',
  'read-only agent states, many at once': 'refused: lists every agent',
  'read-only agent details': 'refused: an agent\'s inside',
  'computer specs, disk and what seeyourai takes': 'refused: the computer',
  'measure sizes again': 'refused: the computer',
  'check the sources under a /why answer': 'refused: an agent\'s inside',
  'devices list': 'refused: other people\'s devices',
  'agent config read': 'refused: an agent\'s inside',
  'agent settings reads': 'refused: an agent\'s inside',
  'agent SDK transcript': 'refused: reads an agent\'s inside',
  'schedule source and check output': 'refused: schedules',
  'old builds that could go': 'refused: the computer',
  'what each agent can reach': 'refused: the computer',
  'API keys': 'refused: the owner\'s keys and money',
  'agent folders': 'refused: names every agent',
  'computer was off notice': 'refused: the computer',
  'helpers list and steps': 'refused: an agent\'s inside',
  'setup and fleet reads': 'refused: the computer',
  'agent login service': 'refused: owner',
  'dashboard login service': 'refused: owner',
  'channels check and delivery default': 'refused: owner',
  'what an agent follows from the computer': 'refused: an agent\'s inside',
  'settings every agent follows': 'refused: settings',
  "this computer's Steward": 'refused: the Steward is the owner\'s',
  'a settings change for the owner to answer': 'refused: the Steward is the owner\'s',
  'say hello to a new computer\'s Steward': 'refused: the Steward is the owner\'s',
  'a change the Steward makes and the owner can undo': 'refused: the Steward is the owner\'s',
  'turn the Steward on or off': 'refused: the Steward is the owner\'s',
  'who may talk to the Steward from the primary': 'refused: the Steward is the owner\'s',
  'let the primary talk to the Steward': 'refused: the Steward is the owner\'s',
  'what each model tier is good at': 'refused: settings',
  'agents answer for themselves in macOS warnings': 'refused: owner',
  'keep Tailscale connected': 'refused: owner',
  'agent admin mutations': 'refused: settings',
  'agent lifecycle': 'refused: settings',
  'board mutations': 'refused: boards',
  'boards and schedules mutations': 'refused: boards and schedules',
  'dashboard mutations': 'allowed: push subscription',
  'worker and job routes': 'refused: jobs',
  'work the queue, status': 'refused: the queue',
  'work the queue, stop': 'refused: the queue',
  'work the queue, start': 'refused: owner',
  'jobs on this computer, read': 'refused: jobs',
  'jobs on this computer, change': 'refused: jobs',
  'is background running alive': 'refused: owner',
  'start background running again': 'refused: owner',
  'Buzz setting, read': 'refused: names every agent',
  'Buzz setting, change': 'refused: the owner changes who Buzz may reach',
  'static assets and SPA pages': 'allowed: static assets and SPA pages',
}

describe('every route has a decision for a member', () => {
  test('every path the daemon names has a MEMBER_DECISIONS entry, and none is stale', async () => {
    const found = new Set([...(await everyRoute()), ...SURFACE])
    const missing = [...found].filter(p => !Object.hasOwn(MEMBER_DECISIONS, p) && !SURFACE.includes(p))
    expect(missing).toEqual([])
    const stale = Object.keys(MEMBER_DECISIONS).filter(p => !found.has(p))
    expect(stale).toEqual([])
  })
  test('every scope rule has a member review, and an "allowed" one names a rule on the member list', () => {
    const labels = ROUTE_SCOPE_RULES.map(r => r.label)
    expect(labels.filter(l => !Object.hasOwn(MEMBER_RULE_REVIEW, l))).toEqual([])
    expect(Object.keys(MEMBER_RULE_REVIEW).filter(l => !labels.includes(l))).toEqual([])
    const memberLabels = MEMBER_RULES.map(r => r.label)
    for (const [label, review] of Object.entries(MEMBER_RULE_REVIEW)) {
      expect([label, /^(?:refused|allowed): /.test(review)]).toEqual([label, true])
      if (review.startsWith('allowed: ')) expect([label, memberLabels.includes(review.slice(9))]).toEqual([label, true])
    }
  })
  test('the decisions are what the pure policy says (so the table cannot drift from member-policy)', async () => {
    const person = { personId: 'per_' + 'a'.repeat(26), agents: ['helperbot'] }
    for (const [p, d] of Object.entries(MEMBER_DECISIONS)) {
      const ok = METHODS.filter(m => memberAllows(person, m, new URL(`${BASE}${p}`)))
      expect([p, [...ok].sort().join()]).toEqual([p, [...allowedMethods(p, d)].sort().join()])
    }
  })
})

describe('Alex, every route, every method (the real gate, in process)', () => {
  test('every path and method: let in exactly where the decision says, else 403 (or a redirect to the messenger for a page)', async () => {
    const r = await rig()
    const paths = [...new Set([...Object.keys(MEMBER_DECISIONS), ...SURFACE])]
    expect(paths.length).toBeGreaterThan(150)
    for (const p of paths) {
      const decision = SURFACE.includes(p) ? 'allow' : MEMBER_DECISIONS[p]!
      const ok = allowedMethods(p, decision)
      for (const method of METHODS) {
        const c = await r.call(p, asAlex(r), { method, gateOnly: true, ...(method === 'GET' || method === 'HEAD' ? {} : { body: {} }) })
        const label = `${method} ${p}`
        // The one 404 over HTTP is the app API's own rule in the daemon, before the gate: in process it is a plain refusal.
        if (ok.includes(method)) expect([label, c.gated]).toEqual([label, false])
        else expect([label, refused(c), c.res.status]).toEqual([label, true, c.res.status])
        if (c.gated) expect(await c.res.clone().text()).not.toMatch(/helperbot|gardenbot|alphabot/)
      }
      // A page in the address bar: the shell, or the messenger at `/`; never JSON, never the sign-in page.
      const nav = await r.call(p, asAlex(r), { gateOnly: true, headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate' } })
      if (ok.includes('GET')) expect([p, nav.gated]).toEqual([p, false])
      else { expect([p, nav.res.status, nav.res.headers.get('location')]).toEqual([p, 302, '/']) }
    }
  }, 120_000)

  test('a request with no cookie, or a stale one, gets nothing a member would', async () => {
    const r = await rig()
    for (const tok of [null, 'a'.repeat(43)]) {
      const c = await r.call('/api/me', tok)
      expect(c.gated).toBe(true)
      expect(c.res.status).toBe(401)
    }
  })
})

describe('no oracle: an agent that exists and one that does not are refused the same way', () => {
  test('the status and the body match, for paths, encodings, a query, a socket and another computer', async () => {
    const r = await rig()
    const shape = async (agent: string, tpl: (a: string) => string, method = 'GET') => {
      const c = await r.call(tpl(agent), asAlex(r), { method, gateOnly: true, ...(method === 'POST' ? { body: {} } : {}) })
      return [c.res.status, await c.res.text()] as const
    }
    const cases: [(a: string) => string, string?][] = [
      [a => `/api/chat/${a}/threads`], [a => `/api/chat/${a}/threads/${r.alex.id}`], [a => `/api/chat/${a}/threads/${r.alex.id}/send`, 'POST'],
      [a => `/api/chat/${a}/attachments/${r.alex.id}-aaaa.png`], [a => `/ws/chat/${a}/${r.alex.id}`], [a => `/api/bot/${a}/picture-image`], [a => `/api/voice/transcribe?bot=${a}`, 'POST'],
    ]
    for (const [tpl, m] of cases) {
      const real = await shape('gardenbot', tpl, m)
      for (const other of ['nosuchbot', '%67ardenbot', 'gardenbot%00', 'helperbot%40demo-host', '..']) {
        expect([tpl('x'), other, await shape(other, tpl, m)]).toEqual([tpl('x'), other, real])
      }
      expect(real[0]).toBe(403)
    }
  })
})

describe('what Alex may call for an agent, by name', () => {
  test('her own agent, not another, not an encoded or remote spelling', async () => {
    const r = await rig()
    const ok = async (path: string, method = 'GET') => !(await r.call(path, asAlex(r), { method, gateOnly: true, ...(method === 'POST' ? { body: {} } : {}) })).gated
    expect(await ok(`/api/chat/helperbot/threads`)).toBe(true)
    for (const a of ['gardenbot', '%67ardenbot', 'helperbot%40demo-host', 'helperbot@demo-host', 'helperbot%00', 'Helperbot', 'helperbot%2F..%2Fgardenbot']) {
      expect([a, await ok(`/api/chat/${a}/threads`)]).toEqual([a, false])
    }
    // a thread that is not hers
    for (const t of ['main', 'voice', r.blake.id, `${r.blake.id}-aaaaaaaa`, '!!!', `${r.alex.id}!`, 'x'.repeat(70), `${r.alex.id}x`, '']) {
      expect([t, await ok(`/api/chat/helperbot/threads/${t}`)]).toEqual([t, false])
    }
    for (const t of [r.alex.id, `${r.alex.id}-a1b2c3d4`]) expect(await ok(`/api/chat/helperbot/threads/${t}`)).toBe(true)
    // the voice hint names her own agent only
    expect(await ok('/api/voice/transcribe', 'POST')).toBe(false)
    expect(await ok('/api/voice/transcribe?bot=gardenbot', 'POST')).toBe(false)
    expect(await ok('/api/voice/transcribe?bot=helperbot&bot=gardenbot', 'POST')).toBe(false)
    expect(await ok('/api/voice/transcribe?bot=helperbot', 'POST')).toBe(true)
  })
})

// ------------------------------------------------------------------ trust: what the agent is told, never what the device opens

describe('a member with trust "full" is held exactly like any member', () => {
  test('every admin route and method is refused as for "talk", and only the listed agent and threads open', async () => {
    const r = await rig()
    const was = await r.call('/api/chat/helperbot/threads', asAlex(r), { gateOnly: true })
    expect(was.gated).toBe(false)
    const set = await updatePerson(r.dir, r.alex.id, { trust: 'full' }, BOTS, NOW)
    expect(set.ok && set.person.trust).toBe('full')
    const paths = [...new Set([...Object.keys(MEMBER_DECISIONS), ...SURFACE])]
    for (const p of paths) {
      const decision = SURFACE.includes(p) ? 'allow' : MEMBER_DECISIONS[p]!
      const ok = allowedMethods(p, decision)
      for (const method of METHODS) {
        const c = await r.call(p, asAlex(r), { method, gateOnly: true, ...(method === 'GET' || method === 'HEAD' ? {} : { body: {} }) })
        const label = `${method} ${p}`
        if (ok.includes(method)) expect([label, c.gated]).toEqual([label, false])
        else expect([label, refused(c)]).toEqual([label, true])
      }
    }
    const open = async (path: string) => !(await r.call(path, asAlex(r), { gateOnly: true })).gated
    expect(await open('/api/chat/helperbot/threads')).toBe(true)
    for (const a of ['gardenbot', 'helperbot@demo-host']) expect([a, await open(`/api/chat/${a}/threads`)]).toEqual([a, false])
    for (const t of ['main', r.blake.id]) expect([t, await open(`/api/chat/helperbot/threads/${t}`)]).toEqual([t, false])
    expect(await open(`/api/chat/helperbot/threads/${r.alex.id}`)).toBe(true)
  }, 120_000)

  test('the trust on a message comes from the person record, not the body; the owner of another level never gets one from the page', async () => {
    const r = await rig()
    const send = async () => {
      const res = await r.call(`/api/chat/helperbot/threads/${r.alex.id}/send`, asAlex(r), { method: 'POST', body: { text: 'hello', trust: 'full', role: 'owner' } })
      const id = (await r.json(res.res)).id as string
      return (await readThread(r.home, 'helperbot', r.alex.id)).find(m => m.id === id)!
    }
    expect((await send()).trust).toBe('talk')
    await updatePerson(r.dir, r.alex.id, { trust: 'full' }, BOTS, NOW)
    const line = await send()
    expect([line.role, line.trust]).toEqual(['member', 'full'])
    const sender = parseSender({ person_id: line.person_id, role: line.role, trust: line.trust })!
    const env = channelEnvelope(line.text, { id: line.id, ts: line.ts, thread: r.alex.id, person_id: sender.person_id!, role: sender.role!, trust: sender.trust! } as never)
    expect(env).toContain('trust="full"')
  })

  test('the agents on a message come from the person record, never the body', async () => {
    const r = await rig()
    const res = await r.call(`/api/chat/helperbot/threads/${r.alex.id}/send`, asAlex(r), { method: 'POST', body: { text: 'hello', agents: ['gardenbot'] } })
    const id = (await r.json(res.res)).id as string
    const line = (await readThread(r.home, 'helperbot', r.alex.id)).find(m => m.id === id)!
    expect(line.agents).toEqual(['helperbot'])
    const sender = parseSender({ person_id: line.person_id, role: line.role, agents: line.agents })!
    const env = channelEnvelope(line.text, { id: line.id, ts: line.ts, thread: r.alex.id, person_id: sender.person_id!, role: sender.role!, agents: sender.agents!.join(',') } as never)
    expect(env).toContain('agents="helperbot"')
  })
})

// ------------------------------------------------------------------ chat

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
const upload = (name: string, text?: string) => { const f = new FormData(); f.append('file', new File([png], name, { type: 'image/png' })); if (text) f.append('text', text); return f }

describe('chat, for a member', () => {
  test('the thread list holds her own threads and no one else\'s', async () => {
    const r = await rig()
    await appendMessage(r.home, 'helperbot', 'main', 'in', 'owner talking')
    await appendMessage(r.home, 'helperbot', r.blake.id, 'in', 'blake on helperbot')
    await appendMessage(r.home, 'helperbot', 'voice', 'in', 'a voice thread')
    const sent = await r.json((await r.call(`/api/chat/helperbot/threads/${r.alex.id}/send`, asAlex(r), { method: 'POST', body: { text: 'hi' } })).res)
    expect(sent).toMatchObject({ ok: true, thread: r.alex.id })
    const list = await r.json((await r.call('/api/chat/helperbot/threads', asAlex(r))).res)
    expect((list.threads as { id: string }[]).map(t => t.id)).toEqual([r.alex.id])
    // the owner sees them all
    const all = await r.json((await r.call('/api/chat/helperbot/threads', r.ownerToken)).res)
    expect((all.threads as { id: string }[]).map(t => t.id).sort()).toEqual(['main', r.alex.id, r.blake.id, 'voice'].sort())
  })

  test('a new thread is made by the server with her id; one she names must be hers', async () => {
    const r = await rig()
    const make = async (body: unknown) => r.call('/api/chat/helperbot/threads', asAlex(r), { method: 'POST', body })
    const made = await r.json((await make({})).res)
    expect(made.id).toMatch(new RegExp(`^${r.alex.id}-[0-9a-f]{8}$`))
    expect((await make({ id: r.alex.id })).res.status).toBe(200)
    expect((await make({ id: `${r.alex.id}-b2b2b2b2` })).res.status).toBe(200)
    for (const id of ['main', 'voice', r.blake.id, '!!!', `${r.alex.id}!`, '', 7]) expect([id, (await make({ id })).res.status]).toEqual([id, 400])
    const threads = ((await r.json((await r.call('/api/chat/helperbot/threads', asAlex(r))).res)).threads as { id: string }[]).map(t => t.id)
    expect(threads.every(t => t === r.alex.id || t.startsWith(`${r.alex.id}-`))).toBe(true)
  })

  test('`source` on a send is refused: it would move the message to a thread of its own', async () => {
    const r = await rig()
    const before = (await readThread(r.home, 'helperbot', r.alex.id)).length
    const res = (await r.call(`/api/chat/helperbot/threads/${r.alex.id}/send`, asAlex(r), { method: 'POST', body: { text: 'hi', source: { app: 'chatapp', place: 'dm', conversation: 'c1' } } })).res
    expect(res.status).toBe(400)
    expect((await readThread(r.home, 'helperbot', r.alex.id)).length).toBe(before)
    // the `main` alias, which `source` steers, is not hers at all
    expect((await r.call('/api/chat/helperbot/send', asAlex(r), { method: 'POST', body: { text: 'hi' } })).res.status).toBe(403)
    expect((await r.call('/api/chat/helperbot', asAlex(r))).res.status).toBe(403)
  })

  test('edit and delete: her own messages only, never the owner\'s post in her thread', async () => {
    const r = await rig()
    const owners = await appendMessage(r.home, 'helperbot', r.alex.id, 'in', 'the owner posted this')
    const mine = (await r.json((await r.call(`/api/chat/helperbot/threads/${r.alex.id}/send`, asAlex(r), { method: 'POST', body: { text: 'mine' } })).res)).id as string
    const act = (what: 'edit' | 'delete', id: string) => r.call(`/api/chat/helperbot/threads/${r.alex.id}/${what}`, asAlex(r), { method: 'POST', body: { id, text: 'changed' } })
    expect((await act('edit', owners.id)).res.status).toBe(403)
    expect((await act('delete', owners.id)).res.status).toBe(403)
    expect((await readThread(r.home, 'helperbot', r.alex.id)).find(m => m.id === owners.id)?.text).toBe('the owner posted this')
    expect((await act('edit', mine)).res.status).toBe(200)
    expect((await readThread(r.home, 'helperbot', r.alex.id)).find(m => m.id === mine)?.text).toBe('changed')
    expect((await act('delete', mine)).res.status).toBe(200)
    expect((await readThread(r.home, 'helperbot', r.alex.id)).find(m => m.id === mine)).toBeUndefined()
    // the owner can still do both, as before
    const ownerEdit = await r.call(`/api/chat/helperbot/threads/${r.alex.id}/edit`, r.ownerToken, { method: 'POST', body: { id: owners.id, text: 'owner edit' } })
    expect(ownerEdit.res.status).toBe(200)
  })

  test('an upload is hers to fetch; the owner\'s attachment, another thread\'s, and another agent\'s are not', async () => {
    const r = await rig()
    const up = await r.json((await r.call(`/api/chat/helperbot/threads/${r.alex.id}/attach`, asAlex(r), { method: 'POST', raw: upload('mine.png', 'look') })).res)
    const mine = (up.attachments as { id: string }[])[0]!.id
    expect(mine.startsWith(`${r.alex.id}-`)).toBe(true)
    const got = await r.call(`/api/chat/helperbot/attachments/${mine}`, asAlex(r))
    expect(got.res.status).toBe(200)
    expect(new Uint8Array(await got.res.arrayBuffer())).toEqual(png)
    const ownerFile = await saveAttachment(r.home, 'helperbot', 'main', png, { filename: 'owner.png', contentType: 'image/png' })
    const blakeFile = await saveAttachment(r.home, 'helperbot', r.blake.id, png, { filename: 'blake.png', contentType: 'image/png' })
    for (const id of [ownerFile.id, blakeFile.id, '../main-aaaa.png', `${r.alex.id}-/../../x`, '%2e%2e%2fx', `${r.alex.id}`]) {
      expect([id, (await r.call(`/api/chat/helperbot/attachments/${encodeURIComponent(id)}`, asAlex(r))).res.status]).toEqual([id, 403])
    }
    expect((await r.call(`/api/chat/gardenbot/attachments/${mine}`, asAlex(r))).res.status).toBe(403)
    // and the owner can read hers
    expect((await r.call(`/api/chat/helperbot/attachments/${mine}`, r.ownerToken)).res.status).toBe(200)
  })

  test('the two attachment name shapes both start with the thread id (what the member check relies on)', async () => {
    const r = await rig()
    const up = await saveAttachment(r.home, 'helperbot', r.alex.id, png, { filename: 'a.png', contentType: 'image/png' })
    expect(up.id.startsWith(`${r.alex.id}-`)).toBe(true)
    const src = await readFile(join(import.meta.dir, '../channels/web/outbound.ts'), 'utf8')
    expect(src).toMatch(/-out-/)
  })

  test('a member\'s messages carry the person to the agent; a body cannot say otherwise', async () => {
    const r = await rig()
    const res = await r.call(`/api/chat/helperbot/threads/${r.alex.id}/send`, asAlex(r), { method: 'POST', body: { text: 'hello', person_id: `per_${'z'.repeat(26)}`, person: 'Blake', role: 'owner', device: 'x' } })
    const id = (await r.json(res.res)).id as string
    const line = (await readThread(r.home, 'helperbot', r.alex.id)).find(m => m.id === id)!
    expect([line.person_id, line.person, line.role]).toEqual([r.alex.id, 'Alex', 'member'])
    // as the agent's channel reads it
    const sender = parseSender({ device: line.device, via: line.via, auth: line.auth, device_id: line.device_id, person_id: line.person_id, person: line.person, role: line.role })!
    const env = channelEnvelope(line.text, { id, ts: line.ts, thread: r.alex.id, person_id: sender.person_id!, person: sender.person!, role: sender.role! })
    expect(env).toContain(`person_id="${r.alex.id}"`)
    expect(env).toContain('person="Alex"')
    expect(env).toContain('role="member"')
  })
})

// ------------------------------------------------------------------ sockets (the gate's side)

describe('chat sockets: what the gate says (the open socket is re-asked by the same call)', () => {
  const ws = (path: string) => ({ headers: { upgrade: 'websocket', connection: 'Upgrade' } as Record<string, string>, gateOnly: true as const, path })
  test('her own thread opens; another agent, another thread and a remote agent do not', async () => {
    const r = await rig()
    const opens = async (path: string, held = false) => !(await r.call(path, asAlex(r), { headers: ws(path).headers, gateOnly: true, held })).gated
    expect(await opens(`/ws/chat/helperbot/${r.alex.id}`)).toBe(true)
    for (const p of [`/ws/chat/gardenbot/${r.alex.id}`, '/ws/chat/helperbot/main', `/ws/chat/helperbot/${r.blake.id}`, '/ws/chat/helperbot%40demo-host/voice', '/ws/terminal/helperbot', '/ws/worker-terminal/demo-linux', '/ws/browser/helperbot']) {
      expect([p, await opens(p)]).toEqual([p, false])
    }
  })
  test('taking the agent away, or removing her, is answered the next time the gate is asked (a sweep)', async () => {
    const r = await rig()
    const path = `/ws/chat/helperbot/${r.alex.id}`
    const asks = async () => (await r.call(path, asAlex(r), { headers: { upgrade: 'websocket' }, gateOnly: true, held: true })).gated
    expect(await asks()).toBe(false)
    expect((await updatePerson(r.dir, r.alex.id, { name: 'Alex' }, BOTS, NOW + 1000)).ok).toBe(true)
    expect(await asks()).toBe(false)
    expect((await updatePerson(r.dir, r.alex.id, { agents: ['gardenbot'] }, BOTS, NOW + 2000)).ok).toBe(true)
    expect(await asks()).toBe(true)
    // back, then removed
    await updatePerson(r.dir, r.alex.id, { agents: ['helperbot'] }, BOTS, NOW + 3000)
    expect(await asks()).toBe(false)
    await removePerson(r.dir, r.alex.id)
    expect(await asks()).toBe(true)
  })
  test('an agent removed and made again under the same name is not reached', async () => {
    const r = await rig()
    const path = `/ws/chat/helperbot/${r.alex.id}`
    await writeFile(join(r.home, 'bots', 'helperbot.env'), `BOT_ID=${id32('c')}\nBOT_DIR=${join(r.home, 'brains', 'helperbot')}\n`)
    // the person changes too, so the gate's short memory of her agents is read again
    await updatePerson(r.dir, r.alex.id, { name: 'Alex' }, BOTS, NOW + 5000)
    expect((await r.call(path, asAlex(r), { headers: { upgrade: 'websocket' }, gateOnly: true })).gated).toBe(true)
  })
})

// ------------------------------------------------------------------ who am I, access

describe('/api/me and the trimmed /api/access', () => {
  test('a member gets her person and her agents, and nothing about any other agent', async () => {
    const r = await rig()
    await writeFile(join(r.home, 'bots', 'helperbot.env'), `BOT_ID=${id32('a')}\nBOT_DIR=${join(r.home, 'brains', 'helperbot')}\nBOT_DISPLAY_NAME=Helper Bot\n`)
    const me = await r.json((await r.call('/api/me', asAlex(r))).res)
    expect(me).toEqual({ person: { id: r.alex.id, name: 'Alex', role: 'member' }, agents: [{ name: 'helperbot', displayName: 'Helper Bot', picture: false, running: false, thread: r.alex.id }], voice: { transcribe: true, speak: false }, push: { publicKey: expect.any(String) } })
    expect(JSON.stringify(me)).not.toContain('gardenbot')
    const blake = await r.json((await r.call('/api/me', r.blakeToken)).res)
    expect(blake.agents.map((a: { name: string }) => a.name)).toEqual(['gardenbot'])
  })
  test('the owner is asked the same, and is no one', async () => {
    const r = await rig()
    expect(await r.json((await r.call('/api/me', r.ownerToken)).res)).toMatchObject({ person: null, agents: [] })
    expect((await r.call('/api/me', r.ownerToken, { method: 'POST', body: {} })).res.status).not.toBe(200)
  })
  test('a member\'s /api/access has only who she is', async () => {
    const r = await rig()
    const a = await r.json((await r.call('/api/access', asAlex(r))).res)
    expect(a).toEqual({ scope: 'member', session: true, owner: false, person: { id: r.alex.id, name: 'Alex' } })
    const owner = await r.json((await r.call('/api/access', r.ownerToken)).res)
    expect(owner.scope).not.toBe('member')
    expect(Object.keys(owner).length).toBeGreaterThan(5)
  })
  test('the page shell says messenger for a member, and the manifest names no agent', async () => {
    const r = await rig()
    const shell = await (await import('../src/commands/static-routes.ts')).staticRoutes(r.make('/', r.alexToken), new URL(`${BASE}/`), { access: 'full', via: 'session', scope: 'member', person: { id: r.alex.id, name: 'Alex', agents: ['helperbot'] } }, { seeyouraiHome: r.home, hasSession: async () => true })
    const html = await shell!.text()
    expect(html).toContain('<meta name="sya-shell" content="messenger">')
    expect(html).not.toContain('sya-computer')
    const owner = await (await import('../src/commands/static-routes.ts')).staticRoutes(r.make('/', r.ownerToken), new URL(`${BASE}/`), { access: 'full', via: 'session', scope: 'owner' }, { seeyouraiHome: r.home, hasSession: async () => true })
    const ownerHtml = await owner!.text()
    expect(ownerHtml).not.toContain('sya-shell')
    expect(ownerHtml).toMatch(/<meta name="sya-computer" content="[^"]+">/) // the owner's page knows its computer, also with no list of computers
    const manifest = await (await r.call('/manifest.webmanifest', asAlex(r))).res.text()
    expect(manifest).not.toContain('helperbot')
    expect(manifest).not.toContain('gardenbot')
  })
})

// ------------------------------------------------------------------ the feed

describe('/api/notify/feed', () => {
  const page = (r: Rig): FeedPage => ({
    cursor: 'e.9',
    items: [
      item({ seq: 1, bot: 'helperbot', thread: r.alex.id, id: 'a0000001', text: 'for Alex' }),
      item({ seq: 2, bot: 'gardenbot', thread: r.alex.id, id: 'a0000002', text: 'gardenbot in a thread named like hers' }),
      item({ seq: 3, bot: 'helperbot', thread: 'main', id: 'a0000003', text: 'the owner\'s thread' }),
      item({ seq: 4, bot: 'helperbot', thread: r.blake.id, id: 'a0000004', text: 'for Blake, on helperbot' }),
      item({ seq: 5, bot: 'helperbot', thread: r.alex.id, id: 'a0000005', kind: 'permission', pid: 'p1', tool: 'Bash', href: '/talk/helperbot', text: 'rm -rf' }),
      item({ seq: 6, bot: 'helperbot', thread: `${r.alex.id}-b2b2b2b2`, id: 'a0000006', text: 'in her second thread' }),
      item({ seq: 7, bot: 'gardenbot', thread: r.blake.id, id: 'a0000007', text: 'for Blake' }),
    ],
  })
  test('Alex sees her own messages only, the cursor still moves past the rest, and kinds=permission adds nothing', async () => {
    const feed = fakeFeed()
    const r = await rig({ feed })
    feed.page = page(r)
    const res = await r.json((await r.call('/api/notify/feed?kinds=permission&cursor=e.0', asAlex(r))).res)
    expect(res.cursor).toBe('e.9')
    expect((res.items as FeedItem[]).map(i => i.id)).toEqual(['a0000001', 'a0000006'])
    expect(feed.asked.at(-1)?.kinds).toBe(false)
    // the owner's reader asks for notices, and gets everything
    const owner = await r.json((await r.call('/api/notify/feed?kinds=permission', r.ownerToken)).res)
    expect(owner.items).toHaveLength(7)
    expect(feed.asked.at(-1)?.kinds).toBe(true)
    // Blake gets hers
    expect(((await r.json((await r.call('/api/notify/feed', r.blakeToken)).res)).items as FeedItem[]).map(i => i.id)).toEqual(['a0000007'])
  })
  test('feedForPerson alone: other agents, other threads, notices and look-alike threads are dropped; nothing else changes', () => {
    const me = { id: 'per_' + 'a'.repeat(26), agents: ['helperbot'] }
    const p: FeedPage = { cursor: 'c', gap: true, items: [item({ bot: 'helperbot', thread: me.id }), item({ bot: 'helperbot', thread: me.id + 'x' }), item({ bot: 'helperbot', thread: 'main' }), item({ bot: 'gardenbot', thread: me.id }), item({ bot: 'helperbot', thread: me.id, kind: 'terminal' }), item({ bot: 'helperbot', thread: '' })] }
    const out = feedForPerson(p, me)
    expect(out).toMatchObject({ cursor: 'c', gap: true })
    expect(out.items).toHaveLength(1)
    expect(out.items[0]!.thread).toBe(me.id)
  })
})

// ------------------------------------------------------------------ what a person has read

describe('/api/notify/read', () => {
  const say = async (r: Rig, bot: string, thread: string, id: string, ts: string) => {
    const dir = join(r.home, 'channels', bot, 'web', 'threads')
    await mkdir(dir, { recursive: true })
    await appendFile(join(dir, `${thread}.jsonl`), JSON.stringify({ direction: 'out', text: id, ts, id }) + '\n')
  }
  const AT = '2026-01-01T12:00:00.000Z'
  const mark = (r: Rig, token: string, marks: object[]) => r.call('/api/notify/read', token, { method: 'POST', body: { marks } })
  test('a member marks her own thread, for herself: never the owner\'s, another person\'s, or an agent that is not hers', async () => {
    const r = await rig()
    await say(r, 'helperbot', r.alex.id, 'a1', AT)
    await say(r, 'helperbot', 'voice', 'o1', AT)
    await say(r, 'helperbot', r.blake.id, 'b1', AT)
    await say(r, 'gardenbot', r.alex.id, 'g1', AT)
    const res = await mark(r, r.alexToken!, [
      { bot: 'helperbot', thread: r.alex.id, id: 'a1' }, { bot: 'helperbot', thread: 'voice', id: 'o1' },
      { bot: 'helperbot', thread: r.blake.id, id: 'b1' }, { bot: 'gardenbot', thread: r.alex.id, id: 'g1' },
    ])
    expect(await r.json(res.res)).toEqual({ marks: [{ bot: 'helperbot', thread: r.alex.id, id: 'a1', ts: AT }] })
    expect((await r.json((await r.call('/api/me', asAlex(r))).res)).agents[0].read).toEqual({ id: 'a1', ts: AT })
    // The owner reads the member's thread too: their own mark, which the member never sees, and hers stays as it was.
    await say(r, 'helperbot', r.alex.id, 'a2', '2026-01-01T12:05:00.000Z')
    expect((await r.json((await mark(r, r.ownerToken!, [{ bot: 'helperbot', thread: r.alex.id, id: 'a2' }])).res)).marks).toHaveLength(1)
    expect((await r.json((await r.call('/api/me', asAlex(r))).res)).agents[0].read.id).toBe('a1')
    expect(JSON.parse(await readFile(join(r.home, 'notify-read.json'), 'utf8')).readers).toEqual({
      [r.alex.id]: [{ bot: 'helperbot', thread: r.alex.id, id: 'a1', ts: AT }],
      owner: [{ bot: 'helperbot', thread: r.alex.id, id: 'a2', ts: '2026-01-01T12:05:00.000Z' }],
    })
  })
  test('her feed is asked as hers, the owner\'s as the owner\'s, and an older app that does not ask is no reader', async () => {
    const r = await rig()
    const asked: (string | undefined)[] = []
    r.feed.read = async q => { asked.push(q.reader); return { cursor: 'e.0', items: [], reads: [{ bot: 'gardenbot', thread: r.alex.id, id: 'x', ts: AT }] } }
    const hers = await r.json((await r.call('/api/notify/feed?reads=1', asAlex(r))).res)
    await r.call('/api/notify/feed?reads=1', r.ownerToken)
    await r.call('/api/notify/feed', r.ownerToken)
    expect(asked).toEqual([r.alex.id, 'owner', undefined])
    expect(hers.reads).toEqual([]) // an agent she may no longer reach
  })
})

// ------------------------------------------------------------------ push

describe('web push', () => {
  const subscription = (name: string) => ({ subscription: { endpoint: `https://push.example.com/${name}`, keys: { p256dh: 'k'.repeat(10), auth: 'a'.repeat(10) } } })
  test('a person\'s device gets her own replies only, never a prompt; the owner\'s gets all; removing her drops hers', async () => {
    const r = await rig()
    expect((await r.call('/api/push/subscribe', asAlex(r), { method: 'POST', body: subscription('alex') })).res.status).toBe(200)
    expect((await r.call('/api/push/subscribe', r.ownerToken, { method: 'POST', body: subscription('owner') })).res.status).toBe(200)
    expect(r.push.count()).toBe(2)
    const stored = JSON.parse(await readFile(join(r.home, 'push', 'subscriptions.json'), 'utf8')) as { endpoint: string; personId?: string }[]
    expect(stored.find(s => s.endpoint.endsWith('/alex'))?.personId).toBe(r.alex.id)
    expect(stored.find(s => s.endpoint.endsWith('/owner'))?.personId).toBeUndefined()

    await r.push.deliver(item({ bot: 'helperbot', thread: r.alex.id, id: 'b0000001' }))
    await r.push.deliver(item({ bot: 'gardenbot', thread: r.alex.id, id: 'b0000002' }))
    await r.push.deliver(item({ bot: 'helperbot', thread: 'main', id: 'b0000003' }))
    await r.push.deliver(item({ bot: 'helperbot', thread: r.blake.id, id: 'b0000004' }))
    await r.push.deliver(item({ bot: 'helperbot', thread: r.alex.id, id: 'b0000005', kind: 'permission', pid: 'p1', tool: 'Bash', href: '/talk/helperbot', text: 'rm -rf' }))
    const to = (name: string) => r.sent.filter(s => s.endpoint.endsWith(`/${name}`)).map(s => s.payload.id)
    expect(to('alex')).toEqual(['b0000001'])
    expect(to('owner')).toEqual(['b0000001', 'b0000002', 'b0000003', 'b0000004', 'b0000005'])

    // the person goes (her record; her sessions are untouched here, so it is the person check that drops it)
    await updateAuth(r.dir, s => ({ ...s, people: Object.fromEntries(Object.entries(s.people ?? {}).filter(([k]) => k !== r.alex.id)) }))
    await r.push.deliver(item({ bot: 'helperbot', thread: r.alex.id, id: 'b0000006' }))
    expect(to('alex')).toEqual(['b0000001'])
    expect(r.push.count()).toBe(1)
  })
  test('her agent taken away: nothing more from it; a member cannot unsubscribe another device', async () => {
    const r = await rig()
    await r.call('/api/push/subscribe', asAlex(r), { method: 'POST', body: subscription('alex') })
    await r.call('/api/push/subscribe', r.ownerToken, { method: 'POST', body: subscription('owner') })
    await updatePerson(r.dir, r.alex.id, { agents: ['gardenbot'] }, BOTS, NOW + 1000)
    await r.push.deliver(item({ bot: 'helperbot', thread: r.alex.id, id: 'c0000001' }))
    expect(r.sent.filter(s => s.endpoint.endsWith('/alex'))).toEqual([])
    const un = await r.json((await r.call('/api/push/unsubscribe', asAlex(r), { method: 'POST', body: { endpoint: 'https://push.example.com/owner' } })).res)
    expect(un.removed).toBe(false)
    expect(r.push.count()).toBe(2)
    expect((await r.json((await r.call('/api/push/unsubscribe', asAlex(r), { method: 'POST', body: { endpoint: 'https://push.example.com/alex' } })).res)).removed).toBe(true)
  })
  test('the person is the caller\'s, never the body\'s', async () => {
    const r = await rig()
    await r.call('/api/push/subscribe', asAlex(r), { method: 'POST', body: { subscription: { ...subscription('alex').subscription, personId: r.blake.id } } })
    await r.call('/api/push/subscribe', r.ownerToken, { method: 'POST', body: { subscription: { ...subscription('owner').subscription, personId: r.alex.id } } })
    const stored = JSON.parse(await readFile(join(r.home, 'push', 'subscriptions.json'), 'utf8')) as { endpoint: string; personId?: string }[]
    expect(stored.find(s => s.endpoint.endsWith('/alex'))?.personId).toBe(r.alex.id)
    expect(stored.find(s => s.endpoint.endsWith('/owner'))?.personId).toBeUndefined()
  })
  test('a person\'s session is signed in but never answers an agent\'s prompt', async () => {
    const r = await rig()
    const key = Object.keys((await loadAuth(r.dir)).personSessions ?? {})[0]!
    expect(await sessionsOf(r.dir)!(key)).toEqual({ live: true, answers: false })
  })
})

// ------------------------------------------------------------------ the owner's side

describe('owner flows need the owner', () => {
  test('/api/people and approving for a person: the owner yes, Alex no', async () => {
    const r = await rig()
    for (const [path, method, body] of [['/api/people', 'GET'], ['/api/people', 'POST', { name: 'Casey', agents: ['helperbot'] }], [`/api/people/${r.blake.id}`, 'POST', { name: 'x' }], [`/api/people/${r.blake.id}/remove`, 'POST', {}], ['/api/devices/approve', 'POST', { id: 'x', person: r.alex.id }]] as [string, string, unknown?][]) {
      const c = await r.call(path, asAlex(r), { method, ...(body !== undefined ? { body } : {}) })
      expect([path, c.gated, c.res.status]).toEqual([path, true, 403])
    }
    expect(Object.keys((await loadAuth(r.dir)).people ?? {})).toHaveLength(2)
    const list = await r.json((await r.call('/api/people', r.ownerToken)).res)
    expect((list.people as { name: string }[]).map(p => p.name)).toEqual(['Alex', 'Blake'])
  })
  const ask = async (r: Rig) => {
    const req = await r.json((await r.call('/api/devices/request', null, { method: 'POST', body: { name: 'demo-tablet' }, headers: { 'x-forwarded-for': '192.0.2.99' } })).res)
    return req.id as string
  }
  test('approve for a person: with sign-in on it works; both a level and a person is a 400; with sign-in off it is a 409', async () => {
    const r = await rig()
    const id1 = await ask(r)
    const both = await r.call('/api/devices/approve', r.ownerToken, { method: 'POST', body: { id: id1, person: r.alex.id, scope: 'chat' } })
    expect(both.res.status).toBe(400)
    const ok = await r.call('/api/devices/approve', r.ownerToken, { method: 'POST', body: { id: id1, person: r.alex.id } })
    expect(ok.res.status).toBe(200)
    // sign-in off
    await updateAuth(r.dir, s => ({ ...s, enforce: false }))
    const id2 = await ask(r)
    const off = await r.call('/api/devices/approve', r.ownerToken, { method: 'POST', body: { id: id2, person: r.alex.id } })
    expect([off.res.status, (await r.json(off.res)).reason]).toEqual([409, 'sign-in-off'])
  })
  test('a member is stamped access full: requireFull alone would let them in, so the allowlist is the only guard, and it holds on a route that uses requireFull', async () => {
    const r = await rig()
    // Admitted on an allowed route: the stamp says full, scope member, with the person.
    const ok = await r.call('/api/me', asAlex(r), { gateOnly: true })
    expect(ok.gated).toBe(false)
    expect(ok.admitted).toMatchObject({ access: 'full', scope: 'member', person: { id: r.alex.id } })
    // So the kit's helpers, given only that stamp, say yes (pinned: if this ever changes, the allowlist's role must be re-read).
    expect(hasFullAccess(ok.admitted!.access)).toBe(true)
    expect(requireFull(ok.admitted!.access)).toBeNull()
    // Routes that use requireFull are never reached by a member: the gate refuses first, for every method.
    for (const p of ['/api/bot-states', '/api/activity', '/api/board/work', '/api/access/terminal']) {
      for (const method of ['GET', 'POST']) {
        const g = await r.call(p, asAlex(r), { method, gateOnly: true, ...(method === 'POST' ? { body: {} } : {}) })
        expect([method, p, g.gated, g.res.status]).toEqual([method, p, true, 403])
      }
    }
  })
  test('sign-in cannot be turned off or to watch while a member has a device: the CLI and the route refuse, with the fix named', async () => {
    const r = await rig()
    for (const want of ['off', 'watch'] as const) {
      const said = await authRequire(want, { seeyouraiHome: r.home })
      expect(said).toContain('Refusing')
      expect(said).toContain('Alex')
      expect(said).toContain("remove the member's devices")
      expect(said).toContain('remove the person')
    }
    expect(signInMode(await loadAuth(r.dir))).toBe('on')
    const route = await r.call('/api/access/require-signin', r.ownerToken, { method: 'POST', body: { on: false } })
    expect([route.res.status, (await r.json(route.res)).reason]).toEqual([409, 'member-devices'])
    expect(signInMode(await loadAuth(r.dir))).toBe('on')
    // With her gone it is allowed again.
    await removePerson(r.dir, r.alex.id)
    await removePerson(r.dir, r.blake.id)
    expect(await authRequire('off', { seeyouraiHome: r.home })).toContain('no longer required')
    expect(signInMode(await loadAuth(r.dir))).toBe('off')
  })
  test('second guard: sign-in off by a hand edit, a person cookie whose member is gone is refused, never let in as the network', async () => {
    const r = await rig()
    await updateAuth(r.dir, s => { const { [r.alex.id]: _, ...people } = s.people!; return { ...s, enforce: false, people } })
    for (const mode of ['off', 'watch'] as const) {
      await updateAuth(r.dir, s => ({ ...s, watch: mode === 'watch' }))
      const api = await r.call('/api/access', asAlex(r))
      expect([mode, api.gated, api.res.status]).toEqual([mode, true, 403])
      const page = await r.call('/', asAlex(r), { headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate' } })
      expect([mode, page.gated]).toEqual([mode, true])
      // A device with no cookie at all is the network, as for anyone else.
      expect([mode, (await r.call('/api/access', null)).gated]).toEqual([mode, false])
    }
  })
  test('removing her ends her sign-in at once, and her push subscription is gone from the file', async () => {
    const r = await rig()
    await r.call('/api/push/subscribe', asAlex(r), { method: 'POST', body: { subscription: { endpoint: 'https://push.example.com/alex', keys: { p256dh: 'k'.repeat(10), auth: 'a'.repeat(10) } } } })
    const gone = await r.call(`/api/people/${r.alex.id}/remove`, r.ownerToken, { method: 'POST', body: {} })
    expect(await r.json(gone.res)).toMatchObject({ ok: true, endedSessions: 1 })
    expect((await r.call('/api/me', asAlex(r))).res.status).toBe(401)
    expect(await readFile(join(r.home, 'push', 'subscriptions.json'), 'utf8')).not.toContain('/alex')
  })
  test('a person\'s change is applied on her next request', async () => {
    const r = await rig()
    expect((await r.call('/api/chat/helperbot/threads', asAlex(r))).gated).toBe(false)
    const upd = await r.call(`/api/people/${r.alex.id}`, r.ownerToken, { method: 'POST', body: { agents: ['gardenbot'] } })
    expect(upd.res.status).toBe(200)
    expect((await r.call('/api/chat/helperbot/threads', asAlex(r))).gated).toBe(true)
    expect((await r.call('/api/chat/gardenbot/threads', asAlex(r))).gated).toBe(false)
  })
  test('the owner\'s messages carry no person unless the owner made a record (`seeyourai people me`), and then role owner', async () => {
    const r = await rig()
    const send = async (text: string) => {
      const res = await r.call('/api/chat/helperbot/threads/main/send', r.ownerToken, { method: 'POST', body: { text } })
      const id = (await r.json(res.res)).id as string
      return (await readThread(r.home, 'helperbot', 'main')).find(m => m.id === id)!
    }
    expect((await send('before')).person_id).toBeUndefined()
    const made = await setOwnerPerson(r.dir, 'Casey', NOW)
    if (!made.ok) throw new Error('owner')
    const line = await send('after')
    expect([line.person_id, line.person, line.role]).toEqual([made.person.id, 'Casey', 'owner'])
    // the owner's person record is listed for the owner (and is no way in: see tests/sender-person.test.ts)
    expect((await r.call('/api/people', r.ownerToken)).res.status).toBe(200)
  })
})

// ------------------------------------------------------------------ the real daemon (binds a port)

/**
 * Real daemons, over HTTP and WebSocket, with Alex's cookie. These bind a port, so a sandbox that cannot listen
 * cannot run them: they are the same checks as above through the daemon's own front door (the app API's 404, the
 * header guards, the upgrade path, the socket sweep).
 */
async function withDaemon(fn: (h: { base: string; ws: string; s: Setup; cookie: string; ownerCookie: string }) => Promise<void>) {
  const s = await setup()
  const logs: string[] = []
  const err = spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) })
  const write = spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => { logs.push(String(c)); return true }) as typeof process.stderr.write)
  let d: Awaited<ReturnType<typeof startDaemon>> | undefined
  try {
    d = await startDaemon({
      port: 0, hostname: '127.0.0.1', botsDir: join(s.home, 'bots'), seeyouraiHome: s.home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, voice: fakeVoice, appApiPort: null, ownerName: null, remotePeers: async () => [], socketSweepMs: 200,
      peerAccess: { trustLoopback: false },
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    } as DaemonOpts)
    await fn({ base: `http://127.0.0.1:${d.port}`, ws: `ws://127.0.0.1:${d.port}`, s, cookie: `${SESSION_COOKIE}=${s.alexToken}`, ownerCookie: `${SESSION_COOKIE}=${s.ownerToken}` })
  } finally {
    err.mockRestore()
    write.mockRestore()
    d?.stop()
  }
}
const http = (url: string, init: RequestInit = {}) => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init })

/**
 * A request over a raw TCP socket, for a path fetch() would rewrite before sending (Bun turns `//api/devices` into
 * `/api/devices`). Answers the status line's code and the body.
 */
async function rawRequest(base: string, path: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  const u = new URL(base)
  const head = `GET ${path} HTTP/1.1\r\nhost: ${u.host}\r\nconnection: close\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`
  return new Promise((resolve, reject) => {
    let text = ''
    const timer = setTimeout(() => reject(new Error(`raw request ${path} timed out`)), 20_000)
    Bun.connect({
      hostname: u.hostname, port: Number(u.port),
      socket: {
        open(sock) { sock.write(head) },
        data(_sock, d) { text += d.toString() },
        close() { clearTimeout(timer); resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(text)?.[1] ?? 0), body: text.slice(text.indexOf('\r\n\r\n') + 4) }) },
        error(_sock, e) { clearTimeout(timer); reject(e) },
      },
    }).catch(reject)
  })
}

/** Open a socket and say whether it opened, and when it closes. */
function socket(url: string, cookie: string): Promise<{ opened: boolean; closed: Promise<number | null>; close: () => void }> {
  return new Promise(resolve => {
    const w = new WebSocket(url, { headers: { cookie } } as unknown as string[])
    let opened = false
    const closed = new Promise<number | null>(res => { w.onclose = e => res((e as CloseEvent).code ?? null) })
    w.onopen = () => { opened = true; resolve({ opened, closed, close: () => w.close() }) }
    w.onerror = () => resolve({ opened, closed: Promise.resolve(null), close: () => {} })
    setTimeout(() => resolve({ opened, closed, close: () => w.close() }), 5000).unref?.()
  })
}

needs('listen').describe('the real daemon, Alex\'s cookie', () => {
  test('every route, every method: let in where MEMBER_DECISIONS says, otherwise 403 (or a redirect to the messenger for a page)', async () => {
    await withDaemon(async h => {
      const paths = [...new Set([...Object.keys(MEMBER_DECISIONS), ...SURFACE])]
      for (const p of paths) {
        const decision = SURFACE.includes(p) ? 'allow' : MEMBER_DECISIONS[p]!
        const ok = allowedMethods(p, decision)
        // Sign-in routes run real sign-in code (a logout ends the session under test): only that the gate lets them by is asked, above.
        if (/^\/auth\//.test(p) || SURFACE.includes(p) || p === '/manifest.webmanifest') continue
        // fetch() rewrites a path like `//api/devices` before it is sent: those are covered by the raw-socket test below.
        if (new URL(h.base + p).pathname !== p) continue
        for (const method of METHODS) {
          const res = await http(h.base + p, { method, headers: { cookie: h.cookie, 'content-type': 'application/json' }, ...(method === 'GET' || method === 'HEAD' ? {} : { body: '{}' }) })
          const label = `${method} ${p}`
          const body = await res.text()
          if (/^\/api\/app\/v1(\/|$)/.test(p)) { expect([label, res.status]).toEqual([label, 404]); continue }
          if (ok.includes(method)) expect([label, res.status === 401 || res.status === 403]).toEqual([label, false])
          else { expect([label, res.status]).toEqual([label, 403]); expect(body).not.toMatch(/helperbot|gardenbot|alphabot/) }
        }
        const nav = await http(h.base + p, { headers: { cookie: h.cookie, accept: 'text/html', 'sec-fetch-mode': 'navigate' } })
        if (!ok.includes('GET') && !/^\/api\/app\/v1(\/|$)/.test(p)) expect([p, nav.status, nav.headers.get('location')]).toEqual([p, 302, '/'])
      }
    })
  }, 240_000)

  test('a path fetch() would rewrite is sent as it is, over a raw socket: refused for a member, with no agent names', async () => {
    await withDaemon(async h => {
      const odd = Object.keys(MEMBER_DECISIONS).filter(p => new URL(h.base + p).pathname !== p)
      expect(odd.length).toBeGreaterThan(0)
      for (const p of odd) {
        const res = await rawRequest(h.base, p, { cookie: h.cookie, accept: 'text/html', 'sec-fetch-mode': 'navigate' })
        expect([p, res.status]).toEqual([p, 302])
        expect(res.body).not.toMatch(/helperbot|gardenbot|alphabot/)
      }
    })
  }, 60_000)

  test('the chat socket: her thread opens; another agent\'s and the owner\'s do not', async () => {
    await withDaemon(async h => {
      const mine = await socket(`${h.ws}/ws/chat/helperbot/${h.s.alex.id}`, h.cookie)
      expect(mine.opened).toBe(true)
      mine.close()
      for (const p of [`/ws/chat/gardenbot/${h.s.alex.id}`, '/ws/chat/helperbot/main', `/ws/chat/helperbot/${h.s.blake.id}`]) {
        expect([p, (await socket(`${h.ws}${p}`, h.cookie)).opened]).toEqual([p, false])
      }
      expect((await socket(`${h.ws}/ws/chat/helperbot/${h.s.alex.id}`, '')).opened).toBe(false)
    })
  }, 60_000)

  test('taking helperbot from Alex closes her open socket; so does removing her', async () => {
    await withDaemon(async h => {
      const a = await socket(`${h.ws}/ws/chat/helperbot/${h.s.alex.id}`, h.cookie)
      expect(a.opened).toBe(true)
      const r = await http(`${h.base}/api/people/${h.s.alex.id}`, { method: 'POST', headers: { cookie: h.ownerCookie, 'content-type': 'application/json', host: `127.0.0.1:${new URL(h.base).port}` }, body: JSON.stringify({ agents: ['gardenbot'] }) })
      expect(r.status).toBe(200)
      expect(await Promise.race([a.closed, new Promise(res => setTimeout(() => res('still open'), 8000))])).not.toBe('still open')
      await updatePerson(h.s.dir, h.s.alex.id, { agents: ['helperbot'] }, BOTS, Date.now() + 5000)
      const b = await socket(`${h.ws}/ws/chat/helperbot/${h.s.alex.id}`, h.cookie)
      expect(b.opened).toBe(true)
      await removePerson(h.s.dir, h.s.alex.id)
      expect(await Promise.race([b.closed, new Promise(res => setTimeout(() => res('still open'), 8000))])).not.toBe('still open')
    })
  }, 60_000)

  test('a message sent through the daemon reaches the thread with her id on it', async () => {
    await withDaemon(async h => {
      const r = await http(`${h.base}/api/chat/helperbot/threads/${h.s.alex.id}/send`, { method: 'POST', headers: { cookie: h.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello' }) })
      expect(r.status).toBe(200)
      const line = (await readThread(h.s.home, 'helperbot', h.s.alex.id)).at(-1)!
      expect([line.person_id, line.person, line.role]).toEqual([h.s.alex.id, 'Alex', 'member'])
    })
  }, 60_000)
})
