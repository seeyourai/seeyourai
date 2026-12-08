// /approve?id=<request-id> — phone-first pairing approval page.
//
// Reached by scanning the QR code on /login (after signing in if sign-in is on).
// Loading this page only reads the request's public fields; only tapping Approve
// (POST /api/devices/approve) lets that browser in.

import { useCallback, useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { api, type DeviceRequestInfo, type SessionScope } from '../api.ts'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { Property, PropertyList } from '../components/PropertyList.tsx'
import { navigate } from '../hooks.ts'

const ID_RE = /^[0-9a-f]{32}$/

const ago = (ms: unknown, now = Date.now()): string => {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  const s = Math.max(0, Math.round((now - ms) / 1000))
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`
}

const safeTime = (ms: unknown): string => {
  try { return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '' } catch { return '' }
}

const SCOPE_CHOICES: readonly { value: SessionScope; label: string; about: string }[] = [
  { value: 'no-terminal', label: 'No Terminal', about: 'Everything except Terminal' },
  { value: 'chat', label: 'Chat only', about: 'View dashboard & chat with agents' },
  { value: 'full', label: 'Full', about: 'Everything, including Terminal' },
]

export function ApproveView({ requestId }: { requestId?: string }) {
  const id = (requestId ?? '').trim()
  const validId = ID_RE.test(id)
  const [req, setReq] = useState<DeviceRequestInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(validId)
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [scope, setScope] = useState<SessionScope>('no-terminal')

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
      if (what === 'approve') await api.deviceApprove(req.id, scope)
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
            This pairing request is no longer here or has expired. Refresh the sign-in page on that browser to get a new QR code.
          </p>
          {error && <ErrorBox error={error} />}
          <div className="flex gap-2">
            <Button variant="outline" className="h-11 flex-1" onClick={() => navigate('/access')}>Sign-in &amp; devices</Button>
          </div>
        </Card>
      </div>
    )
  }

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
            This code has expired. Refresh the sign-in page on that browser to get a new QR code.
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
                const active = scope === c.value
                return (
                  <button
                    key={c.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy !== null}
                    onClick={() => setScope(c.value)}
                    className={`flex items-center justify-between rounded-ctl border px-3 py-2 text-left transition-colors ${active ? 'border-brand bg-raised text-fg' : 'border-line bg-surface text-dim hover:bg-raised'}`}
                  >
                    <span className="text-sm font-medium">{c.label}</span>
                    <span className="text-xs text-faint">{c.about}</span>
                  </button>
                )
              })}
            </div>
            <div className="flex gap-2.5 pt-1">
              <Button className="h-11 flex-1" disabled={busy !== null} onClick={() => void decide('approve')}>
                {busy === 'approve' ? 'Approving…' : 'Approve'}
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
