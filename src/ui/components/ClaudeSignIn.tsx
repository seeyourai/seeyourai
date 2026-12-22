// Signing in to Claude from the dashboard: Claude's own page, then the code it shows. The setup page uses it for this
// computer's sign-in and the Computers page for each further account; what differs is only who the calls are about.

import { useState } from 'react'
import type { LoginView } from '../../ai-setup/view.ts'
import { Command } from './bot-parts.tsx'
import { ErrorBox } from './basics.tsx'
import { FieldError } from './form-parts.tsx'
import { Warn } from './ProviderPanel.tsx'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const RUNNING = ['starting', 'waiting', 'checking']
export const signingIn = (view: LoginView | undefined): boolean => !!view && RUNNING.includes(view.state)

/** Copies where the browser lets a page, on plain http too. */
function Copy({ text }: { text: string }) {
  const [said, setSaid] = useState('')
  const copy = async () => {
    let ok = false
    try { await navigator.clipboard.writeText(text); ok = true } catch {
      const t = document.createElement('textarea')
      t.value = text
      t.style.position = 'fixed'
      t.style.opacity = '0'
      document.body.append(t)
      t.select()
      try { ok = document.execCommand('copy') } catch { /* said below */ }
      t.remove()
    }
    setSaid(ok ? 'Copied' : 'Not copied: press and hold the link')
    setTimeout(() => setSaid(''), 2500)
  }
  return <Button variant="outline" size="lg" onClick={copy}>{said || 'Copy the link'}</Button>
}

/** Nobody likes a clock that jumps: minutes, until the last one. */
const left = (endsAt: number) => {
  const s = Math.max(0, Math.round((endsAt - Date.now()) / 1000))
  return s > 60 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`
}

export interface SignInCalls {
  start: () => Promise<{ login: LoginView }>
  cancel: () => Promise<{ login: LoginView }>
  code: (code: string) => Promise<{ login: LoginView }>
}

export function ClaudeSignIn({ view, calls, set, reload, intro, note, unknown = false, terminal }: {
  view: LoginView
  calls: SignInCalls
  set: (l: LoginView) => void
  /** Something changed: read again. */
  reload: () => void
  intro: string
  /** What may go wrong here (a dashboard started over SSH). */
  note?: string
  /** Claude Code does not say whether it is signed in. */
  unknown?: boolean
  /** The command that does the same in a terminal. */
  terminal?: string
}) {
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const act = async (fn: () => Promise<{ login: LoginView }>) => {
    if (sending) return
    setSending(true); setErr(null)
    try { set((await fn()).login) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setSending(false); reload() }
  }
  const ended = ['failed', 'cancelled', 'timeout'].includes(view.state)
  return (
    <div data-testid="login" data-state={view.state}>
      {note && <Warn>{note}</Warn>}
      {(view.state === 'idle' || view.state === 'done' || ended) && (
        <>
          {ended && view.detail && (view.state === 'cancelled' ? <p className="small muted mt-0">{view.detail}</p> : <div className="mb-3"><ErrorBox error={view.detail} /></div>)}
          {!ended && <p className="small muted mt-0">{intro}</p>}
          {unknown && <Warn>Claude Code does not say whether it is signed in.</Warn>}
          <Button size="lg" disabled={sending} onClick={() => act(calls.start)}>{ended ? 'Try again' : 'Log in with Claude'}</Button>
        </>
      )}
      {view.state === 'starting' && <p className="small muted m-0">Asking Claude Code for a sign-in link…</p>}
      {view.state === 'waiting' && view.url && (
        <>
          <div className="small"><b>1.</b> Sign in on Claude’s page.</div>
          <div className="row flex-wrap mt-2 mb-1.5">
            <Button asChild size="lg"><a href={view.url} target="_blank" rel="noreferrer noopener">Open Claude’s sign-in page</a></Button>
            <Copy text={view.url} />
          </div>
          <div className="tiny faint wrap">It goes to {new URL(view.url).host}. Any device will do.</div>
          <form className="mt-4" onSubmit={e => { e.preventDefault(); const c = code; setCode(''); void act(() => calls.code(c)) }}>
            <Label htmlFor="su-code" className="text-xs"><b>2.</b> Paste the code it shows you.</Label>
            <div className="row mt-2">
              <Input id="su-code" value={code} onChange={e => setCode(e.target.value)} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="code" />
              <Button size="lg" disabled={!code.trim() || sending}>Continue</Button>
            </div>
          </form>
          {view.problem && <FieldError>{view.problem}</FieldError>}
        </>
      )}
      {view.state === 'checking' && <p className="small muted m-0">Claude Code is checking the code…</p>}
      {err && <FieldError>{err}</FieldError>}
      {signingIn(view) && (
        <div className="row between small mt-3.5">
          <span className="faint">{view.endsAt ? `Ends by itself in ${left(view.endsAt)}.` : ''}</span>
          <Button variant="outline" size="sm" onClick={() => act(calls.cancel)}>Cancel</Button>
        </div>
      )}
      {ended && terminal && <details className="small muted mt-4"><summary>Or in a terminal on this machine</summary><Command>{terminal}</Command></details>}
    </div>
  )
}
