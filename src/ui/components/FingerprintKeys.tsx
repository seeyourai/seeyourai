// Fingerprint keys in Settings, Sign-in & devices (the Android app): "Use fingerprint on this phone" (only inside the app)
// and the keys that exist, each under its device with Remove. The daemon decides who may (device-key-routes): an Owner
// session on https with a fresh sign-in, else the sign-in sheet opens first and the add is tried once more.

import { useEffect, useState } from 'react'
import { FingerprintIcon } from 'lucide-react'
import { api, type DeviceKeyInfo, type SessionInfo } from '../api.ts'
import { appAuthBridge, askOwnerSignIn, enrollFingerprint, fingerprintEnrollability, hasOwnerSignInHost, ownerRefusalOf } from '../owner-signin.ts'
import { Button } from '@/components/ui/button'

const when = (t: number | null): string => (t ? new Date(t).toLocaleDateString() : 'never')

export interface FingerprintKeysViewProps {
  keys: DeviceKeyInfo[]
  /** Each key's device, by the session handle the daemon gave it. */
  names: Record<string, string>
  /** This page is in the app and can ask for a fingerprint. */
  canAdd: boolean
  /** This browser's own session already has a key. */
  haveOwn: boolean
  /** Why a fingerprint cannot be added from this session (the daemon's one line): the button gives way to it. */
  cannotAddReason?: string | null
  busy?: boolean
  error?: string | null
  done?: string | null
  onAdd?: () => void
  onRemove?: (id: string) => void
}

export function FingerprintKeysView({ keys, names, canAdd, haveOwn, cannotAddReason = null, busy = false, error, done, onAdd, onRemove }: FingerprintKeysViewProps) {
  if (!canAdd && keys.length === 0) return null
  return (
    <div className="flex flex-col gap-2" data-testid="fingerprint-keys">
      {keys.map(k => (
        <div className="access-row" key={k.id} data-testid="fingerprint-key">
          <span className="small">{k.label} on {names[k.handle] ?? 'a signed-in device'}{k.mine ? ' · this phone' : ''} · added {when(k.createdAt)}, used {when(k.lastUsedAt)}</span>
          <span className="spacer flex-1" />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onRemove?.(k.id)}>Remove</Button>
        </div>
      ))}
      {canAdd && cannotAddReason && <p className="tiny faint m-0" data-testid="fingerprint-cannot-add">{cannotAddReason}</p>}
      {canAdd && !cannotAddReason && (
        <div className="flex flex-col gap-1">
          <div>
            <Button type="button" size="sm" disabled={busy} onClick={() => onAdd?.()} data-testid="fingerprint-add-button">
              <FingerprintIcon aria-hidden="true" /> {busy ? 'Waiting for the fingerprint…' : haveOwn ? 'Use a new fingerprint key on this phone' : 'Use fingerprint on this phone'}
            </Button>
          </div>
          <p className="tiny faint m-0">Confirm it’s you with this phone’s fingerprint instead of the PIN.</p>
        </div>
      )}
      {done && <p role="status" className="small m-0" data-testid="fingerprint-done">{done}</p>}
      {error && <p role="alert" className="small access-err m-0" data-testid="fingerprint-error">{error}</p>}
    </div>
  )
}

export function FingerprintKeys({ keys, sessions, reload }: { keys: DeviceKeyInfo[]; sessions: SessionInfo[]; reload?: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const bridge = typeof window === 'undefined' ? null : appAuthBridge(window)
  const [reason, setReason] = useState<string | null>(null)
  useEffect(() => {
    if (!bridge) return
    let live = true
    void fingerprintEnrollability().then(r => { if (live) setReason(r && !r.canEnroll ? (r.reason ?? 'A fingerprint cannot be added from this session.') : null) })
    return () => { live = false }
  }, [!!bridge, keys.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const names = Object.fromEntries(sessions.map(s => [String(s.id), String(s.name ?? s.label ?? s.device ?? 'a signed-in device')]))
  const add = async () => {
    if (!bridge) return
    setBusy(true); setError(null); setDone(null)
    try {
      for (let attempt = 0; ; attempt++) {
        try { await enrollFingerprint(bridge, 'Fingerprint'); break } catch (e) {
          // A stale sign-in opens the sheet, then the add runs once more (the begin was refused, nothing was made yet).
          const x = e as { status?: number; body?: unknown }
          const refusal = attempt === 0 && hasOwnerSignInHost() ? ownerRefusalOf(x.status ?? 0, x.body, 'add a fingerprint') : null
          if (refusal && (await askOwnerSignIn(refusal))) continue
          throw e
        }
      }
      setDone('Added. Next time it asks you to confirm it’s you, use your fingerprint.')
      reload?.()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const remove = async (id: string) => {
    if (!confirm('Remove this fingerprint key? Confirming it’s you will use the PIN again.')) return
    setBusy(true); setError(null)
    try {
      await api.deviceKeyRemove(id)
      // The phone drops its half too, when this is its own key.
      if (bridge && keys.find(k => k.id === id)?.mine) await bridge.call('auth.forget', {}).catch(() => null)
      reload?.()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return <FingerprintKeysView keys={keys} names={names} canAdd={bridge !== null} haveOwn={keys.some(k => k.mine)} cannotAddReason={reason} busy={busy} error={error} done={done} onAdd={add} onRemove={remove} />
}
