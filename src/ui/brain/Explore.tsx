// Explore: the notes as a map by topic or by agent, as four ages, or around one note; beside it (under it on a phone) what is
// picked: its newest notes, and all of them on a tap.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { AgentOverview, BrainMap, NoteLine, Overview } from '../../brain-api/owner/types.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { BotPicture } from '../components/BotPicture.tsx'
import { Link } from '../components/bot-parts.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { BubbleMap, useWidth } from './BubbleMap.tsx'
import { agesOf, agentsOf, around, mainTies, mostLinked, tiesOf, topicsOf, type Group, type Tie } from './groups.ts'
import { REST, roomFor, withRest, type Bubble } from './layout.ts'
import { DESK, Empty, NoteList, NoteRow, useAgentName } from './parts.tsx'
import { noteHref, noteKey, type BrainPlace, type ExploreBy } from './place.ts'
import { agoWords, count, listWords } from './words.ts'

const NEWEST = 5
/** Rows drawn at once in a long list. */
const STEP = 100

export type Go = (to: Partial<BrainPlace>, o?: { replace?: boolean }) => void

const BYS: readonly { id: ExploreBy; label: string }[] = [{ id: 'topic', label: 'By topic' }, { id: 'agent', label: 'By agent' }, { id: 'age', label: 'By age' }, { id: 'links', label: 'Connections' }]

export function Explore({ map, overview, place, go, now }: { map: BrainMap; overview: Overview | null; place: BrainPlace; go: Go; now: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Tabs value={place.by} activationMode="manual" onValueChange={v => go({ by: v as ExploreBy, pick: '', all: false })}>
        <TabsList aria-label="Show the notes" className="h-10 w-full max-desk:h-11 desk:w-fit pointer-coarse:h-11">
          {BYS.map(b => <TabsTrigger key={b.id} value={b.id} className="desk:px-4">{b.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {map.nodes.length === 0 ? <Empty>No notes yet. An agent writes one when it learns something worth keeping.</Empty>
        : place.by === 'topic' ? <ByTopic map={map} place={place} go={go} />
        : place.by === 'agent' ? <ByAgent map={map} agents={overview?.agents ?? []} place={place} go={go} />
        : place.by === 'age' ? <ByAge map={map} place={place} go={go} now={now} />
        : <Connections map={map} place={place} go={go} />}
      {map.left_out > 0 && <p className="m-0 text-xs text-faint" data-testid="left-out">{count(map.left_out, 'note')} {map.left_out === 1 ? 'is' : 'are'} not shown here.</p>}
    </div>
  )
}

/** The map, and what is picked beside it. A pick on a phone brings what is under the map into sight. */
function Beside({ box, pick, panel, children }: { box?: RefObject<HTMLDivElement | null>; /** What is picked, when a pick should show the panel. */ pick?: string; panel: ReactNode; children: ReactNode }) {
  const side = useRef<HTMLDivElement>(null)
  const last = useRef(pick)
  useEffect(() => {
    if (last.current === pick) return
    last.current = pick
    if (!matchMedia(DESK).matches) side.current?.scrollIntoView({ block: 'nearest' })
  }, [pick])
  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 desk:grid-cols-[minmax(0,1fr)_340px]">
      <div ref={box} className="min-w-0 overflow-hidden">{children}</div>
      <div ref={side} className="min-w-0 scroll-mt-16">{panel}</div>
    </div>
  )
}

/** What is picked: its name, a line about it, its newest notes and the way to all of them. */
export function Picked({ title, line, notes, all, onAll, showAgent, picture, children }: {
  title: string; line: string; notes: readonly NoteLine[]; all: boolean; onAll: (all: boolean) => void; showAgent?: boolean; picture?: ReactNode; children?: ReactNode
}) {
  const [steps, setSteps] = useState(1)
  const shown = all ? notes.slice(0, steps * STEP) : notes.slice(0, NEWEST)
  return (
    <Card className="min-w-0 gap-2 p-3" data-testid="picked">
      <div className="flex min-w-0 items-center gap-2.5 px-2" aria-live="polite">
        {picture}
        <div className="min-w-0">
          <h2 className="m-0 text-lg font-semibold wrap-anywhere">{title}</h2>
          <p className="m-0 text-sm text-dim wrap-anywhere">{line}</p>
        </div>
      </div>
      {children}
      {notes.length === 0 ? <p className="m-0 px-2 text-sm text-dim">No notes.</p> : (
        <NoteList label={all ? `All notes: ${title}` : `Newest notes: ${title}`}>{shown.map(n => <NoteRow key={noteKey(n)} note={n} showAgent={showAgent} />)}</NoteList>
      )}
      {all && shown.length < notes.length && <Button variant="outline" onClick={() => setSteps(s => s + 1)}>Show more</Button>}
      {notes.length > NEWEST && <Button variant="outline" onClick={() => { setSteps(1); onAll(!all) }}>{all ? 'Only the newest' : `All ${count(notes.length, 'note')}`}</Button>}
    </Card>
  )
}

function useGroupLine(): (g: Group) => string {
  const nameOf = useAgentName()
  return g => (g.notes[0] ? `${count(g.notes.length, 'note')} from ${listWords(g.agents.map(nameOf))}, last changed ${agoWords(g.notes[0].age)}` : 'No notes')
}

function ByTopic({ map, place, go }: { map: BrainMap; place: BrainPlace; go: Go }) {
  const [box, width] = useWidth()
  const topics = useMemo(() => topicsOf(map), [map])
  const ties = useMemo(() => tiesOf(map, topics), [map, topics])
  const lineOf = useGroupLine()
  const [restOpen, setRestOpen] = useState(false)
  const { rest } = withRest(topics, roomFor(width))
  const showRest = restOpen && rest.length > 0
  const picked = topics.find(t => t.id === place.pick) ?? topics[0]!
  const pick = (id: string): void => {
    setRestOpen(id === REST)
    if (id !== REST) go({ pick: id, all: false }, { replace: true })
  }
  return (
    <Beside box={box} pick={showRest ? REST : picked.id} panel={showRest ? (
      <Card className="min-w-0 gap-2 p-3" data-testid="rest">
        <h2 className="m-0 px-2 text-lg font-semibold">{count(rest.length, 'more topic')}</h2>
        <ul className="m-0 list-none p-0" aria-label="More topics">
          {rest.map(t => (
            <li key={t.id}><Button variant="ghost" className="h-auto min-h-11 w-full justify-between px-2 whitespace-normal" onClick={() => pick(t.id)}><span className="min-w-0 text-left text-fg wrap-anywhere">{t.label}</span><span>{t.notes.length}</span></Button></li>
          ))}
        </ul>
      </Card>
    ) : <Picked key={picked.id} title={picked.label} line={lineOf(picked)} notes={picked.notes} all={place.all} onAll={all => go({ pick: picked.id, all }, { replace: true })} showAgent={picked.agents.length > 1} />}>
      <TopicMap topics={topics} ties={ties} width={width} picked={showRest ? REST : picked.id} onPick={pick} />
    </Beside>
  )
}

export function TopicMap({ topics, ties, width, picked, onPick }: { topics: readonly Group[]; ties: readonly Tie[]; width: number; picked: string; onPick: (id: string) => void }) {
  const room = roomFor(width)
  const { bubbles, lines, small } = useMemo(() => {
    const { shown, rest } = withRest(topics, room)
    const bubbles: Bubble[] = shown.map(t => ({ id: t.id, label: t.label, size: t.notes.length }))
    if (rest.length) bubbles.push({ id: REST, label: count(rest.length, 'more topic'), size: rest.reduce((n, t) => n + t.notes.length, 0) })
    const on = new Set(shown.map(t => t.id))
    return { bubbles, lines: ties.filter(t => on.has(t.a) && on.has(t.b)), small: new Set(rest.map(t => t.id)) }
  }, [topics, ties, room])
  // One of the small ones, picked from their list: its bubble is the one they share.
  const lit = small.has(picked) ? REST : picked
  const drawn = useMemo(() => mainTies(lines, lit), [lines, lit])
  return <BubbleMap label="Topics, the biggest first" width={width} bubbles={bubbles} pull={lines} ties={drawn} picked={lit} onPick={onPick} />
}

function ByAgent({ map, agents, place, go }: { map: BrainMap; agents: readonly AgentOverview[]; place: BrainPlace; go: Go }) {
  const [box, width] = useWidth()
  const nameOf = useAgentName()
  const lineOf = useGroupLine()
  const groups = useMemo(() => {
    const got = agentsOf(map)
    const had = new Set(got.map(g => g.id))
    // An agent with no notes is there too.
    return [...got, ...agents.filter(a => !had.has(a.agent) && (!place.agent || a.agent === place.agent)).map((a): Group => ({ id: a.agent, label: a.agent, notes: [], agents: [a.agent] }))]
  }, [map, agents, place.agent])
  const names = groups.map(g => nameOf(g.id)).join('\n')
  const bubbles = useMemo(() => groups.map((g, i): Bubble => ({ id: g.id, label: names.split('\n')[i]!, sub: count(g.notes.length, 'note'), size: g.notes.length })), [groups, names])
  const picked = groups.find(g => g.id === place.pick) ?? groups[0]!
  const about = agents.find(a => a.agent === picked.id)
  return (
    <Beside box={box} pick={picked.id} panel={
      <Picked key={picked.id} title={nameOf(picked.id)} line={lineOf(picked)} notes={picked.notes} all={place.all} onAll={all => go({ pick: picked.id, all }, { replace: true })} showAgent={false} picture={<BotPicture bot={picked.id} size="md" />}>
        <div className="flex flex-wrap items-center gap-x-3 px-2 text-sm text-dim">
          {about && <span>{count(about.rules, 'rule')}, {count(about.skills, 'skill')}</span>}
          <FilesLink agent={picked.id} />
        </div>
        {about && about.health.length > 0 && (
          <div className="flex flex-col gap-1 px-2" data-testid="health">
            <h3 className="m-0 text-xs font-semibold text-dim">Worth a look</h3>
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm text-dim">{about.health.slice(0, 3).map(h => <li key={h.text} className="wrap-anywhere">{h.text}{h.count > 1 ? ` (${h.count})` : ''}</li>)}</ul>
          </div>
        )}
      </Picked>
    }>
      <BubbleMap label="Agents, the most notes first" width={width} bubbles={bubbles} ties={NO_TIES} picked={picked.id} onPick={id => go({ pick: id, all: false }, { replace: true })}
        face={id => <BotPicture bot={id} size="sm" />} />
    </Beside>
  )
}
const NO_TIES: never[] = []

/** Today's page of an agent's memory folder, with its files. */
export const FilesLink = ({ agent, className }: { agent: string; className?: string }) => (
  <Link className={cn('inline-flex min-h-11 items-center text-sm text-dim underline underline-offset-4 hover:text-fg', className)} to={botTabHref(agent, 'memory')}>Files</Link>
)

function ByAge({ map, place, go, now }: { map: BrainMap; place: BrainPlace; go: Go; now: number }) {
  const ages = useMemo(() => agesOf(map, now), [map, now])
  const lineOf = useGroupLine()
  const picked = ages.find(a => a.id === place.pick) ?? ages.find(a => a.notes.length > 0)!
  const most = Math.max(1, ...ages.map(a => a.notes.length))
  return (
    <Beside pick={picked.id} panel={<Picked key={picked.id} title={picked.label} line={lineOf(picked)} notes={picked.notes} all={place.all} onAll={all => go({ pick: picked.id, all }, { replace: true })} />}>
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Notes by when they last changed">
        {ages.map(a => (
          <li key={a.id}>
            <button type="button" aria-pressed={a.id === picked.id} data-testid={`age-${a.id}`} onClick={() => go({ pick: a.id, all: false }, { replace: true })}
              className={cn('flex min-h-14 w-full cursor-pointer flex-col gap-2 rounded-lg border bg-card px-3 py-2.5 text-left text-fg outline-none hover:border-line-strong focus-visible:ring-3 focus-visible:ring-ring/50', a.id === picked.id && 'border-brand')}>
              <span className="flex justify-between gap-3 text-sm"><span className="font-semibold">{a.label}</span><span className="text-dim tabular-nums">{count(a.notes.length, 'note')}</span></span>
              <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-muted"><span className={cn('block h-full w-(--w) rounded-full', a.id === picked.id ? 'bg-brand' : 'bg-line-strong')} style={{ '--w': `${(a.notes.length / most) * 100}%` } as CSSProperties} /></span>
            </button>
          </li>
        ))}
      </ul>
    </Beside>
  )
}

function Connections({ map, place, go }: { map: BrainMap; place: BrainPlace; go: Go }) {
  const [box, width] = useWidth()
  const starts = useMemo(() => mostLinked(map, 6), [map])
  const key = place.pick || (starts[0] ? noteKey(starts[0]) : '')
  const centre = map.nodes.find(n => noteKey(n) === key)
  const move = (n: { agent: string; id: string }): void => go({ pick: noteKey(n) })
  const Start = starts.length > 0 && (
    <Card className="min-w-0 gap-1 p-3">
      <h2 className="m-0 px-2 text-xs font-semibold text-dim">Start from a note with many links</h2>
      <NoteButtons label="Notes with many links" notes={starts.filter(n => noteKey(n) !== key)} onPick={move} />
    </Card>
  )
  if (!centre) {
    return place.pick
      ? <div className="flex flex-col gap-4"><Empty>That note is not here any more.</Empty>{Start}</div>
      : <Empty>No note links to another yet.</Empty>
  }
  return (
    <Beside box={box} panel={
      <div className="flex min-w-0 flex-col gap-4">
        <AroundPanel map={map} centre={centre} onPick={move} />
        {Start}
      </div>
    }>
      <AroundMap map={map} centre={centre} width={width} onPick={k => { const n = map.nodes.find(x => noteKey(x) === k); if (n) move(n) }} />
    </Beside>
  )
}

export function AroundMap({ map, centre, width, onPick }: { map: BrainMap; centre: NoteLine; width: number; onPick: (key: string) => void }) {
  const key = noteKey(centre)
  const wide = width >= 500
  const near = useMemo(() => around(map, key, wide ? { near: 12, far: 14 } : { near: 7, far: 7 })!, [map, key, wide])
  const far = useMemo(() => new Set(near.far.map(noteKey)), [near])
  const bubbles = useMemo((): Bubble[] => [{ id: key, label: centre.title, size: 6 }, ...near.near.map(n => ({ id: noteKey(n), label: n.title, size: 2 })), ...near.far.map(n => ({ id: noteKey(n), label: n.title, size: 0 }))], [near, key, centre])
  return (
    <div className="flex flex-col gap-2">
      <BubbleMap label={`Notes around ${centre.title}`} width={width} bubbles={bubbles} ties={near.ties} picked={key} onPick={onPick} tone={id => (far.has(id) ? 'quiet' : undefined)} />
      <p className="m-0 text-xs text-faint">Filled: one link away. Hollow: two.{near.more > 0 && ` ${count(near.more, 'more note')} not drawn.`}</p>
    </div>
  )
}

function AroundPanel({ map, centre, onPick }: { map: BrainMap; centre: NoteLine; onPick: (n: NoteLine) => void }) {
  const nameOf = useAgentName()
  const near = useMemo(() => around(map, noteKey(centre), { near: 200, far: 0 })!.near, [map, centre])
  return (
    <Card className="min-w-0 gap-2 p-3" data-testid="picked">
      <div className="px-2" aria-live="polite">
        <h2 className="m-0 text-lg font-semibold wrap-anywhere">{centre.title}</h2>
        {centre.line && <p className="m-0 text-sm text-dim wrap-anywhere">{centre.line}</p>}
        <p className="m-0 text-xs text-faint">{nameOf(centre.agent)} · {agoWords(centre.age)}</p>
      </div>
      <Button asChild className="mx-2"><Link to={noteHref(centre)} state={{ fromBrain: true }}>Open the note</Link></Button>
      {near.length === 0 ? <p className="m-0 px-2 text-sm text-dim">It links to no other note, and none links to it.</p> : (
        <>
          <h3 className="m-0 px-2 text-xs font-semibold text-dim">Linked with it ({near.length})</h3>
          <NoteButtons label="Linked with it" notes={near} onPick={onPick} />
        </>
      )}
    </Card>
  )
}

/** Notes to move the map to. */
const NoteButtons = ({ label, notes, onPick }: { label: string; notes: readonly NoteLine[]; onPick: (n: NoteLine) => void }) => (
  <ul className="m-0 max-h-80 list-none overflow-y-auto p-0" aria-label={label}>
    {notes.map(n => <li key={noteKey(n)}><Button variant="ghost" className="h-auto min-h-11 w-full justify-start px-2 text-left whitespace-normal text-fg" onClick={() => onPick(n)}><span className="min-w-0 wrap-anywhere">{n.title}</span></Button></li>)}
  </ul>
)
