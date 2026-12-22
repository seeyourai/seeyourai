// Small shared hooks. Deliberately hand-rolled: a data-fetching library would
// be a heavier dependency than the whole UI it serves.

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { startPolling } from './poll.ts'
import { readOnce } from './api.ts'
import { keepEmbed } from './embed.ts'
import { ACCESS_CHANGED, ACCESS_UNKNOWN, accessFrom, type AccessState, type Scope } from './access-state.ts'
import { mayLeave } from './leave-guard.ts'

export interface Async<T> {
  data: T | null
  error: string | null
  loading: boolean
  reload: () => void
}

/** Fetch on mount and on an interval, paused while the tab is hidden (see poll.ts). A failed
 *  poll leaves the LAST GOOD data and shows the error beside it. A response after unmount is
 *  dropped. */
export function usePoll<T>(fn: (signal: AbortSignal) => Promise<T>, everyMs = 30_000, deps: unknown[] = [], enabled = true): Async<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [nonce, setNonce] = useState(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  const reload = useCallback(() => setNonce(n => n + 1), [])

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller

    // Resolves false when the read failed, so startPolling retries soon (2 s, 5 s, 10 s, 30 s).
    const run = async (): Promise<boolean> => {
      try {
        const next = await fnRef.current(signal)
        if (signal.aborted) return true
        setData(next)
        setError(null)
        return true
      } catch (e) {
        if (signal.aborted) return true
        setError(e instanceof Error ? e.message : String(e))
        return false
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }

    const stop = startPolling(run, everyMs, typeof document === 'undefined' ? undefined : document)
    // The network came back: read again now, whatever the backoff says.
    const onOnline = () => setNonce(n => n + 1)
    if (typeof window !== 'undefined') window.addEventListener('online', onOnline)
    return () => {
      if (typeof window !== 'undefined') window.removeEventListener('online', onOnline)
      controller.abort()
      stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [everyMs, nonce, enabled, ...deps])

  return { data, error, loading, reload }
}

/** Re-render on browser back/forward, so real links and history keep working.
 *  A server render (the tab tests) has no location: the address is empty until the browser has one. */
export function usePathname(): string {
  const read = () => (typeof location === 'undefined' ? '/' : location.pathname + location.search)
  const [path, setPath] = useState(read)
  useEffect(() => {
    const on = () => setPath(read())
    addEventListener('popstate', on)
    // Catch up: an address changed before this listened (an old one sent on at first draw).
    on()
    return () => removeEventListener('popstate', on)
  }, [])
  return path
}

/** Go to a URL without a reload, then tell the app to re-read the route. `replace`: in place of
 *  the current history entry, so Back does not return to it. `state` is kept on the entry.
 *  With unsaved words on the page, another address waits for an answer (leave-guard.ts). */
export function navigate(rawUrl: string, o: { replace?: boolean; state?: object } = {}): void {
  const url = keepEmbed(rawUrl, location.search) // a page in the canvas's frame stays chrome-less
  if (!mayLeave(url, () => navigate(rawUrl, o))) return
  if (o.replace) history.replaceState(o.state ?? {}, '', url)
  else history.pushState(o.state ?? {}, '', url)
  dispatchEvent(new PopStateEvent('popstate'))
}

// A small string-set persisted in localStorage, shared across tabs/components of
// the same app via a storage event + a same-tab custom event. Used for pinned
// bots — a per-device preference with no server state (the dashboard has no
// accounts), which is exactly what localStorage is for.
export function usePersistentSet(key: string): {
  has: (v: string) => boolean
  toggle: (v: string) => void
  values: string[]
} {
  const read = (): string[] => {
    try {
      const raw = localStorage.getItem(key)
      const arr = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  }
  const [values, setValues] = useState<string[]>(read)

  useEffect(() => {
    // Cross-tab (storage) and same-tab (custom event) sync.
    const reload = () => setValues(read())
    const onStorage = (e: StorageEvent) => { if (e.key === key) reload() }
    addEventListener('storage', onStorage)
    addEventListener('sya:persist', reload as EventListener)
    return () => {
      removeEventListener('storage', onStorage)
      removeEventListener('sya:persist', reload as EventListener)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const toggle = (v: string) => {
    const next = read()
    const i = next.indexOf(v)
    if (i >= 0) next.splice(i, 1)
    else next.push(v)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* private mode / quota */ }
    setValues(next)
    dispatchEvent(new Event('sya:persist')) // notify other components this tab
  }

  return { has: (v: string) => values.includes(v), toggle, values }
}

/** How much of a bot's run label (ui/run-label.ts) fits: the effort goes first on a narrow screen, then the provider word. */
export function useRunDrop(): 0 | 1 | 2 {
  const get = (): 0 | 1 | 2 => (typeof matchMedia === 'undefined' ? 0 : matchMedia('(max-width: 319px)').matches ? 2 : matchMedia('(max-width: 359px)').matches ? 1 : 0)
  const [drop, setDrop] = useState(get)
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return
    const on = () => setDrop(get())
    const qs = [matchMedia('(max-width: 319px)'), matchMedia('(max-width: 359px)')]
    qs.forEach(q => q.addEventListener('change', on))
    return () => qs.forEach(q => q.removeEventListener('change', on))
  }, [])
  return drop
}

/** A popup that is open closes on a press outside `box`, and on Escape. The bot picker and the
 *  Talk page's ⋮ menu share it. */
export function useDismiss(open: boolean, box: RefObject<HTMLElement | null>, close: () => void): void {
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) closeRef.current() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current() }
    addEventListener('pointerdown', onDown)
    addEventListener('keydown', onKey)
    return () => { removeEventListener('pointerdown', onDown); removeEventListener('keydown', onKey) }
  }, [open, box])
}

/** What GET /api/access says about this browser; asked again whenever a sign-in changes it (ACCESS_CHANGED). */
export function useAccess(): AccessState {
  const [state, setState] = useState<AccessState>(ACCESS_UNKNOWN)
  useEffect(() => {
    let live = true
    const load = () => {
      readOnce('/api/access', { headers: { accept: 'application/json' } })
        .then(r => (r.ok ? r.json() : null))
        .then((d: unknown) => { if (live && d) setState(accessFrom(d)) })
        .catch(() => { /* keep what we had */ })
    }
    load()
    addEventListener(ACCESS_CHANGED, load)
    return () => { live = false; removeEventListener(ACCESS_CHANGED, load) }
  }, [])
  return state
}

/** Current session's access scope from GET /api/access (defaults to 'owner' until loaded). */
export function useSessionScope(): Scope {
  return useAccess().scope
}
