// The search across every agent on this computer (components/HomeSearch.tsx). Typing is debounced as in one
// chat's search; a search the page no longer wants is aborted, so the server stops reading for it.

import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.ts'
import type { AgentHit } from '../chat/view.ts'
import { debounce, queryToSend, SEARCH_DELAY_MS } from './chat-search.ts'

export type EverySearchStatus = 'idle' | 'searching' | 'done' | 'failed'

/** The longest a search is waited for, in ms. */
const WAIT_MS = 20_000

/** `first`: the words the page opens with. `onWords`: told what the field holds, so the address can keep it. */
export function useEverySearch(first = '', onWords: (text: string) => void = () => {}) {
  const [typed, setTyped] = useState(first)
  const [query, setQuery] = useState('') // what the hits are for
  const [hits, setHits] = useState<AgentHit[]>([])
  const [status, setStatus] = useState<EverySearchStatus>('idle')
  const [more, setMore] = useState(false)
  const [cursor, setCursor] = useState<string | null>(null)
  const [searchedBack, setSearchedBack] = useState<string | null>(null)
  const [older, setOlder] = useState<'no' | 'loading' | 'failed'>('no')
  const flight = useRef<AbortController | null>(null)

  const drop = () => { flight.current?.abort(); flight.current = null }
  /** One request; a newer one, or a cleared field, drops its answer. `from`: the page after that cursor, added below. */
  const ask = (q: string, from?: string) => {
    drop()
    const mine = flight.current = new AbortController()
    const wait = setTimeout(() => mine.abort(), WAIT_MS)
    if (from) setOlder('loading')
    else { setStatus('searching'); setOlder('no') }
    api.chatSearchEverywhere(q, from, mine.signal).then(r => {
      if (flight.current !== mine) return
      setHits(h => (from ? [...h, ...r.hits.filter(n => !h.some(o => o.id === n.id && o.thread === n.thread && o.agent === n.agent))] : r.hits)); setMore(r.more); setCursor(r.cursor); setSearchedBack(r.searchedBack)
      setQuery(q); setStatus('done'); setOlder('no')
    }).catch(() => {
      if (flight.current !== mine) return
      if (from) setOlder('failed')
      else setStatus('failed')
    }).finally(() => clearTimeout(wait))
  }
  const run = useMemo(() => debounce((q: string) => ask(q), SEARCH_DELAY_MS), [])
  useEffect(() => {
    const q = queryToSend(first)
    if (q !== null) ask(q)
    return () => { run.cancel(); drop() }
  }, [run])

  const reset = () => { run.cancel(); drop(); setHits([]); setMore(false); setCursor(null); setSearchedBack(null); setStatus('idle'); setOlder('no') }
  const type = (text: string) => {
    setTyped(text)
    onWords(text)
    // Whatever is held or on its way is for the words before.
    reset()
    const q = queryToSend(text)
    if (q === null) return
    setStatus('searching')
    run.call(q)
  }
  const clear = () => { setTyped(''); onWords(''); reset() }
  const retry = () => { const q = queryToSend(typed); if (q !== null) ask(q) }
  const searchOlder = () => { if (cursor && older !== 'loading') ask(query, cursor) }
  return { typed, type, query, hits, status, more, searchedBack, older, searchOlder, retry, clear }
}
export type EverySearch = ReturnType<typeof useEverySearch>
