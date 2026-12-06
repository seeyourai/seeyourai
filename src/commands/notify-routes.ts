// What the Android app listens to for its message notifications (commands/chat-feed.ts):
//
//   GET /api/notify/feed?cursor=<c>&since=<iso>&waitMs=<n>
//       → { cursor, items: [{ seq, bot, botLabel, thread, id, ts, text, attachment? }], gap?, reset? }
//
// A long poll: with nothing new it is held up to waitMs (at most FEED_MAX_WAIT_MS), and answers
// the moment a bot writes. The daemon lifts Bun's idle timeout for this path only (daemon.ts,
// FEED_IDLE_S), or the hold would be cut after 10 seconds.
//
// For a device with full access, like the rest of the dashboard: the app sends its web view's
// session cookie, so it gets in exactly as its page does (and is refused once it is signed out).
// Only this computer's own bots: a bot on another computer is that computer's feed.

import { FEED_MAX_WAIT_MS, type ChatFeed } from './chat-feed.ts'
import { no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export const NOTIFY_FEED_PATH = '/api/notify/feed'
/** The idle timeout the daemon gives a feed request (seconds): the longest hold, and some. */
export const FEED_IDLE_S = Math.ceil(FEED_MAX_WAIT_MS / 1000) + 30

export async function notifyRoutes(req: Request, url: URL, ctx: RouteCtx, o: { feed: ChatFeed }): Promise<Response | null> {
  if (url.pathname !== NOTIFY_FEED_PATH) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (req.method !== 'GET') return no('GET only', 405)
  const p = url.searchParams
  const waitMs = Number(p.get('waitMs')) || 0
  const page = await o.feed.read({ cursor: p.get('cursor'), since: p.get('since'), waitMs, signal: req.signal })
  return Response.json(page, nostore)
}
