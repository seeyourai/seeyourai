// What this computer is and how full it is (insights/measure):
//   GET  /api/computer/insights[?computer=<name>]   specs, disk, and seeyourai's own sizes per agent
//   POST /api/computer/insights/refresh             measure this computer's sizes again now (answers 202)
// The sizes come from a background measure, kept 10 minutes, so a page that polls never walks a
// folder. Another computer's answer comes through its own daemon, as the AI setup does.

import { askComputer, type ComputerList, type Fetch } from '../computers/index.ts'
import { parseInsights } from './view.ts'
import type { InsightsCache } from './measure.ts'
import { type Route } from '../commands/route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { hiddenFrom } from '../host/index.ts'

const PEER_TIMEOUT_MS = 20_000
const PEER_MAX_BYTES = 256 * 1024

async function readCapped(response: Response, max: number): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) { await reader.cancel().catch(() => {}); return null }
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export const computerInsightsRoutes: Route<{ cache: InsightsCache; /** This computer's home, to leave the Steward out for a caller it never answers. */ home?: string; computers: ComputerList; fetch?: Fetch }> = async (req, url, ctx, o) => {
  const refresh = url.pathname === '/api/computer/insights/refresh'
  if (url.pathname !== '/api/computer/insights' && !refresh) return null
  if (req.method !== (refresh ? 'POST' : 'GET')) return no(refresh ? 'POST only' : 'GET only', 405)
  const computer = url.searchParams.get('computer')
  try {
    if (computer === null) {
      if (refresh) { o.cache.refresh(); return Response.json({ ok: true }, { status: 202, ...nostore }) }
      const all = await o.cache.get()
      const hidden = o.home ? hiddenFrom(ctx, o.home) : () => false
      return Response.json({ ...all, usage: { ...all.usage, agents: all.usage.agents.filter(a => !hidden(a.name)) } }, nostore)
    }
    if (refresh) return no('refresh it on that computer', 400)
    if (ctx.access === 'host' || ctx.access === 'worker') return no('not allowed from this computer', 403)
    const asked = await askComputer(o.computers, computer, '/api/computer/insights', { fetch: o.fetch, redirect: 'error', timeoutMs: PEER_TIMEOUT_MS })
    if ('refused' in asked) return no(asked.refused === 'invalid' ? 'invalid computer name' : 'computer is unavailable', asked.refused === 'invalid' ? 400 : 404)
    const { response } = asked
    const got = response.ok ? parseInsights(await readCapped(response, PEER_MAX_BYTES)) : null
    return got ? Response.json(got, nostore) : no('insights are unavailable from this computer', 502)
  } catch {
    return no('insights are unavailable', 502)
  }
}
