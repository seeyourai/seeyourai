// The hook over close-on-back.ts: see there for the rules.

import { useEffect, useRef } from 'react'
import { layerMarked, popLayer, pushLayer } from './close-on-back.ts'

/** While `open`: hold one history entry; a Back (popstate with our mark gone) calls `onClose`. */
export function useCloseOnBack(open: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open || typeof history === 'undefined') return
    let owned = pushLayer(history, location.href)
    const onPop = () => {
      if (!owned || layerMarked(history)) return
      owned = false // Back took the entry: do not pop again on cleanup
      closeRef.current()
    }
    addEventListener('popstate', onPop)
    return () => {
      removeEventListener('popstate', onPop)
      if (owned) popLayer(history)
    }
  }, [open])
}
