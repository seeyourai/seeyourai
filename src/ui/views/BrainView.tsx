// Brain: what the owner's agents know, to explore, search, correct and answer. The parts are in ui/brain/; where you are is in
// the address (brain/place.ts). A note opens over the page, which stays as it was for the way back.

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { Overview } from '../../brain-api/owner/types.ts'
import { api } from '../api.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { Explore, FilesLink, type Go } from '../brain/Explore.tsx'
import { NotePage } from '../brain/NotePage.tsx'
import { Read, useAgentName } from '../brain/parts.tsx'
import { placeHref, placeOf, type BrainPlace, type BrainView as View } from '../brain/place.ts'
import { Search } from '../brain/Search.tsx'
import { Waiting } from '../brain/Waiting.tsx'
import { totalsLine } from '../brain/words.ts'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

/** `agent` and `note` are given on one note's page. */
export function BrainView({ agent, note }: { agent?: string; note?: string }) {
  const path = usePathname()
  // The page's own address and place, kept while a note is shown over it.
  const query = useRef('')
  const left = useRef({ query: '', scroll: 0 })
  const open = !!agent && !!note
  // On the way to a note the scroll is still the page's own: it is read before the note is drawn.
  const wasOpen = useRef(open)
  if (open && !wasOpen.current && typeof window !== 'undefined') left.current = { query: query.current, scroll: window.scrollY }
  wasOpen.current = open
  if (!open) query.current = path.split('?')[1] ?? ''
  // Back to where a note was opened from, at the same height; anywhere else (its connections, say) from the top.
  useLayoutEffect(() => { window.scrollTo(0, !open && query.current === left.current.query ? left.current.scroll : 0) }, [open, agent, note])
  const [changes, setChanges] = useState(0)
  const changed = useCallback(() => setChanges(n => n + 1), [])
  // Opened at a note's address, the page behind it is not read until it is gone to.
  const seen = useRef(false)
  if (!open) seen.current = true
  return (
    <>
      {seen.current && <div hidden={open}><Main place={placeOf(query.current)} changes={changes} onChanged={changed} hidden={open} /></div>}
      {open && <NotePage key={`${agent}/${note}`} agent={agent} id={note} onChanged={changed} />}
    </>
  )
}

function Main({ place, changes, onChanged, hidden }: { place: BrainPlace; changes: number; onChanged: () => void; hidden: boolean }) {
  const overview = usePoll(api.brain.overview, 60_000, [changes])
  const go: Go = (to, o) => navigate(placeHref({ ...place, ...to }), o)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="brain">
      <Head place={place} overview={overview.data} go={go} />
      {place.view === 'explore' && <ExploreRead place={place} overview={overview.data} go={go} changes={changes} />}
      {place.view === 'search' && <Search place={place} go={go} kinds={kindsOf(overview.data, place.agent)} />}
      {place.view === 'waiting' && !hidden && <Waiting agent={place.agent} pick={place.pick} onLeavePick={() => go({ pick: '' }, { replace: true })} onChanged={onChanged} />}
    </div>
  )
}

const countsOf = (o: Overview, agent: string) => (agent ? o.agents.find(a => a.agent === agent) : o.all)
const kindsOf = (o: Overview | null, agent: string): string[] => (o ? countsOf(o, agent)?.by_type.map(t => t.type) ?? [] : [])

const ALL = '*'

/** The title, whose notes, the totals, and the three views. */
export function Head({ place, overview, go }: { place: BrainPlace; overview: Overview | null; go: Go }) {
  const nameOf = useAgentName()
  const counts = overview && countsOf(overview, place.agent)
  const waiting = counts?.waiting ?? 0
  const agents = [...new Set([...(overview?.agents.map(a => a.agent) ?? []), ...(place.agent ? [place.agent] : [])])]
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h1 className="m-0 text-2xl font-semibold">Brain</h1>
        <Select value={place.agent || ALL} onValueChange={v => go({ agent: v === ALL ? '' : v, pick: '', all: false })}>
          <SelectTrigger aria-label="Agent" className="max-w-52 min-w-36 data-[size=default]:h-11"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL} className="min-h-11">All agents</SelectItem>
            {agents.map(a => <SelectItem key={a} value={a} className="min-h-11">{nameOf(a)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-h-6 flex-wrap items-center gap-x-3 text-sm text-dim">
        {counts && <span data-testid="brain-totals">{totalsLine(counts)}</span>}
        {place.agent && <FilesLink agent={place.agent} />}
      </div>
      <Tabs value={place.view} activationMode="manual" onValueChange={v => go({ view: v as View, pick: '', all: false })}>
        <TabsList aria-label="Brain" className="h-10 w-full max-desk:h-11 desk:w-fit pointer-coarse:h-11">
          <TabsTrigger value="explore" className="desk:px-4">Explore</TabsTrigger>
          <TabsTrigger value="search" className="desk:px-4">Search</TabsTrigger>
          <TabsTrigger value="waiting" className="desk:px-4">Waiting for you{waiting > 0 && <Badge variant="count">{waiting}</Badge>}</TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
  )
}

function ExploreRead({ place, overview, go, changes }: { place: BrainPlace; overview: Overview | null; go: Go; changes: number }) {
  const map = usePoll(async () => ({ agent: place.agent, map: await api.brain.map(place.agent) }), 0, [place.agent, changes])
  // Another agent's map is not shown under this one's name.
  const mine = map.data?.agent === place.agent ? map : { ...map, data: null }
  return <Read of={mine} what="Reading the notes">{d => <Explore map={d.map} overview={overview} place={place} go={go} now={Date.now()} />}</Read>
}
