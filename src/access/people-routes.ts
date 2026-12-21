// The owner's side of people (access/people): who may talk with which agents.
//
//   GET  /api/people                    → { people: [{ id, name, role, agents: [{ id, name, displayName }], devices: [{ id, name, lastSeen }] }] }
//   POST /api/people                    { name, agents: [names], trust? }       → { person }   (trust: 'talk' | 'full', default 'talk')
//   POST /api/people/<id>               { name?, agents?: [names], trust? }     → { person }
//   POST /api/people/<id>/remove                                        → { ok, endedSessions }
//
// Owner only (requireOwner), and not this computer's loopback: a program or an agent here cannot widen who reaches an
// agent. Agent names in a request are resolved on the server to `{ id: BOT_ID, name }`; an unknown name is a 400.
// A person's devices follow a change at once (the gate reads the person on every request); their open chats end
// when the gate asks again, and a removed person's devices, sign-ins and push subscriptions go with them.

import { join } from 'node:path'
import { allSessions, authDir, loadAuth, type AuthState } from './auth-store.ts'
import { isTrustedHostHeader, type SeenTracker } from './device-requests.ts'
import { addPerson, dropPushFor, isPersonId, personAgentsNow, removePerson, updatePerson } from './people.ts'
import { readBotNames } from '../agents/names.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { DISPLAY_NAME_KEY } from '../agents/view.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { readFileSync } from 'node:fs'
import { createPushStore } from '../notifications/index.ts'
import { type Route } from '../commands/route-kit.ts'
import { requireOwner } from './require.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export type PeopleRouteOpts = {
  seeyouraiHome?: string
  seen?: SeenTracker
  /** Open terminals, chats: ended by session handle when a person's devices are removed. */
  terminals?: { closeHandle(handle: string, why: string): number }
  /** The daemon's live push service: a removed person's subscriptions leave its in-memory list at once. Absent: the file store is edited. */
  push?: { dropSessions(keys: readonly string[]): number }
  /** Extra Host names the dashboard is served on (SEEYOURAI_DASHBOARD_HOSTS). */
  extraHosts?: readonly string[]
  now?: () => number
  log?: (line: string) => void
}

const isJson = (req: Request) => (req.headers.get('content-type') ?? '').toLowerCase().split(';')[0]!.trim() === 'application/json'
const homeOf = (o: PeopleRouteOpts) => o.seeyouraiHome ?? defaultHarnessHome()

export function displayNameOf(home: string, name: string): string {
  try {
    const raw = parseEnvFile(readFileSync(join(home, 'bots', `${name}.env`), 'utf8'))[DISPLAY_NAME_KEY]
    return (raw ?? '').trim() || name
  } catch { return name }
}

/** The list the Access page draws. A person's agents that are gone are left out of `agents` (they are reached by nobody). */
export function peopleView(state: AuthState, home: string, seen?: SeenTracker): unknown[] {
  const bots = readBotNames(home)
  const lastSeen = new Map<string, number>()
  for (const [key, s] of allSessions(state)) {
    if (!s.person || !s.deviceId) continue
    const t = seen?.get(key)
    if (t !== undefined) lastSeen.set(s.deviceId, Math.max(t, lastSeen.get(s.deviceId) ?? 0))
  }
  return Object.values(state.people ?? {}).sort((a, b) => a.createdAt - b.createdAt).map(p => {
    const now = new Set(personAgentsNow(p, bots))
    return {
      id: p.id, name: p.name, role: p.role, ...(p.role === 'member' ? { trust: p.trust === 'full' ? 'full' : 'talk' } : {}),
      agents: p.agents.filter(a => now.has(a.name)).map(a => ({ id: a.id, name: a.name, displayName: displayNameOf(home, a.name) })),
      devices: Object.values(state.devices ?? {}).filter(d => d.personId === p.id).map(d => ({ id: d.id, name: d.name, lastSeen: lastSeen.get(d.id) ?? d.seenAt ?? null })),
    }
  })
}

export const peopleRoutes: Route<PeopleRouteOpts> = async (req, url, ctx, o) => {
  const p = url.pathname
  if (p !== '/api/people' && !p.startsWith('/api/people/')) return null
  const log = o.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const now = o.now ?? Date.now
  const dir = authDir(o.seeyouraiHome)
  const home = homeOf(o)

  // Who gets in is the owner's call: a signed-in owner browser, never a program on this computer.
  const notOwner = requireOwner(ctx)
  if (notOwner) {
    log(`daemon: PEOPLE call ${req.method} ${p} refused: ${ctx.via === 'loopback' ? 'a program on this machine' : 'no signed-in owner'}`)
    return notOwner
  }
  if (!isTrustedHostHeader(req.headers.get('host'), o.extraHosts)) return no('untrusted Host header: add this name to SEEYOURAI_DASHBOARD_HOSTS', 403)

  if (p === '/api/people') {
    if (req.method === 'GET') return Response.json({ people: peopleView(await loadAuth(dir), home, o.seen) }, nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    if (!isJson(req)) return no('send JSON', 415)
    const body = (await req.json().catch(() => null)) as { name?: unknown; agents?: unknown; trust?: unknown } | null
    const r = await addPerson(dir, { name: body?.name, agents: body?.agents, trust: body?.trust }, readBotNames(home), now())
    if (!r.ok) return no(r.error, r.status)
    log(`daemon: PEOPLE added ${r.person.id} with ${r.person.agents.length} agent(s)`)
    return Response.json({ person: r.person }, nostore)
  }

  const m = /^\/api\/people\/([^/]+?)(\/remove)?$/.exec(p)
  if (!m) return no('not found', 404)
  const id = decodeURIComponent(m[1]!)
  if (!isPersonId(id)) return no('no such person', 404)
  if (req.method !== 'POST') return no('POST only', 405)
  if (!isJson(req)) return no('send JSON', 415)

  if (m[2]) {
    const gone = await removePerson(dir, id)
    if (!gone) return no('no such person', 404)
    // Their open chats and every notification subscription of theirs end now, not at the next check.
    for (const handle of gone.endedHandles) o.terminals?.closeHandle(handle, 'signed out')
    const dropped = o.push ? o.push.dropSessions(gone.endedKeys) : dropPushFor(createPushStore(join(home, 'push')), gone.endedKeys)
    log(`daemon: PEOPLE removed ${id}: ${gone.endedSessions} device sign-in(s) ended, ${dropped} push subscription(s) dropped`)
    return Response.json({ ok: true, endedSessions: gone.endedSessions }, nostore)
  }

  const body = (await req.json().catch(() => null)) as { name?: unknown; agents?: unknown; trust?: unknown } | null
  if (body?.name === undefined && body?.agents === undefined && body?.trust === undefined) return no('send { name }, { agents: [names] } and/or { trust: "talk" | "full" }', 400)
  const r = await updatePerson(dir, id, { name: body?.name, agents: body?.agents, trust: body?.trust }, readBotNames(home), now())
  if (!r.ok) return no(r.error, r.status)
  // Their open chats are asked again at once (daemon: closeHandle ends them and re-asks the gate), so an agent taken away,
  // or a rename, is not waiting for the next sweep. The page reconnects and is judged like anyone else.
  for (const [, v] of allSessions(await loadAuth(dir))) if (v.person && v.personId === id && v.requestId) o.terminals?.closeHandle(v.requestId, 'your access changed')
  log(`daemon: PEOPLE changed ${id}`)
  return Response.json({ person: r.person }, nostore)
}
