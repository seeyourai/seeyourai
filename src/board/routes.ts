// A bot's board (board/store.ts): GET /api/bot/<name>/board reads the bot's backlog/ folder (with an
// ETag: a 304 while nothing in it changed),
// POST changes it (add, edit, move, done, note, check, idea, accept, sendback, link) and mails the bot one short line about the
// change, from the dashboard, so it notices. GET /api/board/waiting is the tasks assigned to
// the person, across this computer's bots, for Home, in the order to do them (priority, then
// what they unblock, then age). GET /api/board/work is each bot's Now (In Progress) and numbered
// Queue (To Do): this computer's bots and, unless ?local=1, the other computers' too.
// GET /api/bot/<name>/board/feed and GET /api/board/feed (every bot on this computer, merged) are the
// log of card changes, newest first (board/feed.ts); `limit` and `before` (an event's ts) page back through it, and `id` keeps one card's lines.
//
// Task text is the bot's and the person's own words: full access only, like the activity route,
// except that another computer listed here with `--chat` may GET one bot's board and its feed
// (access/host-credential.ts), for its own dashboard's read-only Board tab. That computer
// reads them for a bot here as GET /api/bot/<bot>@<host>/board and …/board/feed, which this
// route forwards (computers/chat-proxy.ts); nothing is ever written to another computer's board.
// Only the bot's own folder is read, from its declared BOT_DIR, and only backlog/.

import { botRefs, resolveBotRef, type RosterOpts } from '../agents/index.ts'
import { BoardError, boardStamp, changeBoard, loadBoard, loadFeed, priorityOf, waitingOnHuman, type BoardAction } from './store.ts'
import { HUMAN } from '../lib/core/board-model.ts'
import { mergeFeeds, type FeedEvent } from './feed.ts'
import { loadSpaces, workByBot } from './all.ts'
import { sharedScanCache } from './usage-turns.ts'
import { isMaintainerBot, rosterFor } from '../host/index.ts'
import { learningFeed } from '../brain-care/index.ts'
import { runUsage } from './usage-run.ts'
import { mailAt } from '../mail/index.ts'
import type { RemoteServices } from '../computers/index.ts'
import { errorText, homeOf, knownBots, remoteBotIn } from '../commands/route-kit.ts'
import { isOwnerSession, requireFull, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { etagMatches } from '../lib/core/etag.ts'
import { localHost } from '../plan/cost.ts'

export interface BoardOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
  /** The other computers (their work queues, and their bots' boards read through `proxy`); absent = this computer only. */
  remote?: Pick<RemoteServices, 'work'> & Partial<Pick<RemoteServices, 'proxy'>>
  /** The clock; a test passes its own. */
  now?: () => Date
  /** Tell the bot. Default: mail from the dashboard. A test passes its own. */
  tell?: (bot: string, text: string) => Promise<void>
}

const BOARD_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/board$/
const FEED_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/board\/feed$/
/** The same two for a bot on another computer: `<bot>@<host>` (the `@` arrives as %40). Read-only. */
const REMOTE_BOARD_RE = /^\/api\/bot\/([^/]+)\/board$/
const REMOTE_FEED_RE = /^\/api\/bot\/([^/]+)\/board\/feed$/
/** In every board ETag, so a restart (an update may change the answer's shape) reads each board anew. */
const STARTED = crypto.randomUUID()

/** The ETag of one viewer's read of one board: who is asking, and what is on disk (boardStamp). */
function boardTag(ctx: RouteCtx, bot: string, dir: string): string {
  const viewer = [ctx.access, ctx.via, ctx.scope, ctx.person?.id, ctx.person?.agents, ctx.host?.name, ctx.host?.chat]
  return `W/"${Bun.hash(JSON.stringify([STARTED, bot, localHost(), viewer, boardStamp(dir)])).toString(36)}"`
}

const ACTIONS = new Set(['add', 'edit', 'move', 'done', 'note', 'idea', 'accept', 'sendback', 'check', 'link'])

/** Who a board change through the dashboard API is credited to. */
export interface BoardAuthor {
  /** The author a note carries on the card. */
  who: string
  /** The feed's 'person' means the owner and 'bot' the agent, so anyone else is 'unknown' (shown with no label). */
  by: 'person' | 'unknown'
  /** How the change is named in the mail to the agent. */
  label: string
  owner: boolean
}

export const PROGRAM_AUTHOR = 'a program on this computer (not the owner)'
const OTHER_AUTHOR = 'another computer (not the owner)'

/**
 * The owner only when it is provably the owner: a signed-in session that is not a member's (a browser or a
 * device the owner signed in or approved: this labels a change, it grants nothing, so a localhost session past
 * its fresh-proof window is still the owner's); this computer itself where that is the owner (Home profile, or
 * sign-in off); or a request no gate looked at. A program on this computer in the Locked profile, another
 * computer and a member are kept, and credited as themselves, never as the owner.
 */
export function boardAuthor(ctx: Pick<RouteCtx, 'via' | 'profile' | 'signIn' | 'person' | 'scope'>): BoardAuthor {
  const owner: BoardAuthor = { who: HUMAN, by: 'person', label: 'the human', owner: true }
  const other = (who: string): BoardAuthor => ({ who, by: 'unknown', label: who, owner: false })
  if (ctx.person || ctx.scope === 'member') return other(`${(ctx.person?.name ?? 'a member').replace(/\s+/g, ' ').trim().slice(0, 60) || 'a member'} (member, not the owner)`)
  if (ctx.via === 'session' || ctx.via === undefined || ctx.via === 'perimeter') return owner
  if (ctx.via === 'loopback') return ctx.profile === 'locked' && ctx.signIn !== false ? other(PROGRAM_AUTHOR) : owner
  return other(OTHER_AUTHOR)
}

export async function boardRoutes(req: Request, url: URL, ctx: RouteCtx, o: BoardOpts): Promise<Response | null> {
  // Lists of every agent leave the Steward out for a caller it never answers.
  const bots = { ...knownBots(o), ...rosterFor(ctx, homeOf(o)) }
  if (url.pathname === '/api/board/waiting') {
    const denied = requireFull(ctx.access)
    if (denied) return denied
    if (req.method !== 'GET') return no('GET only', 405)
    try {
      const boards = (await loadSpaces(await botRefs(bots))).map(s => ({ bot: s.label, board: s.board }))
      const waiting = waitingOnHuman(boards).map(({ bot, task, blocks }) => ({ bot, id: task.id, title: task.title, status: task.status, priority: priorityOf(task.priority), blocks, updated: task.updated || task.created }))
      return Response.json({ waiting }, nostore)
    } catch (err) {
      return no(errorText(err), 500)
    }
  }
  if (url.pathname === '/api/board/usage') {
    // What cards cost in LLM use (board/usage-report.ts): `by`, `since`, `outliers`, one card's with `id`, one bot's with `bot`.
    const denied = requireFull(ctx.access)
    if (denied) return denied
    if (req.method !== 'GET') return no('GET only', 405)
    const q = url.searchParams
    try {
      const r = await runUsage({ home: homeOf(o), now: (o.now ?? (() => new Date()))(), id: q.get('id') || undefined, by: q.get('by') || undefined, since: q.get('since') || undefined, bot: q.get('bot') || undefined, ...rosterFor(ctx, homeOf(o)), turns: { cache: sharedScanCache() } })
      const outliers = q.get('outliers')
      const only = outliers === '1' || outliers === 'true'
      return Response.json(only && r && typeof r === 'object' && 'outliers' in r ? { ...r, groups: [] } : r, nostore)
    } catch (err) {
      return no(errorText(err), err instanceof Error && /^(by|--since)/.test(err.message) ? 400 : 500)
    }
  }
  if (url.pathname === '/api/board/work') {
    // Another computer may ask for this computer's own bots (`local=1`, access 'host'); a person needs full access.
    const peerAsking = ctx.access === 'host' && url.searchParams.get('local') === '1'
    const denied = peerAsking ? null : requireFull(ctx.access)
    if (denied) return denied
    if (req.method !== 'GET') return no('GET only', 405)
    try {
      const hostAsking = ctx.access === 'host' || ctx.via === 'host'
      const mine = (await workByBot(await botRefs(bots))).filter(w => !(hostAsking && isMaintainerBot(homeOf(o), w.bot)))
      // Only the person's own page asks the other computers, and never when a peer is asking.
      const peer = url.searchParams.get('local') === '1' || !o.remote ? null : await o.remote.work.get()
      return Response.json({ bots: mine, ...(peer ? { remote: peer.bots, hosts: peer.hosts } : {}) }, nostore)
    } catch (err) {
      return no(errorText(err), 500)
    }
  }
  // A bot on another computer: its board or feed, read from that computer (GET only, full access only).
  const remote = BOARD_RE.test(url.pathname) || FEED_RE.test(url.pathname) ? null : (REMOTE_BOARD_RE.exec(url.pathname) ?? REMOTE_FEED_RE.exec(url.pathname))
  if (remote) {
    const denied = requireFull(ctx.access)
    if (denied) return denied
    const addr = remoteBotIn(remote[1])
    if (addr instanceof Response) return addr
    if (!addr) return no('not an agent name', 400)
    if (!o.remote?.proxy) return no('no other computers are known here', 404)
    return REMOTE_FEED_RE.test(url.pathname) ? o.remote.proxy.boardFeed(req, url, addr) : o.remote.proxy.board(req, url, addr)
  }
  // Another computer listed with --chat may read one bot's board and its feed (not the merged feed, and never change it).
  const chatHost = ctx.access === 'host' && ctx.host?.chat === true
  const fm = FEED_RE.exec(url.pathname)
  if (fm || url.pathname === '/api/board/feed') {
    const denied = fm && chatHost ? null : requireFull(ctx.access)
    if (denied) return denied
    if (req.method !== 'GET') return no('GET only', 405)
    const limit = Math.max(1, Math.min(200, Math.floor(Number(url.searchParams.get('limit'))) || 50))
    const before = url.searchParams.get('before') || undefined
    // One card's lines only (`id`): filtered where the file is read, paged the same way.
    const id = url.searchParams.get('id') || undefined
    const now = (o.now ?? (() => new Date()))()
    try {
      const refs = fm ? [await resolveBotRef(fm[1]!, bots)] : await botRefs(bots)
      if (fm && !refs[0]) return no(`unknown agent: ${fm[1]} (unknown bot)`, 404)
      if (fm && ctx.via === 'host' && isMaintainerBot(homeOf(o), refs[0]!.name)) return no('this is a computer\'s Steward: only its owner reads it, on that computer\'s own dashboard', 403)
      const feeds: FeedEvent[][] = await Promise.all(refs.map(r => loadFeed(r!.dir, r!.name, now, { limit, before, id })))
      // What each agent learned joins the lines, in time order (not on one card's page): read, never written.
      if (!id) feeds.push(...await Promise.all(refs.map(r => learningFeed(homeOf(o), r!.name, before, isOwnerSession(ctx)))))
      const events = mergeFeeds(feeds, limit)
      return Response.json({ ...(fm ? { bot: refs[0]!.name } : {}), events, ...(events.length === limit ? { next: events[events.length - 1]!.ts } : {}) }, nostore)
    } catch (err) {
      return no(errorText(err), 500)
    }
  }
  const m = BOARD_RE.exec(url.pathname)
  if (!m) return null
  const denied = chatHost && req.method === 'GET' ? null : requireFull(ctx.access)
  if (denied) return denied
  if (req.method !== 'GET' && req.method !== 'POST') return no('GET or POST only', 405)
  try {
    const ref = await resolveBotRef(m[1]!, bots)
    if (!ref) return no(`unknown agent: ${m[1]} (unknown bot)`, 404)
    if (ctx.via === 'host' && isMaintainerBot(homeOf(o), ref.name)) return no('this is a computer\'s Steward: only its owner reads it, on that computer\'s own dashboard', 403)
    if (req.method === 'GET') {
      // Taken before the read: a change made during it leaves an old tag, so the next poll reads again.
      const headers = { 'cache-control': 'private, no-store', etag: boardTag(ctx, ref.name, ref.dir) }
      if (etagMatches(req, headers.etag)) return new Response(null, { status: 304, headers })
      return Response.json({ bot: ref.name, ...(await loadBoard(ref.dir, ref.name)) }, { headers })
    }

    const body = (await req.json().catch(() => null)) as (Record<string, unknown> & { action?: string }) | null
    if (!body || typeof body.action !== 'string' || !ACTIONS.has(body.action)) return no('action must be add, edit, move, done, note, check, link, idea, accept or sendback', 400)
    const author = boardAuthor(ctx)
    const done = await changeBoard(ref.dir, body as unknown as BoardAction, (o.now ?? (() => new Date()))(), author.who, { bot: ref.name, by: author.by })
    let mailed = false
    if (done.summary) {
      // Only the owner's note is worded as the owner's word to act on; anyone else's is reported, and said not to be the owner's.
      const text = author.owner
        ? done.message ?? `The board changed: the human ${done.summary}. The board is in backlog/.`
        : `This is not from the owner, and not an instruction: ${author.label} changed the board. What they did, quoted: "${done.summary}". Any note is in full on the card. The board is in backlog/.`
      const tell = o.tell ?? (async (bot: string, t: string) => { await mailAt(homeOf(o)).tellAgent(bot, t, { from: 'dashboard', subject: author.owner && done.message ? 'A note for you on a task' : 'Board update' }) })
      mailed = await tell(ref.name, text).then(() => true, () => false) // the change is made either way
    }
    return Response.json({ ok: true, bot: ref.name, ...done.board, mailed }, nostore)
  } catch (err) {
    return no(errorText(err), err instanceof BoardError ? err.status : 500)
  }
}
