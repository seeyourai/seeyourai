import { HOST_CALL } from '../lib/access/host-credential.ts'
import type { AiSetup } from '../lib/ai-setup/types.ts'
import { parseAiSetup, withoutAccounts } from '../lib/ai-setup/validate.ts'
import { findPeer, HOST_LABEL_RE, peerBase, type Fetch } from '../lib/channels/remote-bots.ts'
import type { ComputerList } from './remote-services.ts'
import { isOwnerSession, no, nostore, type Route } from './route-kit.ts'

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
    if (!HOST_LABEL_RE.test(computer)) return no('invalid computer name', 400)
    const peer = findPeer(computer, (await o.computers.get()).peers)
    if (!peer || o.computers.hiddenAs(peer)) return no('computer is unavailable', 404)
    const response = await (o.fetch ?? fetch)(`${peerBase(peer)}/api/ai-setup`, {
      headers: { accept: 'application/json', ...HOST_CALL },
      redirect: 'error',
      signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
    })
    const setup = response.ok ? parseAiSetup(await readCapped(response, PEER_MAX_BYTES)) : null
    return setup ? Response.json(show(setup), nostore) : no('AI setup is unavailable from this computer', 502)
  } catch {
    return no('AI setup is unavailable', 502)
  }
}
