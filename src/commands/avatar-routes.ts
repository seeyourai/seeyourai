// The talk page's avatars: the default one, Eye-bot, which every bot wears with its own name and
// colour (the page does both), and a bot's own (lib/bot/avatar.ts), which the bot's page sets
// and takes away.
//
//   GET  /api/avatar/eyebot.vrm        the default
//   GET  /api/bot/<name>/avatar        the bot's own, or 404: the page then shows the default
//   POST /api/bot/<name>/avatar        set it: the .vrm file is the body           (full access)
//   POST /api/bot/<name>/avatar/reset  use the default again (the file is moved aside) (full access)
//
// Behind the daemon's gate like every other route. Files are streamed, never read whole.

import { EYEBOT_VRM } from '../lib/core/assets.ts'
import { resolveBotRef } from '../lib/bot/bot-roster.ts'
import { AvatarError, customAvatar, resetAvatar, saveAvatar } from '../lib/bot/avatar.ts'
import { built } from './ui-built.ts'
import { botFromPath, errorText, knownBots, homeOf, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export const EYEBOT_PATH = '/api/avatar/eyebot.vrm'
const AVATAR_RE = /^\/api\/bot\/[^/]+\/avatar(\/reset)?$/

/** Always asked again (a bot's avatar can change), and a 304 when it has not. */
function vrm(req: Request, body: Blob | Uint8Array, etag: string): Response {
  const headers = { 'content-type': 'model/gltf-binary', 'cache-control': 'no-cache', etag }
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers })
  return new Response(req.method === 'HEAD' ? null : body, { headers })
}

let eyebotTag: string | null = null

export async function avatarRoutes(req: Request, url: URL, ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string }): Promise<Response | null> {
  if (url.pathname === EYEBOT_PATH) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return no('GET only', 405)
    const bytes = await built(EYEBOT_VRM)
    if (!bytes) return no('the default avatar is not in this build', 500)
    eyebotTag ??= `"eyebot-${Bun.hash(bytes).toString(36)}"`
    return vrm(req, bytes, eyebotTag)
  }
  const m = AVATAR_RE.exec(url.pathname)
  if (!m) return null
  const reset = !!m[1]
  let name: string | null
  try { name = botFromPath(url.pathname, reset ? 'avatar/reset' : 'avatar') } catch { name = null }
  // A name is a file name, never a path: '.' and '..' are not bots.
  if (!name || name.startsWith('.')) return no('invalid bot name', 400)
  const bot = await resolveBotRef(name, { ...knownBots(o), seeyouraiHome: homeOf(o) }).catch(() => null)
  if (!bot) return no(`unknown bot: ${name}`, 404)

  if (!reset && (req.method === 'GET' || req.method === 'HEAD')) {
    const own = await customAvatar(bot.dir)
    if (!own) return no(`${name} has no avatar of its own`, 404)
    return vrm(req, Bun.file(own.path), `"${own.size}-${Math.round(own.mtimeMs)}"`)
  }
  if (req.method !== 'POST') return no(reset ? 'POST only' : 'GET or POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  try {
    if (reset) return Response.json({ ok: true, moved: await resetAvatar(bot.dir) }, nostore)
    const declared = Number(req.headers.get('content-length'))
    const { size } = await saveAvatar(bot.dir, req.body, Number.isFinite(declared) && req.headers.has('content-length') ? declared : null)
    return Response.json({ ok: true, size }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof AvatarError ? e.status : 500)
  }
}
