// The dashboard's side of setting up speech to text. Same gate as the bot admin
// routes (full access only), behind the same Host/Origin guard.

import { hostname } from 'node:os'
import { SpeechSetupError, type SpeechSetup } from '../lib/voice/speech-setup.ts'
import { errorText, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

const ROUTES: Record<string, 'GET' | 'POST'> = { '/api/speech': 'GET', '/api/speech/setup': 'POST', '/api/speech/cancel': 'POST' }

export async function speechRoutes(req: Request, url: URL, ctx: RouteCtx, setup: SpeechSetup): Promise<Response | null> {
  const method = ROUTES[url.pathname]
  if (!method) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (req.method !== method) return no(`${method} only`, 405)
  const now = (status = 200) => Response.json({ host: hostname().split('.')[0], ...setup.status() }, { status, ...nostore })
  try {
    if (url.pathname === '/api/speech') return now()
    if (url.pathname === '/api/speech/cancel') return setup.cancel() ? now() : no('no setup of this page is running', 409)
    setup.start()
    return now(202)
  } catch (e) {
    if (e instanceof SpeechSetupError) return no(e.message, 409, e.fix ? { fix: e.fix } : {})
    return no(errorText(e), 500)
  }
}
