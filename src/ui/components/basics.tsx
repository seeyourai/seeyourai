// The page's basic pieces: a number with its label, a titled section, and the states of
// something loading (an error, a spinner, nothing to show, or a panel that keeps the last good
// data when a refresh fails), and the plain lines a bot on another computer's tabs show.

import type { ReactNode } from 'react'
import { useReach } from '../reach-page.ts'
import { CONFIRM_READ_TEXT, confirmReadNow, hasReadToConfirm } from '../owner-signin.ts'

export function Stat({ n, k, tone }: { n: ReactNode; k: string; tone?: 'ok' | 'warn' | 'err' }) {
  const color = tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : tone === 'err' ? 'text-err' : ''
  return (
    <div className="stat">
      <div className={color ? `n ${color}` : 'n'}>{n}</div>
      <div className="k">{k}</div>
    </div>
  )
}

export function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="row between">
        <div className="h2">{title}</div>
        {right}
      </div>
      {children}
    </>
  )
}

export function ErrorBox({ error, title }: { error: string; /** Detail (a status code) kept for a tooltip, off the plain line. */ title?: string }) {
  // "Confirm it's you" is never a dead end: the sheet it closed opens again from here (the page's polls then read again).
  if (error === CONFIRM_READ_TEXT && hasReadToConfirm()) {
    return (
      <div className="err-box" title={title} data-testid="confirm-read">
        {error}{' '}
        <button type="button" className="underline" onClick={() => { void confirmReadNow() }}>Confirm it's you</button>
      </div>
    )
  }
  return <div className="err-box" title={title}>{error}</div>
}

/**
 * A failure to read, as a page shows it: an ErrorBox for this computer's own data; for a bot on
 * another computer (`remote`) one calm line, since the error there is already the plain words the
 * proxy chose ("<host> needs an update to show this.", computers/reads.ts reachLine).
 */
export function ReadError({ error, remote = false }: { error: string; remote?: boolean }) {
  return remote ? <RemoteNote>{error}</RemoteNote> : <ErrorBox error={error} />
}

/** One plain line about a bot on another computer: why something is not shown, or that it is read-only here. */
export function RemoteNote({ children, testid = 'remote-note' }: { children: ReactNode; testid?: string }) {
  return <p className="note m-0 text-xs text-muted-foreground" role="status" data-testid={testid}>{children}</p>
}

/** The line over a tab of a bot on another computer: it can be looked at here, and changed only there. */
export function ReadOnlyNote({ host }: { host: string }) {
  return <RemoteNote testid="read-only-note">Read-only here. Open {host}'s dashboard to change it.</RemoteNote>
}

export function Loading({ what = 'Loading' }: { what?: string }) {
  return <div className="spin">{what}…</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

/** Keeps showing stale data when a refresh fails, with the failure above it. */
export function Panel<T>({ state, children, what, remote = false }: {
  state: { data: T | null; error: string | null; loading: boolean }
  children: (data: T) => ReactNode
  what?: string
  /** Read from another computer: a failure is its plain line (ReadError). */
  remote?: boolean
}) {
  // Unreachable is said once, over the page (Unreachable.tsx).
  const said = useReach().down && !remote
  if (!state.data) {
    if (state.error) return <ReadError error={state.error} remote={remote} />
    if (state.loading) return <Loading what={what} />
    return <Empty>Nothing to show.</Empty>
  }
  return (
    <>
      {state.error && !said && <div className="mb-2.5">{remote ? <RemoteNote>{state.error} Showing what it said last.</RemoteNote> : <ErrorBox error="Can't reach the computer right now, retrying… (showing what was loaded before)" title={state.error} />}</div>}
      {children(state.data)}
    </>
  )
}
