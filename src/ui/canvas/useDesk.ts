// Whether the screen is a desktop's (860px and up, the `desk:` of the stylesheet): the canvas is a pane beside the
// conversation there and a sheet over it on a phone. Without a window (a server-side render) it is not.

import { useSyncExternalStore } from 'react'

const QUERY = '(min-width: 860px)'

function subscribe(fn: () => void): () => void {
  if (typeof matchMedia === 'undefined') return () => {}
  const m = matchMedia(QUERY)
  m.addEventListener('change', fn)
  return () => m.removeEventListener('change', fn)
}

export function useDesk(): boolean {
  return useSyncExternalStore(subscribe, () => typeof matchMedia !== 'undefined' && matchMedia(QUERY).matches, () => false)
}
