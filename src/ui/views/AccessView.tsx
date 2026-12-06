// /access — who may use this dashboard.
//
//   - device requests: browsers that asked the owner for access from /login;
//     approve or deny, and the signed-in sessions, with Revoke.
//   - short sign-in devices: addresses whose sign-ins last 2 hours.
//
// Reached only with full access (loopback / tailnet / trusted, or a session).
//
// Never throws while rendering: every value from the server is treated as
// possibly missing.

import { useState } from 'react'
import { api, type DeviceRequestInfo, type DevicesState, type SessionInfo, type ShortSignInInfo, type SignInInfo } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { Section } from '../components/Section.tsx'

const IPV4_RE = /^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/
const isIPv4 = (s: string) => IPV4_RE.test(s) && s.split('.').every(p => Number(p) <= 255)

export function AccessView() {
  return <div><DevicesPanel /></div>
}

// ---------------------------------------------------------------- devices

const safeDate = (ms: unknown): string => {
  try { return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toLocaleString() : '' } catch { return '' }
}
const ago = (ms: unknown, now = Date.now()): string => {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  const s = Math.max(0, Math.round((now - ms) / 1000))
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`
}

function DevicesPanel() {
  const st = usePoll(() => api.devices(), 5000)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const act = async (id: string, what: 'approve' | 'deny' | 'revoke', label: string) => {
    if (what === 'revoke' && !confirm(`Revoke ${label}? That browser will have to sign in (or ask) again.`)) return
    setBusy(id); setNote(null)
    try {
      if (what === 'approve') await api.deviceApprove(id)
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
      {d?.signIn && <SignInPanel info={d.signIn} />}
      <Section title="Device requests">
        <Card className="gap-2 px-4">
          {!d && (st.error ? <ErrorBox error={st.error} /> : <Loading what="Loading requests" />)}
          {d && pending.length === 0 && <p className="muted small">No browser is waiting. A device that reaches the sign-in page can press "Ask … for access".</p>}
          {pending.map(r => (
            <div className="access-row" key={r.id}>
              <span className="access-name font-[ui-monospace,monospace] tracking-[.12em]">{String(r.code ?? '')}</span>
              <span className="small">
                {r.name ? <>“{String(r.name)}” · </> : null}{String(r.device ?? '')} · {String(r.ip ?? '')}{r.hostname ? ` (${r.hostname})` : ''} · {ago(r.createdAt)}
                {r.shortSignIn ? <span className="access-err"> · ⚠️ short sign-in (2 hours){r.shortSignIn.label ? `: ${String(r.shortSignIn.label)}` : ''}</span> : null}
              </span>
              <span className="spacer flex-1" />
              <Button size="sm" disabled={busy === r.id} onClick={() => void act(r.id, 'approve', String(r.code ?? ''))}>Approve</Button>
              <Button variant="outline" size="sm" disabled={busy === r.id} onClick={() => void act(r.id, 'deny', String(r.code ?? ''))}>Deny</Button>
            </div>
          ))}
          {note && <p className={`small ${note.ok ? 'access-ok' : 'access-err'}`}>{note.text}</p>}
          <p className="tiny faint">
            Approving lets that one browser in (not its address) for 90 days — 2 hours on a short sign-in device.
            Check the code matches what the person sees. Notifications: {String(d?.notifier?.describe ?? '…')}.
          </p>
        </Card>
      </Section>
      <Section title="Approved devices">
        <Card className="gap-2 px-4">
          {d && devices.length === 0 && <p className="muted small">None yet.</p>}
          {devices.map(s => <SessionRow key={s.id} s={s} mine={d?.mine === s.id} busy={busy === s.id} onRevoke={() => void act(s.id, 'revoke', String(s.label ?? 'this device'))} />)}
          {logins.length > 0 && <p className="tiny faint mt-3">PIN / password / passkey sign-ins</p>}
          {logins.map(s => <SessionRow key={s.id} s={s} mine={d?.mine === s.id} busy={busy === s.id} onRevoke={() => void act(s.id, 'revoke', String(s.label ?? 'this session'))} />)}
        </Card>
      </Section>
      {d?.shortSignIn && <ShortSignInPanel list={d.shortSignIn} reload={st.reload} />}
    </>
  )
}

function SessionRow({ s, mine, busy, onRevoke }: { s: SessionInfo; mine: boolean; busy: boolean; onRevoke: () => void }) {
  const where = [s.ip ? String(s.ip) : '', s.hostname ? `(${String(s.hostname)})` : ''].filter(Boolean).join(' ')
  return (
    <div className="access-row">
      <span className="small flex-[1_1_240px]">
        <strong>{String(s.label ?? '')}</strong>{mine ? ' · this browser' : ''}
        <br />
        <span className="muted">
          {where ? `${where} · ` : ''}since {safeDate(s.createdAt)} · {s.lastSeenAt ? `seen ${ago(s.lastSeenAt)} · ` : ''}expires {safeDate(s.expiresAt)}
        </span>
      </span>
      <Button variant="outline" size="sm" disabled={busy} onClick={onRevoke}>Revoke</Button>
    </div>
  )
}

const MODES: Record<string, string> = {
  off: 'Not required. Everyone on this machine, your tailnet and your trusted networks gets in without signing in.',
  watch: 'Being watched. Nobody is refused; the log on the machine says who would be ("SIGN-IN WATCH").',
  on: 'Required on every device. Only someone at the machine itself gets in without it.',
}

function SignInPanel({ info }: { info: SignInInfo }) {
  const hosts = Array.isArray(info.hosts) ? info.hosts.map(h => `${String(h?.name)} (${h?.chat ? 'mail and chat' : 'mail'})`) : []
  return (
    <Section title="Sign-in">
      <Card className="gap-2 px-4">
        {info.damaged && <p className="small access-err">The sign-in file on this host is damaged, so nobody is signed in. Run seeyourai auth status on the machine.</p>}
        <p className="small"><strong>{MODES[info.mode] ?? String(info.mode)}</strong></p>
        <p className="small muted">
          PIN {info.pin ? 'set' : 'not set'} · password {info.password ? 'set' : 'not set'} · {Number(info.passkeys) || 0} passkey(s) · other hosts: {hosts.length ? hosts.join(', ') : 'none listed'}
        </p>
        <p className="tiny faint">
          Changed on the machine, in a terminal: <code>seeyourai auth pin</code>, <code>seeyourai auth require watch</code> / <code>on</code> / <code>off</code>, <code>seeyourai auth hosts</code>.
        </p>
      </Card>
    </Section>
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
            The list is {list.state === 'missing' ? 'missing' : 'damaged'}, so every sign-in on this host lasts 2 hours.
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
