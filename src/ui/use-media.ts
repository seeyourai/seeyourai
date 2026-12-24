// Whether the window matches a media query, live. One place for the subscription; the queries are named by who asks.

import { useSyncExternalStore } from 'react'

/** A computer's layout: the agent list is a column and the page has no header of its own (Tailwind's `lg:`). Below it is the phone's. */
export const COMPUTER_QUERY = '(min-width: 1024px)'

/** `fallback`: the answer without a window (a server-side render). */
export function useMedia(query: string, fallback = false): boolean {
  return useSyncExternalStore(
    fn => {
      if (typeof matchMedia === 'undefined') return () => {}
      const m = matchMedia(query)
      m.addEventListener('change', fn)
      return () => m.removeEventListener('change', fn)
    },
    () => (typeof matchMedia === 'undefined' ? fallback : matchMedia(query).matches),
    () => fallback,
  )
}

/** Is this a computer's layout? Without a window it is not. */
export const useComputer = (): boolean => useMedia(COMPUTER_QUERY)
