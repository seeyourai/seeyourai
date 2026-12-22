// The brain folder from the dashboard: where this computer's brain lives (brain-care/folder.ts).
//
//   GET  /api/brain-folder   { path, source: env|config|default, exists, isGitRepo, remote, contents, homes, canChange }
//                            homes groups agents by where their BOT_DIR lives. Any signed-in device may read it.
//   POST /api/brain-folder   { path, create? }  writes BRAIN_ROOT in <home>/config. Full access only. Refused
//                            for a relative path, and while SEEYOURAI_BRAIN_ROOT is set (it wins). Moves
//                            nothing; `create: true` makes the folder. Answers the same as GET.

import { BrainFolderError, describeBrainFolder, setBrainFolder, withoutAgents } from './folder.ts'
import { errorText, homeOf } from '../commands/route-kit.ts'
import { hasFullAccess, requireFull, type RouteCtx } from '../access/index.ts'
import { hiddenFrom } from '../host/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export async function brainFolderRoutes(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome?: string; env?: Record<string, string | undefined>; userHome?: string; /** The place was just chosen. */ onSet?: () => void }): Promise<Response | null> {
  if (url.pathname !== '/api/brain-folder') return null
  const home = homeOf(o)
  const env = o.env ?? process.env
  const hidden = hiddenFrom(ctx, home)
  if (req.method === 'GET') return Response.json({ ...withoutAgents(describeBrainFolder(home, env, o.userHome), hidden), canChange: hasFullAccess(ctx.access) }, nostore)
  if (req.method !== 'POST') return no('GET or POST only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const body = (await req.json().catch(() => null)) as { path?: unknown; create?: unknown; repo?: unknown } | null
  if (!body || typeof body.path !== 'string') return no('send { path: "~/brain" }', 400)
  const repo = typeof body.repo === 'string' && body.repo.trim() ? body.repo.trim() : undefined
  try {
    const info = await setBrainFolder(home, body.path, { create: body.create === true, repo, env, userHome: o.userHome })
    o.onSet?.()
    return Response.json({ ...withoutAgents(info, hidden), canChange: true }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof BrainFolderError ? e.status : 500)
  }
}
