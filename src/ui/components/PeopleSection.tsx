// The People section of the Access page, and the pieces the approval cards share (design: agent-scoped-access.md, 3.3).
// A person is someone the owner lets talk with some agents and nothing else. Here: each person with their agents as
// checkboxes, their devices, Rename and Remove. The server (owner only) decides; this draws what it answered.

import { useState } from 'react'
import { api, type PersonInfo, type SessionInfo } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { personSummary, removeConfirmText, showSignInOffWarning, SIGN_IN_OFF_WARNING, toggleName, type AgentChoice } from '../people-ui.ts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ErrorBox, Loading } from './basics.tsx'
import { Section } from './Section.tsx'

/** Agent checkboxes: every agent of this computer, and any the person has that is no longer listed (so it can be taken away). */
export function AgentChecks({ agents, chosen, onToggle, disabled = false, label }: {
  agents: readonly AgentChoice[]; chosen: readonly string[]; onToggle: (name: string, on: boolean) => void; disabled?: boolean; label: string
}) {
  const extra = chosen.filter(n => !agents.some(a => a.name === n)).map(n => ({ name: n, displayName: n }))
  const all = [...agents, ...extra]
  if (all.length === 0) return <p className="tiny faint" data-testid="people-no-agents">There are no agents on this computer yet.</p>
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-x-4 gap-y-1">
      {all.map(a => (
        <label key={a.name} className="flex min-h-8 cursor-pointer items-center gap-1.5 small">
          <input type="checkbox" checked={chosen.includes(a.name)} disabled={disabled} onChange={e => onToggle(a.name, e.target.checked)} aria-label={`${a.displayName || a.name} for ${label}`} />
          <span>{a.displayName || a.name}</span>
        </label>
      ))}
    </div>
  )
}

/** "New person…": a name and the agents they may reach, made in the same step as the approval. */
export function NewPersonFields({ name, agentsChosen, agents, onName, onToggle, disabled = false }: {
  name: string; agentsChosen: readonly string[]; agents: readonly AgentChoice[]
  onName: (v: string) => void; onToggle: (agent: string, on: boolean) => void; disabled?: boolean
}) {
  return (
    <div className="flex flex-col gap-2" data-testid="new-person-fields">
      <Input aria-label="Person's name" placeholder="Name, for example Alex" maxLength={40} value={name} disabled={disabled} onChange={e => onName(e.target.value)} />
      <AgentChecks agents={agents} chosen={agentsChosen} onToggle={onToggle} disabled={disabled} label="the new person" />
    </div>
  )
}

export interface PeopleHandlers {
  setAgents: (id: string, agents: string[]) => Promise<void>
  rename: (id: string, name: string) => Promise<void>
  setTrust: (id: string, trust: 'talk' | 'full') => Promise<void>
  remove: (id: string) => Promise<void>
  /** Sign a person's device out (its session handle, from the devices list). */
  signOutDevice: (handle: string) => Promise<void>
  renameDevice: (deviceId: string, name: string) => Promise<void>
}

/** The section, drawn from what is known (a test draws it; PeopleSection reads it). */
export function PeopleSectionView({ people, agents, signIn, handlers, sessions = [], error, busy = null }: {
  people: PersonInfo[] | null
  agents: readonly AgentChoice[]
  /** `access.signIn` / the devices list's sign-in mode; undefined until read. */
  signIn: 'off' | 'watch' | 'on' | undefined
  handlers?: PeopleHandlers
  /** The signed-in sessions, to find a person's device's sign-out handle. */
  sessions?: readonly SessionInfo[]
  error?: string | null
  busy?: string | null
}) {
  return (
    <Section title="People">
      <Card className="gap-3 px-4" data-testid="people-section">
        <p className="tiny faint">A person talks with the agents you pick and nothing else: no pages, no settings, no Terminal. Approve a device “for a person” when it asks to sign in.</p>
        {showSignInOffWarning(signIn) && <p className="small access-err" role="alert" data-testid="people-signin-off">{SIGN_IN_OFF_WARNING}</p>}
        {error && <ErrorBox error={error} />}
        {!people && !error && <Loading what="Loading people" />}
        {people && people.length === 0 && <p className="muted small" data-testid="people-none">No one yet. Approve a device “for a person” to add the first.</p>}
        {people?.map(p => <PersonCard key={p.id} p={p} agents={agents} handlers={handlers} sessions={sessions} busy={busy === p.id} />)}
      </Card>
    </Section>
  )
}

function PersonCard({ p, agents, handlers, sessions, busy }: { p: PersonInfo; agents: readonly AgentChoice[]; handlers?: PeopleHandlers; sessions: readonly SessionInfo[]; busy: boolean }) {
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(p.name)
  const [err, setErr] = useState<string | null>(null)
  const run = async (f: () => Promise<void>) => { setErr(null); try { await f() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } }
  const chosen = p.agents.map(a => a.name)
  return (
    <div className="access-row flex-col items-stretch gap-2" data-testid="person-card" data-person={p.id}>
      <div className="flex flex-wrap items-center gap-2">
        {renaming
          ? <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); const n = draft.trim(); if (!n || n === p.name) { setRenaming(false); return } void run(async () => { await handlers?.rename(p.id, n); setRenaming(false) }) }}>
              <Input aria-label="Person's name" className="h-8 max-w-[14rem]" maxLength={40} autoFocus value={draft} onChange={e => setDraft(e.target.value)} />
              <Button type="submit" size="sm" disabled={busy}>Save</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => { setRenaming(false); setDraft(p.name) }}>Cancel</Button>
            </form>
          : <span className="small flex-[1_1_220px]"><strong>{p.name}</strong><br /><span className="muted" data-testid="person-summary">{personSummary(p)}</span></span>}
        {!renaming && handlers && <Button variant="outline" size="sm" disabled={busy} onClick={() => { setDraft(p.name); setRenaming(true) }}>Rename</Button>}
        {handlers && p.role === 'member' && (
          <Button variant="outline" size="sm" disabled={busy} data-testid="person-remove"
            onClick={() => { if (confirm(removeConfirmText(p))) void run(() => handlers.remove(p.id)) }}>Remove person</Button>
        )}
      </div>
      {p.role === 'member' && (
        <AgentChecks agents={agents} chosen={chosen} disabled={busy || !handlers} label={p.name}
          onToggle={(name, on) => void run(() => handlers!.setAgents(p.id, toggleName(chosen, name, on)))} />
      )}
      {p.role === 'member' && <TrustChoice p={p} disabled={busy || !handlers} onPick={t => void run(() => handlers!.setTrust(p.id, t))} />}
      {p.devices.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={`${p.name}'s devices`}>
          {p.devices.map(d => {
            const handle = sessions.find(s => s.deviceId === d.id)?.id
            return <PersonDeviceRow key={d.id} id={d.id} name={d.name} lastSeen={d.lastSeen} handle={handle} handlers={handlers} busy={busy} onError={setErr} />
          })}
        </ul>
      )}
      {p.devices.length === 0 && p.role === 'member' && <p className="tiny faint">No device yet. {chosen.length === 1 ? 'This agent is' : 'These agents are'} reached only from a device approved for {p.name}.</p>}
      {err && <p className="small access-err" role="alert">{err}</p>}
    </div>
  )
}

/** Two plain choices: what the agents do with this person's asks. It never changes what their phone can open. */
function TrustChoice({ p, disabled, onPick }: { p: PersonInfo; disabled: boolean; onPick: (t: 'talk' | 'full') => void }) {
  const cur = p.trust === 'full' ? 'full' : 'talk'
  return (
    <div role="radiogroup" aria-label={`How much the agents trust ${p.name}`} className="flex flex-col gap-1" data-testid="person-trust">
      <label className="flex cursor-pointer items-start gap-1.5 small">
        <input type="radio" name={`trust-${p.id}`} checked={cur === 'talk'} disabled={disabled} onChange={() => onPick('talk')} />
        <span><strong>Talk only</strong><br /><span className="muted tiny">The agent helps in conversation and checks with you before anything outward-facing or hard to undo.</span></span>
      </label>
      <label className="flex cursor-pointer items-start gap-1.5 small">
        <input type="radio" name={`trust-${p.id}`} checked={cur === 'full'} disabled={disabled} onChange={() => onPick('full')} />
        <span><strong>Same as me</strong><br /><span className="muted tiny">The agent acts on their requests as it would on yours, on the agents you give them. Their phone still opens only those agents and chats, but the agent can do anything for them that it can do for you, short of changing who gets in.</span></span>
      </label>
    </div>
  )
}

function PersonDeviceRow({ id, name, lastSeen, handle, handlers, busy, onError }: { id: string; name: string; lastSeen: number | null; handle?: string; handlers?: PeopleHandlers; busy: boolean; onError: (e: string | null) => void }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const run = async (f: () => Promise<void>) => { onError(null); try { await f() } catch (e) { onError(e instanceof Error ? e.message : String(e)) } }
  return (
    <li className="flex flex-wrap items-center gap-2 small" data-testid="person-device">
      {editing
        ? <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); const n = draft.trim(); if (!n || n === name) { setEditing(false); return } void run(async () => { await handlers?.renameDevice(id, n); setEditing(false) }) }}>
            <Input aria-label="Device name" className="h-7 max-w-[14rem]" maxLength={40} autoFocus value={draft} onChange={e => setDraft(e.target.value)} />
            <Button type="submit" size="sm">Save</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setEditing(false); setDraft(name) }}>Cancel</Button>
          </form>
        : <span className="flex-[1_1_180px]">{name}{lastSeen ? <span className="muted"> · seen {new Date(lastSeen).toLocaleDateString()}</span> : null}</span>}
      {!editing && handlers && <Button variant="link" size="sm" className="h-auto p-0 text-xs" disabled={busy} onClick={() => { setDraft(name); setEditing(true) }}>Rename</Button>}
      {handlers && <Button variant="outline" size="sm" disabled={busy || !handle} title={handle ? undefined : 'Already signed out'} onClick={() => { if (handle) void run(() => handlers.signOutDevice(handle)) }}>Sign out</Button>}
    </li>
  )
}

/** The agents of this computer an owner may give a person (local ones: a person reaches only this computer's agents). */
export function useAgentChoices(): AgentChoice[] {
  const bots = usePoll(() => api.bots(), 30_000)
  return (bots.data?.bots ?? []).filter(b => !b.remote && !b.bot.includes('@')).map(b => ({ name: b.bot, displayName: (b as { displayName?: string | null }).displayName?.trim() || b.bot }))
}

/** The People section with the owner's actions. The reads (people, agents) are the page's, shared with the approval rows. */
export function PeopleSection({ people, agents, error, reload, signIn, sessions, onChanged }: {
  people: PersonInfo[] | null; agents: readonly AgentChoice[]; error?: string | null; reload: () => void
  signIn: 'off' | 'watch' | 'on' | undefined; sessions?: readonly SessionInfo[]; onChanged?: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const done = async (id: string, f: () => Promise<unknown>) => {
    setBusy(id)
    try { await f() } finally { setBusy(null); reload(); onChanged?.() }
  }
  const handlers: PeopleHandlers = {
    setAgents: (id, names) => done(id, () => api.personUpdate(id, { agents: names })),
    rename: (id, name) => done(id, () => api.personUpdate(id, { name })),
    setTrust: (id, trust) => done(id, () => api.personUpdate(id, { trust })),
    remove: id => done(id, () => api.personRemove(id)),
    signOutDevice: handle => done('', () => api.deviceRevoke(handle)),
    renameDevice: (deviceId, name) => done('', () => api.deviceRename(deviceId, name)),
  }
  return <PeopleSectionView people={people} agents={agents} signIn={signIn} sessions={sessions ?? []} handlers={handlers} error={error ?? null} busy={busy} />
}
