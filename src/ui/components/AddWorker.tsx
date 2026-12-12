// Add worker (Computers page): the whole flow from the dashboard, nothing needed in a terminal here.
//   1. sign-in must be required first (a worker is only as contained as that rule): explained, and
//      one tap turns it on, behind the owner's own sign-in (add-worker.ts: addWorkerStep);
//   2. name the worker, get ONE command to run on it (install first if it is missing there) and a QR of it;
//   3. "Waiting for the worker" turns into the worker's card the moment it joins.
// The link inside is single-use and short-lived (lib/jobs/worker-invite.ts); nothing here stores it.

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, type WorkerInviteResult } from '../api.ts'
import { copyText } from '../copy-text.ts'
import { defaultWorkerName } from '../computer-merge.ts'
import { addWorkerStep, workerInstallCommand, workerJoinCommand, type AddWorkerStep } from '../add-worker.ts'
import { askOwnerSignIn, pageIsLocal, refusalFromAccess } from '../owner-signin.ts'
import type { AccessInfo } from '../access-banner.ts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** A line to copy whole: shown in full (it wraps), selectable, with a Copy button. */
export function CopyLine({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'' | 'copied' | 'failed'>('')
  useEffect(() => {
    if (!state) return
    const t = setTimeout(() => setState(''), 1500)
    return () => clearTimeout(t)
  }, [state])
  return (
    <div className="flex items-start gap-2">
      <code className="min-w-0 flex-1 rounded-ctl border border-line bg-raised px-2 py-1.5 font-mono text-xs break-all select-all">{text}</code>
      <Button variant="outline" size="sm" className="flex-none" aria-label={`Copy the ${label}`}
        onClick={() => copyText(text).then(() => setState('copied'), () => setState('failed'))}>
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
      </Button>
    </div>
  )
}

export const untilTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Step 1: why sign-in has to be on, and the one thing to do about it. */
export function SignInStepView({ step, busy, error, onRequire, onSignIn, onRecheck, atComputer = false, onSetPin }: {
  step: Exclude<AddWorkerStep, { kind: 'ready' }>; busy: boolean; error: string | null
  onRequire: () => void; onSignIn: () => void; onRecheck: () => void
  /** This is the computer itself: a first PIN can be set in place. */
  atComputer?: boolean; onSetPin?: () => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="add-worker-signin" data-step={step.kind}>
      <p className="m-0 text-sm">
        Sign-in is off on this computer, so every computer on your network can already use all of it. A worker would too, and the worker could no longer be limited to its own jobs.
        Turn sign-in on first.
      </p>
      <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-sm leading-snug">
        <li>Devices that are not signed in, phones and browsers on your network included, will get a sign-in page.</li>
        <li>Browsers already signed in stay signed in.</li>
        <li>Turning it back off is only possible in a terminal on this computer.</li>
      </ul>
      {step.kind === 'set-pin' && (
        <div className="flex flex-col gap-1">
          <p className="m-0 text-sm leading-snug">There is no way to sign in yet. On this computer, in a terminal, set a PIN:</p>
          <CopyLine text={step.command} label="PIN command" />
          <span className="tiny faint">{atComputer ? 'Or choose one right here: this is the computer itself.' : 'Set it at the computer itself or from a signed-in owner browser. Then come back and check again.'}</span>
        </div>
      )}
      {step.kind === 'sign-in' && <p className="m-0 text-sm">Only you can change who gets in, so this browser signs in first.</p>}
      {error && <div role="alert" className="tiny text-err">{error}</div>}
      <DialogFooter>
        {step.kind === 'set-pin' && atComputer && <Button size="sm" onClick={onSetPin} disabled={busy} data-testid="add-worker-set-pin">Set a PIN</Button>}
        {step.kind === 'set-pin' && <Button size="sm" variant={atComputer ? 'outline' : 'default'} onClick={onRecheck} disabled={busy} data-testid="add-worker-recheck">Check again</Button>}
        {step.kind === 'sign-in' && <Button size="sm" onClick={onSignIn} disabled={busy} data-testid="add-worker-signin-btn">Sign in</Button>}
        {step.kind === 'require' && <Button size="sm" onClick={onRequire} disabled={busy} data-testid="add-worker-require">{busy ? 'Turning on…' : 'Require sign-in'}</Button>}
      </DialogFooter>
    </div>
  )
}

/** Step 3: the short code to type at the worker, how to start it, and the live wait. `joined` = the worker is in the list now. */
export function JoinStepView({ made, joined, expired }: { made: WorkerInviteResult; joined: boolean; expired: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="add-worker-join">
      <div className="flex flex-col gap-1 rounded-ctl border border-line bg-raised p-3" data-testid="add-worker-code-box">
        <span className="tiny faint">On {made.name}, run the command below, or enter the primary {made.address} and this code</span>
        <code className="select-all font-mono font-semibold" style={{ fontSize: 32, letterSpacing: "0.12em", lineHeight: 1.2 }} data-testid="add-worker-code">{made.code}</code>
        <span className="tiny faint">It works once, until {untilTime(made.expiresAt)}. {made.name} will show a fingerprint: it must read <code className="font-mono">{made.fingerprint}</code>.</span>
      </div>
      <div className="flex flex-col gap-1" data-testid="add-worker-have">
        <Label>Already have seeyourai there? Run</Label>
        <CopyLine text={workerJoinCommand(made)} label="join command" />
        <span className="tiny faint">It holds the code and the fingerprint, so pasting it joins. Typing just <code className="font-mono">seeyourai worker join</code> asks for them instead.</span>
      </div>
      <div className="flex flex-col gap-1" data-testid="add-worker-install">
        <Label>Not installed yet? Run</Label>
        <CopyLine text={workerInstallCommand(made.version)} label="install command" />
        <span className="tiny faint">It installs seeyourai, then asks for the primary and the code above. It holds no secret, so it is safe to paste into a chat.</span>
      </div>
      {joined ? (
        <div role="status" className="small text-ok" data-testid="add-worker-joined">{made.name} joined. It is listed under Workers now.</div>
      ) : expired ? (
        <div role="status" className="small text-warn" data-testid="add-worker-expired">This code ran out, was used up by wrong guesses, or was revoked before {made.name} used it. Close this and make a new one.</div>
      ) : (
        <div role="status" className="small faint" data-testid="add-worker-waiting"><span aria-hidden className="mr-1 inline-block animate-pulse">●</span>Waiting for {made.name} to join…</div>
      )}
      <div className="tiny faint">{made.name} checks that the fingerprint matches before it sends the code, so it only ever talks to this computer, over HTTPS.</div>
      {made.warnings.map(w => <div key={w} role="status" className="tiny text-warn">{w}</div>)}
    </div>
  )
}

/** Add worker: sign-in first if it is off, then the worker's name, then one command to take to it. */
export function AddWorkerDialog({ open, onOpenChange, onMade }: { open: boolean; onOpenChange: (open: boolean) => void; onMade: () => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [noTailscale, setNoTailscale] = useState(false)
  const [made, setMade] = useState<WorkerInviteResult | null>(null)
  const [access, setAccess] = useState<AccessInfo | null>(null)
  const [joined, setJoined] = useState(false)
  const [expired, setExpired] = useState(false)
  // The owner's own computers that are not workers yet, by their own names: the name starts as the computer's.
  const [suggested, setSuggested] = useState<string[]>([])

  const check = useCallback(async () => {
    setBusy(true); setError(null)
    try { setAccess(await api.access()) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => {
    if (!open) return
    let alive = true
    api.workerNameSuggestions().then(r => {
      if (!alive) return
      setSuggested(r.names)
      setName(n => n || defaultWorkerName(r.names))
    }, () => { /* an older computer or no Tailscale: the box starts empty */ })
    return () => { alive = false }
  }, [open])
  useEffect(() => {
    if (open) void check()
    else { setSuggested([]); setName(''); setError(null); setNoTailscale(false); setMade(null); setAccess(null); setJoined(false); setExpired(false) }
  }, [open, check])

  // After the link is made, watch the workers list until this one appears.
  useEffect(() => {
    if (!made || joined) return
    let alive = true
    let missing = 0
    const tick = async () => {
      try {
        const w = await api.workers()
        if (!alive) return
        if (w.workers.some(x => x.name === made.name)) { setJoined(true); onMade() }
        // Gone from the pending list on two polls running (used up elsewhere, revoked or out of time).
        else if (!w.invites.some(i => i.name === made.name)) { if (++missing >= 2) setExpired(true) }
        else missing = 0
      } catch { /* the next poll tries again */ }
    }
    const t = setInterval(() => void tick(), 3_000)
    return () => { alive = false; clearInterval(t) }
  }, [made, joined, onMade])

  const step = access ? addWorkerStep(access) : null
  const require = async () => {
    setBusy(true); setError(null)
    try { setAccess(await api.requireSignIn()) } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      if (e instanceof ApiError && (e.reason === 'no-credential' || e.reason === 'passkey-only')) void check()
    } finally { setBusy(false) }
  }
  const signIn = async () => {
    if (!access) return
    if (await askOwnerSignIn(refusalFromAccess(access, 'add a worker', pageIsLocal(location.hostname)))) await check()
  }
  const setPinHere = async () => {
    if (!access) return
    if (await askOwnerSignIn(refusalFromAccess(access, 'set a PIN', pageIsLocal(location.hostname)))) await check()
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null); setNoTailscale(false)
    try {
      setMade(await api.workerInvite(name.trim().toLowerCase()))
      onMade()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setNoTailscale(err instanceof ApiError && err.reason === 'no-tailscale')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="add-worker">
        <DialogHeader>
          <DialogTitle>{made ? `Join ${made.name}` : step && step.kind !== 'ready' ? 'Require sign-in first' : 'Add worker'}</DialogTitle>
          <DialogDescription>
            {made
              ? `Type a short code at ${made.name}. This page shows when it has joined.`
              : step && step.kind !== 'ready'
                ? 'A worker is another of your computers that runs jobs for this one.'
                : 'Name the computer that will run jobs for this one. You get a short code to type there. It works once, for an hour, and you can revoke it until it is used.'}
          </DialogDescription>
        </DialogHeader>
        {made ? (
          <>
            <JoinStepView made={made} joined={joined} expired={expired} />
            <DialogFooter><Button size="sm" onClick={() => onOpenChange(false)}>{joined ? 'Done' : 'Close'}</Button></DialogFooter>
          </>
        ) : !step ? (
          <div className="small faint" role="status">{error ?? 'Checking sign-in…'}</div>
        ) : step.kind !== 'ready' ? (
          <SignInStepView step={step} busy={busy} error={error} onRequire={() => void require()} onSignIn={() => void signIn()} onRecheck={() => void check()} atComputer={access?.atComputer === true} onSetPin={() => void setPinHere()} />
        ) : (
          <form className="flex flex-col gap-2" onSubmit={e => void submit(e)}>
            <Label htmlFor="worker-name">Worker name</Label>
            <Input id="worker-name" value={name} placeholder="demo-linux" autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false}
              onChange={e => setName(e.target.value)} />
            {suggested.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" data-testid="add-worker-suggestions">
                <span className="tiny faint">Your computers:</span>
                {suggested.map(n => (
                  <Button key={n} type="button" size="sm" variant={name === n ? 'default' : 'outline'} onClick={() => setName(n)}>{n}</Button>
                ))}
              </div>
            )}
            <div className="tiny faint">Letters, digits and '-'. Start from the computer's own name so it is one machine in the list, or choose another: it is how this computer will list the worker.</div>
            {error && <div role="alert" className="tiny text-err" data-testid={noTailscale ? 'add-worker-no-tailscale' : undefined}>{error}</div>}
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={busy || !name.trim()}>{busy ? 'Making…' : noTailscale ? 'Try again' : 'Make the command'}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
