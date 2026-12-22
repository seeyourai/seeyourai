// Boards (`/boards`, at the top of the side list): the overview of the work. One row per board of this install (and
// one for each bot still on its own old backlog/), with the tasks to do, in progress and needing you, and the bots on it.
// A tap opens that board's tasks (`?board=<space>`, or `?bot=<name>` for an old one). Manage (a button) holds the
// form for a new board and which board each bot works on. Bots share the default board unless told otherwise.
// Nothing here deletes a board.

import { useEffect, useState } from 'react'
import { api, type BoardSpaces, type SpaceBoard } from '../api.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { accessText, botChoices, boardRows, countsText, knownAgents, SHARED, spaceLabel, type BoardRow } from '../board-choice.ts'
import { BoardTab, BoardView } from '../components/BoardTab.tsx'
import { taskHref } from '../../lib/core/bot-tabs.ts'
import { Link } from '../components/bot-parts.tsx'
import { Badge } from '@/components/ui/badge'
import { Empty, ErrorBox, Loading } from '../components/basics.tsx'
import { Section, SectionStack } from '../components/Section.tsx'
import { Field } from '../components/form-parts.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export function BoardsView() {
  const q = new URLSearchParams(usePathname().split('?')[1] ?? '')
  const space = q.get('board')
  const bot = q.get('bot')
  if (space) return <OneBoard key={space} space={space} />
  if (bot) return <OldBoardPage key={bot} bot={bot} />
  return <Overview />
}

const BackToBoards = () => <Link to="/boards" className="small mb-1 inline-block min-h-11 py-2.5">← Boards</Link>

/** An old per-bot board: the bot's own Board tab. */
function OldBoardPage({ bot }: { bot: string }) {
  return (
    <SectionStack data-testid="boards-view">
      <BackToBoards />
      <div className="ph mb-0!"><h1>{bot}</h1></div>
      <BoardTab bot={bot} viewHref={v => `/boards?bot=${encodeURIComponent(bot)}${v === 'timeline' ? '&view=timeline' : ''}`} />
    </SectionStack>
  )
}

/** One board of the install, its tasks as lanes. Changes go through a bot that works on it; with none, it is read only. */
function OneBoard({ space }: { space: string }) {
  const poll = usePoll(() => api.spaceBoard(space), 15_000, [space])
  const [mine, setMine] = useState<SpaceBoard | null>(null)
  useEffect(() => setMine(null), [poll.data])
  const [error, setError] = useState<string | null>(null)
  const data = mine ?? poll.data
  if (!data) return poll.error ? <ErrorBox error={poll.error} /> : <Loading what="Loading the board" />
  const lead = data.bots[0]
  const act = async (a: Parameters<typeof api.boardChange>[1]) => {
    if (!lead) return false
    setError(null)
    try { const b = await api.boardChange(lead, a); setMine({ ...data, board: b }); return true } catch (e) { setError(e instanceof Error ? e.message : String(e)); return false }
  }
  return (
    <SectionStack data-testid="boards-view">
      <BackToBoards />
      <div className="ph mb-0!"><h1>{spaceLabel(space, data.board.prefix).replace(' (default)', '')}</h1></div>
      {data.bots.length > 0 && <div className="small muted">Agents on it: {data.bots.join(', ')}</div>}
      <div className="small muted" data-testid="board-access">{accessText(data.agents)}</div>
      {error && <ErrorBox error={error} />}
      <BoardView bot={lead ?? space} board={data.board} act={act} readOnly={!lead} onOpen={id => lead && navigate(taskHref(lead, id))} />
    </SectionStack>
  )
}

function Overview() {
  const state = usePoll(() => api.boards(), 30_000)
  const [fresh, setFresh] = useState<BoardSpaces | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const data = fresh ?? state.data
  if (!data) return state.error ? <ErrorBox error={state.error} /> : <Loading what="Loading boards" />
  const run = async (f: () => Promise<BoardSpaces>) => {
    setErr(null)
    try { setFresh(await f()) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
  }
  return <BoardsPanel data={data} err={err} onMake={(name, prefix) => run(() => api.newBoard(name, prefix))} onUse={(bot, space) => run(() => api.useBoard(bot, space))} onAgents={(space, agents) => run(() => api.setBoardAgents(space, agents))} />
}

/** The page itself, given what to show and what to do (the tests and the screenshots draw it directly). */
export function BoardsPanel({ data, err, onMake, onUse, onAgents, manage = false }: { data: BoardSpaces; err?: string | null; onMake: (name: string, prefix?: string) => Promise<void>; onUse: (bot: string, space: string) => Promise<void>; onAgents: (space: string, agents: string[]) => Promise<void>; manage?: boolean }) {
  const [managing, setManaging] = useState(manage)
  const rows = boardRows(data)
  return (
    <SectionStack data-testid="boards-view">
      <div className="ph mb-0! flex items-center justify-between gap-3">
        <h1>Boards</h1>
        <Button variant="outline" size="sm" className="max-desk:h-11" aria-expanded={managing} onClick={() => setManaging(!managing)}>{managing ? 'Done' : 'Manage'}</Button>
      </div>
      <div className="small muted">All the work, a board at a time. Open one to see its tasks.</div>
      {err && <ErrorBox error={err} />}
      <div className="flex flex-col gap-2" data-testid="board-rows">
        {rows.map(r => <BoardRowCard key={r.key} r={r} />)}
      </div>
      {managing && <Manage data={data} onMake={onMake} onUse={onUse} onAgents={onAgents} />}
    </SectionStack>
  )
}

function BoardRowCard({ r }: { r: BoardRow }) {
  return (
    <Link to={r.href} className="block no-underline" data-testid={`board-${r.key}`}>
      <Card size="sm" className="gap-1 px-3.5 py-3 hover:ring-foreground/25">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <b>{r.title}</b>{r.cards !== 0 && <span className="tabular-nums faint">{r.prefix}-</span>}
          {r.needsYou > 0 && <Badge variant="attention" className="ml-auto">{r.needsYou} waiting on you</Badge>}
        </div>
        <div className="small muted" data-testid="board-counts">{countsText({ ...r, needsYou: 0 })}</div>
        <div className="small muted">{r.bots.length ? `Agents: ${r.bots.join(', ')}` : 'No agents'}</div>
        {!r.old && <div className="small muted" data-testid="board-access">{accessText(r.agents)}</div>}
      </Card>
    </Link>
  )
}

/** Make a board, and choose which board each bot works on. */
function Manage({ data, onMake, onUse, onAgents }: { data: BoardSpaces; onMake: (name: string, prefix?: string) => Promise<void>; onUse: (bot: string, space: string) => Promise<void>; onAgents: (space: string, agents: string[]) => Promise<void> }) {
  const choices = botChoices(data.spaces, data.unmoved)
  return (
    <>
      <NewBoard onMake={onMake} />
      <Section title="Which board each agent works on">
        {choices.length === 0 && <Empty>No agents yet.</Empty>}
        <div className="flex flex-col gap-2">
          {choices.map(c => (
            <div key={c.bot} className="flex min-h-11 items-center justify-between gap-3" data-testid={`choice-${c.bot}`}>
              <span className="min-w-0 truncate">{c.bot}</span>
              <Select value={c.value} onValueChange={v => void onUse(c.bot, v)}>
                <SelectTrigger aria-label={`Board for ${c.bot}`} className="w-[190px] max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={SHARED} className="max-desk:min-h-11 pointer-coarse:min-h-11">{spaceLabel(SHARED)}</SelectItem>
                  {data.spaces.filter(s => s.space !== SHARED).map(s => <SelectItem key={s.space} value={s.space} className="max-desk:min-h-11 pointer-coarse:min-h-11">{s.space}</SelectItem>)}
                  {c.value === 'own' && <SelectItem value="own" disabled>Its own backlog/ (not moved yet)</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Who may use each board">
        <div className="small muted mb-2">A board is open to every agent unless you pick some. This keeps well-behaved agents to their boards; it is not a lock. An agent with file access, or one that clears its session variable, can still reach the board. You always can.</div>
        <div className="flex flex-col gap-2">
          {data.spaces.filter(s => s.exists).map(s => <AccessCard key={s.space} space={s.space} prefix={s.prefix} empty={s.open + s.done + s.ideas === 0} listed={s.agents ?? []} all={knownAgents(data.spaces, data.unmoved)} onSave={onAgents} />)}
        </div>
      </Section>
    </>
  )
}

/** One board's access: open to every agent, or restricted to the agents picked. Saved with a button; an empty pick is not a restriction. */
function AccessCard({ space, prefix, empty, listed, all, onSave }: { space: string; prefix: string; empty: boolean; listed: string[]; all: string[]; onSave: (space: string, agents: string[]) => Promise<void> }) {
  const [restricted, setRestricted] = useState(listed.length > 0)
  const [picked, setPicked] = useState<string[]>(listed)
  const [busy, setBusy] = useState(false)
  const toggle = (a: string, on: boolean) => setPicked(on ? [...new Set([...picked, a])] : picked.filter(x => x !== a))
  const names = [...new Set([...all, ...listed])].sort((a, b) => a.localeCompare(b))
  const next = restricted ? [...picked].sort() : []
  const same = JSON.stringify(next) === JSON.stringify([...listed].sort())
  const save = async () => { setBusy(true); try { await onSave(space, next) } finally { setBusy(false) } }
  return (
    <Card size="sm" className="gap-2 px-3.5 py-3" data-testid={`access-${space}`}>
      <div className="flex items-baseline gap-2"><b>{spaceLabel(space).replace(' (default)', '')}</b>{!empty && <span className="tabular-nums faint">{prefix}-</span>}</div>
      <label className="flex min-h-11 items-center justify-between gap-3">
        <span>Only some agents</span>
        <Switch checked={restricted} onCheckedChange={setRestricted} aria-label={`Restrict ${space} to some agents`} />
      </label>
      {restricted && names.map(a => (
        <label key={a} className="flex min-h-11 items-center justify-between gap-3" data-testid={`access-${space}-${a}`}>
          <span className="min-w-0 truncate">{a}</span>
          <Switch checked={picked.includes(a)} onCheckedChange={on => toggle(a, on)} aria-label={`${a} may use ${space}`} />
        </label>
      ))}
      {restricted && next.length === 0 && <div className="small muted">Pick at least one agent, or turn the restriction off.</div>}
      <div><Button size="lg" disabled={busy || same || (restricted && next.length === 0)} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button></div>
    </Card>
  )
}

function NewBoard({ onMake }: { onMake: (name: string, prefix?: string) => Promise<void> }) {
  const [name, setName] = useState('')
  const [prefix, setPrefix] = useState('')
  const [busy, setBusy] = useState(false)
  const make = async () => {
    setBusy(true)
    try { await onMake(name.trim(), prefix.trim() || undefined); setName(''); setPrefix('') } finally { setBusy(false) }
  }
  return (
    <Section title="New board">
      <Card size="sm" className="gap-0 px-3.5" data-testid="new-board">
        <Field id="nb-board-name" label="Name"><Input id="nb-board-name" value={name} maxLength={40} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="garden" onChange={e => setName(e.target.value)} /></Field>
        <Field id="nb-board-prefix" label="Prefix" hint="its card ids, like GARD-12; made from the name if left empty"><Input id="nb-board-prefix" className="w-[140px]" value={prefix} maxLength={8} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="GARD" onChange={e => setPrefix(e.target.value)} /></Field>
        <div className="mt-3"><Button size="lg" disabled={busy || !name.trim()} onClick={() => void make()}>{busy ? 'Making it…' : 'Make the board'}</Button></div>
      </Card>
    </Section>
  )
}
