// `seeyourai people …`: the owner's list of people who may talk with some agents (lib/access/people), as text.
// The owner check (a terminal, the PIN) is asked by the caller (cli/people.ts), as for `seeyourai auth`; these
// functions only do the work. A running dashboard reads the person on every request, so a change here takes
// effect on the person's next request.

import { join } from 'node:path'
import { authDir, loadAuth, type AuthState, type PersonRecord } from '../lib/access/auth-store.ts'
import { addPerson, parseTrust, setOwnerPerson, devicesOfPerson, dropPushFor, findPerson, personAgentsNow, removePerson, resolvePersonAgents, updatePerson } from '../lib/access/people.ts'
import { readBotNames } from '../lib/bot/bot-username.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { createPushStore } from './push.ts'

export type PeopleCliDeps = { seeyouraiHome?: string; now?: number }
export type Said = { ok: boolean; text: string }

const homeOf = (d: PeopleCliDeps) => d.seeyouraiHome ?? defaultHarnessHome()
const list = (v: string | undefined): string[] => (v ?? '').split(',').map(s => s.trim()).filter(Boolean)

/** A person by id or exact display name, or why not. */
export function personByRef(state: Pick<AuthState, 'people'>, ref: string): { ok: true; person: PersonRecord } | { ok: false; text: string } {
  const p = findPerson(state, ref)
  if (!p) return { ok: false, text: `No person '${ref.slice(0, 60)}'  (see: seeyourai people)\n` }
  if ('ambiguous' in p) return { ok: false, text: `More than one person is called '${ref.slice(0, 60)}': give the id (see: seeyourai people)\n` }
  return { ok: true, person: p }
}

/** `seeyourai people`: everyone, their agents and devices. */
export async function peopleList(deps: PeopleCliDeps = {}): Promise<string> {
  const state = await loadAuth(authDir(deps.seeyouraiHome))
  const people = Object.values(state.people ?? {}).sort((a, b) => a.createdAt - b.createdAt)
  if (!people.length) return 'No people yet. Make one with: seeyourai people add "Alex" --agents helperbot\n'
  const bots = readBotNames(homeOf(deps))
  const lines: string[] = []
  for (const p of people) {
    const now = new Set(personAgentsNow(p, bots))
    const agents = p.agents.map(a => (now.has(a.name) ? a.name : `${a.name} (gone: not reachable)`)).join(', ') || '(none)'
    const devices = devicesOfPerson(state, p.id)
    if (p.role === 'owner') { lines.push(`${p.name}  [owner]  ${p.id}`, '    the owner: named to agents on messages from an Owner sign-in; no agents list, no devices'); continue }
    lines.push(`${p.name}  [${p.role}]  ${p.id}`, `    trust: ${p.trust === 'full' ? 'same as the owner (full)' : 'talk only'}`, `    agents: ${agents}`, `    devices: ${devices.length ? devices.map(d => d.name).join(', ') : '(none yet)'}`)
  }
  lines.push('', 'Let a device in for someone with: seeyourai auth devices approve <code> --person <name or id>')
  return lines.join('\n') + '\n'
}

/** `seeyourai people add "Alex" --agents helperbot[,gardenbot]` */
export async function peopleAdd(name: string, agents: string | undefined, deps: PeopleCliDeps = {}, trust?: string): Promise<Said> {
  if (trust !== undefined && !parseTrust(trust)) return { ok: false, text: "Not added: --trust must be 'talk' or 'full'\n" }
  const r = await addPerson(authDir(deps.seeyouraiHome), { name, agents: list(agents), trust }, readBotNames(homeOf(deps)), deps.now)
  if (!r.ok) return { ok: false, text: `Not added: ${r.error}\n` }
  return { ok: true, text: `Added ${r.person.name} (${r.person.id}), who may talk with ${r.person.agents.map(a => a.name).join(', ')} and nothing else on this computer${r.person.trust === 'full' ? '; the agents act on their requests as on yours' : ''}.\nLet a device in for them with: seeyourai auth devices approve <code> --person ${JSON.stringify(r.person.name)}\n` }
}

/** `seeyourai people me "Casey"`: the owner's own person record, so their messages name them to the agent. */
export async function peopleMe(name: string, deps: PeopleCliDeps = {}): Promise<Said> {
  const r = await setOwnerPerson(authDir(deps.seeyouraiHome), name, deps.now)
  if (!r.ok) return { ok: false, text: `Not saved: ${r.error}\n` }
  return { ok: true, text: `${r.created ? 'Made' : 'Renamed'} the owner: ${r.person.name} (${r.person.id}). Messages typed after signing in as the owner (PIN, password, passkey, recovery code, or a device at Owner) now name ${r.person.name} to the agent. Devices at other levels stay unnamed.\n` }
}

/** `seeyourai people agents <person> --add a,b --remove c` */
export async function peopleAgents(ref: string, o: { add?: string; remove?: string }, deps: PeopleCliDeps = {}): Promise<Said> {
  const dir = authDir(deps.seeyouraiHome)
  const found = personByRef(await loadAuth(dir), ref)
  if (!found.ok) return found
  const add = list(o.add)
  const remove = new Set(list(o.remove))
  if (!add.length && !remove.size) return { ok: false, text: 'usage: seeyourai people agents <person> [--add a,b] [--remove c]\n' }
  // The new list: what they have now, less what goes, plus what is added; by name, resolved again against the computer.
  const names = [...found.person.agents.map(a => a.name).filter(n => !remove.has(n)), ...add.filter(n => !found.person.agents.some(a => a.name === n))]
  const bots = readBotNames(homeOf(deps))
  // An agent already on the person that is gone from the computer would make the whole list refuse: leave it out, say so.
  const keepable = names.filter(n => add.includes(n) || bots.some(b => b.name === n && !b.maintainer))
  const r = await updatePerson(dir, found.person.id, { agents: keepable }, bots, deps.now)
  if (!r.ok) return { ok: false, text: `Not changed: ${r.error}\n` }
  return { ok: true, text: `${r.person.name} may now talk with ${r.person.agents.map(a => a.name).join(', ') || 'no agents'}. Their devices follow at once.\n` }
}

/** `seeyourai people trust <person> talk|full`: whether the agents act on their requests as on the owner's. Never widens what their device can open. */
export async function peopleTrust(ref: string, level: string, deps: PeopleCliDeps = {}): Promise<Said> {
  const trust = parseTrust(level)
  if (!trust) return { ok: false, text: "usage: seeyourai people trust <person> talk|full\n" }
  const dir = authDir(deps.seeyouraiHome)
  const found = personByRef(await loadAuth(dir), ref)
  if (!found.ok) return found
  const r = await updatePerson(dir, found.person.id, { trust }, readBotNames(homeOf(deps)), deps.now)
  if (!r.ok) return { ok: false, text: `Not changed: ${r.error}\n` }
  return { ok: true, text: trust === 'full' ? `${r.person.name} is now trusted as you are: the agents act on their requests as on yours, on the agents you gave them. Their phone still opens only those agents and chats.\n` : `${r.person.name} is now talk only: the agents help them in conversation and check with you before anything outward-facing.\n` }
}

/** `seeyourai people rename <person> "Alex B"` */
export async function peopleRename(ref: string, name: string, deps: PeopleCliDeps = {}): Promise<Said> {
  const dir = authDir(deps.seeyouraiHome)
  const found = personByRef(await loadAuth(dir), ref)
  if (!found.ok) return found
  const r = await updatePerson(dir, found.person.id, { name }, readBotNames(homeOf(deps)), deps.now)
  return r.ok ? { ok: true, text: `Renamed to ${r.person.name}.\n` } : { ok: false, text: `Not renamed: ${r.error}\n` }
}

/** `seeyourai people remove <person>`: the person, and every device, session and push subscription of theirs. */
export async function peopleRemove(ref: string, deps: PeopleCliDeps = {}): Promise<Said> {
  const dir = authDir(deps.seeyouraiHome)
  const found = personByRef(await loadAuth(dir), ref)
  if (!found.ok) return found
  const gone = await removePerson(dir, found.person.id)
  if (!gone) return { ok: false, text: 'That person is already gone.\n' }
  const dropped = dropPushFor(createPushStore(join(homeOf(deps), 'push')), gone.endedKeys)
  return { ok: true, text: `Removed ${found.person.name}: ${gone.endedSessions} device sign-in(s) ended${dropped ? `, ${dropped} notification subscription(s) dropped` : ''}.\n` }
}

export { resolvePersonAgents }
