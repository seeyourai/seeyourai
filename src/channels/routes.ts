// /api/channels-check: whether Claude Code's channels work on this computer, and how ALL agents
// here get their messages (channels-check.ts). Read by a Full session; changed by the owner's own
// hand only (the same rule as the dashboard's login service). The check takes a few seconds, so a
// POST starts it and returns, and the page asks again until `running` is false.

import { checkText, type ChannelsCheckState } from './check.ts'
import { readChannelsCheck, readComputerDelivery, writeComputerDelivery } from './check-file.ts'
import { checkChannels, type ProbeDeps } from './probe.ts'
import { errorText } from '../commands/route-kit.ts'
import { isOwnerSession, requireFull, requireOwner, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'


const running = new Map<string, Promise<unknown>>()

export async function channelsCheckRoute(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome: string; harnessDir: string; probe?: Partial<ProbeDeps> }): Promise<Response | null> {
  if (url.pathname !== '/api/channels-check') return null
  const refused = requireFull(ctx.access) ?? (req.method === 'POST' ? requireOwner(ctx) : null)
  if (refused) return refused
  if (req.method !== 'GET' && req.method !== 'POST') return no('GET or POST only', 405)
  try {
    if (req.method === 'POST') {
      const body = (await req.json().catch(() => null)) as { check?: unknown; delivery?: unknown } | null
      if (body?.delivery !== undefined) {
        if (body.delivery !== 'auto' && body.delivery !== 'channels' && body.delivery !== 'typed') return no('delivery is auto, channels or typed', 400)
        await writeComputerDelivery(o.seeyouraiHome, body.delivery)
      } else if (body?.check === true) {
        if (!running.has(o.seeyouraiHome)) {
          const p = checkChannels({ ...o.probe, seeyouraiHome: o.seeyouraiHome, harnessDir: o.harnessDir }).finally(() => running.delete(o.seeyouraiHome))
          running.set(o.seeyouraiHome, p)
          p.catch(() => {})
        }
      } else return no('send { check: true } or { delivery: "auto" | "channels" | "typed" }', 400)
    }
    const check = readChannelsCheck(o.seeyouraiHome)
    const state: ChannelsCheckState = { check, text: checkText(check, Date.now()), delivery: readComputerDelivery(o.seeyouraiHome), running: running.has(o.seeyouraiHome), isOwner: isOwnerSession(ctx) }
    return Response.json(state, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}
