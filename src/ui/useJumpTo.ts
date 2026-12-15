// A quoted reply was tapped: bring the original into view (load it if it is older than what is shown) and mark it for a moment.
// The same steps as the Chat tab and the Talk page; ChatThread takes `onJumpTo={goTo}` and `focus={focus}`.

import { useCallback, useState } from 'react'

export function useJumpTo(loadUntil: (id: string) => Promise<boolean>): { goTo: (id: string) => Promise<boolean>; focus: { id: string; n: number } | null } {
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const goTo = useCallback(async (id: string): Promise<boolean> => {
    if (!(await loadUntil(id))) return false
    const n = Date.now()
    setFocus({ id, n })
    setTimeout(() => setFocus(cur => (cur && cur.id === id && cur.n === n ? null : cur)), 2500)
    return true
  }, [loadUntil])
  return { goTo, focus }
}
