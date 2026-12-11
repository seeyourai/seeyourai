// What this computer is and how full it is (lib/insights/computer-insights):
//   GET  /api/computer/insights[?computer=<name>]   specs, disk, and seeyourai's own sizes per agent
//   POST /api/computer/insights/refresh             measure this computer's sizes again now (answers 202)
// The sizes come from a background measure, kept 10 minutes, so a page that polls never walks a
// folder. Another computer's answer comes through its own daemon, as the AI setup does.

import { HOST_CALL } from '../lib/access/host-credential.ts'
import { findPeer, HOST_LABEL_RE, peerBase, type Fetch } from '../lib/channels/remote-bots.ts'
import { parseInsights } from '../lib/insights/types.ts'
import type { InsightsCache } from '../lib/insights/computer-insights.ts'
import type { ComputerList } from './remote-services.ts'
import { no, nostore, type Route } from './route-kit.ts'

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

export const computerInsightsRoutes: Route<{ cache: InsightsCache; computers: ComputerList; fetch?: Fetch }> = async (req, url, ctx, o) => {
  const refresh = url.pathname === '/api/computer/insights/refresh'
  if (url.pathname !== '/api/computer/insights' && !refresh) return null
  if (req.method !== (refresh ? 'POST' : 'GET')) return no(refresh ? 'POST only' : 'GET only', 405)
  const computer = url.searchParams.get('computer')
  try {
    if (computer === null) {
      if (refresh) { o.cache.refresh(); return Response.json({ ok: true }, { status: 202, ...nostore }) }
      return Response.json(await o.cache.get(), nostore)
    }
    if (refresh) return no('refresh it on that computer', 400)
    if (ctx.access === 'host' || ctx.access === 'worker') return no('not allowed from this computer', 403)
    if (!HOST_LABEL_RE.test(computer)) return no('invalid computer name', 400)
    const peer = findPeer(computer, (await o.computers.get()).peers)
    if (!peer || o.computers.hiddenAs(peer)) return no('computer is unavailable', 404)
    const response = await (o.fetch ?? fetch)(`${peerBase(peer)}/api/computer/insights`, {
      headers: { accept: 'application/json', ...HOST_CALL },
      redirect: 'error',
      signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
    })
    const got = response.ok ? parseInsights(await readCapped(response, PEER_MAX_BYTES)) : null
    return got ? Response.json(got, nostore) : no('insights are unavailable from this computer', 502)
  } catch {
    return no('insights are unavailable', 502)
  }
}
