// A bot's board (lib/bot/board.ts): GET /api/bot/<name>/board reads the bot's backlog/ folder,
// POST changes it (add, edit, move, done, note) and mails the bot one short line about the
// change, from the dashboard, so it notices. GET /api/board/waiting is the tasks assigned to
// the person, across this computer's bots, for Home, in the order to do them (priority, then
// what they unblock, then age).
//
// Task text is the bot's and the person's own words: full access only, like the activity route.
// Only the bot's own folder is read, from its declared BOT_DIR, and only backlog/.

import { botRefs, botsDirOf, resolveBotRef, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { BoardError, changeBoard, loadBoard, priorityOf, waitingOnHuman, type BoardAction } from '../lib/bot/board.ts'
import { messageBot } from './mail.ts'
import { errorText, homeOf, knownBots, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export interface BoardOpts {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
  /** The clock; a test passes its own. */
  now?: () => Date
  /** Tell the bot. Default: mail from the dashboard. A test passes its own. */
  tell?: (bot: string, text: string) => Promise<void>
}

const BOARD_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/board$/
const ACTIONS = new Set(['add', 'edit', 'move', 'done', 'note'])

export async function boardRoutes(req: Request, url: URL, ctx: RouteCtx, o: BoardOpts): Promise<Response | null> {
  const bots = knownBots(o)
  if (url.pathname === '/api/board/waiting') {
    const denied = requireFull(ctx.access)
    if (denied) return denied
    if (req.method !== 'GET') return no('GET only', 405)
    try {
      const boards = await Promise.all((await botRefs(bots)).map(async r => ({ bot: r.name, board: await loadBoard(r.dir) })))
      const waiting = waitingOnHuman(boards).map(({ bot, task, blocks }) => ({ bot, id: task.id, title: task.title, status: task.status, priority: priorityOf(task.priority), blocks, updated: task.updated || task.created }))
      return Response.json({ waiting }, nostore)
    } catch (err) {
      return no(errorText(err), 500)
    }
  }
  const m = BOARD_RE.exec(url.pathname)
  if (!m) return null
  const denied = requireFull(ctx.access)
  if (denied) return denied
  if (req.method !== 'GET' && req.method !== 'POST') return no('GET or POST only', 405)
  try {
    const ref = await resolveBotRef(m[1]!, bots)
    if (!ref) return no(`unknown bot: ${m[1]}`, 404)
    if (req.method === 'GET') return Response.json({ bot: ref.name, ...(await loadBoard(ref.dir)) }, nostore)

    const body = (await req.json().catch(() => null)) as (Record<string, unknown> & { action?: string }) | null
    if (!body || typeof body.action !== 'string' || !ACTIONS.has(body.action)) return no('action must be add, edit, move, done or note', 400)
    const done = await changeBoard(ref.dir, body as unknown as BoardAction, (o.now ?? (() => new Date()))())
    let mailed = false
    if (done.summary) {
      const text = `The board changed: the human ${done.summary}. The board is in backlog/.`
      const tell = o.tell ?? (async (bot: string, t: string) => { await messageBot(homeOf(o), botsDirOf(homeOf(o)), bot, t, { from: 'dashboard', subject: 'Board update' }) })
      mailed = await tell(ref.name, text).then(() => true, () => false) // the change is made either way
    }
    return Response.json({ ok: true, bot: ref.name, ...done.board, mailed }, nostore)
  } catch (err) {
    return no(errorText(err), err instanceof BoardError ? err.status : 500)
  }
}
