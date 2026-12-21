import type { AiSetup } from './types.ts'
import { parseAiSetup, withoutAccounts } from './validate.ts'
import { askComputer, type ComputerList, type Fetch } from '../computers/index.ts'
import { isOwnerSession } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import type { Route } from '../commands/route-kit.ts'

/** A cold read on the other computer takes up to about 30 s; wait a little longer than that. */
const PEER_TIMEOUT_MS = 45_000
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

export const aiSetupRoutes: Route<{
  read: () => Promise<AiSetup>
  computers: ComputerList
  fetch?: Fetch
}> = async (req, url, ctx, o) => {
  if (url.pathname !== '/api/ai-setup') return null
  if (req.method !== 'GET') return no('GET only', 405)
  const computer = url.searchParams.get('computer')
  try {
    // An account email is for the Owner only; everyone else, and every other computer, gets the plan alone.
    const show = (setup: AiSetup) => (isOwnerSession(ctx) ? setup : withoutAccounts(setup))
    if (computer === null) return Response.json(show(await o.read()), nostore)
    if (ctx.access === 'host' || ctx.access === 'worker') return no('not allowed from this computer', 403)
    const asked = await askComputer(o.computers, computer, '/api/ai-setup', { fetch: o.fetch, redirect: 'error', timeoutMs: PEER_TIMEOUT_MS })
    if ('refused' in asked) return no(asked.refused === 'invalid' ? 'invalid computer name' : 'computer is unavailable', asked.refused === 'invalid' ? 400 : 404)
    const { response } = asked
    const setup = response.ok ? parseAiSetup(await readCapped(response, PEER_MAX_BYTES)) : null
    return setup ? Response.json(show(setup), nostore) : no('AI setup is unavailable from this computer', 502)
  } catch {
    return no('AI setup is unavailable', 502)
  }
}
