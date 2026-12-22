// Reports over HTTP, read only:
//   GET /api/reports?agent=&q=          { reports (newest first), agents (with any) }
//   GET /api/reports?agent=&count=1     { count }: how many this agent has
//   GET /api/reports/<agent>/<name>     one report with its text
// Who may read is reports/index.ts; agents on other computers are read on their own dashboard.

import { botRefs } from '../agents/index.ts'
import { isHostCall, type RouteCtx } from '../access/index.ts'
import { errorText, knownBots } from '../commands/route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { reportsFor } from './index.ts'

export interface ReportsOpts {
  botsDir?: string
  seeyouraiHome?: string
}

const REPORTS_RE = /^\/api\/reports(?:\/([^/]+)\/([^/]+))?$/

export async function reportsRoutes(req: Request, url: URL, ctx: RouteCtx, o: ReportsOpts): Promise<Response | null> {
  const m = REPORTS_RE.exec(url.pathname)
  if (!m) return null
  const denied = () => no(ctx.via === 'perimeter' ? 'Sign in to read reports: they are only for your own signed-in devices' : 'reports are for the owner\'s own devices', 403)
  // Asked before the agents are read, so a refused reader learns nothing from how this answers. `isHostCall`: another
  // computer is refused also where sign-in is off and the gate does not tell it from a browser.
  if (!reportsFor(ctx, []) || isHostCall(req)) return denied()
  if (req.method !== 'GET') return no('GET only', 405)
  try {
    const reports = reportsFor(ctx, await botRefs(knownBots(o)))!
    if (m[1] === undefined) {
      if (url.searchParams.has('count')) return Response.json({ count: await reports.count(url.searchParams.get('agent') ?? '') }, nostore)
      return Response.json(await reports.list({ agent: url.searchParams.get('agent') || undefined, q: url.searchParams.get('q') ?? undefined }), nostore)
    }
    let agent: string, name: string
    try { agent = decodeURIComponent(m[1]); name = decodeURIComponent(m[2]!) } catch { return no('bad name encoding', 400) }
    const report = await reports.read(agent, name)
    return report ? Response.json(report, nostore) : no('no such report', 404)
  } catch (err) {
    return no(errorText(err), 500)
  }
}
