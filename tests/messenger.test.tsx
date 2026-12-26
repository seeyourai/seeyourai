// The member's messenger (src/ui/messenger.ts, views/MessengerView.tsx): what it routes, what it draws, and every
// address it asks the server for. Invented data only: the person Alex, the agents helperbot and gardenbot.
//
// The NETWORK AUDIT is the access-control check of the UI half: a member's session is refused every route not on the
// member allowlist (src/access/member-policy.ts), so a reused component that quietly calls an
// admin route would show up as a broken page. The allowlist below is written out from that table (member-policy.ts is
// the server's copy of it) and every request the messenger makes must pass it.
//
// There is no DOM here, so effects do not run: the audit (1) renders the screens with a recording fetch and WebSocket,
// which catches anything asked for while drawing, and (2) drives every api.ts call the messenger's own files make,
// a list the test itself keeps honest by reading those files.

import { afterEach, describe, expect, test } from 'bun:test'
import { memberAllows } from '../src/access/member-policy.ts'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { accessFrom, isMember, showUnlock } from '../src/ui/access-state.ts'
import { canSeeNavItem } from '../src/ui/access-banner.ts'
import { api, chatSocketUrl, type MeInfo } from '../src/ui/api.ts'
import { FULL_CAPS, MEMBER_CAPS, withCaps } from '../src/ui/chat-caps.ts'
import { chatHref, hasList, homeHref, isMessengerShell, isUnread, markSeenAt, messengerRoute, previewLine, readSeenAt } from '../src/ui/messenger.ts'
import { MessengerScreen } from '../src/ui/views/MessengerView.tsx'
import { MessengerList } from '../src/ui/components/MessengerList.tsx'
import { pictureImageUrl } from '../src/ui/picture-image.ts'

const PERSON = 'per_a2b3c4d5e6f7g2h3i4j5k6l7m2'
const OTHER_PERSON = 'per_z2y3x4w5v6u7t2s3r4q5p6o7n2'
const agent = (name: string, displayName: string, over: Partial<MeInfo['agents'][number]> = {}): MeInfo['agents'][number] => ({ name, displayName, picture: false, running: true, thread: PERSON, ...over })
const helper = agent('helperbot', 'Helper')
const garden = agent('gardenbot', 'Garden')
const meOf = (...agents: MeInfo['agents']): MeInfo => ({ person: { id: PERSON, name: 'Alex', role: 'member' }, agents, voice: { transcribe: true, speak: true }, push: { publicKey: 'demo-key' } })

describe('the id shape the allowlist below relies on', () => {
  test('a person id is per_ and 26 base32 characters', () => {
    for (const id of [PERSON, OTHER_PERSON]) expect(id).toMatch(/^per_[a-z2-7]{26}$/)
  })
})

describe('messengerRoute', () => {
  test('/ with one agent is straight into its chat; with several it is the list; with none it says so', () => {
    expect(messengerRoute('/', [helper])).toEqual({ kind: 'chat', agent: helper })
    expect(messengerRoute('/', [helper, garden])).toEqual({ kind: 'list' })
    expect(messengerRoute('/', [])).toEqual({ kind: 'none' })
  })
  test('/m/<agent> is that agent\'s chat, with a query or a trailing slash', () => {
    expect(messengerRoute('/m/gardenbot', [helper, garden])).toEqual({ kind: 'chat', agent: garden })
    expect(messengerRoute('/m/gardenbot/?x=1#top', [helper, garden])).toEqual({ kind: 'chat', agent: garden })
  })
  test('every other address is replaced: with the list, or with the only chat', () => {
    for (const p of ['/access', '/bot/helperbot/settings', '/terminal', '/m', '/m/', '/m/helperbot/extra', '/m/nosuchbot', '/m/%67ardenbotx', '/m/%E0%A4%A', '/approve?id=x']) {
      expect(messengerRoute(p, [helper, garden])).toEqual({ kind: 'redirect', to: '/' })
      expect(messengerRoute(p, [helper])).toEqual({ kind: 'redirect', to: '/m/helperbot' })
    }
  })
  test('an agent that is not the person\'s is never drawn, even by an encoded name', () => {
    expect(messengerRoute('/m/gardenbot', [helper])).toEqual({ kind: 'redirect', to: '/m/helperbot' })
    expect(messengerRoute('/m/helperbot@demo-host', [helper])).toEqual({ kind: 'redirect', to: '/m/helperbot' })
  })
  test('addresses and the back arrow', () => {
    expect(chatHref('helperbot')).toBe('/m/helperbot')
    expect(homeHref([helper])).toBe('/m/helperbot')
    expect(homeHref([helper, garden])).toBe('/')
    expect(hasList([helper])).toBe(false)
    expect(hasList([helper, garden])).toBe(true)
  })
  test('the shell marker', () => {
    expect(isMessengerShell('messenger')).toBe(true)
    expect(isMessengerShell(null)).toBe(false)
    expect(isMessengerShell('dashboard')).toBe(false)
  })
})

describe('the list\'s words and unread dot', () => {
  test('preview', () => {
    expect(previewLine(undefined, undefined)).toBe('No messages yet')
    expect(previewLine('hi\n\nthere', 'out')).toBe('hi there')
    expect(previewLine('hello', 'in')).toBe('You: hello')
    expect(previewLine('x'.repeat(200), 'out', 10)).toBe(`${'x'.repeat(9)}…`)
  })
  test('unread: the agent spoke last, after what this device saw', () => {
    expect(isUnread({ direction: 'out', ts: '2026-12-13T10:00:00Z' }, undefined)).toBe(true)
    expect(isUnread({ direction: 'out', ts: '2026-12-13T10:00:00Z' }, '2026-12-13T10:00:00Z')).toBe(false)
    expect(isUnread({ direction: 'in', ts: '2026-12-13T10:00:00Z' }, undefined)).toBe(false)
    expect(isUnread(undefined, undefined)).toBe(false)
  })
  test('seen is kept per agent on this device and never moves back', () => {
    const kv = new Map<string, string>()
    const store = { get: (k: string) => kv.get(k) ?? null, set: (k: string, v: string) => void kv.set(k, v) }
    markSeenAt(store, 'helperbot', '2026-12-13T10:00:00Z')
    markSeenAt(store, 'helperbot', '2026-12-13T09:00:00Z')
    markSeenAt(store, 'gardenbot', '2026-12-13T08:00:00Z')
    expect(readSeenAt(store)).toEqual({ helperbot: '2026-12-13T10:00:00Z', gardenbot: '2026-12-13T08:00:00Z' })
  })
})

describe('access-state knows the member level', () => {
  test('GET /api/access for a member: scope member, no unlock, no admin pages', () => {
    const a = accessFrom({ scope: 'member', session: true, owner: false, person: { id: PERSON, name: 'Alex' } })
    expect(a.scope).toBe('member')
    expect(a.person).toEqual({ id: PERSON, name: 'Alex' })
    expect(isMember(a)).toBe(true)
    expect(showUnlock(a)).toBe(false)
    for (const id of ['home', 'access', 'terminal', 'machines', 'boards', 'activity', 'usage']) expect(canSeeNavItem(id, 'member')).toBe(false)
  })
  test('an owner or an unknown answer is not a member', () => {
    expect(isMember(accessFrom({ scope: 'owner', owner: true }))).toBe(false)
    expect(isMember(accessFrom(null))).toBe(false)
    expect(accessFrom({ scope: 'nonsense' }).scope).toBe('full')
  })
})

describe('chat capabilities', () => {
  test('the dashboard has all of them; the member\'s chat only shows its own agent\'s pictures and files', () => {
    expect(Object.values(FULL_CAPS).every(v => v)).toBe(true)
    expect(Object.entries(MEMBER_CAPS).filter(([, on]) => on).map(([k]) => k)).toEqual(['media'])
    expect(withCaps()).toEqual(FULL_CAPS)
    expect(withCaps({ schedules: false }).schedules).toBe(false)
    expect(withCaps({ schedules: false }).botStatus).toBe(true)
  })
})

// ---- the network audit --------------------------------------------------------------------------------------------

type Req = { method: string; url: URL }

/** The member allowlist of section 4.2, from the table: is this request one a member session may make? */
function memberAllowed(personId: string, agents: readonly string[], method: string, url: URL): boolean {
  const m = method.toUpperCase()
  const path = url.pathname
  const decode = (s: string): string | null => { try { return decodeURIComponent(s) } catch { return null } }
  const A = (s: string | undefined) => { const d = s === undefined ? null : decode(s); return d !== null && agents.includes(d) }
  const T = (s: string | undefined) => { const d = s === undefined ? null : decode(s); return d !== null && /^[A-Za-z0-9_-]{1,64}$/.test(d) && (d === personId || d.startsWith(`${personId}-`)) }
  const F = (s: string | undefined) => { const d = s === undefined ? null : decode(s); return d !== null && /^[A-Za-z0-9_.-]+$/.test(d) && !d.includes('..') && d.startsWith(`${personId}-`) }
  // The sign-in surface (as today) and the pages.
  if (['/login', '/auth/state', '/auth/logout', '/auth/pin', '/auth/password', '/api/devices/request', '/api/devices/status', '/manifest.webmanifest'].includes(path) || path.startsWith('/auth/login/')) return true
  if ((m === 'GET' || m === 'HEAD') && !/^\/(api|ws|auth|mcp)(\/|$)/.test(path)) return true
  if (m === 'POST' && (path === '/api/devices/app-version' || path === '/api/applog')) return true
  if (m === 'GET' && (path === '/api/me' || path === '/api/notify/feed' || path === '/api/access' || path === '/api/voice' || path === '/api/speech' || path === '/api/push/key')) return true
  if (m === 'POST' && (path === '/api/voice/speak' || path === '/api/push/subscribe' || path === '/api/push/unsubscribe')) return true
  if (m === 'POST' && path === '/api/voice/transcribe') return A(url.searchParams.get('bot') ?? undefined)
  let r = /^\/api\/chat\/([^/]+)\/threads$/.exec(path)
  if (r) return (m === 'GET' || m === 'POST') && A(r[1])
  r = /^\/api\/chat\/([^/]+)\/threads\/([^/]+)$/.exec(path)
  if (r) return m === 'GET' && A(r[1]) && T(r[2])
  r = /^\/api\/chat\/([^/]+)\/threads\/([^/]+)\/search$/.exec(path)
  if (r) return m === 'GET' && A(r[1]) && T(r[2])
  r = /^\/api\/chat\/([^/]+)\/threads\/([^/]+)\/(send|attach|react|edit|delete|answer)$/.exec(path)
  if (r) return m === 'POST' && A(r[1]) && T(r[2])
  r = /^\/api\/chat\/([^/]+)\/attachments\/([^/]+)$/.exec(path)
  if (r) return m === 'GET' && A(r[1]) && F(r[2])
  r = /^\/ws\/chat\/([^/]+)\/([^/]+)$/.exec(path)
  if (r) return m === 'GET' && A(r[1]) && T(r[2])
  r = /^\/api\/bot\/([^/]+)\/picture-image$/.exec(path)
  if (r) return (m === 'GET' || m === 'HEAD') && A(r[1])
  return false
}
// Both the table copy and the real gate policy (access/member-policy.ts) must allow it.
const allowed = (r: Req) => memberAllowed(PERSON, ['helperbot'], r.method, r.url) && memberAllows({ personId: PERSON, agents: ['helperbot'] }, r.method, r.url)

describe('the allowlist written from the table (checks the checker)', () => {
  const at = (method: string, p: string) => memberAllowed(PERSON, ['helperbot'], method, new URL(p, 'https://demo-host'))
  test('allows the person\'s own agent and thread', () => {
    expect(at('GET', `/api/chat/helperbot/threads/${PERSON}`)).toBe(true)
    expect(at('POST', `/api/chat/helperbot/threads/${PERSON}-a1b2c3d4/send`)).toBe(true)
    expect(at('GET', `/ws/chat/helperbot/${PERSON}`)).toBe(true)
    expect(at('GET', `/api/chat/helperbot/attachments/${PERSON}-0a1b2c.png`)).toBe(true)
    expect(at('POST', '/api/voice/transcribe?bot=helperbot')).toBe(true)
  })
  test('refuses everything an admin page asks for', () => {
    for (const [m, p] of [
      ['GET', '/api/bots'], ['GET', '/api/fleet'], ['GET', '/api/bot-states'], ['GET', '/api/activity'], ['GET', '/api/devices/names'], ['GET', '/api/devices'],
      ['GET', '/api/bot/helperbot/permissions'], ['GET', '/api/schedules/runs'], ['GET', '/api/bot/helperbot/state'], ['GET', '/api/peers'],
      ['GET', `/api/chat/gardenbot/threads/${PERSON}`], ['GET', '/api/chat/helperbot/threads/main'], ['GET', '/api/chat/helperbot/threads/voice'],
      ['GET', `/api/chat/helperbot/threads/${OTHER_PERSON}`], ['GET', '/api/chat/helperbot/attachments/other-0a.png'], ['POST', '/api/voice/transcribe'],
      ['POST', '/api/voice/transcribe?bot=gardenbot'], ['GET', '/ws/terminal/helperbot'], ['GET', '/api/voice/speed?bot=helperbot'], ['DELETE', `/api/chat/helperbot/threads/${PERSON}`],
      ['GET', '/api/chat/helperbot'], ['GET', '/api/notify/settings'], ['GET', '/api/bot/helperbot/avatar-still'], ['POST', '/api/people'], ['GET', '/mcp'],
    ] as const) expect([m, p, at(m, p)]).toEqual([m, p, false])
  })
})

/** Records every fetch and WebSocket the page makes; answers every fetch with an empty, successful JSON body. */
function recording() {
  const seen: Req[] = []
  const g = globalThis as unknown as Record<string, unknown>
  const was = { fetch: g.fetch, WebSocket: g.WebSocket, location: g.location }
  g.location = { protocol: 'https:', host: 'demo-host', pathname: '/', search: '', assign: () => {} }
  g.fetch = (async (input: unknown, init?: RequestInit) => {
    seen.push({ method: (init?.method ?? 'GET').toUpperCase(), url: new URL(String(input), 'https://demo-host') })
    return Response.json({ messages: [], threads: [], items: [], cursor: '', text: 'hello', empty: false, id: 'x', thread: PERSON, ok: true, person: null, agents: [], voice: {}, push: {}, reactions: [], on: true })
  }) as unknown as typeof fetch
  class FakeSocket { readyState = 0; constructor(url: string) { seen.push({ method: 'GET', url: new URL(url.replace(/^ws/, 'http')) }) } close() {} addEventListener() {} send() {} }
  g.WebSocket = FakeSocket
  return { seen, restore: () => { g.fetch = was.fetch; g.WebSocket = was.WebSocket; g.location = was.location } }
}
let undo: (() => void) | null = null
afterEach(() => { undo?.(); undo = null })

const route = (path: string, me: MeInfo) => messengerRoute(path, me.agents)
const draw = (path: string, me: MeInfo) => renderToStaticMarkup(createElement(MessengerScreen, { me, route: route(path, me), tails: {}, seen: {} }))

describe('MessengerView, drawn', () => {
  const FORBIDDEN = [/sidebar/i, />Home</, /Boards?\b/, /Jobs?\b/, /Computers?\b/, /Terminal/i, /unlock/i, /Settings/i, /Access/, /Activity/, /Schedules/, /Usage/, /href="\/(access|terminal|machines|boards|activity|setup|new|bot\/)/]

  test('one agent: the chat is drawn full height, with its composer, and none of the dashboard', () => {
    const h = draw('/', meOf(helper))
    expect(h).toContain('data-testid="messenger"')
    expect(h).toContain('Helper')
    expect(h).toContain('<textarea')
    expect(h).toContain('aria-label="Menu"')
    expect(h).not.toContain('Back to your chats')
    for (const f of FORBIDDEN) expect(h).not.toMatch(f)
    expect(h).not.toContain('messenger-list')
  })

  test('two agents: the list is drawn, then a chat with a back arrow', () => {
    const me = meOf(helper, garden)
    const list = draw('/', me)
    expect(list).toContain('data-testid="messenger-list"')
    expect(list).toContain('href="/m/helperbot"')
    expect(list).toContain('href="/m/gardenbot"')
    expect(list).not.toContain('<textarea')
    for (const f of FORBIDDEN) expect(list).not.toMatch(f)
    const chat = draw('/m/gardenbot', me)
    expect(chat).toContain('Back to your chats')
    expect(chat).toContain('<textarea')
    for (const f of FORBIDDEN) expect(chat).not.toMatch(f)
  })

  test('the list shows the last message and an unread dot from the person\'s own thread', () => {
    const h = renderToStaticMarkup(createElement(MessengerList, {
      agents: [helper, garden],
      tails: { helperbot: { text: 'Watered the ferns', direction: 'out', ts: '2026-12-13T10:00:00Z' }, gardenbot: { text: 'ok', direction: 'in', ts: '2026-12-13T09:00:00Z' } },
      seen: {},
    }))
    expect(h).toContain('Watered the ferns')
    expect(h).toContain('You: ok')
    expect(h.match(/data-testid="messenger-unread"/g)?.length).toBe(1)
  })

  test('no agents, loading and failing say so in plain words', () => {
    expect(renderToStaticMarkup(createElement(MessengerScreen, { me: meOf(), route: { kind: 'none' }, tails: {}, seen: {} }))).toContain('No one to talk with yet')
    expect(renderToStaticMarkup(createElement(MessengerScreen, { me: null, route: null, tails: {}, seen: {} }))).toContain('Loading')
    expect(renderToStaticMarkup(createElement(MessengerScreen, { me: null, failed: true, route: null, tails: {}, seen: {} }))).toContain('Could not load')
  })

  test('the menu holds Notifications and Sign out only', () => {
    // The menu panel is drawn when opened (not in a static render): read what it can say from its source.
    const src = readFileSync(new URL('../src/ui/views/MessengerView.tsx', import.meta.url), 'utf8')
    const panel = src.slice(src.indexOf('function MessengerMenuPanel'), src.indexOf('/** A voice note'))
    expect(panel.match(/role="menuitem"/g)?.length).toBe(1)
    expect(panel).toContain('MESSENGER_WORDS.notifications')
    expect(panel).toContain('MESSENGER_WORDS.signOut')
  })
})

describe('network audit: every address the messenger uses passes the member allowlist', () => {
  test('drawing the screens asks for nothing outside it', () => {
    const rec = recording()
    undo = rec.restore
    const me = meOf(helper)
    draw('/', me)
    draw('/m/helperbot', me)
    draw('/', meOf(helper, garden))
    for (const r of rec.seen) expect([r.method, r.url.href, allowed(r)]).toEqual([r.method, r.url.href, true])
  })

  test('every api.ts call the messenger\'s own files make, with the person\'s own agent and thread', async () => {
    const rec = recording()
    undo = rec.restore
    await api.me()
    await api.access()
    await api.meFeed('c1')
    await api.chatEnsureThread('helperbot', PERSON)
    await api.chatThread('helperbot', PERSON, { limit: 1 })
    await api.chatThread('helperbot', PERSON, { limit: 40, before: 'm1' })
    await api.chatSearch('helperbot', PERSON, 'ferns')
    await api.chatSend('helperbot', PERSON, 'hello')
    await api.chatAttach('helperbot', PERSON, [new File(['x'], 'fern.png', { type: 'image/png' })], 'a picture')
    await api.chatReact('helperbot', PERSON, 'm1', '👍')
    await api.chatEdit('helperbot', PERSON, 'm1', 'edited')
    await api.chatDelete('helperbot', PERSON, 'm1')
    await api.chatAnswer('helperbot', PERSON, 'm2', 0)
    await api.transcribe(new Blob(['audio'], { type: 'audio/webm' }), 'helperbot')
    await api.logout()
    await api.voice()
    await api.speak('hello')
    await fetch('/api/push/key'); await fetch('/api/push/subscribe', { method: 'POST' }); await fetch('/api/push/unsubscribe', { method: 'POST' })
    await fetch(pictureImageUrl('helperbot'), { method: 'HEAD' })
    await fetch(`/api/chat/helperbot/attachments/${PERSON}-0a1b2c.png`)
    new WebSocket(chatSocketUrl('helperbot', PERSON, 'm1'))
    const bad = rec.seen.filter(r => !allowed(r)).map(r => `${r.method} ${r.url.pathname}${r.url.search}`)
    expect(bad).toEqual([])
    expect(rec.seen.length).toBeGreaterThan(20)
    // The audit sees a wrong address: the same calls for another agent are refused.
    const other = [`/api/chat/gardenbot/threads/${PERSON}`, `/api/chat/helperbot/threads/main`].map(p => ({ method: 'GET', url: new URL(p, 'https://demo-host') }))
    expect(other.every(r => !allowed(r))).toBe(true)
  })

  test('the messenger\'s own files use only api calls the audit above runs', () => {
    const audited = new Set(['me', 'access', 'meFeed', 'chatEnsureThread', 'chatThread', 'chatSearch', 'chatSend', 'chatAttach', 'chatReact', 'chatEdit', 'chatDelete', 'chatAnswer', 'transcribe', 'logout', 'voice', 'speak'])
    for (const f of ['views/MessengerView.tsx', 'components/MessengerList.tsx', 'messenger.ts', 'chat-caps.ts']) {
      const src = readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
      for (const m of src.matchAll(/\bapi\.(\w+)\(/g)) expect([f, m[1], audited.has(m[1]!)]).toEqual([f, m[1], true])
      expect(src).not.toMatch(/\bfetch\(|new WebSocket\(|readOnce\(/)
    }
  })
})

describe('the list\'s line is plain words', () => {
  test("an agent's Markdown is taken off; what the person typed stays", () => {
    expect(previewLine('**Done.** See [notes](https://example.com)', 'out')).toBe('Done. See notes')
    expect(previewLine('**me**', 'in')).toBe('You: **me**')
  })
})
