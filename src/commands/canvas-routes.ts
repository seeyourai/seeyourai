// The agent canvas, over HTTP (rules: lib/channels/canvas.ts; the store: commands/canvas.ts):
//   GET  /api/bot/<name>/canvas          what the bot has put up now
//   POST /api/bot/<name>/canvas/action   a tap on it ({ name, surfaceId, sourceComponentId, context, epoch?, thread? })
// The page also gets the canvas pushed on its chat socket (commands/chat-ws.ts).
//
// ACCESS is the chat routes': any signed-in request but one from a device that may only sign in
// (route-kit requireFull); another host's daemon never reaches it (not a machine route: lib/access/host-credential's list has chat, mail and describe).
// A tap is taken only for a surface and a component that are showing right now.

import { resolveBotRef } from '../lib/bot/bot-roster.ts'
import { parseTap, staleTap } from '../lib/channels/canvas.ts'
import { senderOf } from '../lib/channels/sender-request.ts'
import { authDir, loadAuth } from '../lib/access/auth-store.ts'
import { loadCanvas, recordTap } from './canvas.ts'
import { maintainerWriteGate } from './maintainer-gate.ts'
import { errorText, homeOf, knownBots, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export interface CanvasOpts {
  botsDir?: string
  seeyouraiHome?: string
  /** The clock, in ms (the same option the remote services take); a test passes its own. */
  now?: () => number
}

const CANVAS_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/canvas(\/action)?$/

export async function canvasRoutes(req: Request, url: URL, ctx: RouteCtx, o: CanvasOpts): Promise<Response | null> {
  const m = CANVAS_RE.exec(url.pathname)
  if (!m) return null
  const denied = requireFull(ctx.access)
  if (denied) return denied
  const isAction = m[2] !== undefined
  if (req.method !== (isAction ? 'POST' : 'GET')) return no(isAction ? 'POST only' : 'GET only', 405)
  try {
    const home = homeOf(o)
    const ref = await resolveBotRef(m[1]!, knownBots(o))
    if (!ref) return no(`unknown agent: ${m[1]} (unknown bot)`, 404)
    const canvas = await loadCanvas(home, ref.name)
    if (!isAction) return Response.json({ bot: ref.name, canvas }, nostore)
    // A tap writes an inbound line into the thread: the Maintainer's door applies.
    const closed = maintainerWriteGate(home, ref.name, ctx)
    if (closed) return closed

    const parsed = parseTap(await req.json().catch(() => null))
    if (!parsed.ok) return no(parsed.error, 400)
    const stale = staleTap(canvas, parsed.tap)
    if (stale) return no(stale, 409, { stale: true, epoch: canvas.epoch })
    const done = await recordTap(home, ref.name, canvas, parsed.tap, new Date((o.now ?? Date.now)()), await senderOf(req, ctx, await loadAuth(authDir(o.seeyouraiHome)), authDir(o.seeyouraiHome)))
    return Response.json(done, nostore)
  } catch (err) {
    return no(errorText(err), 500)
  }
}
