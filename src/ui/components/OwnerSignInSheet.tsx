// The sign-in sheet that opens where an "only the owner can change this" refusal happened
// (owner-signin.ts). It slides up from the bottom on a phone, offers only what this computer has
// set up, and on success the action that was tapped runs again. Controlled by OwnerSignInView so
// a test or a media scene can draw each state; OwnerSignInSheet connects it.

import { useEffect, useState } from 'react'
import { FingerprintIcon, KeyRoundIcon, XIcon } from 'lucide-react'
import { api } from '../api.ts'
import { SetPinForm } from './SetPinForm.tsx'
import { appAuthBridge, confirmedNote, enrollFingerprint, finishOwnerSignIn, fingerprintReady, fingerprintTurnBackOn, proveWithFingerprint, SHEET_FINGERPRINT_NOTES, offeredMethods, pageIsLocal, pinOnlyAtComputer, passkeyNeedsSecureAddress, passkeyOffer, secureAddresses, setPinThenSignIn, sheetNote, signInWith, watchOwnerSignIn, type OwnerRefusal, type SignInMethod } from '../owner-signin.ts'
import { browserHasPasskeys, signInWithPasskey } from '../passkey-signin.ts'
import { addPasskeyHere, defaultPasskeyName } from '../passkey-add.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'

export interface OwnerSignInViewProps {
  refusal: OwnerRefusal
  /** Whether this browser can use a passkey (a secure address). */
  passkeys: boolean
  /** The page is on this Mac itself (localhost): the passkey is its Touch ID one. */
  thisMac?: boolean
  /** The way picked, or null for the first of those offered. */
  method?: SignInMethod | null
  busy?: boolean
  error?: string | null
  onPick?: (m: SignInMethod) => void
  onSubmit?: (m: SignInMethod, secret: string) => void
  /** The first PIN, chosen here (only offered when nothing is set up and this is the computer itself). */
  onSetPin?: (pin: string) => void
  /** This page's address, to offer the https one or this computer when a passkey cannot run here. */
  where?: { protocol: string; hostname: string; port: string }
  /** In the app, with a fingerprint key for this session: "Use fingerprint" leads, the PIN stays below. */
  fingerprint?: boolean
  /** Closes the sheet (the Close button when there is nothing to type here). */
  onClose?: () => void
  onFingerprint?: () => void
}

const LABEL: Record<SignInMethod, string> = { passkey: 'Passkey', pin: 'PIN', password: 'Password' }

/** The sheet's content. */
export function OwnerSignInView({ refusal, passkeys, thisMac = false, method, busy = false, error, onPick, onSubmit, onSetPin, where, fingerprint = false, onFingerprint, onClose }: OwnerSignInViewProps) {
  const offered = offeredMethods(refusal, { passkeys })
  const chosen = method && offered.includes(method) ? method : offered[0] ?? null
  const [secret, setSecret] = useState('')
  const note = sheetNote(refusal, offered)
  return (
    <div className="flex flex-col gap-3 px-4 pb-4" data-testid="owner-signin">
      <p className="m-0 text-sm text-dim" data-testid="owner-signin-note">{note}</p>
      {passkeyNeedsSecureAddress(refusal, offered) && where && (() => {
        const a = secureAddresses(where)
        return (
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm" data-testid="owner-signin-secure-links">
            {a.https && <li><a className="text-primary underline" href={a.https}>Open as {a.https}</a></li>}
            <li><a className="text-primary underline" href={a.computer}>Or on this computer: {a.computer}</a></li>
          </ul>
        )
      })()}
      {fingerprint && (
        <Button type="button" size="lg" disabled={busy} onClick={() => onFingerprint?.()} data-testid="owner-signin-fingerprint">
          <FingerprintIcon aria-hidden="true" /> Use fingerprint
        </Button>
      )}
      {offered.length > 1 && (
        <div className="flex gap-2" role="group" aria-label="Sign in with">
          {offered.map(m => (
            <Button key={m} type="button" size="sm" variant={m === chosen ? 'default' : 'outline'} className="flex-1" aria-pressed={m === chosen} onClick={() => { setSecret(''); onPick?.(m) }}>{LABEL[m]}</Button>
          ))}
        </div>
      )}
      {chosen === 'passkey' && (
        <Button type="button" size="lg" disabled={busy} onClick={() => onSubmit?.('passkey', '')}>
          <KeyRoundIcon aria-hidden="true" /> {thisMac ? 'Sign in here with Touch ID' : 'Use your passkey'}
        </Button>
      )}
      {(chosen === 'pin' || chosen === 'password') && (
        <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (secret) onSubmit?.(chosen, secret) }}>
          <label className="text-xs text-faint" htmlFor="owner-signin-secret">{chosen === 'pin' ? 'PIN' : 'Password'}</label>
          <Input id="owner-signin-secret" data-testid="owner-signin-secret" type="password" autoComplete={chosen === 'pin' ? 'one-time-code' : 'current-password'}
            inputMode={chosen === 'pin' ? 'numeric' : undefined} value={secret} onChange={e => setSecret(e.target.value)} className="h-11" />
          <Button type="submit" size="lg" disabled={busy || !secret}>Sign in and continue</Button>
        </form>
      )}
      {offered.length === 0 && refusal.canSetPin && <SetPinForm mode="set" busy={busy} submitLabel="Set PIN and continue" onSubmit={pin => onSetPin?.(pin)} />}
      {pinOnlyAtComputer(refusal, offered) && <Button type="button" size="lg" variant="outline" onClick={() => onClose?.()} data-testid="owner-signin-close">Close</Button>}
      {error && <p role="alert" className="m-0 text-sm text-err" data-testid="owner-signin-error">{error}</p>}
    </div>
  )
}

/**
 * The note after a sign-in in the sheet: "Confirmed: …", and, when there is no passkey yet and this browser can make one,
 * the button that adds one so the next confirm is a single tap. Controlled, for tests and media scenes.
 */
export function ConfirmedNote({ offer, state = 'idle', onAdd, onClose, fingerprintOffer = false, fingerprintState = 'idle', onFingerprint }: { offer: string | null; state?: 'idle' | 'adding' | 'added' | string; onAdd?: () => void; onClose?: () => void; fingerprintOffer?: boolean; fingerprintState?: 'idle' | 'adding' | 'added' | string; onFingerprint?: () => void }) {
  return (
    <div role="status" data-testid="owner-confirmed" className="fixed right-[calc(var(--safe-right,0px)+1rem)] top-[calc(var(--safe-top,0px)+4rem)] z-50 m-0 flex w-[min(24rem,calc(100vw-2rem))] flex-col items-center gap-2 rounded-md border border-border bg-card py-2 pl-3 pr-8 text-center text-sm shadow-md lg:top-[calc(var(--safe-top,0px)+1rem)]">
      {/* Below 1024px the header bar (Menu, account) is on top: the note sits under it. The X always closes, offer or not. */}
      <button type="button" aria-label="Close" data-testid="owner-confirmed-close" onClick={onClose} className="absolute right-1 top-1 inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:text-foreground"><XIcon aria-hidden="true" className="size-4" /></button>
      <span>{confirmedNote()}</span>
      {offer && state !== 'added' && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button type="button" size="sm" disabled={state === 'adding'} onClick={onAdd} data-testid="owner-confirmed-add-passkey"><KeyRoundIcon aria-hidden="true" /> {offer}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>Not now</Button>
        </div>
      )}
      {fingerprintOffer && fingerprintState !== 'added' && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button type="button" size="sm" disabled={fingerprintState === 'adding'} onClick={onFingerprint} data-testid="owner-confirmed-fingerprint"><FingerprintIcon aria-hidden="true" /> Turn the fingerprint back on</Button>
          {!offer && <Button type="button" size="sm" variant="ghost" onClick={onClose}>Not now</Button>}
        </div>
      )}
      {fingerprintState === 'added' && <span data-testid="owner-confirmed-fingerprint-added">Fingerprint is on again.</span>}
      {fingerprintState !== 'idle' && fingerprintState !== 'adding' && fingerprintState !== 'added' && <span role="alert" className="text-err">{fingerprintState}</span>}
      {state === 'added' && <span data-testid="owner-confirmed-passkey-added">Passkey added. Next time it is one tap.</span>}
      {state !== 'idle' && state !== 'adding' && state !== 'added' && <span role="alert" className="text-err">{state}</span>}
    </div>
  )
}

/** Mounted once by the app: opens the sheet when a refusal asks, and answers it. */
export function OwnerSignInSheet() {
  const [refusal, setRefusal] = useState<OwnerRefusal | null>(null)
  const [method, setMethod] = useState<SignInMethod | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [offer, setOffer] = useState<string | null>(null)
  const [fingerprint, setFingerprint] = useState(false)
  const [adding, setAdding] = useState<string>('idle')
  const [restore, setRestore] = useState(false)
  const [restoring, setRestoring] = useState<string>('idle')
  useEffect(() => watchOwnerSignIn(r => { setRefusal(r); setMethod(null); setError(null); setBusy(false); setFingerprint(false) }), [])
  // With a passkey offer the note stays until it is answered; without one it goes after a few seconds.
  const confirm = (o: string | null, again = false) => { setOffer(o); setAdding('idle'); setRestore(again); setRestoring('idle'); setConfirmed(true); if (!o && !again) setTimeout(() => setConfirmed(false), 6000) }
  // The proof is fresh right after a sign-in, so the key can be added back at once.
  const turnFingerprintOn = async () => {
    const bridge = appAuthBridge(window)
    if (!bridge) return
    setRestoring('adding')
    try {
      await enrollFingerprint(bridge, 'Fingerprint')
      setRestoring('added')
      setTimeout(() => setConfirmed(false), 4000)
    } catch (e) { setRestoring(e instanceof Error ? e.message : String(e)) }
  }
  const addPasskey = async () => {
    setAdding('adding')
    try {
      await addPasskeyHere(defaultPasskeyName(navigator.userAgent))
      setAdding('added')
      setTimeout(() => setConfirmed(false), 4000)
    } catch (e) {
      setAdding(e instanceof Error ? e.message : String(e))
    }
  }
  // In the app, a fingerprint can answer "confirm it's you" when this session has a key and the phone still holds its half.
  useEffect(() => {
    if (refusal?.reason !== 'confirm-it-is-you') return
    let live = true
    void fingerprintReady(window).then(k => { if (live) setFingerprint(k !== null) })
    return () => { live = false }
  }, [refusal])
  const submit = async (m: SignInMethod, secret: string) => {
    setBusy(true); setError(null)
    const ask = refusal
    try {
      if (m === 'passkey') await signInWithPasskey()
      else await signInWith(m, secret)
      finishOwnerSignIn(true)
      const again = await fingerprintTurnBackOn(window)
      confirm(ask ? passkeyOffer(ask, m, { passkeys: browserHasPasskeys() }, pageIsLocal(window.location.hostname)) : null, again)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  // Any trouble falls back to the PIN below, quietly: the button goes away only when the key itself is gone.
  const useFingerprint = async () => {
    const bridge = appAuthBridge(window)
    if (!bridge) return
    setBusy(true); setError(null)
    let code = ''
    const ok = await proveWithFingerprint(bridge, fetch, c => { code = c })
    if (ok) { finishOwnerSignIn(true); confirm(null); return }
    setBusy(false)
    // The PIN stays below; say in one line why the fingerprint did not do it (a cancel needs no words).
    if (SHEET_FINGERPRINT_NOTES[code]) setError(SHEET_FINGERPRINT_NOTES[code]!)
    if (await fingerprintReady(window) === null) setFingerprint(false)
  }
  const setPin = async (pin: string) => {
    setBusy(true); setError(null)
    try {
      await setPinThenSignIn(pin, p => api.setPin(p))
      finishOwnerSignIn(true)
      confirm(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  return (
    <>
    {confirmed && <ConfirmedNote offer={offer} state={adding} onAdd={() => { void addPasskey() }} onClose={() => setConfirmed(false)} fingerprintOffer={restore} fingerprintState={restoring} onFingerprint={() => { void turnFingerprintOn() }} />}
    <Sheet open={refusal !== null} onOpenChange={o => { if (!o) finishOwnerSignIn(false) }}>
      <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto rounded-t-xl" data-testid="owner-signin-sheet">
        <SheetHeader>
          <SheetTitle>{refusal?.reason === 'confirm-it-is-you' ? `Confirm it's you to ${refusal.action}` : `Sign in to ${refusal?.action ?? 'do this'}`}</SheetTitle>
          <SheetDescription>{refusal?.reason === 'confirm-it-is-you' ? (pinOnlyAtComputer(refusal, offeredMethods(refusal, { passkeys: browserHasPasskeys() })) ? 'You are signed in, but this is too important to rest on a browser left open.' : 'You are signed in, but this is too important to rest on a browser left open. Sign in again now, and it carries on.') : 'Only the owner can do this. Sign in, and it carries on.'}</SheetDescription>
        </SheetHeader>
        {refusal && <OwnerSignInView refusal={refusal} passkeys={browserHasPasskeys()} thisMac={pageIsLocal(window.location.hostname)} method={method} busy={busy} error={error} onPick={setMethod} onSubmit={submit} onSetPin={setPin} where={window.location} fingerprint={fingerprint} onFingerprint={useFingerprint} onClose={() => finishOwnerSignIn(false)} />}
      </SheetContent>
    </Sheet>
    </>
  )
}
