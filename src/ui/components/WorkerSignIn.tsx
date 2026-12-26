// Signing in a Claude account on a worker, from the main dashboard: the same steps as on this computer (ClaudeSignIn.tsx), each
// asked of the worker (/api/workers/<name>/claude-login). The link is in this page only, never in the main computer. What the tab
// remembers is which sign-in it started, not the link or the code: a phone may drop this page while Claude's own is open.

import { useEffect, useRef, useState } from 'react'
import type { SignInAnswer } from '../../ai-setup/view.ts'
import { api, ApiError } from '../api.ts'
import { ClaudeSignIn, signingIn } from './ClaudeSignIn.tsx'
import { Button } from '@/components/ui/button'

/** `login` is '' until it was started. */
export type WorkerSignInNow = SignInAnswer

const LOOK_MS = 1500
/** Looks without an answer before it is given up. */
const LOOKS = 5

const keyOf = (worker: string) => `sya-claude-sign-in:${worker}`
const remember = (worker: string, now: WorkerSignInNow | null): void => {
  try {
    if (now?.login && signingIn(now.view)) sessionStorage.setItem(keyOf(worker), JSON.stringify({ login: now.login }))
    else sessionStorage.removeItem(keyOf(worker))
  } catch { /* no storage: a page that is dropped starts over */ }
}
const remembered = (worker: string): string | null => {
  try {
    const { login } = JSON.parse(sessionStorage.getItem(keyOf(worker)) ?? '{}') as { login?: unknown }
    return typeof login === 'string' ? login : null
  } catch { return null }
}

const words = (e: unknown): string => e instanceof Error ? e.message : String(e)
const ended = (e: unknown): boolean => e instanceof ApiError && e.reason === 'sign-in-ended'

export function useWorkerSignIn(worker: string, onChanged: () => void) {
  const [now, setNow] = useState<WorkerSignInNow | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const missed = useRef(0)

  const take = (a: WorkerSignInNow | null) => {
    missed.current = 0
    remember(worker, a)
    setNow(a)
    // The worker reports its accounts a moment after it is done.
    if (a?.view.state === 'done') { onChanged(); setTimeout(onChanged, 4000) }
  }
  const failWith = (at: WorkerSignInNow, detail: string) => take({ ...at, view: { state: 'failed', detail } })
  const start = async (step: { account: string } | { add: string }): Promise<WorkerSignInNow> => {
    const a = await api.workerClaudeSignIn(worker, { do: 'start', ...step })
    take(a)
    return a
  }

  useEffect(() => {
    const login = remembered(worker)
    if (login) api.workerClaudeSignIn(worker, { do: 'look', login }).then(a => { if (signingIn(a.view) || a.view.state === 'done') take(a); else remember(worker, null) }, e => { if (ended(e)) remember(worker, null) })
  }, [worker])

  // While the worker is busy with it, and once more when its time is over.
  useEffect(() => {
    if (!now?.login || !signingIn(now.view)) return
    const wait = now.view.state === 'waiting' ? Math.max(0, (now.view.endsAt ?? Date.now() + 600_000) - Date.now()) + LOOK_MS : LOOK_MS
    let gone = false
    const timer = setTimeout(() => {
      api.workerClaudeSignIn(worker, { do: 'look', login: now.login }).then(a => { if (!gone) take(a) }, e => {
        if (gone) return
        if (ended(e) || ++missed.current >= LOOKS) failWith(now, words(e))
        else setNow({ ...now }) // looks again
      })
    }, wait)
    return () => { gone = true; clearTimeout(timer) }
  }, [now, worker])

  return {
    now, busy, failed,
    /** Show the first step for this account; nothing is sent yet. */
    open: (a: { id: string; name: string }) => { setFailed(null); take({ login: '', account: { id: a.id, name: a.name }, view: { state: 'idle' } }) },
    close: () => take(null),
    /** Make a new account there and start its sign-in. */
    add: async (name: string): Promise<boolean> => {
      setBusy(true); setFailed(null)
      try { await start({ add: name }); onChanged(); return true } catch (e) { setFailed(words(e)); return false } finally { setBusy(false) }
    },
    calls: {
      start: async () => ({ login: (await start({ account: now!.account.id })).view }),
      cancel: async () => {
        try { const a = await api.workerClaudeSignIn(worker, { do: 'cancel', login: now!.login }); take(a); return { login: a.view } } catch (e) {
          if (!ended(e)) throw e
          take(null)
          return { login: { state: 'idle' as const } }
        }
      },
      code: async (code: string) => {
        const at = now!
        const checking = { ...at, view: { state: 'checking' as const, ...(at.view.endsAt ? { endsAt: at.view.endsAt } : {}) } }
        try { const a = await api.workerClaudeSignIn(worker, { do: 'code', login: at.login, code }); take(a); return { login: a.view } } catch (e) {
          if (ended(e)) failWith(at, words(e))
          // No answer in time, or the connection was lost: the worker may have it all the same. It is not sent again; the worker is asked.
          else if (!(e instanceof ApiError) || e.reason === 'sign-in-slow') take(checking)
          else throw e
          return { login: checking.view }
        }
      },
    },
  }
}

export function WorkerSignIn({ worker, signIn, named = false }: { worker: string; signIn: ReturnType<typeof useWorkerSignIn>; /** It stands apart from the account's row. */ named?: boolean }) {
  const { now } = signIn
  if (!now) return null
  const { account, view, who } = now
  return (
    <div className="mt-3" data-testid="worker-sign-in" data-state={view.state}>
      {named && <div className="mb-2 text-sm font-semibold wrap-anywhere">{account.name}</div>}
      {view.state === 'done' ? (
        <>
          <div role="status" className="text-sm text-ok wrap-anywhere">{account.name} is signed in on {worker}{who?.account ? ` as ${who.account}` : ''}{who?.plan ? `, ${who.plan} plan` : ''}.</div>
          <Button variant="outline" size="sm" className="mt-2 min-h-11" onClick={signIn.close}>Done</Button>
        </>
      ) : (
        <ClaudeSignIn view={view} set={() => {}} reload={() => {}} calls={signIn.calls}
          intro={`${worker} asks Claude for a sign-in page, and you open it here. Sign in with the account you mean by "${account.name}", it shows a code, and you paste the code here. The sign-in stays on ${worker}.`} />
      )}
    </div>
  )
}
