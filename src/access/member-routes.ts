// What a member (a person's device, access/people) asks about itself:
//
//   GET /api/me → {
//     person: { id, name, role } | null,
//     agents: [{ name, displayName, picture, running, thread, read? }],   read: how far they read it, on any of their devices
//     voice: { transcribe, speak },
//     push: { publicKey }
//   }
//
// This is the one list of agents a member ever gets: only the agents the gate says the person may reach right now
// (ctx.person, from the gate, never the request), so nothing else on this computer is named. It also answers anyone
// else signed in (`person: null`, `agents: []`), so the page can ask it unconditionally.
//
// The member allowlist (access/member-policy) lets this one GET through; every other path is passed on.

import { botRefs } from '../agents/index.ts'
import { pictureImage } from '../pictures/index.ts'
import type { VoiceService } from '../voice/index.ts'
import { displayNameOf } from './people-routes.ts'
import { type PushService, readMarksOf } from '../notifications/index.ts'
import { homeOf, knownBots, type Route } from '../commands/route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export type MemberRouteOpts = {
  botsDir?: string
  seeyouraiHome?: string
  hasSession: (session: string) => Promise<boolean>
  voice: VoiceService
  push: PushService
}

const readOf = (home: string, person: string, agent: string): { read?: { id: string; ts: string } } => {
  const m = readMarksOf(home).of(person, agent, person)
  return m ? { read: { id: m.id, ts: m.ts } } : {}
}

export const memberRoutes: Route<MemberRouteOpts> = async (req, url, ctx, o) => {
  if (url.pathname !== '/api/me') return null
  if (req.method !== 'GET') return no('GET only', 405)
  const a = o.voice.availability()
  const voice = { transcribe: a.transcribe.ok, speak: a.speak.ok }
  const push = { publicKey: o.push.publicKey() }
  const person = ctx.scope === 'member' ? ctx.person : undefined
  if (!person) return Response.json({ person: null, agents: [], voice, push }, nostore)
  const home = homeOf(o)
  const mine = new Set(person.agents)
  const refs = (await botRefs(knownBots(o))).filter(r => mine.has(r.name))
  const agents = await Promise.all(refs.map(async r => ({
    name: r.name,
    displayName: displayNameOf(home, r.name),
    picture: (await pictureImage(r.dir).catch(() => null)) !== null,
    running: await o.hasSession(r.session).catch(() => false),
    thread: person.id,
    ...readOf(home, person.id, r.name),
  })))
  // The role is the person's record's; a member is always 'member' here.
  return Response.json({ person: { id: person.id, name: person.name, role: 'member' as const }, agents, voice, push }, nostore)
}
