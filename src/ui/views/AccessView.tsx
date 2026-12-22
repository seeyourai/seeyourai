// /access — who may use this dashboard.
//
//   - device requests: browsers that asked the owner for access from /login;
//     approve or deny, and the signed-in sessions, with Revoke.
//   - approved devices: each by its display name (Edit renames it; the id never changes), its
//     short id, when it was approved and when it was last seen.
//   - short sign-in devices: addresses whose sign-ins last 2 hours.
//
// Reached only with full access (loopback / tailnet / trusted, or a session).
//
// Never throws while rendering: every value from the server is treated as
// possibly missing.

import { useEffect, useState } from 'react'
import { GRANTABLE_LEVELS, levelOf } from '../access-levels.ts'
import { LevelName } from '../components/LevelName.tsx'
import type { PersonInfo } from '../api.ts'
import { api, type DeviceKeyInfo, type DeviceRequestInfo, type DevicesState, type SessionInfo, type SessionScope, type ShortSignInInfo, type SignInInfo, type TlsInfo } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { refreshDeviceNames } from '../device-names.ts'
import { shortDeviceId } from '../../access/view.ts'
import { Section } from '../components/Section.tsx'
import { Link } from '../components/bot-parts.tsx'
import { AccessBanner, useAccess } from '../components/AccessBanner.tsx'
import { AddPasskey } from '../components/AddPasskey.tsx'
import { HttpsSetup } from '../components/HttpsSetup.tsx'
import { FingerprintKeys } from '../components/FingerprintKeys.tsx'
import { SetPinForm } from '../components/SetPinForm.tsx'
import { appLine } from '../app-version-report.ts'
import { pinOffer, requireSwitch, terminalSwitchView } from '../access-state.ts'
import { reaskLine } from '../owner-signin.ts'
import { NewPersonFields, PeopleSection, useAgentChoices } from '../components/PeopleSection.tsx'
import { agentsLine, approveLabel, canApproveForPerson, DEFAULT_TARGET, heldPersonNote, heldPersonOf, NEED_SIGN_IN_TEXT, personAgentNames, startTarget, targetFromValue, targetReady, targetValue, toggleName, type AgentChoice, type ApprovalTarget } from '../people-ui.ts'
import type { AccessInfo } from '../api.ts'

const IPV4_RE = /^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/
const isIPv4 = (s: string) => IPV4_RE.test(s) && s.split('.').every(p => Number(p) <= 255)

export function AccessView() {
  return (
    <div>
      <h1 className="page">Sign-in &amp; devices</h1>
      <ProfilePanel />
      <div className="small muted my-3" data-testid="about-you-link">What your agents know about you has its own page: <Link to="/about-you">About you</Link>.</div>
      <DevicesPanel />
    </div>
  )
}

// ---------------------------------------------------------------- profile

/** Locked or Home, and Terminal on or off: the owner's switches (signed in), shown to everyone else. */
function ProfilePanel() {
  const { access, setAccess } = useAccess()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pinOpen, setPinOpen] = useState(false)
  const [pinDone, setPinDone] = useState<string | null>(null)
  // New recovery codes: held in this state only, shown once, gone when the page is left or they are dismissed.
  const [codes, setCodes] = useState<string[] | null>(null)
  const [note, setNote] = useState<string | null>(null)
  if (!access) return null
  const run = async (p: Promise<AccessInfo>) => {
    setBusy(true); setError(null)
    try { setAccess(await p) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const signOutEveryone = async () => {
    if (!confirm('Sign out every other signed-in browser and device. Computers you let in and your passkeys stay.')) return
    setBusy(true); setError(null); setNote(null)
    try { const r = await api.logoutAll(); setNote(`Signed out ${r.revoked} other session${r.revoked === 1 ? '' : 's'}. This browser is still signed in.`) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const makeCodes = async () => {
    if (!confirm('Make a new recovery code? The old one stops working at once.')) return
    setBusy(true); setError(null); setNote(null)
    try { setCodes((await api.newRecoveryCode()).codes) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const locked = access.profile === 'locked'
  const offer = pinOffer(access)
  const req = requireSwitch(access)
  const savePin = async (pin: string, current: string) => {
    setBusy(true); setError(null); setPinDone(null)
    try { setAccess(await api.setPin(pin, current || undefined)); setPinDone(access.pin ? 'PIN changed.' : 'PIN set. You can turn on Require sign-in now.'); setPinOpen(false) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <Section title="This computer">
      <Card className="gap-2 px-4 [&>p]:m-0" data-testid="access-profile">
        <p className="small"><strong>{locked ? 'Locked.' : 'Home.'}</strong> {locked
          ? 'Every browser signs in, on this computer too. Trusted addresses in the dashboard\'s settings are ignored.'
          : 'Devices on this computer and its networks get in as sign-in is set below.'}</p>
        <p className="small faint" data-testid="access-reask">{reaskLine(locked ? 'locked' : 'home')}</p>
        {access.ignored.length > 0 && <p className="tiny faint">Ignored here: {access.ignored.join(', ')}.</p>}
        {locked && access.owner && <div><Button variant="outline" size="sm" disabled={busy} onClick={() => { if (confirm('Go back to Home? Browsers on this computer and devices on trusted networks get in as sign-in is set.')) void run(api.setProfile('home')) }}>Back to Home</Button></div>}
        {!locked && <AccessBanner access={access} onChanged={setAccess} dismissible={false} />}
        <p className="small">Terminal (a shell as you, from this dashboard): <strong>{access.terminal ? 'on' : 'off'}</strong></p>
        <p className="small">
          PIN / password from other devices: <strong>
            {access.remoteSignIn?.pin && access.remoteSignIn?.password ? 'PIN and password'
              : access.remoteSignIn?.pin ? 'PIN only'
              : access.remoteSignIn?.password ? 'password only'
              : 'off (other devices pair or use a passkey)'}
          </strong>
        </p>
        <p className="small">
          HTTPS-only for other devices: <strong>{access.httpsOnly ? 'on' : 'off'}</strong>
          {access.httpsOnly && access.tlsServing === false ? <span className="faint"> (HTTPS is not on yet)</span> : null}
        </p>
        <div className="flex items-center gap-2" data-testid="require-signin-row">
          <Switch checked={req === 'on'} disabled={busy || req === 'on' || req === 'needs-pin'} aria-label="Require sign-in"
            onCheckedChange={on => { if (on) void run(api.requireSignIn()) }} data-testid="require-signin-switch" />
          <span className="small"><strong>Require sign-in:</strong> {req === 'on' ? 'on. Every device signs in.' : req === 'needs-pin' ? 'off. Set a PIN first, below.' : 'off. Turn it on and every device signs in.'}</span>
        </div>
        {offer === 'wait' && <p className="tiny faint" data-testid="pin-wait">{access.pin ? 'Only you can change the PIN: sign in on this browser first.' : 'There is no PIN yet. Set one at the computer itself, or sign in on this browser first.'}</p>}
        {(offer === 'set' || offer === 'change') && (pinOpen
          ? <SetPinForm mode={offer} busy={busy} error={error} onSubmit={(pin, current) => void savePin(pin, current)} />
          : <div><Button variant="outline" disabled={busy} onClick={() => { setError(null); setPinOpen(true) }} data-testid="pin-open">{offer === 'change' ? 'Change PIN' : 'Set a PIN'}</Button></div>)}
        {pinDone && <p className="small" role="status">{pinDone}</p>}
        {access.owner
          ? <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={() => void run(api.setTerminal(!access.terminal))} data-testid="terminal-switch">
                Turn Terminal {access.terminal ? 'off' : 'on'}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void run(api.setRemoteSignIn({
                  pin: !(access.remoteSignIn?.pin || access.remoteSignIn?.password),
                  password: !(access.remoteSignIn?.pin || access.remoteSignIn?.password),
                }))}
                data-testid="remote-signin-switch"
              >
                {access.remoteSignIn?.pin || access.remoteSignIn?.password ? 'Turn remote PIN/password off' : 'Allow remote PIN/password'}
              </Button>
              <Button
                variant="outline"
                disabled={busy || (!access.httpsOnly && access.tlsServing === false)}
                title={!access.httpsOnly && access.tlsServing === false ? 'Set up HTTPS first (seeyourai tls setup) so other devices can connect' : undefined}
                onClick={() => void run(api.setHttpsOnly(!access.httpsOnly))}
                data-testid="https-only-switch"
              >
                {access.httpsOnly ? 'Allow plain HTTP for other devices' : 'Require HTTPS for other devices'}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => void signOutEveryone()} data-testid="logout-all">Sign out everyone</Button>
              <Button variant="outline" disabled={busy} onClick={() => void makeCodes()} data-testid="recovery-codes">Recovery codes</Button>
            </div>
          : <p className="tiny faint">Only you can change these: sign in on this browser first.</p>}
        {note && <p className="small" role="status" data-testid="logout-all-note">{note}</p>}
        {codes && (
          <div className="small" data-testid="recovery-codes-shown" role="status">
            <p><strong>Write this down now. It is shown once.</strong> The old recovery code no longer works.</p>
            <pre className="select-all" data-testid="recovery-codes-list">{codes.join('\n')}</pre>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(codes.join('\n'))}>Copy</Button>
              <Button size="sm" variant="outline" onClick={() => setCodes(null)}>I wrote it down</Button>
            </div>
          </div>
        )}
        {error && !pinOpen && <p className="small access-err" role="alert">{error}</p>}
      </Card>
    </Section>
  )
}

// ---------------------------------------------------------------- devices

const safeDate = (ms: unknown): string => {
  try { return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toLocaleString() : '' } catch { return '' }
}
const safeDay = (ms: unknown): string => {
  try { return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '' } catch { return '' }
}
const ago = (ms: unknown, now = Date.now()): string => {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  const s = Math.max(0, Math.round((now - ms) / 1000))
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`
}

function DevicesPanel() {
  const { access, setAccess } = useAccess()
  const computerTerminal = access ? access.terminal : undefined
  useEffect(() => { if (computerTerminal === false && location.hash === '#terminal-notice') document.getElementById('terminal-notice')?.scrollIntoView() }, [computerTerminal])
  const st = usePoll(() => api.devices(), 5000)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [targets, setTargets] = useState<Record<string, ApprovalTarget>>({})
  const people = usePoll(() => api.people(), 8000)
  const agentChoices = useAgentChoices()
  // One of a session's capabilities (access/capabilities), e.g. its Terminal switch.
  const setCapability = async (id: string, name: string, on: boolean, label: string) => {
    setBusy(id); setNote(null)
    try {
      await api.deviceCapability(id, name, on)
      setNote({ ok: true, text: `${CAPABILITY_LABEL[name] ?? name} ${on ? 'on' : 'off'} for ${label}` })
      st.reload()
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally { setBusy(null) }
  }
  const setScope = async (id: string, scope: SessionScope, label: string) => {
    setBusy(id); setNote(null)
    try {
      await api.deviceScope(id, scope)
      setNote({ ok: true, text: `${label}: access set to ${SCOPE_LABEL[scope]}` })
      st.reload()
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally { setBusy(null) }
  }
  const makeOwner = async (id: string, label: string) => {
    if (!confirm(`Make ${label} Owner for 30 days? It can then approve other devices and change who gets in. The other Owner devices are told.`)) return
    setBusy(id); setNote(null)
    try {
      await api.deviceGrantOwner(id)
      setNote({ ok: true, text: `${label} is now Owner for 30 days` })
      st.reload()
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally { setBusy(null) }
  }
  const signOutOwners = async () => {
    if (!confirm('Sign out every Owner device, including this one? Each must sign in again. Your PIN, password and passkeys are not touched.')) return
    setBusy('owners'); setNote(null)
    try {
      const r = await api.deviceRevokeOwners()
      setNote({ ok: true, text: `Signed out ${r.revoked} Owner session${r.revoked === 1 ? '' : 's'}` })
      st.reload()
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally { setBusy(null) }
  }
  const act = async (id: string, what: 'approve' | 'deny' | 'revoke', label: string) => {
    if (what === 'revoke' && !confirm(`Revoke ${label}? That browser will have to sign in (or ask) again.`)) return
    setBusy(id); setNote(null)
    try {
      if (what === 'approve') {
        const t = targets[id] ?? DEFAULT_TARGET
        if (t.kind === 'level') await api.deviceApprove(id, t.scope)
        else if (t.kind === 'person') await api.deviceApprove(id, undefined, undefined, t.id)
        else {
          // A new person is made in the same step, then the device is approved for them.
          const made = await api.personAdd(t.name.trim(), t.agents)
          people.reload()
          await api.deviceApprove(id, undefined, undefined, made.person.id)
        }
      }
      else if (what === 'deny') await api.deviceDeny(id)
      else await api.deviceRevoke(id)
      setNote({ ok: true, text: what === 'approve' ? `Approved ${label}` : what === 'deny' ? `Denied ${label}` : `Revoked ${label}` })
      st.reload()
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally { setBusy(null) }
  }
  const d: DevicesState | null = st.data
  const pending: DeviceRequestInfo[] = Array.isArray(d?.pending) ? d!.pending.filter(r => r && typeof r === 'object' && typeof r.id === 'string') : []
  const sessions: SessionInfo[] = Array.isArray(d?.sessions) ? d!.sessions.filter(s => s && typeof s === 'object' && typeof s.id === 'string') : []
  const devices = sessions.filter(s => s && s.kind === 'device')
  const logins = sessions.filter(s => s && s.kind !== 'device')
  return (
    <>
      {d?.tls?.kind === 'none' && <HttpsSetup setup={d.tls.setup} />}
      {d?.signIn && <SignInPanel info={d.signIn} tls={d.tls} reload={st.reload} keys={d.deviceKeys ?? []} sessions={d.sessions ?? []} />}
      <Section title="Device requests">
        <Card className="gap-2 px-4">
          {!d && (st.error ? <ErrorBox error={st.error} /> : <Loading what="Loading requests" />)}
          {d && pending.length === 0 && <p className="muted small">No browser is waiting. A device that reaches the sign-in page can press "Ask … for access".</p>}
          {pending.map(r => (
            <div className="access-row" key={r.id}>
              <span className="access-name font-[ui-monospace,monospace] tracking-[.12em]">{String(r.code ?? '')}</span>
              <span className="small">
                {r.name ? <>“{String(r.name)}” · </> : null}{String(r.device ?? '')} · {String(r.ip ?? '')}{r.hostname ? ` (${r.hostname})` : ''} · {ago(r.createdAt)}
                {r.shortSignIn ? <span className="access-err"> · short sign-in (2 hours){r.shortSignIn.label ? `: ${String(r.shortSignIn.label)}` : ''}</span> : null}
              </span>
              <span className="spacer flex-1" />
              <ApprovalSelect request={r} target={targets[r.id] ?? startTarget(heldPersonOf(r, people.data?.people))} people={people.data?.people ?? null} signIn={d?.signIn?.mode}
                disabled={busy === r.id} onChange={t => setTargets(prev => ({ ...prev, [r.id]: t }))} agents={agentChoices} />
              <Button size="sm" disabled={busy === r.id || !targetReady(targets[r.id] ?? startTarget(heldPersonOf(r, people.data?.people)), people.data?.people ?? null)} onClick={() => void act(r.id, 'approve', String(r.code ?? ''))}>{approveLabel(targets[r.id] ?? startTarget(heldPersonOf(r, people.data?.people)), people.data?.people ?? null)}</Button>
              <Button variant="outline" size="sm" disabled={busy === r.id} onClick={() => void act(r.id, 'deny', String(r.code ?? ''))}>Deny</Button>
            </div>
          ))}
          {note && <p className={`small ${note.ok ? 'access-ok' : 'access-err'}`}>{note.text}</p>}
          <p className="tiny faint">
            Approving lets that one browser in (not its address) for 90 days; Owner is granted afterwards from its row, for 30 days — 2 hours on a short sign-in device.
            Check the code matches what the person sees. Notifications: {String(d?.notifier?.describe ?? '…')}.
          </p>
        </Card>
      </Section>
      <Section title="Access levels">
        <Card className="gap-2 px-4">
          {(['chat', 'no-terminal', 'full', 'owner'] as const).map(l => <div className="small" key={l}><LevelName level={l} about /></div>)}
          <p className="tiny faint">A device can also be approved for a person (see People below): it then holds that person's agents' chats and nothing else, whatever level is picked here.</p>
          <p className="tiny faint">Only Owner decides who gets in. Signing in at this computer makes a browser Owner. This computer's own programs never are.</p>
        </Card>
      </Section>
      <Section title="Approved devices">
        <Card className="gap-2 px-4">
          {computerTerminal === false && (
            <div className="flex flex-wrap items-center gap-2" id="terminal-notice" data-testid="terminal-off-notice">
              <p className="small flex-[1_1_200px]"><strong>Terminal is off for this whole computer.</strong> No device can open it until it is turned on.</p>
              {access?.owner && <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => { setBusy('terminal'); api.setTerminal(true).then(setAccess).catch(e => setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })).finally(() => setBusy(null)) }} data-testid="terminal-notice-on">Turn on</Button>}
            </div>
          )}
          {d && devices.length === 0 && <p className="muted small">None yet.</p>}
          {devices.map(s => typeof s.deviceId === 'string' && s.deviceId
            ? <DeviceRow key={s.id} s={s} mine={d?.mine === s.id} busy={busy === s.id} onRevoke={() => void act(s.id, 'revoke', String(s.name ?? s.label ?? 'this device'))} onRenamed={() => { st.reload(); void refreshDeviceNames() }} computerTerminal={computerTerminal} onCapability={isPersonSession(s) ? undefined : (n, on) => void setCapability(s.id, n, on, String(s.name ?? s.label ?? 'this device'))} onScope={isPersonSession(s) ? undefined : sc => void setScope(s.id, sc, String(s.name ?? s.label ?? 'this device'))} onMakeOwner={isPersonSession(s) ? undefined : () => void makeOwner(s.id, String(s.name ?? s.label ?? 'this device'))} />
            : <SessionRow key={s.id} computerTerminal={computerTerminal} s={s} mine={d?.mine === s.id} busy={busy === s.id} onRevoke={() => void act(s.id, 'revoke', String(s.label ?? 'this device'))} onCapability={(n, on) => void setCapability(s.id, n, on, String(s.label ?? 'this device'))} onScope={sc => void setScope(s.id, sc, String(s.label ?? 'this device'))} />)}
          {logins.length > 0 && <p className="tiny faint mt-3">PIN / password / passkey sign-ins</p>}
          {logins.map(s => <SessionRow key={s.id} computerTerminal={computerTerminal} s={s} mine={d?.mine === s.id} busy={busy === s.id} onRevoke={() => void act(s.id, 'revoke', String(s.label ?? 'this session'))} onCapability={(n, on) => void setCapability(s.id, n, on, String(s.label ?? 'this session'))} onScope={sc => void setScope(s.id, sc, String(s.label ?? 'this session'))} />)}
          {sessions.some(s => s.scope === 'owner') && (
            <div className="access-row" data-testid="owner-list">
              <span className="small flex-[1_1_240px]">
                <strong>Owner devices</strong>
                <br />
                <span className="muted">{sessions.filter(s => s.scope === 'owner').map(s => `${String(s.name ?? s.label ?? 'device')} (until ${safeDay(s.kind === 'device' ? s.ownerUntil ?? s.expiresAt : s.expiresAt)})`).join(' · ')}</span>
              </span>
              <Button variant="outline" size="sm" disabled={busy === 'owners'} onClick={() => void signOutOwners()}>Sign out all Owner devices</Button>
            </div>
          )}
          {sessions.length > 0 && (
            <p className="tiny faint mt-2">
              Terminal: types into agents and opens a shell on this computer from that browser. Turning it off closes its open terminals at once.
              {d?.signIn?.mode !== 'on' ? ' These switches count only while sign-in is required; with it off, every device here has the terminal.' : ''}
            </p>
          )}
        </Card>
      </Section>
      <PeopleSection people={people.data?.people ?? null} agents={agentChoices} error={people.error && !people.data ? people.error : null} reload={people.reload} signIn={d?.signIn?.mode} sessions={sessions} onChanged={st.reload} />
      {d?.shortSignIn && <ShortSignInPanel list={d.shortSignIn} reload={st.reload} />}
    </>
  )
}

/**
 * A waiting request's choice: a level (the usual ones), a person that exists ("For Alex (helperbot)"), or "New person…",
 * whose name and agents appear beneath. A person is offered only while sign-in is required.
 */
export function ApprovalSelect({ request, target, people, agents, signIn, disabled, onChange }: {
  request: DeviceRequestInfo; target: ApprovalTarget; people: PersonInfo[] | null; agents: readonly AgentChoice[]
  signIn: 'off' | 'watch' | 'on' | undefined; disabled: boolean; onChange: (t: ApprovalTarget) => void
}) {
  const held = heldPersonOf(request)
  const forPeople = canApproveForPerson(signIn)
  const members = (people ?? []).filter(p => p.role === 'member')
  return (
    <>
      <select aria-label={`Scope for ${String(request.code ?? '')}`} className="h-8 rounded-ctl border border-line bg-surface px-2 text-xs text-fg" disabled={disabled}
        value={targetValue(target)} onChange={e => onChange(targetFromValue(e.target.value, target))}>
        {GRANTABLE_LEVELS.map(l => <option key={l.value} value={`level:${l.value}`}>{l.label} ({l.github})</option>)}
        <optgroup label="For a person">
          {members.map(p => <option key={p.id} value={`person:${p.id}`} disabled={!forPeople}>For {p.name} ({agentsLine(personAgentNames(p))})</option>)}
          <option value="new" disabled={!forPeople}>New person…</option>
        </optgroup>
      </select>
      {!forPeople && signIn !== undefined && <span className="tiny faint basis-full" data-testid="person-needs-signin">{NEED_SIGN_IN_TEXT}</span>}
      {held && <span className="tiny access-err basis-full" data-testid="held-person-note">{heldPersonNote(held.name)}</span>}
      {target.kind === 'new' && (
        <div className="basis-full">
          <NewPersonFields name={target.name} agentsChosen={target.agents} agents={agents} disabled={disabled}
            onName={name => onChange({ ...target, name })} onToggle={(a, on) => onChange({ ...target, agents: toggleName(target.agents, a, on) })} />
        </div>
      )}
    </>
  )
}

/** A device approved for a person: its level is the person's, not a choice (no level, no Terminal switch, no Make Owner). */
export const isPersonSession = (s: SessionInfo): boolean => !!s.person || (s.scope as string | undefined) === 'member'

/** What the devices page calls each capability the server lists (access/capabilities). */
const CAPABILITY_LABEL: Record<string, string> = { terminal: 'Terminal' }
const SCOPE_LABEL: Record<SessionScope, string> = { owner: 'Owner', full: 'Full', 'no-terminal': 'No Terminal', chat: 'Chat only' }

/**
 * An approved device: its display name with Edit (renames it; the id stays), then its short id,
 * when it was approved and when it was last seen. Renaming needs the owner's own signed-in
 * session; the server says so when it is not.
 */
export function DeviceRow({ computerTerminal, s, mine, busy, onRevoke, onRenamed, onCapability, onScope, onMakeOwner, rename = api.deviceRename }: {
  computerTerminal?: boolean; s: SessionInfo; mine: boolean; busy: boolean; onRevoke: () => void; onRenamed: () => void; onCapability?: (name: string, on: boolean) => void; onScope?: (scope: SessionScope) => void; onMakeOwner?: () => void
  rename?: (id: string, name: string) => Promise<unknown>
}) {
  const id = String(s.deviceId ?? '')
  const scope: SessionScope = levelOf(s.scope)
  const caps = !isPersonSession(s) && (scope === 'full' || scope === 'owner') && s.capabilities && typeof s.capabilities === 'object' ? Object.entries(s.capabilities).filter(([, v]) => typeof v === 'boolean') : []
  const name = String(s.name ?? s.device ?? 'Device')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    const next = draft.trim()
    if (!next || next === name) { setEditing(false); return }
    setSaving(true); setError(null)
    try {
      await rename(id, next)
      setEditing(false)
      onRenamed()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setSaving(false) }
  }
  return (
    <div className="access-row" data-device-id={id}>
      <span className="small flex-[1_1_240px]">
        {editing ? (
          <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); void save() }}>
            <Input aria-label="Device name" className="h-7 max-w-[16rem]" maxLength={40} value={draft} autoFocus onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { setEditing(false); setDraft(name) } }} />
            <Button type="submit" size="sm" disabled={saving}>Save</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setEditing(false); setDraft(name) }}>Cancel</Button>
          </form>
        ) : (
          <>
            <strong>{name}</strong>{mine ? ' · this browser' : ''}{s.person ? <span data-testid="device-person"> · for {s.person.name}</span> : null}
            <Button variant="link" size="sm" className="ml-1 h-auto p-0 text-xs" onClick={() => { setDraft(name); setEditing(true) }}>Edit</Button>
          </>
        )}
        <br />
        <span className="muted">
          <span className="font-[ui-monospace,monospace] faint" title={id}>{shortDeviceId(id)}</span>
          {s.device ? ` · ${String(s.device)}` : ''}
          <span data-testid="device-app-version">{` · ${appLine(s)}`}</span>
          {s.approvedAt ? ` · approved ${safeDay(s.approvedAt)}` : ''}
          {s.lastSeenAt ? ` · seen ${ago(s.lastSeenAt)}` : ''}
          {scope === 'owner' && s.ownerUntil ? ` · Owner until ${safeDay(s.ownerUntil)}` : ''}
        </span>
        {error && <><br /><span className="access-err">{error}</span></>}
      </span>
      {onScope && (
        <select
          aria-label={`Scope for ${name}`}
          className="h-8 rounded-ctl border border-line bg-surface px-2 text-xs text-fg"
          disabled={busy || mine}
          value={scope}
          onChange={e => onScope(e.target.value as SessionScope)}
        >
          {scope === 'owner' && <option value="owner" disabled>Owner (Admin)</option>}
          {GRANTABLE_LEVELS.map(l => <option key={l.value} value={l.value}>{scope === 'owner' ? 'Lower to ' : ''}{l.label} ({l.github})</option>)}
        </select>
      )}
      {onCapability && caps.map(([cap, on]) => {
        const v = cap === 'terminal' ? terminalSwitchView(computerTerminal, on, busy) : { checked: on, disabled: busy, hint: null }
        return (
          <label key={cap} className="row gap-1.5 small flex-none cursor-pointer">
            <Switch checked={v.checked} disabled={v.disabled} onCheckedChange={x => onCapability(cap, x)} aria-label={`${CAPABILITY_LABEL[cap] ?? cap} for ${name}`} />
            <span className="pl-1">{CAPABILITY_LABEL[cap] ?? cap}{v.hint && <span className="tiny faint" data-testid="terminal-row-hint"> · {v.hint}</span>}</span>
          </label>
        )
      })}
      {onMakeOwner && scope !== 'owner' && (
        <Button variant="outline" size="sm" disabled={busy || mine || s.secure !== true} title={s.secure !== true ? 'Owner is granted only to a device on the https address. It can ask again from there.' : undefined} onClick={onMakeOwner}>Make Owner</Button>
      )}
      <Button variant="outline" size="sm" disabled={busy} onClick={onRevoke}>Revoke</Button>
    </div>
  )
}



function SessionRow({ computerTerminal, s, mine, busy, onRevoke, onCapability, onScope }: { computerTerminal?: boolean; s: SessionInfo; mine: boolean; busy: boolean; onRevoke: () => void; onCapability: (name: string, on: boolean) => void; onScope?: (scope: SessionScope) => void }) {
  const where = [s.ip ? String(s.ip) : '', s.hostname ? `(${String(s.hostname)})` : ''].filter(Boolean).join(' ')
  const scope: SessionScope = levelOf(s.scope)
  const caps = (scope === 'full' || scope === 'owner') && s.capabilities && typeof s.capabilities === 'object' ? Object.entries(s.capabilities).filter((e): e is [string, boolean] => typeof e[1] === 'boolean') : []
  return (
    <div className="access-row">
      <span className="small flex-[1_1_240px]">
        <strong>{String(s.label ?? '')}</strong>{mine ? ' · this browser' : ''}
        <br />
        <span className="muted">
          {where ? `${where} · ` : ''}since {safeDate(s.createdAt)} · {s.lastSeenAt ? `seen ${ago(s.lastSeenAt)} · ` : ''}expires {safeDate(s.expiresAt)}
        </span>
      </span>
      {onScope && (
        <select
          aria-label={`Scope for ${String(s.label ?? 'this session')}`}
          className="h-8 rounded-ctl border border-line bg-surface px-2 text-xs text-fg"
          disabled={busy || mine}
          value={scope}
          onChange={e => onScope(e.target.value as SessionScope)}
        >
          {scope === 'owner' && <option value="owner" disabled>Owner (Admin)</option>}
          {GRANTABLE_LEVELS.map(l => <option key={l.value} value={l.value}>{scope === 'owner' ? 'Lower to ' : ''}{l.label} ({l.github})</option>)}
        </select>
      )}
      {caps.map(([name, on]) => {
        const v = name === 'terminal' ? terminalSwitchView(computerTerminal, on, busy) : { checked: on, disabled: busy, hint: null }
        return (
          <label key={name} className="row gap-1.5 small flex-none cursor-pointer">
            <Switch checked={v.checked} disabled={v.disabled} onCheckedChange={x => onCapability(name, x)} aria-label={`${CAPABILITY_LABEL[name] ?? name} for ${String(s.label ?? 'this session')}`} />
            <span className="pl-1">{CAPABILITY_LABEL[name] ?? name}{v.hint && <span className="tiny faint"> · {v.hint}</span>}</span>
          </label>
        )
      })}
      <Button variant="outline" size="sm" disabled={busy} onClick={onRevoke}>Revoke</Button>
    </div>
  )
}

const MODES: Record<string, string> = {
  off: 'Not required. Everyone on this machine, your tailnet and your trusted networks gets in without signing in.',
  watch: 'Being watched. Nobody is refused; the log on the machine says who would be ("SIGN-IN WATCH").',
  on: 'Required on every device. Only someone at the machine itself gets in without it.',
}

function TlsNote({ tls }: { tls: TlsInfo }) {
  if (tls.kind === 'none') return null
  if (tls.kind === 'broken') {
    return (
      <p className="small access-err">
        HTTPS: certificate on disk is unreadable — run <code>seeyourai tls setup --force</code>.
      </p>
    )
  }
  if (tls.kind === 'self-signed') {
    const warn = Boolean(tls.expired || tls.nearExpiry)
    const ipWarn = Boolean(tls.missingIps && tls.missingIps.length > 0)
    return (
      <>
        <p className={`small ${warn ? 'access-err' : 'muted'}`} data-testid="tls-self-signed-status">
          HTTPS: self-signed{tls.expiresAt ? `, ${tls.expired ? 'expired' : 'expires'} ${tls.expiresAt}` : ''}, run <code>seeyourai tls setup --self-signed</code> again
          {!warn && ' to renew (passkeys need Tailscale)'}.
        </p>
        {ipWarn && (
          <p className="small access-err" data-testid="tls-ip-mismatch">
            LAN IP changed (not in cert: {tls.missingIps!.join(', ')}) — run <code>seeyourai tls setup --self-signed</code> again.
          </p>
        )}
      </>
    )
  }
  return (
    <p className={`small ${tls.expired || tls.nearExpiry ? 'access-err' : 'muted'}`}>
      HTTPS: Tailscale certificate{tls.expiresAt ? `, ${tls.expired ? 'expired' : 'expires'} ${tls.expiresAt}` : ''}.
    </p>
  )
}

function SignInPanel({ info, tls, reload, keys = [], sessions = [] }: { info: SignInInfo; tls?: TlsInfo; reload?: () => void; keys?: DeviceKeyInfo[]; sessions?: SessionInfo[] }) {
  const [removing, setRemoving] = useState<string | null>(null)
  const removeLocal = async (id: string) => {
    if (!confirm("Remove this Mac's Touch ID passkey? Add a new one with Add a passkey on this page to sign in with Touch ID again.")) return
    setRemoving(id)
    try { await api.deviceRemoveLocalPasskey(id); reload?.() } catch (e) { alert(e instanceof Error ? e.message : String(e)) } finally { setRemoving(null) }
  }
  const hosts = Array.isArray(info.hosts) ? info.hosts.filter(h => h && typeof h.name === 'string') : []
  return (
    <Section title="Sign-in">
      <Card className="gap-2 px-4 [&>p]:m-0">
        {info.damaged && <p className="small access-err">The sign-in file on this computer is damaged, so nobody is signed in. Run seeyourai auth status on the machine.</p>}
        <p className="small"><strong>{MODES[info.mode] ?? String(info.mode)}</strong></p>
        <p className="small muted">
          PIN {info.pin ? 'set' : 'not set'} · password {info.password ? 'set' : 'not set'} · {Number(info.passkeys) || 0} passkey(s) · {hosts.length ? `${hosts.length} other computer${hosts.length === 1 ? '' : 's'} let in` : 'no other computers let in'}
        </p>
        <HostsControl hosts={hosts} reload={reload} />
        {(info.localPasskeys ?? []).map(k => (
          <div className="access-row" key={k.id} data-testid="local-passkey">
            <span className="small">{k.label} · works only in this Mac's browser, at localhost · added {ago(k.createdAt)}{k.lastUsedAt ? `, used ${ago(k.lastUsedAt)}` : ', never used'}</span>
            <span className="spacer flex-1" />
            <Button size="sm" variant="outline" disabled={removing === k.id} onClick={() => removeLocal(k.id)}>Remove</Button>
          </div>
        ))}
        <AddPasskey reload={reload} />
        <FingerprintKeys keys={keys} sessions={sessions} reload={reload} />
        {tls && <TlsNote tls={tls} />}
        <p className="tiny faint">
          Changed by you on the machine, in a terminal (each asks for the PIN or password): <code>seeyourai auth pin</code>, <code>seeyourai auth require watch</code> / <code>on</code> / <code>off</code>, <code>seeyourai auth profile</code>.
        </p>
      </Card>
    </Section>
  )
}

/** The other computers let in: each with Remove, and Add computer. Owner only, and each change asks for a fresh sign-in (the page's own sheet). */
export function HostsControl({ hosts, reload }: { hosts: { name: string; chat: boolean }[]; reload?: () => void }) {
  const { access } = useAccess()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [chat, setChat] = useState(false)
  const [options, setOptions] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const owner = access?.owner === true && access.signIn === 'on'
  const needSignIn = access?.owner === true && access.signIn !== 'on'
  const run = async (what: Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true); setNote(null)
    try { await what; setNote({ ok: true, text: done }); reload?.(); return true } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })
      return false
    } finally { setBusy(false) }
  }
  const show = () => {
    setOpen(true); setNote(null)
    api.hostCandidates().then(r => setOptions(Array.isArray(r.hosts) ? r.hosts.filter(h => typeof h === 'string') : []), () => setOptions([]))
  }
  const add = async () => {
    const n = name.trim()
    if (await run(api.hostAdd(n, chat), `Added ${n}${chat ? ' (mail and chat)' : ''}.`)) { setName(''); setChat(false); setOpen(false) }
  }
  return (
    <div className="flex flex-col gap-2" data-testid="hosts-control">
      {hosts.map(h => (
        <div className="access-row" key={h.name} data-testid="listed-host">
          <span className="small flex-[1_1_240px]"><strong>{h.name}</strong> · {h.chat ? 'mail and chat' : 'mail'}</span>
          {owner && <Button size="sm" variant="outline" disabled={busy} aria-label={`Remove ${h.name}`} onClick={() => {
            if (confirm(`Take ${h.name} off the list? It can no longer send mail to the agents here.`)) void run(api.hostRemove(h.name), `Removed ${h.name}.`)
          }}>Remove</Button>}
        </div>
      ))}
      {needSignIn && <p className="small faint" data-testid="hosts-need-signin">Turn on Require sign-in first to let another computer in.</p>}
      {owner && !open && <div><Button size="sm" variant="outline" disabled={busy} onClick={show} data-testid="host-add-open">Add computer</Button></div>}
      {owner && open && (
        <form className="flex flex-col gap-2" data-testid="host-add-form" onSubmit={e => { e.preventDefault(); if (name.trim()) void add() }}>
          <label className="text-xs text-faint" htmlFor="host-add-name">Computer name (one of your own, on your tailnet)</label>
          <Input id="host-add-name" className="max-w-64" list="host-add-options" value={name} autoFocus autoComplete="off" placeholder="demo-host" onChange={e => setName(e.target.value)} />
          <datalist id="host-add-options">{options.map(o => <option key={o} value={o} />)}</datalist>
          <label className="row gap-1.5 small flex-none cursor-pointer">
            <Switch checked={chat} disabled={busy} onCheckedChange={setChat} aria-label="Also allow chat" />
            <span className="pl-1">Also allow chat</span>
          </label>
          <p className="tiny faint" data-testid="host-add-grants">
            Anything running on that computer can send mail to the agents here and read short summaries: the agents, the board, AI tools and links.
            {chat ? ' With chat on, it can also read and write the chats here, as if a person had typed them. Turn on Require sign-in on that computer first.' : ' It cannot use the chats unless chat is on.'}
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || !name.trim()}>Add</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      )}
      {note && <p className={`small ${note.ok ? 'access-ok' : 'access-err'}`} role="status">{note.text}</p>}
    </div>
  )
}

export function ShortSignInPanel({ list, reload }: { list: ShortSignInInfo; reload: () => void }) {
  const [ip, setIp] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const run = async (what: Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true); setNote(null)
    try { await what; setNote({ ok: true, text: done }); reload(); return true } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })
      return false
    } finally { setBusy(false) }
  }
  const rows = (Array.isArray(list.devices) ? list.devices : []).filter(d => d && typeof d === 'object' && typeof d.ip === 'string')
  const add = async () => {
    if (await run(api.shortSignInAdd(ip.trim(), label.trim()), `Added ${ip.trim()}`)) { setIp(''); setLabel('') }
  }
  return (
    <Section title="Short sign-in devices">
      <Card className="gap-2 px-4">
        {list.state !== 'ok' && (
          <p className="small access-err">
            The list is {list.state === 'missing' ? 'missing' : 'damaged'}, so every sign-in on this computer lasts 2 hours.
            {list.state === 'missing' && <> <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(api.shortSignInInit(), 'Started an empty list')}>Start an empty list</Button></>}
          </p>
        )}
        {list.state === 'ok' && rows.length === 0 && <p className="muted small">None.</p>}
        {rows.map(d => (
          <div className="access-row" key={d.ip}>
            <span className="small flex-[1_1_240px]"><strong>{d.ip}</strong>{d.label ? ` · ${String(d.label)}` : ''}</span>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => {
              if (confirm(`Remove ${d.ip}? New sign-ins there can last 90 days.`)) void run(api.shortSignInRemove(d.ip), `Removed ${d.ip}`)
            }}>Remove</Button>
          </div>
        ))}
        {list.state === 'ok' && (
          <div className="access-row">
            <Input className="max-w-40 flex-none" value={ip} onChange={e => setIp(e.target.value)} placeholder="IPv4 address" aria-label="IPv4 address" />
            <Input className="max-w-56" value={label} onChange={e => setLabel(e.target.value)} placeholder="Name (optional)" aria-label="Name" />
            <Button size="sm" disabled={busy || !isIPv4(ip.trim())} onClick={() => void add()}>Add</Button>
          </div>
        )}
        {note && <p className={`small ${note.ok ? 'access-ok' : 'access-err'}`}>{note.text}</p>}
        <p className="tiny faint">
          Shared devices: a sign-in from one of these addresses lasts 2 hours instead of 90 days, however it was made.
        </p>
      </Card>
    </Section>
  )
}
