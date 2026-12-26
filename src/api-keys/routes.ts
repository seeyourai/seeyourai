// The owner's API keys on the main dashboard: GET and POST /api/api-keys, for the owner's own signed-in session with sign-in required, and
// nobody else: reading too. An answer never holds a key. Only the main computer has the list.

import { requireOwnerSession } from '../access/index.ts'
import type { Route } from '../commands/route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { KeyChangeError, type KeyComputer, type KeyDesk } from './desk.ts'
import type { ApiKeyChange } from './types.ts'
import { parseKeyChange } from './validate.ts'

const BODY_MAX = 16_384

/** For the log: which key and what, never a value. */
const words = (c: ApiKeyChange): string => c.do === 'add' || c.do === 'move-old' ? 'one added' : c.do === 'change' ? `${c.id}: ${Object.keys(c).filter(k => k !== 'do' && k !== 'id').join(', ')}` : c.do === 'order' ? 'their order' : c.do === 'recount' ? 'the count began again' : c.do === 'agents' ? `agents' jobs on ${c.computer}: ${c.on ? 'on' : 'off'}` : `${c.id}: ${c.do}`

export function apiKeyRoutes(o: {
  desk: KeyDesk
  /** Every computer a key can be given to. */
  computers: () => Promise<KeyComputer[]>
  /** This computer's old jobs key file (workers/job-key.ts), and taking it away. */
  oldKey: { read: () => Promise<{ key: string; workspaceId?: string } | null>; remove: () => Promise<void> }
  log?: (line: string) => void
}): Route<object> {
  const log = o.log ?? ((line: string) => console.error(line))
  return async (req, url, ctx) => {
    if (url.pathname !== '/api/api-keys') return null
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    if (req.method === 'GET') return Response.json(await o.desk.view(await o.computers()), nostore)
    if (req.method !== 'POST') return no('GET or POST', 405)
    const raw = await req.text()
    if (raw.length > BODY_MAX) return no('too long', 413)
    let body: unknown
    try { body = JSON.parse(raw) } catch { body = null }
    const c = body && typeof body === 'object' && !Array.isArray(body) ? parseKeyChange(body as Record<string, unknown>) : null
    if (!c) return no('that is not a change to the API keys', 400)
    try {
      const computers = await o.computers()
      if (c.do === 'move-old') {
        const old = await o.oldKey.read()
        const here = computers.find(x => x.here)
        if (!old || !here) return no('this computer has no jobs key file', 404)
        await o.desk.change({ do: 'add', name: c.name, amountUsd: c.amountUsd, ...old, computers: [here.name] }, computers)
        await o.oldKey.remove()
      } else await o.desk.change(c, computers)
      log(`daemon: API KEYS changed by the owner: ${words(c)}`)
      return Response.json(await o.desk.view(await o.computers()), nostore)
    } catch (e) {
      // Only our own words: nothing that was sent.
      return e instanceof KeyChangeError ? no(e.message, 409) : no('that did not work: the API keys could not be written', 500)
    }
  }
}
