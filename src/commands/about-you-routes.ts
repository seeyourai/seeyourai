// "About you" from the dashboard: the owner profile every agent reads (lib/bot/about-you.ts).
//
//   GET /api/about-you   { text, path }   full access only (the profile is personal)
//   PUT /api/about-you   { text }         full access only; saves the brain's about-you.md
//                                                  and answers like GET. Agents pick it up at their next start.

import { AboutYouError, aboutYouPath, readAboutYou, writeAboutYou } from '../lib/bot/about-you.ts'
import { errorText, homeOf } from './route-kit.ts'
import { requireFull, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export async function aboutYouRoutes(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome?: string; env?: Record<string, string | undefined> }): Promise<Response | null> {
  if (url.pathname !== '/api/about-you') return null
  const home = homeOf(o)
  const answer = async () => {
    try { return Response.json({ text: await readAboutYou(home, o.env), path: aboutYouPath(home, o.env) }, nostore) } catch (e) { return no(errorText(e), 500) }
  }
  if (req.method !== 'GET' && req.method !== 'PUT') return no('GET or PUT only', 405)
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (req.method === 'GET') return answer()
  const body = (await req.json().catch(() => null)) as { text?: unknown } | null
  if (!body || typeof body.text !== 'string') return no('send { text: "..." }', 400)
  try {
    await writeAboutYou(home, body.text, o.env)
  } catch (e) {
    return no(errorText(e), e instanceof AboutYouError ? 400 : 500)
  }
  return answer()
}
