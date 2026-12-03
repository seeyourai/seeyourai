// The page's basic pieces: a number with its label, a titled section, and the states of
// something loading (an error, a spinner, nothing to show, or a panel that keeps the last good
// data when a refresh fails).

import type { ReactNode } from 'react'

export function Stat({ n, k, tone }: { n: ReactNode; k: string; tone?: 'ok' | 'warn' | 'err' }) {
  const color = tone === 'ok' ? 'var(--ok)' : tone === 'warn' ? 'var(--warn)' : tone === 'err' ? 'var(--err)' : undefined
  return (
    <div className="stat">
      <div className="n" style={color ? { color } : undefined}>{n}</div>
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

export function ErrorBox({ error }: { error: string }) {
  return <div className="err-box">{error}</div>
}

export function Loading({ what = 'Loading' }: { what?: string }) {
  return <div className="spin">{what}…</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

/** Keeps showing stale data when a refresh fails, with the failure above it. */
export function Panel<T>({ state, children, what }: {
  state: { data: T | null; error: string | null; loading: boolean }
  children: (data: T) => ReactNode
  what?: string
}) {
  if (!state.data) {
    if (state.error) return <ErrorBox error={state.error} />
    if (state.loading) return <Loading what={what} />
    return <Empty>Nothing to show.</Empty>
  }
  return (
    <>
      {state.error && <div style={{ marginBottom: 10 }}><ErrorBox error={`${state.error} — showing the last good data`} /></div>}
      {children(state.data)}
    </>
  )
}
