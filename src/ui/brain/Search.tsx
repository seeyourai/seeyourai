// Search over every agent's notes. The words and filters are the address's (place.ts), so opening a result and going Back
// returns to them; what is typed shows at once and is searched after a short pause.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { SearchPage, SearchResult } from '../../brain-api/owner/types.ts'
import { api, ApiError } from '../api.ts'
import { debounce, SEARCH_DELAY_MS } from '../chat-search.ts'
import { usePoll } from '../hooks.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Go } from './Explore.tsx'
import { Empty, NoteList, NoteRow, Read } from './parts.tsx'
import { datesOf, noteKey, type BrainPlace, type When } from './place.ts'
import { count, kindWords, marked, whyWords } from './words.ts'

const ANY = '*'
const WHENS: readonly { id: When; label: string }[] = [
  { id: 'week', label: 'Changed in the past week' }, { id: 'month', label: 'In the past month' }, { id: 'quarter', label: 'In the past 3 months' }, { id: 'older', label: 'Not in 3 months' },
]
const PAGE = 20

/** What is found, or why the search cannot be asked (`hint`: words too short or too common). */
export type Found = Pick<SearchPage, 'items' | 'total' | 'left_out'> & { next: string | null; hint?: string }

async function ask(place: BrainPlace, cursor?: string): Promise<Found> {
  try {
    const p = await api.brain.search({ words: place.words, agent: place.agent, type: place.kind, ...datesOf(place.when, Date.now()), limit: PAGE, cursor })
    return { items: p.items, total: p.total, left_out: p.left_out, next: p.next_cursor }
  } catch (e) {
    // Not a failure to retry: the words are not enough yet.
    if (e instanceof ApiError && e.status === 400) return { items: [], total: 0, left_out: 0, next: null, hint: e.message }
    throw e
  }
}

export function Search({ place, go, kinds }: { place: BrainPlace; go: Go; kinds: readonly string[] }) {
  const [typed, setTyped] = useState(place.words)
  const latest = useRef(go)
  latest.current = go
  const later = useMemo(() => debounce((words: string) => latest.current({ words }, { replace: true }), SEARCH_DELAY_MS), [])
  useEffect(() => () => later.cancel(), [later])
  // Back or a link brought other words than the field holds.
  const sent = useRef(place.words)
  useEffect(() => { if (place.words !== sent.current) { sent.current = place.words; setTyped(place.words) } }, [place.words])
  const key = JSON.stringify([place.words, place.agent, place.kind, place.when])
  const on = place.words.trim() !== ''
  const first = usePoll(async () => ({ key, found: await ask(place) }), 0, [key], on)
  const [more, setMore] = useState<{ key: string; found: Found } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const added = more?.key === key && first.data?.key === key ? more.found : null
  const showMore = async (from: Found): Promise<void> => {
    setBusy(true); setFailed(null)
    try { const f = await ask(place, from.next!); setMore({ key, found: { ...f, items: [...(added?.items ?? []), ...f.items] } }) } catch (e) { setFailed(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3" data-testid="brain-search">
      <Input type="search" autoFocus={!on} className="h-11" aria-label="Search your agents' notes" placeholder="Search your agents' notes" value={typed}
        onChange={e => { setTyped(e.target.value); sent.current = e.target.value; later.call(e.target.value) }} />
      <div className="grid grid-cols-2 gap-2 desk:flex">
        <Filter label="Kind" any="Any kind" value={place.kind} onChange={kind => go({ kind }, { replace: true })} options={[...new Set([...kinds, ...(place.kind ? [place.kind] : [])])].map(k => ({ id: k, label: kindWords(k) }))} />
        <Filter label="Date" any="Any date" value={place.when} onChange={when => go({ when: when as When }, { replace: true })} options={WHENS} />
      </div>
      {!on ? <Empty>Type a word or two: a name, a place, something you once told an agent.</Empty> : (
        <Read of={first} what="Searching">
          {d => (
            // The last answer stays, dimmed, while the next one comes.
            <div className={d.key === key ? undefined : 'opacity-60'} aria-busy={d.key !== key}>
              <Results found={{ ...d.found, items: [...d.found.items, ...(added?.items ?? [])], next: added ? added.next : d.found.next }} showAgent={!place.agent} filtered={!!(place.agent || place.kind || place.when)}
                busy={busy || d.key !== key} onMore={() => void showMore(added ?? d.found)} onClear={() => go({ agent: '', kind: '', when: '' }, { replace: true })} />
              {failed && <p className="m-0 mt-2 text-sm text-warn" role="alert">{failed}</p>}
            </div>
          )}
        </Read>
      )}
    </div>
  )
}

function Filter({ label, any, value, options, onChange }: { label: string; any: string; value: string; options: readonly { id: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <Select value={value || ANY} onValueChange={v => onChange(v === ANY ? '' : v)}>
      <SelectTrigger aria-label={label} className="w-full min-w-0 data-[size=default]:h-11 desk:w-60"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY} className="min-h-11">{any}</SelectItem>
        {options.map(o => <SelectItem key={o.id} value={o.id} className="min-h-11">{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

export function Results({ found, showAgent = true, filtered = false, busy, onMore, onClear }: { found: Found; showAgent?: boolean; filtered?: boolean; busy?: boolean; onMore?: () => void; onClear?: () => void }) {
  if (found.hint) return <Empty>{found.hint}</Empty>
  if (found.items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2" data-testid="no-results">
        <Empty>No note has these words{filtered ? ' with these filters' : ''}.</Empty>
        {filtered && <Button variant="outline" onClick={onClear}>Search every note</Button>}
      </div>
    )
  }
  return (
    <>
      <p className="m-0 mb-1 px-2 text-xs text-faint" role="status">{count(found.total, 'note')}</p>
      <NoteList label="Results">{found.items.map(r => <Result key={noteKey(r)} r={r} showAgent={showAgent} />)}</NoteList>
      {found.next && <Button variant="outline" className="mt-2 w-full" disabled={busy} onClick={onMore}>Show more</Button>}
    </>
  )
}

function Result({ r, showAgent }: { r: SearchResult; showAgent: boolean }) {
  const words = r.why.flatMap(w => w.words)
  return (
    <NoteRow note={r} showAgent={showAgent} showKind title={<Marked text={r.title} words={words} />}>
      {(r.excerpt || r.line) && <span className="line-clamp-3 text-sm text-dim wrap-anywhere"><Marked text={r.excerpt || r.line} words={words} /></span>}
      {r.why.length > 0 && <span className="text-xs text-dim" data-testid="why">Matched {whyWords(r.why)}</span>}
    </NoteRow>
  )
}

const Marked = ({ text, words }: { text: string; words: readonly string[] }) => (
  <>{marked(text, words).map((p, i) => (p.hit ? <mark key={i} className="rounded-xs bg-warn/25 font-semibold text-fg">{p.text}</mark> : p.text))}</>
)
