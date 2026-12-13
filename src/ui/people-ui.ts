// People on the Access page and the approval cards (docs/design/agent-scoped-access.md, sections 3.1 to 3.3), as
// pure functions so a test can hold every case without a DOM. The server decides everything; these only choose the
// words and say whether a choice is complete enough to send.

import type { GrantableScope, PersonInfo } from './api.ts'

/** What an approval gives the device: a level, a person that already exists, or a person made in the same step. */
export type ApprovalTarget =
  | { kind: 'level'; scope: GrantableScope }
  | { kind: 'person'; id: string }
  | { kind: 'new'; name: string; agents: string[] }

export const DEFAULT_TARGET: ApprovalTarget = { kind: 'level', scope: 'no-terminal' }

/** An agent the owner may give a person: its name (the address) and the name people see. */
export interface AgentChoice { name: string; displayName: string }

/** "Sign-in must be required": what the owner is told, and what the Access page warns when it is later turned off. */
export const NEED_SIGN_IN_TEXT = 'Turn on Require sign-in first: without it, any device on your network gets in without signing in, so a person\'s device would not be held to their agents.'
export const SIGN_IN_OFF_WARNING = 'Sign-in is off: devices approved for a person are not held to their agents.'

/** The sign-in-off warning is shown when sign-in is known to be anything but required. `undefined` = not read yet: no warning on a guess. */
export const showSignInOffWarning = (mode: 'off' | 'watch' | 'on' | undefined): boolean => mode !== undefined && mode !== 'on'

/** A person can be picked only while sign-in is required (the server refuses it otherwise: 409 `sign-in-off`). */
export const canApproveForPerson = (mode: 'off' | 'watch' | 'on' | undefined): boolean => mode === 'on'

/** "helperbot", "helperbot and gardenbot", "a, b and c". */
export function agentsLine(names: readonly string[]): string {
  if (names.length === 0) return 'no agents'
  if (names.length === 1) return names[0]!
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** A person's agents as the owner knows them: display names. */
export const personAgentNames = (p: Pick<PersonInfo, 'agents'>): string[] => p.agents.map(a => a.displayName || a.name)

/** Toggle one agent in a list of names, keeping the order they were picked in. */
export const toggleName = (list: readonly string[], name: string, on: boolean): string[] =>
  on ? (list.includes(name) ? [...list] : [...list, name]) : list.filter(n => n !== name)

/** Whether the choice is complete: a new person needs a name and at least one agent; an existing one needs to exist. */
export function targetReady(t: ApprovalTarget, people: readonly Pick<PersonInfo, 'id' | 'agents'>[] | null): boolean {
  if (t.kind === 'level') return true
  if (t.kind === 'new') return t.name.trim().length > 0 && t.agents.length > 0
  const p = people?.find(x => x.id === t.id)
  // The server refuses a person with no agents (400), so the button does not offer it.
  return !!p && p.agents.length > 0
}

/** The approve button: "Approve" for a level; "Let in for Alex (helperbot)" for a person. */
export function approveLabel(t: ApprovalTarget, people: readonly Pick<PersonInfo, 'id' | 'name' | 'agents'>[] | null, levelWord = 'Approve'): string {
  if (t.kind === 'level') return levelWord
  if (t.kind === 'new') return t.name.trim() ? `Let in for ${t.name.trim()}${t.agents.length ? ` (${agentsLine(t.agents)})` : ''}` : 'Let in for a new person'
  const p = people?.find(x => x.id === t.id)
  return p ? `Let in for ${p.name} (${agentsLine(personAgentNames(p))})` : 'Let in for a person'
}

/** The select's value for a target, and back (the Access page's compact row). */
export const targetValue = (t: ApprovalTarget): string => (t.kind === 'level' ? `level:${t.scope}` : t.kind === 'person' ? `person:${t.id}` : 'new')
export function targetFromValue(v: string, prev: ApprovalTarget): ApprovalTarget {
  if (v === 'new') return prev.kind === 'new' ? prev : { kind: 'new', name: '', agents: [] }
  if (v.startsWith('person:')) return { kind: 'person', id: v.slice('person:'.length) }
  const scope = v.slice('level:'.length)
  return scope === 'chat' || scope === 'full' || scope === 'no-terminal' ? { kind: 'level', scope } : DEFAULT_TARGET
}

/** What the card says when this browser already holds a person's session and asks again (the request's `heldPerson`). */
export const heldPersonNote = (name: string): string => `This device is signed in as ${name}. Approving it at a level gives it more than ${name} has.`

/** Confirm text for Remove person: how many devices it signs out. */
export function removeConfirmText(p: Pick<PersonInfo, 'name' | 'devices'>): string {
  const n = p.devices.length
  return `Remove ${p.name}? ${n === 0 ? 'No device is signed in for them.' : `This signs out ${n} device${n === 1 ? '' : 's'}, and ${p.name} can no longer reach any agent.`}`
}

/** The line under a person's name. */
export function personSummary(p: Pick<PersonInfo, 'role' | 'agents' | 'devices'>): string {
  const d = p.devices.length
  return `${p.role === 'owner' ? 'Owner · ' : ''}${agentsLine(personAgentNames(p))} · ${d === 0 ? 'no devices' : `${d} device${d === 1 ? '' : 's'}`}`
}

/** What a request that asks again from a device holding a person's session carries (design 3.3). */
export interface HeldPerson { id: string; name: string }
/** The server sends the person's id (`per_…`); its name comes from the people list when there is one ("a person" otherwise). An `{ id, name }` is read too. */
export const heldPersonOf = (r: { heldPerson?: unknown }, people?: readonly { id: string; name: string }[] | null): HeldPerson | null => {
  const h = r.heldPerson
  const id = typeof h === 'string' ? h : h && typeof (h as { id?: unknown }).id === 'string' ? (h as { id: string }).id : null
  if (!id || !/^per_[a-z2-7]{26}$/.test(id)) return null
  const given = typeof h === 'object' && h && typeof (h as { name?: unknown }).name === 'string' ? (h as { name: string }).name : null
  return { id, name: people?.find(p => p.id === id)?.name ?? given ?? 'a person' }
}

/** The target to start from: the held person when there is one (so a re-ask does not default to a level above them). */
export const startTarget = (held: HeldPerson | null): ApprovalTarget => (held ? { kind: 'person', id: held.id } : DEFAULT_TARGET)
