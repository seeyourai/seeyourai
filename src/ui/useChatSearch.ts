// Search inside one chat (components/ChatSearchBar.tsx). Typing is debounced (chat-search.ts), a
// search answers the hits newest first, and `index` is the hit the reader is on (null: none chosen
// yet). A newer search drops an older answer that comes back late. A computer that has no search
// answers 404: `status` says so and the bar says "not available for this bot yet".

import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api } from './api.ts'
import type { SearchHit } from '../lib/channels/chat-search.ts'
import { debounce, queryToSend, SEARCH_DELAY_MS, stepIndex, type Timers } from './chat-search.ts'

export type SearchStatus = 'idle' | 'searching' | 'done' | 'unavailable' | 'failed'

export function useChatSearch(bot: string, thread: string, timers?: Timers) {
  const [typed, setTyped] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [more, setMore] = useState(false)
  const [status, setStatus] = useState<SearchStatus>('idle')
  const [index, setIndex] = useState(-1)
  const [query, setQuery] = useState('') // what the hits are for
  // Counts every step and every new answer, so the page scrolls to the hit again even when it is the same one.
  const [nudge, setNudge] = useState(0)
  const seq = useRef(0)

  const run = useMemo(() => debounce((q: string) => {
    const mine = ++seq.current
    setStatus('searching')
    api.chatSearch(bot, thread, q).then(r => {
      if (mine !== seq.current) return
      setHits(r.hits ?? []); setMore(r.more === true); setQuery(q); setStatus('done')
      setIndex(r.hits?.length ? 0 : -1); setNudge(n => n + 1)
    }).catch(e => {
      if (mine !== seq.current) return
      setHits([]); setMore(false); setIndex(-1)
      setStatus(e instanceof ApiError && e.status === 404 ? 'unavailable' : 'failed')
    })
  }, SEARCH_DELAY_MS, timers), [bot, thread, timers])

  useEffect(() => () => run.cancel(), [run])

  const type = (text: string) => {
    setTyped(text)
    const q = queryToSend(text)
    if (q === null) { run.cancel(); seq.current++; setHits([]); setMore(false); setIndex(-1); setStatus('idle'); setQuery(''); return }
    run.call(q)
  }
  const step = (older: boolean) => { setIndex(i => stepIndex(hits.length, i, older)); setNudge(n => n + 1) }
  const clear = () => { run.cancel(); seq.current++; setTyped(''); setHits([]); setMore(false); setIndex(-1); setStatus('idle'); setQuery('') }
  return { nudge, typed, type, hits, more, status, index, step, clear, query, current: index >= 0 ? hits[index] ?? null : null }
}
