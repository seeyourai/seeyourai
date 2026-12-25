// "Rename" on a computer's page: what this dashboard calls a computer (computers/view.ts), kept here by the machine.
//   GET  /api/computer-names                  { names }: the given names, by machine
//   POST /api/computer-names {computer, name} give one (any name the computer goes by; an empty name = its host name again)
// The owner's own signed-in session alone renames. The names are words for this dashboard's pages: nothing is sent anywhere,
// and no link, address or command changes.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isHostCall, requireOwnerSession, type RouteCtx } from '../access/index.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { failed, homeOf, type Route } from '../commands/route-kit.ts'
import { checkGivenName, findMachine, type GivenNames, machines, type MachineWorker } from './view.ts'
import type { RemoteServices } from './index.ts'

export interface ComputerNameRouteOpts {
  seeyouraiHome?: string
  remote: Pick<RemoteServices, 'computers'>
  /** The enrolled workers, with the machine each is (the workers module's, handed in). */
  workers: () => Promise<readonly MachineWorker[]>
}

const fileIn = (home: string): string => join(home, 'computer-names.json')

export function readComputerNames(home: string): GivenNames {
  try {
    const o = JSON.parse(readFileSync(fileIn(home), 'utf8')) as { names?: unknown }
    if (!o.names || typeof o.names !== 'object') return {}
    return Object.fromEntries(Object.entries(o.names).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

// One change at a time: two renames must not both find the name free, or undo each other.
let queue: Promise<unknown> = Promise.resolve()
const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
  const next = queue.then(work, work)
  queue = next
  return next
}

export const computerNameRoutes: Route<ComputerNameRouteOpts> = async (req, url, ctx: RouteCtx, o) => {
  if (url.pathname !== '/api/computer-names') return null
  if (ctx.via === 'host' || isHostCall(req)) return no("only this computer's own dashboard can see or change what it calls computers", 403)
  if (ctx.scope === 'member' || ctx.person) return no('only the owner can see or change this', 403)
  const home = homeOf(o)
  try {
    // Read by whoever may read the computers list (access/scope-policy.ts); a rename is the owner's.
    if (req.method === 'GET') return Response.json({ names: readComputerNames(home) }, nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    const body = (await req.json().catch(() => null)) as { computer?: unknown; name?: unknown } | null
    const computer = typeof body?.computer === 'string' ? body.computer.trim() : ''
    const typed = typeof body?.name === 'string' ? body.name : null
    if (!computer || typed === null) return no('computer and name required', 400)
    return await inTurn(async () => {
      const names = readComputerNames(home)
      const all = machines((await o.remote.computers.get()).peers, await o.workers(), names)
      const of = findMachine(all, computer)
      if (!of) return no(`no computer called ${computer} is known here`, 404)
      const checked = checkGivenName(all, of, typed)
      if ('error' in checked) return no(checked.error, 409)
      await writeFileAtomic(fileIn(home), `${JSON.stringify({ names: { ...names, [of.key]: checked.name } })}\n`, { mode: 0o600 })
      return Response.json({ ok: true, name: checked.name || of.host }, nostore)
    })
  } catch (err) {
    return failed(err)
  }
}
