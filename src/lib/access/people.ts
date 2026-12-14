// PEOPLE: someone the owner lets in to talk with some agents (docs/design/agent-scoped-access.md).
//
// A person is a record in auth.json (`people`), made and changed only by the owner (routes and commands
// that ask for the owner first; nothing here decides who may call). A device is approved FOR a person
// (device-requests 'approved-member'); its sign-in lives in `personSessions`, and the gate derives the
// 'member' level from the person on every request, so changing the person's agents, or removing the
// person, takes effect on the next request.
//
// - The id is made here (newPersonId), from 128 random bits, never from anything a device sends.
// - Agents are bound by their permanent id (BOT_ID), with the name beside it for routing and display. An
//   agent removed and made again under the same name has a new id, so the person does not reach it until
//   the owner adds it. An agent with no BOT_ID cannot be added. Only agents on this computer.

import { readBotNames } from '../bot/bot-username.ts'
import type { BotNames } from '../bot/bot-resolve.ts'
import { updateAuth, type AuthState, type PersonRecord } from './auth-store.ts'
import { cleanDeviceName } from './devices.ts'

export const PERSON_ID_RE = /^per_[a-z2-7]{26}$/
export const MAX_PEOPLE = 50
export const MAX_PERSON_AGENTS = 20
// A literal, not DEVICE_NAME_MAX: devices.ts and this file import each other, and reading that constant here at load time
// throws when devices.ts is loaded first. tests/people.test.ts checks the two stay equal.
export const PERSON_NAME_MAX = 40

/** Why approving a device for a person needs sign-in on: without it, the network lets anyone in and a person's device would not be held to their agents. */
export const SIGN_IN_OFF_FOR_PERSON = "Turn on Require sign-in first: without it, any device on your network gets in without signing in, so a person's device would not be held to their agents."

/**
 * Why sign-in may not be turned off, or to watch, while a member's device is signed in: with it off the network, not the
 * person's agents, holds a device, and a member who clears their cookies would be let in with full access. Null when nothing
 * stands in the way. The owner's fix: remove the member's devices first, or remove the person.
 */
export function whyNotRelaxSignIn(s: Pick<AuthState, 'people' | 'personSessions'>, now = Date.now()): string | null {
  const live = Object.values(s.personSessions ?? {}).filter(v => v.expiresAt > now && s.people?.[v.personId]?.role === 'member')
  if (!live.length) return null
  const names = [...new Set(live.map(v => s.people![v.personId]!.name))]
  return `Sign-in must stay on while ${names.join(', ')} ${names.length === 1 ? 'has a device' : 'have devices'} signed in: with it off, any device on your network gets in without signing in, and a member who clears their cookies would get full access. First remove the member's devices (seeyourai people), or remove the person.`
}

const B32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** A fresh person id: "per_" and 26 base32 characters, 128 random bits. THE generator: nothing else makes one. */
export function newPersonId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let bits = 0
  let acc = 0
  let out = ''
  for (const b of bytes) {
    acc = (acc << 8) | b
    bits += 8
    while (bits >= 5) {
      out += B32[(acc >>> (bits - 5)) & 31]
      bits -= 5
    }
    acc &= (1 << bits) - 1
  }
  if (bits > 0) out += B32[(acc << (5 - bits)) & 31]
  return `per_${out}`
}

/** A trust level from outside (a request body, a flag): 'talk' or 'full', or undefined when it is neither. */
export const parseTrust = (v: unknown): PersonRecord['trust'] => (v === 'talk' || v === 'full' ? v : undefined)

export const isPersonId = (v: unknown): v is string => typeof v === 'string' && PERSON_ID_RE.test(v)

/** A display name, cleaned like a device name (letters, digits, spaces and a few marks, at most 40). Empty = not usable. */
export const cleanPersonName = (v: unknown): string => cleanDeviceName(v)

export type PersonError = { ok: false; error: string; status: 400 | 404 | 409 }
export type PersonOk<T> = { ok: true } & T
const bad = (error: string, status: PersonError['status'] = 400): PersonError => ({ ok: false, error, status })

/**
 * The agents (by name) as `{ id: BOT_ID, name }`, from the declarations on this computer. Refuses an unknown
 * agent, one on another computer (`name@host`), one with no BOT_ID, a duplicate, and more than 20.
 */
export function resolvePersonAgents(names: unknown, bots: readonly BotNames[]): PersonOk<{ agents: PersonRecord['agents'] }> | PersonError {
  if (!Array.isArray(names) || names.some(n => typeof n !== 'string')) return bad('agents must be a list of agent names')
  const out: PersonRecord['agents'] = []
  for (const raw of names as string[]) {
    const name = raw.trim()
    if (name.includes('@')) return bad(`'${name}' is an agent on another computer: only agents on this computer can be given to a person`)
    const bot = bots.find(b => b.name === name)
    if (!bot) return bad(`unknown agent '${name}'`)
    if (bot.maintainer) return bad(`'${name}' is this computer's Maintainer, which only the owner can talk to`)
    if (!bot.id) return bad(`agent '${name}' has no permanent id yet: run seeyourai update (or seeyourai doctor), then try again`)
    if (!out.some(a => a.id === bot.id)) out.push({ id: bot.id, name: bot.name })
  }
  if (out.length > MAX_PERSON_AGENTS) return bad(`at most ${MAX_PERSON_AGENTS} agents per person`)
  return { ok: true, agents: out }
}

/** The person by id, or by exact display name when only one person has it. */
export function findPerson(s: Pick<AuthState, 'people'>, ref: string): PersonRecord | { ambiguous: true } | undefined {
  const people = s.people ?? {}
  if (Object.hasOwn(people, ref)) return people[ref]
  const named = Object.values(people).filter(p => p.name === ref)
  return named.length > 1 ? { ambiguous: true } : named[0]
}

/**
 * The names of the person's agents that are still the SAME agents: the declaration is there and its BOT_ID is
 * the one the person was given. An agent removed, or made again under the same name, is not here.
 */
export function personAgentsNow(person: Pick<PersonRecord, 'agents'>, bots: readonly BotNames[]): string[] {
  // The Maintainer is the owner's alone: a person record that names it (an old one, or one edited by hand) does not reach it.
  return person.agents.filter(a => bots.some(b => b.name === a.name && b.id === a.id && !b.maintainer)).map(a => a.name)
}

/** The same, reading the declarations under this seeyourai home. */
export const personAgentNamesNow = (person: Pick<PersonRecord, 'agents'>, home: string): string[] => personAgentsNow(person, readBotNames(home))

/** Make a member. `bots`: the declarations on this computer (readBotNames(home)). */
export async function addPerson(dir: string, input: { name: unknown; agents: unknown; trust?: unknown }, bots: readonly BotNames[], now = Date.now()): Promise<PersonOk<{ person: PersonRecord }> | PersonError> {
  const name = cleanPersonName(input.name)
  if (!name) return bad(`a person needs a name (letters, digits and spaces, at most ${PERSON_NAME_MAX})`)
  const trust = input.trust === undefined ? 'talk' : parseTrust(input.trust)
  if (!trust) return bad("trust must be 'talk' or 'full'")
  const agents = resolvePersonAgents(input.agents, bots)
  if (!agents.ok) return agents
  if (agents.agents.length === 0) return bad('a person needs at least one agent')
  let out: PersonOk<{ person: PersonRecord }> | PersonError = bad('not saved')
  await updateAuth(dir, s => {
    const people = s.people ?? {}
    if (Object.keys(people).length >= MAX_PEOPLE) { out = bad(`at most ${MAX_PEOPLE} people`, 409); return null }
    if (Object.values(people).some(p => p.name === name)) { out = bad(`there is already a person called '${name}'`, 409); return null }
    let id = newPersonId()
    while (Object.hasOwn(people, id)) id = newPersonId()
    const person: PersonRecord = { id, name, role: 'member', trust, agents: agents.agents, createdAt: now, updatedAt: now }
    out = { ok: true, person }
    return { ...s, people: { ...people, [id]: person } }
  })
  return out
}

/**
 * The owner's own person record: the one `owner` person, who has no agents and no devices (only members have devices).
 * It exists so the owner's messages can name them (person_id, person, role=owner) in the agent's envelope. Made once; asked
 * again it renames. Never a way in: the gate treats an `owner` person as no session, and nothing mints a session for one.
 */
export async function setOwnerPerson(dir: string, nameIn: unknown, now = Date.now()): Promise<PersonOk<{ person: PersonRecord; created: boolean }> | PersonError> {
  const name = cleanPersonName(nameIn)
  if (!name) return bad(`a person needs a name (letters, digits and spaces, at most ${PERSON_NAME_MAX})`)
  let out: PersonOk<{ person: PersonRecord; created: boolean }> | PersonError = bad('not saved')
  await updateAuth(dir, s => {
    const people = s.people ?? {}
    const was = Object.values(people).find(p => p.role === 'owner')
    if (Object.values(people).some(p => p.id !== was?.id && p.name === name)) { out = bad(`there is already a person called '${name}'`, 409); return null }
    if (was) {
      const person: PersonRecord = { ...was, name, updatedAt: now }
      out = { ok: true, person, created: false }
      return { ...s, people: { ...people, [was.id]: person } }
    }
    if (Object.keys(people).length >= MAX_PEOPLE) { out = bad(`at most ${MAX_PEOPLE} people`, 409); return null }
    let id = newPersonId()
    while (Object.hasOwn(people, id)) id = newPersonId()
    const person: PersonRecord = { id, name, role: 'owner', agents: [], createdAt: now, updatedAt: now }
    out = { ok: true, person, created: true }
    return { ...s, people: { ...people, [id]: person } }
  })
  return out
}

/** The owner's person record, if one was made. */
export const ownerPerson = (s: Pick<AuthState, 'people'>): PersonRecord | undefined => Object.values(s.people ?? {}).find(p => p.role === 'owner')

/** Rename a person and/or set their agents (the whole new list). Devices follow at once: the gate reads the person on every request. */
export async function updatePerson(dir: string, id: string, change: { name?: unknown; agents?: unknown; trust?: unknown }, bots: readonly BotNames[], now = Date.now()): Promise<PersonOk<{ person: PersonRecord }> | PersonError> {
  if (!isPersonId(id)) return bad('no such person', 404)
  const name = change.name === undefined ? undefined : cleanPersonName(change.name)
  if (name === '') return bad(`a person needs a name (letters, digits and spaces, at most ${PERSON_NAME_MAX})`)
  const trust = change.trust === undefined ? undefined : parseTrust(change.trust)
  if (change.trust !== undefined && !trust) return bad("trust must be 'talk' or 'full'")
  let agents: PersonRecord['agents'] | undefined
  if (change.agents !== undefined) {
    const r = resolvePersonAgents(change.agents, bots)
    if (!r.ok) return r
    agents = r.agents
  }
  let out: PersonOk<{ person: PersonRecord }> | PersonError = bad('no such person', 404)
  await updateAuth(dir, s => {
    const was = Object.hasOwn(s.people ?? {}, id) ? s.people![id] : undefined
    if (!was) return null
    // An owner person names the owner; it has no agents to give (the owner reaches everything already).
    if (was.role === 'owner' && agents !== undefined) { out = bad('the owner has no agent list: it reaches every agent already', 400); return null }
    if (name !== undefined && Object.values(s.people!).some(p => p.id !== id && p.name === name)) { out = bad(`there is already a person called '${name}'`, 409); return null }
    if (was.role === 'owner' && trust !== undefined) { out = bad('the owner needs no trust setting: the agent already acts on the owner\'s asks', 400); return null }
    const person: PersonRecord = { ...was, ...(name !== undefined ? { name } : {}), ...(agents ? { agents } : {}), ...(trust ? { trust } : {}), updatedAt: now }
    out = { ok: true, person }
    return { ...s, people: { ...s.people, [id]: person } }
  })
  return out
}

export type RemovedPerson = {
  /** How many person sessions ended. */
  endedSessions: number
  /** The keys (token digests) of those sessions: what a push subscription or an open socket is tied to. */
  endedKeys: string[]
  /** Their public handles (the request ids): what an open chat or terminal is tied to. */
  endedHandles: string[]
  /** The device records removed with them. */
  removedDevices: string[]
}

/**
 * Remove a person, and with them every device approved for them: its record, its sessions. Null when there is no such
 * person. Push subscriptions (kept in the push store, not here) are dropped by `dropPushFor` with the keys returned.
 */
export async function removePerson(dir: string, id: string): Promise<RemovedPerson | null> {
  if (!isPersonId(id)) return null
  let out: RemovedPerson | null = null
  await updateAuth(dir, s => {
    if (!Object.hasOwn(s.people ?? {}, id)) return null
    const { [id]: _, ...people } = s.people!
    const deviceIds = new Set(Object.values(s.devices ?? {}).filter(d => d.personId === id).map(d => d.id))
    const sessions = Object.entries(s.personSessions ?? {})
    const ended = sessions.filter(([, v]) => v.personId === id || deviceIds.has(v.deviceId))
    for (const [, v] of ended) deviceIds.add(v.deviceId)
    out = { endedSessions: ended.length, endedKeys: ended.map(([k]) => k), endedHandles: ended.map(([, v]) => v.requestId), removedDevices: [...deviceIds] }
    return {
      ...s,
      people,
      devices: Object.fromEntries(Object.entries(s.devices ?? {}).filter(([k]) => !deviceIds.has(k))),
      personSessions: Object.fromEntries(sessions.filter(([k]) => !ended.some(([e]) => e === k))),
    }
  })
  return out
}

/** Drop the push subscriptions made by these sessions (the keys removePerson returns). Returns how many were dropped. */
export function dropPushFor(store: { list(): { endpoint: string; session?: string }[]; remove(endpoint: string): boolean }, keys: readonly string[]): number {
  const gone = new Set(keys)
  let n = 0
  for (const sub of store.list()) if (sub.session && gone.has(sub.session) && store.remove(sub.endpoint)) n++
  return n
}

/** The devices approved for this person, for a listing: their id, name and when they were approved. */
export function devicesOfPerson(s: AuthState, personId: string): { id: string; name: string; createdAt: number }[] {
  return Object.values(s.devices ?? {}).filter(d => d.personId === personId).map(d => ({ id: d.id, name: d.name, createdAt: d.createdAt }))
}
