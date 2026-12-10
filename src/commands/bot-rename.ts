// Renaming a bot: its display name (lib/bot/display-name.ts), the one thing a rename changes. The ID
// (the name it was created with: its folder, .env, mail address, logs, board) stays as it is, so
// nothing is moved and nothing restarts; pages show the new name on their next read of the list.
// `seeyourai bot rename` and the Settings tab's Name field both come here.
//
//   POST /api/bot/<id>/display-name   { name }   '' or null = back to the ID   (full access)

import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { checkDisplayName, DISPLAY_NAME_KEY } from '../lib/bot/display-name.ts'
import { configSet, configUnset } from './bots.ts'
import { botFromPath, errorText, homeOf, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export class RenameError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/** Set (or, with an empty name, clear) a bot's display name in its declaration. Answers the name kept, '' = none. */
export async function renameBot(botsDir: string, id: string, raw: unknown): Promise<string> {
  if (!id || id.startsWith('.') || /[/\\]/.test(id)) throw new RenameError('invalid agent name', 400)
  if (!(await Bun.file(botEnvPath(botsDir, id)).exists())) throw new RenameError(`unknown agent: ${id}`, 404)
  const r = checkDisplayName(raw)
  if (!r.ok) throw new RenameError(r.error, 400)
  // The ID itself is no display name: keeping it would only hide a later change of the default.
  if (r.name === null || r.name === id) {
    await configUnset(botsDir, id, DISPLAY_NAME_KEY)
    return ''
  }
  await configSet(botsDir, id, DISPLAY_NAME_KEY, r.name)
  return r.name
}

const NAME_RE = /^\/api\/bot\/[^/]+\/display-name$/

export async function botNameRoutes(req: Request, url: URL, ctx: RouteCtx, o: { botsDir?: string; seeyouraiHome?: string }): Promise<Response | null> {
  if (!NAME_RE.test(url.pathname)) return null
  if (req.method !== 'POST') return no('POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  let id: string | null
  try { id = botFromPath(url.pathname, 'display-name') } catch { id = null }
  if (!id) return no('invalid agent name', 400)
  const body = (await req.json().catch(() => null)) as { name?: unknown } | null
  if (!body || typeof body !== 'object') return no('send { name }', 400)
  try {
    const displayName = await renameBot(o.botsDir ?? botsDirOf(homeOf(o)), id, body.name ?? null)
    return Response.json({ ok: true, bot: id, displayName }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof RenameError ? e.status : 500)
  }
}
