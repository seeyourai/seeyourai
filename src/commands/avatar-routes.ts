// The talk page's avatars: the default one, Eye-bot, which every bot wears with its own name and
// colour (the page does both), and a bot's own (lib/bot/avatar.ts), which the bot's page sets
// and takes away.
//
//   GET  /api/avatar/eyebot.vrm        the default
//   GET  /api/bot/<name>/avatar        the bot's own, or 404: the page then shows the default
//   POST /api/bot/<name>/avatar        set it: the .vrm file is the body           (full access)
//   POST /api/bot/<name>/avatar/reset  use the default again (the file and its still are moved aside) (full access)
//   GET  /api/bot/<name>/avatar-still  the still of its own model (a WebP or PNG), or 404: pages then draw Eye-bot.
//                                      When BOT_PICTURE is `image`, this is the uploaded picture instead, so a
//                                      phone and another computer ask the address they already know.
//   PUT  /api/bot/<name>/avatar-still?model=<the model's ETag>  keep one: the page draws it from the model and
//                                      sends it, saying which model it drew; 409 once that model is replaced  (full access)
//   GET  /api/bot/<name>/avatar-loop   its idle loop (a WebP strip of frames, lib/bot/avatar-loop.ts), only while
//                                      the avatar is the chosen picture; else 404 and pages draw the still
//   PUT  /api/bot/<name>/avatar-loop?model=<the model's ETag>   the same, for the loop  (full access)
//   GET  /api/bot/<name>@<host>/avatar-still  a bot on another computer: read from that computer (full access)
//   GET  /api/avatar/eyebot-stills.webp  Eye-bot as a still, in 24 colours side by side: the small
//                                      pictures of a bot that chose its avatar (BotPicture)
//   POST /api/bot/<name>/picture       how the bot is drawn everywhere: { kind: 'avatar' | 'image' | 'emoji' | 'text' | 'none',
//                                      emoji?, text?, color? }; kept as BOT_PICTURE in its declaration (full access)
//   GET  /api/bot/<name>/picture-image  the uploaded still when image is the chosen kind
//   POST /api/bot/<name>/picture-image  store one: the body is the file; the type is its bytes (full access)
//
// Behind the daemon's gate like every other route. Files are streamed, never read whole.

import { readFile } from 'node:fs/promises'
import { scopeAllows } from '../lib/access/scope-policy.ts'
import { assets, EYEBOT_STILLS, EYEBOT_VRM } from '../lib/core/assets.ts'
import { checkPicture, formatPicture, parsePicture, type PictureSetting } from '../lib/bot/picture.ts'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { configSet, configUnset } from './bots.ts'
import { resolveBotRef } from '../lib/bot/bot-roster.ts'
import { AvatarError, customAvatar, modelVersion, ownLoop, ownStill, resetAvatar, saveAvatar, saveLoop, saveStill } from '../lib/bot/avatar.ts'
import { PictureImageError, pictureImage, savePictureImage, uploadedPictureImage } from '../lib/bot/picture-image.ts'
import { built } from './ui-built.ts'
import { botFromPath, errorText, knownBots, homeOf, no, nostore, remoteBotIn, requireFull, type RouteCtx } from './route-kit.ts'
import type { RemoteChatProxy } from '../lib/channels/remote-chat-proxy.ts'

export const EYEBOT_PATH = '/api/avatar/eyebot.vrm'
const AVATAR_RE = /^\/api\/bot\/[^/]+\/avatar(\/reset)?$/
const PICTURE_RE = /^\/api\/bot\/[^/]+\/picture$/
const IMAGE_RE = /^\/api\/bot\/[^/]+\/picture-image$/
const STILL_RE = /^\/api\/bot\/([^/]+)\/avatar-still$/
const LOOP_RE = /^\/api\/bot\/[^/]+\/avatar-loop$/

type AvatarOpts = { botsDir?: string; seeyouraiHome?: string; remote?: { proxy: Pick<RemoteChatProxy, 'still'> } }

/** Always asked again (a bot's avatar can change), and a 304 when it has not. */
function vrm(req: Request, body: Blob | Uint8Array, etag: string): Response {
  const headers = { 'content-type': 'model/gltf-binary', 'cache-control': 'no-cache', etag }
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers })
  return new Response(req.method === 'HEAD' ? null : body, { headers })
}

let eyebotTag: string | null = null
let stillsTag: string | null = null
export const STILLS_PATH = '/api/avatar/eyebot-stills.webp'

/** BOT_PICTURE for a bot on this computer, or null when it has none or the declaration cannot be read. */
async function chosenPicture(o: { botsDir?: string; seeyouraiHome?: string }, name: string): Promise<PictureSetting | null> {
  try {
    const raw = parseEnvFile(await readFile(botEnvPath(o.botsDir ?? botsDirOf(homeOf(o)), name), 'utf8'))
    return parsePicture(raw.BOT_PICTURE)
  } catch {
    return null
  }
}

/** A picture file answered the way an avatar still is: asked again, a 304 when it has not changed, never sniffed by the browser as a page. */
function stillFile(req: Request, file: { path: string; type: string; version: string }, etagPrefix: string): Response {
  const etag = `"${etagPrefix}-${file.version}"`
  const headers = { 'content-type': file.type, 'cache-control': 'no-cache', etag, 'x-content-type-options': 'nosniff' }
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers })
  return new Response(req.method === 'HEAD' ? null : Bun.file(file.path), { headers })
}

/** Set a bot's picture (BOT_PICTURE in its declaration), or clear it ('none'). Seen on the next list the pages read; no restart. */
async function pictureRoute(req: Request, url: URL, ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string }): Promise<Response> {
  if (req.method !== 'POST') return no('POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  let name: string | null
  try { name = botFromPath(url.pathname, 'picture') } catch { name = null }
  if (!name || name.startsWith('.')) return no('invalid agent name', 400)
  const botsDir = o.botsDir ?? botsDirOf(homeOf(o))
  if (!(await Bun.file(botEnvPath(botsDir, name)).exists())) return no(`unknown agent: ${name} (unknown bot)`, 404)
  const body = await req.json().catch(() => null)
  try {
    if (body && typeof body === 'object' && (body as { kind?: unknown }).kind === 'none') {
      await configUnset(botsDir, name, 'BOT_PICTURE')
      return Response.json({ ok: true, picture: '' }, nostore)
    }
    const r = checkPicture(body)
    if (!r.ok) return no(r.error, 400)
    const picture = formatPicture(r.picture)
    await configSet(botsDir, name, 'BOT_PICTURE', picture)
    return Response.json({ ok: true, picture }, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}

/**
 * The still of a bot's own model. A page asks for it with `?v=<version>` (the fleet list's
 * `avatarStill`), so a new still is a new address; the answer is asked again each time anyway
 * (no-cache, with a 304), as the model's is.
 */
async function stillRoute(req: Request, url: URL, ctx: RouteCtx, o: AvatarOpts, raw: string): Promise<Response> {
  const remote = remoteBotIn(raw)
  if (remote instanceof Response) return remote
  if (remote) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return no('GET only', 405)
    const refused = requireFull(ctx.access)
    if (refused) return refused
    if (!o.remote) return no('no other computers are known here', 404)
    return o.remote.proxy.still(req, url, remote)
  }
  let name: string | null
  try { name = botFromPath(url.pathname, 'avatar-still') } catch { name = null }
  if (!name || name.startsWith('.')) return no('invalid agent name', 400)
  const bot = await resolveBotRef(name, { ...knownBots(o), seeyouraiHome: homeOf(o) }).catch(() => null)
  if (!bot) return no(`unknown agent: ${name} (unknown bot)`, 404)
  if (req.method === 'GET' || req.method === 'HEAD') {
    // An image picture reuses this address, version and cache. Any other kind keeps the model's still.
    const image = (await chosenPicture(o, name))?.kind === 'image'
    const still = image ? await pictureImage(bot.dir) : await ownStill(bot.dir)
    if (!still) return no(image ? `${name} has no image picture` : `${name} has no still of its own avatar`, 404)
    return stillFile(req, still, 'still')
  }
  if (req.method !== 'PUT') return no('GET or PUT only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  try {
    const declared = Number(req.headers.get('content-length'))
    const still = await saveStill(bot.dir, req.body, Number.isFinite(declared) && req.headers.has('content-length') ? declared : null, url.searchParams.get('model'))
    return Response.json({ ok: true, version: still.version, type: still.type, size: still.size }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof AvatarError ? e.status : 500)
  }
}

/**
 * The idle loop of a bot's own model: served only while the avatar is its chosen picture (a page
 * asks with `?v=<version>`, the fleet list's `avatarLoop`); PUT keeps one a page drew. A bot on
 * another computer has none here: its pages draw the still.
 */
async function loopRoute(req: Request, url: URL, ctx: RouteCtx, o: AvatarOpts): Promise<Response> {
  let name: string | null
  try { name = botFromPath(url.pathname, 'avatar-loop') } catch { name = null }
  if (!name || name.startsWith('.') || name.includes('@')) return no('invalid agent name', 400)
  const bot = await resolveBotRef(name, { ...knownBots(o), seeyouraiHome: homeOf(o) }).catch(() => null)
  if (!bot) return no(`unknown agent: ${name} (unknown bot)`, 404)
  if (req.method === 'GET' || req.method === 'HEAD') {
    if ((await chosenPicture(o, name))?.kind !== 'avatar') return no(`${name} has not chosen its avatar as its picture`, 404)
    const loop = await ownLoop(bot.dir)
    if (!loop) return no(`${name} has no loop of its own avatar`, 404)
    return stillFile(req, loop, 'loop')
  }
  if (req.method !== 'PUT') return no('GET or PUT only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  try {
    const declared = Number(req.headers.get('content-length'))
    const loop = await saveLoop(bot.dir, req.body, Number.isFinite(declared) && req.headers.has('content-length') ? declared : null, url.searchParams.get('model'))
    return Response.json({ ok: true, version: loop.version, size: loop.size }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof AvatarError ? e.status : 500)
  }
}

/**
 * GET and HEAD serve the chosen image. The picker can also check for a saved upload
 * with a status-only HEAD. POST stores the body; the kind is a separate POST /picture.
 */
async function imageRoute(req: Request, url: URL, ctx: RouteCtx, o: AvatarOpts): Promise<Response> {
  let name: string | null
  try { name = botFromPath(url.pathname, 'picture-image') } catch { name = null }
  if (!name || name.startsWith('.')) return no('invalid agent name', 400)
  const bot = await resolveBotRef(name, { ...knownBots(o), seeyouraiHome: homeOf(o) }).catch(() => null)
  if (!bot) return no(`unknown agent: ${name} (unknown bot)`, 404)
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (req.method === 'HEAD' && url.searchParams.get('stored') === '1') {
      const refused = requireFull(ctx.access)
      if (refused) return refused
      if (ctx.scope && !scopeAllows(ctx.scope, 'POST', url.pathname)) return no('not allowed from this device', 403)
      const upload = await uploadedPictureImage(bot.dir)
      return new Response(null, { status: upload ? 204 : 404, ...nostore })
    }
    if ((await chosenPicture(o, name))?.kind !== 'image') return no(`${name} has no chosen image picture`, 404)
    const image = await pictureImage(bot.dir)
    if (!image) return no(`${name} has no image picture`, 404)
    return stillFile(req, image, 'image')
  }
  if (req.method !== 'POST') return no('GET or POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  try {
    const declared = Number(req.headers.get('content-length'))
    const image = await savePictureImage(bot.dir, req.body, Number.isFinite(declared) && req.headers.has('content-length') ? declared : null)
    return Response.json({ ok: true, version: image.version, type: image.type, size: image.size }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof PictureImageError ? e.status : 500)
  }
}

export async function avatarRoutes(req: Request, url: URL, ctx: RouteCtx, o: AvatarOpts): Promise<Response | null> {
  if (url.pathname === EYEBOT_PATH) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return no('GET only', 405)
    const bytes = await built(EYEBOT_VRM)
    if (!bytes) return no('the default avatar is not in this build', 500)
    eyebotTag ??= `"eyebot-${Bun.hash(bytes).toString(36)}"`
    return vrm(req, bytes, eyebotTag)
  }
  if (url.pathname === STILLS_PATH) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return no('GET only', 405)
    const bytes = await assets().bytes(EYEBOT_STILLS).catch(() => null)
    if (!bytes) return no('the avatar pictures are not in this build', 500)
    stillsTag ??= `"stills-${Bun.hash(bytes).toString(36)}"`
    if (req.headers.get('if-none-match') === stillsTag) return new Response(null, { status: 304, headers: { etag: stillsTag } })
    return new Response(req.method === 'HEAD' ? null : bytes, { headers: { 'content-type': 'image/webp', 'cache-control': 'no-cache', etag: stillsTag } })
  }
  if (IMAGE_RE.test(url.pathname)) return imageRoute(req, url, ctx, o)
  if (PICTURE_RE.test(url.pathname)) return pictureRoute(req, url, ctx, o)
  if (LOOP_RE.test(url.pathname)) return loopRoute(req, url, ctx, o)
  const still = STILL_RE.exec(url.pathname)
  if (still) return stillRoute(req, url, ctx, o, still[1]!)
  const m = AVATAR_RE.exec(url.pathname)
  if (!m) return null
  const reset = !!m[1]
  let name: string | null
  try { name = botFromPath(url.pathname, reset ? 'avatar/reset' : 'avatar') } catch { name = null }
  // A name is a file name, never a path: '.' and '..' are not bots.
  if (!name || name.startsWith('.')) return no('invalid agent name', 400)
  const bot = await resolveBotRef(name, { ...knownBots(o), seeyouraiHome: homeOf(o) }).catch(() => null)
  if (!bot) return no(`unknown agent: ${name} (unknown bot)`, 404)

  if (!reset && (req.method === 'GET' || req.method === 'HEAD')) {
    const own = await customAvatar(bot.dir)
    if (!own) return no(`${name} has no avatar of its own`, 404)
    return vrm(req, Bun.file(own.path), `"${modelVersion(own)}"`)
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
