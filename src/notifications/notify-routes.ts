// What the Android app listens to for its message notifications (chat/feed.ts):
//
//   GET /api/notify/feed?cursor=<c>&since=<iso>&waitMs=<n>
//       → { cursor, items: [{ seq, bot, botLabel, thread, id, ts, text, attachment?, kind?, pid?, tool?, href? }], gap?, reset? }
//   `kinds=permission` (a signed-in Full or Owner session only, as the answer route needs; never a member) adds notices that an agent asks to use a tool or waits in its terminal.
//
//   `reads=1`: also `reads: [{ bot, thread, id, ts }]`, how far the person of this device has read their chats on ANY device, as
//   it moves: their notifications up to there go. An older app does not ask, and gets what it always got.
//
//   POST /api/notify/read { marks: [{ bot, thread, id }] } → { marks: [{ bot, thread, id, ts }] }
//       The person has read each thread up to that message. Its time is looked up in the thread; a message that is not there is
//       left out, and a mark never moves back. A member marks their own threads for themselves only, and nobody is told of
//       another person's marks (notifications/read-marks.ts).
//
// A long poll: with nothing new it is held up to waitMs (at most FEED_MAX_WAIT_MS), and answers
// the moment a bot writes. The daemon lifts Bun's idle timeout for this path only (daemon.ts,
// FEED_IDLE_S), or the hold would be cut after 10 seconds.
//
// For a device with full access, like the rest of the dashboard: the app sends its web view's
// session cookie, so it gets in exactly as its page does (and is refused once it is signed out).
// Only this computer's own bots: a bot on another computer is that computer's feed.

import { fullSessionRefusal, memberDeniedResponse, requireFull, requireSignedInSession, type RouteCtx, threadOk } from '../access/index.ts'
import { type ChatFeed, chatOf, type FeedPage, sanitizeId } from '../chat/index.ts'
import { FEED_MAX_WAIT_MS } from '../chat/app.ts'
import { rosterFor } from '../host/index.ts'
import { isNotifyMode, NOTIFY_MODES, readNotifyModes, writeNotifyMode } from './settings.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { MARKS_KEPT, OWNER_READER, type ReadMark, readMarksOf } from './read-marks.ts'

//   GET  /api/notify/settings          → { bots: [{ bot, mode }], modes }   (any device with full access)
//   POST /api/notify/settings {bot, mode}  → the same                     (the owner's own signed-in session)
// `mode` is on | urgent | off (notifications/settings.ts); the feed applies it for every device.

export const NOTIFY_FEED_PATH = '/api/notify/feed'
export const NOTIFY_SETTINGS_PATH = '/api/notify/settings'
export const NOTIFY_READ_PATH = '/api/notify/read'
/** The idle timeout the daemon gives a feed request (seconds): the longest hold, and some. */
export const FEED_IDLE_S = Math.ceil(FEED_MAX_WAIT_MS / 1000) + 30

export interface NotifySettingsOpts {
  /** This computer's home (where notify-settings.json is kept). */
  home: string
  /** This computer's bots. */
  bots: () => Promise<string[]>
}

async function settingsRoute(req: Request, ctx: RouteCtx, o: NotifySettingsOpts): Promise<Response> {
  if (ctx.scope === 'member') return memberDeniedResponse() // not on a member's list; refused here too
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const answer = async () => {
    const modes = readNotifyModes(o.home)
    const { leaveOut } = rosterFor(ctx, o.home)
    return Response.json({ bots: (await o.bots()).filter(b => b !== leaveOut).map(bot => ({ bot, mode: modes[bot] ?? 'on' })), modes: NOTIFY_MODES }, nostore)
  }
  if (req.method === 'GET') return answer()
  if (req.method !== 'POST') return no('GET or POST only', 405)
  // Who is told about and who is not is the owner's own call: a signed-in browser, not the network alone.
  const notOwner = requireSignedInSession(ctx, true)
  if (notOwner) return notOwner
  let body: { bot?: unknown; mode?: unknown }
  try { body = (await req.json()) as typeof body } catch { return no('send {bot, mode} as JSON', 400) }
  if (typeof body?.bot !== 'string' || !(await o.bots()).includes(body.bot)) return no('no such agent on this computer', 404)
  if (!isNotifyMode(body.mode)) return no(`mode must be one of ${NOTIFY_MODES.join(', ')}`, 400)
  writeNotifyMode(o.home, body.bot, body.mode)
  return answer()
}

/** Whose reading this device's is: the owner's, or its person's. Null: a member the gate named no person for. */
export const readerOf = (ctx: RouteCtx): string | null => (ctx.scope === 'member' || ctx.person ? ctx.person?.id ?? null : OWNER_READER)

async function readRoute(req: Request, ctx: RouteCtx, o: NotifySettingsOpts): Promise<Response> {
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (req.method !== 'POST') return no('POST only', 405)
  const reader = readerOf(ctx)
  if (!reader) return memberDeniedResponse()
  // Where sign-in is required, a person's own device: a program on this computer (an agent) must not hide a message from its owner.
  const unsigned = ctx.signIn === true ? requireSignedInSession(ctx) : null
  if (unsigned) return unsigned
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return no('expected application/json', 415)
  const body = (await req.json().catch(() => null)) as { marks?: unknown } | null
  if (!Array.isArray(body?.marks) || body.marks.length > MARKS_KEPT) return no(`send {marks: [{bot, thread, id}]}, at most ${MARKS_KEPT}`, 400)
  const me = ctx.person ? { personId: ctx.person.id, agents: ctx.person.agents } : null
  const { leaveOut } = rosterFor(ctx, o.home)
  const bots = await o.bots()
  const store = readMarksOf(o.home)
  const found: (ReadMark & { after?: string })[] = []
  for (const m of body.marks as ({ bot?: unknown; thread?: unknown; id?: unknown } | null)[]) {
    if (typeof m?.bot !== 'string' || typeof m.thread !== 'string' || typeof m.id !== 'string' || !m.id || m.id.length > 200) continue
    if (!bots.includes(m.bot) || m.bot === leaveOut || !m.thread || sanitizeId(m.thread) !== m.thread) continue
    if (me && !(me.agents.includes(m.bot) && threadOk(me, encodeURIComponent(m.thread)))) continue
    const { bot, thread, id } = m as ReadMark
    const chat = chatOf(o.home, bot)
    const msg = await chat.find(thread, id).catch(() => null)
    if (!msg || !Number.isFinite(Date.parse(msg.ts))) continue
    // Dated before the mark that is there, and yet after it in the thread: this computer's clock was set back.
    const was = store.of(reader, bot, thread)
    const later = !!was && was.id !== id && Date.parse(msg.ts) <= Date.parse(was.ts) && ((await chat.since(thread, was.id).catch(() => null))?.some(x => x.id === id) ?? false)
    found.push({ bot, thread, id, ts: msg.ts, ...(later ? { after: was!.id } : {}) })
  }
  store.move(reader, found, ctx.sessionKey)
  return Response.json({ marks: found.flatMap(m => store.of(reader, m.bot, m.thread) ?? []) }, nostore)
}

/**
 * A page of the feed, for one person: only the messages of the agents they may reach, in their own threads. Notices
 * (an agent asks for a tool, waits in its terminal) are never theirs. Hidden items still moved the cursor, as for anyone;
 * this only drops what the page lists. The one allowed route whose answer is filtered by route code rather than by the
 * gate, so it is a named function with its own test (tests/member-access.test.ts).
 */
export function feedForPerson(page: FeedPage, person: { id: string; agents: readonly string[] }): FeedPage {
  const me = { personId: person.id, agents: person.agents }
  return { ...page, items: page.items.filter(i => i.kind === undefined && person.agents.includes(i.bot) && threadOk(me, encodeURIComponent(i.thread))), ...(page.reads ? { reads: page.reads.filter(m => person.agents.includes(m.bot)) } : {}) }
}

export async function notifyRoutes(req: Request, url: URL, ctx: RouteCtx, o: { feed: ChatFeed; settings?: NotifySettingsOpts }): Promise<Response | null> {
  if (url.pathname === NOTIFY_SETTINGS_PATH && o.settings) return settingsRoute(req, ctx, o.settings)
  if (url.pathname === NOTIFY_READ_PATH && o.settings) return readRoute(req, ctx, o.settings)
  if (url.pathname !== NOTIFY_FEED_PATH) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (req.method !== 'GET') return no('GET only', 405)
  const p = url.searchParams
  const waitMs = Number(p.get('waitMs')) || 0
  // `kinds=permission`: also the notices that an agent asks for something. They carry what a command would run,
  // so they go only to a reader the answer route would let in: a signed-in Full or Owner session.
  // A member never reads them (the person check below also drops any that were read).
  const member = ctx.scope === 'member'
  if (member && !ctx.person) return memberDeniedResponse()
  const kinds = !member && p.get('kinds') === 'permission' && fullSessionRefusal(ctx) === null
  const reader = p.get('reads') === '1' ? readerOf(ctx) : null
  const page = await o.feed.read({ cursor: p.get('cursor'), since: p.get('since'), waitMs, signal: req.signal, kinds, ...(reader ? { reader } : {}) })
  if (member) return Response.json(feedForPerson(page, ctx.person!), nostore)
  // The Steward's messages are its owner's: dropped for another computer, as a person's hidden ones are.
  const { leaveOut } = o.settings ? rosterFor(ctx, o.settings.home) : {}
  return Response.json(leaveOut ? { ...page, items: page.items.filter(i => i.bot !== leaveOut), ...(page.reads ? { reads: page.reads.filter(m => m.bot !== leaveOut) } : {}) } : page, nostore)
}
