// /approve?id=<request-id> — phone-first pairing approval page.
//
// Reached by scanning the QR code on /login (after signing in if sign-in is on).
// Loading this page only reads the request's public fields; only tapping Approve
// (POST /api/devices/approve) lets that browser in.

import { useCallback, useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { api, type DeviceRequestInfo } from '../api.ts'
import { GRANTABLE_LEVELS } from '../access-levels.ts'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { Property, PropertyList } from '../components/PropertyList.tsx'
import { navigate, usePoll } from '../hooks.ts'
import { useAccess } from '../components/AccessBanner.tsx'
import { NewPersonFields, useAgentChoices } from '../components/PeopleSection.tsx'
import { agentsLine, approveLabel, canApproveForPerson, DEFAULT_TARGET, heldPersonNote, heldPersonOf, NEED_SIGN_IN_TEXT, personAgentNames, startTarget, targetReady, toggleName, type ApprovalTarget } from '../people-ui.ts'

const ID_RE = /^[0-9a-f]{32}$/

const ago = (ms: unknown, now = Date.now()): string => {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  const s = Math.max(0, Math.round((now - ms) / 1000))
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`
}

const safeTime = (ms: unknown): string => {
  try { return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '' } catch { return '' }
}

const SCOPE_CHOICES = GRANTABLE_LEVELS

export function ApproveView({ requestId }: { requestId?: string }) {
  const id = (requestId ?? '').trim()
  const validId = ID_RE.test(id)
  const [req, setReq] = useState<DeviceRequestInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(validId)
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [target, setTarget] = useState<ApprovalTarget | null>(null)
  const { access } = useAccess()
  const people = usePoll(() => api.people(), 15_000)
  const agentChoices = useAgentChoices()

  const load = useCallback(async () => {
    if (!validId) { setLoading(false); return }
    setLoading(true); setError(null)
    try {
      const res = await api.deviceRequest(id)
      setReq(res.request)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setReq(null)
    } finally {
      setLoading(false)
    }
  }, [id, validId])

  useEffect(() => { void load() }, [load])

  const decide = async (what: 'approve' | 'deny') => {
    if (!req) return
    setBusy(what); setActionError(null)
    try {
      if (what === 'approve') {
        const t = target ?? startTarget(heldPersonOf(req))
        if (t.kind === 'level') await api.deviceApprove(req.id, t.scope)
        else if (t.kind === 'person') await api.deviceApprove(req.id, undefined, undefined, t.id)
        else {
          const made = await api.personAdd(t.name.trim(), t.agents)
          await api.deviceApprove(req.id, undefined, undefined, made.person.id)
        }
      }
      else await api.deviceDeny(req.id)
      await load()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  if (!validId) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 py-2">
        <Card className="gap-3 p-4">
          <h2 className="text-base font-semibold">No pairing request</h2>
          <p className="text-sm text-muted-foreground">
            Scan the QR code on the sign-in page, or manage waiting browsers on Sign-in &amp; devices.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" className="h-11 flex-1" onClick={() => navigate('/access')}>Sign-in &amp; devices</Button>
          </div>
        </Card>
      </div>
    )
  }

  if (loading && !req) {
    return <div className="mx-auto max-w-md py-2"><Loading what="Loading request" /></div>
  }

  if (error || !req) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 py-2">
        <Card className="gap-3 p-4">
          <h2 className="text-base font-semibold">Code not found</h2>
          <p className="text-sm text-muted-foreground">
            This pairing request is no longer here or has expired. On that browser, open the sign-in page and ask for access again.
          </p>
          {error && <ErrorBox error={error} />}
          <div className="flex gap-2">
            <Button variant="outline" className="h-11 flex-1" onClick={() => navigate('/access')}>Sign-in &amp; devices</Button>
          </div>
        </Card>
      </div>
    )
  }

  const held = heldPersonOf(req)
  const chosen = target ?? startTarget(held) ?? DEFAULT_TARGET
  const peopleList = people.data?.people ?? null
  const members = (peopleList ?? []).filter(p => p.role === 'member')
  const forPeople = canApproveForPerson(access?.signIn)
  const when = [ago(req.createdAt), safeTime(req.createdAt)].filter(Boolean).join(' · ')
  const from = req.hostname ? `${req.ip} (${req.hostname})` : req.ip

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 py-2">
      <Card className="gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">
            {req.status === 'pending' ? 'Approve sign-in?'
              : req.status === 'approved' ? 'Approved'
              : req.status === 'denied' ? 'Denied'
              : req.status === 'claimed' ? 'Already used'
              : 'Code expired'}
          </h2>
          <Badge variant="outline" className="font-mono text-sm tracking-[.14em]">{req.code}</Badge>
        </div>

        {req.status === 'pending' && (
          <p className="text-sm text-muted-foreground">
            Check that the code matches the screen you scanned. Approving lets that browser in for 90 days{req.shortSignIn ? ' (2 hours here)' : ''}.
          </p>
        )}
        {req.status === 'expired' && (
          <p className="text-sm text-err">
            This code has expired. On that browser, open the sign-in page and ask for access again.
          </p>
        )}
        {req.status === 'claimed' && (
          <p className="text-sm text-muted-foreground">
            This code has already been used to sign in.
          </p>
        )}
        {req.status === 'approved' && (
          <p className="text-sm text-ok">
            That browser is approved and can finish signing in now.
          </p>
        )}
        {req.status === 'denied' && (
          <p className="text-sm text-err">
            This request was denied. That browser was not let in.
          </p>
        )}

        <PropertyList label="Requesting browser">
          {req.name && <Property label="Name" value={req.name} />}
          <Property label="Browser" value={req.device || 'unknown browser'} />
          <Property label="From" value={from || 'unknown'} />
          {when && <Property label="When" value={when} />}
          {req.shortSignIn && (
            <Property label="Access" value={<span className="text-warn">Short sign-in (2 hours){req.shortSignIn.label ? `: ${req.shortSignIn.label}` : ''}</span>} />
          )}
        </PropertyList>

        {actionError && <ErrorBox error={actionError} />}

        {req.status === 'pending' && (
          <div className="flex flex-col gap-2 pt-1">
            <div className="text-xs font-medium text-dim">What this device can do</div>
            <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Device scope">
              {SCOPE_CHOICES.map(c => {
                const active = chosen.kind === 'level' && chosen.scope === c.value
                return (
                  <button
                    key={c.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy !== null}
                    onClick={() => setTarget({ kind: 'level', scope: c.value as Exclude<typeof c.value, 'owner' | 'member'> })}
                    className={`flex flex-col items-start gap-0.5 rounded-ctl border px-3 py-2 text-left transition-colors ${active ? 'border-brand bg-raised text-fg' : 'border-line bg-surface text-dim hover:bg-raised'}`}
                  >
                    <span className="text-sm font-medium">{c.label} <span className="font-normal text-faint">{c.github}</span></span>
                    <span className="text-xs text-faint">{c.about}</span>
                  </button>
                )
              })}
            </div>
            <div className="text-xs font-medium text-dim">Or</div>
            <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="For a person" data-testid="for-a-person">
              {!forPeople && access && <p className="m-0 text-xs text-faint" data-testid="person-needs-signin">{NEED_SIGN_IN_TEXT}</p>}
              {held && <p className="m-0 text-xs text-err" data-testid="held-person-note">{heldPersonNote(held.name)}</p>}
              {members.map(p => {
                const active = chosen.kind === 'person' && chosen.id === p.id
                return (
                  <button key={p.id} type="button" role="radio" aria-checked={active} disabled={busy !== null || !forPeople} onClick={() => setTarget({ kind: 'person', id: p.id })}
                    className={`flex flex-col items-start gap-0.5 rounded-ctl border px-3 py-2 text-left transition-colors ${active ? 'border-brand bg-raised text-fg' : 'border-line bg-surface text-dim hover:bg-raised'}`}>
                    <span className="text-sm font-medium">For a person: {p.name}</span>
                    <span className="text-xs text-faint">Talks with {agentsLine(personAgentNames(p))} and nothing else.</span>
                  </button>
                )
              })}
              <button type="button" role="radio" aria-checked={chosen.kind === 'new'} disabled={busy !== null || !forPeople}
                onClick={() => setTarget(chosen.kind === 'new' ? chosen : { kind: 'new', name: '', agents: [] })}
                className={`flex flex-col items-start gap-0.5 rounded-ctl border px-3 py-2 text-left transition-colors ${chosen.kind === 'new' ? 'border-brand bg-raised text-fg' : 'border-line bg-surface text-dim hover:bg-raised'}`}>
                <span className="text-sm font-medium">For a person: New person…</span>
                <span className="text-xs text-faint">Pick their name and the agents they may talk with.</span>
              </button>
              {chosen.kind === 'new' && (
                <NewPersonFields name={chosen.name} agentsChosen={chosen.agents} agents={agentChoices} disabled={busy !== null}
                  onName={name => setTarget({ ...chosen, name })} onToggle={(a, on) => setTarget({ ...chosen, agents: toggleName(chosen.agents, a, on) })} />
              )}
            </div>
            <div className="flex gap-2.5 pt-1">
              <Button className="h-11 flex-1" disabled={busy !== null || !targetReady(chosen, peopleList)} onClick={() => void decide('approve')}>
                {busy === 'approve' ? 'Approving…' : approveLabel(chosen, peopleList)}
              </Button>
              <Button variant="outline" className="h-11 flex-1" disabled={busy !== null} onClick={() => void decide('deny')}>
                {busy === 'deny' ? 'Denying…' : 'Deny'}
              </Button>
            </div>
          </div>
        )}

        {req.status === 'approved' && (
          <div className="flex gap-2.5 pt-1">
            <Button variant="outline" className="h-11 flex-1" disabled={busy !== null} onClick={() => void decide('deny')}>
              {busy === 'deny' ? 'Taking back…' : 'Take back'}
            </Button>
            <Button variant="outline" className="h-11 flex-1" onClick={() => navigate('/access')}>Sign-in &amp; devices</Button>
          </div>
        )}

        {(req.status === 'expired' || req.status === 'claimed' || req.status === 'denied') && (
          <div className="flex gap-2.5 pt-1">
            <Button variant="outline" className="h-11 flex-1" onClick={() => navigate('/access')}>Sign-in &amp; devices</Button>
          </div>
        )}
      </Card>
    </div>
  )
}
