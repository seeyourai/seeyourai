// A bot's Board tab: what it is doing and what it needs to do, as lanes of cards side by side
// (a lane per status, each scrolling on its own; on a phone the lanes swipe). The files are
// Backlog.md's, in the bot's backlog/ folder (lib/bot/board.ts); this is a rendering of them.
// Each lane is ordered by the Sort control at the top (queue, priority, newest, oldest or title;
// board-sort.ts), remembered on this device. The Queue is the order the work is done in: its first
// lane numbers its cards, and a card is put in another place there by drag or from its sheet.
// Drag a card to another lane, or, in the Queue, to another place in its lane; tap it to open its page
// (components/TaskPage.tsx), where it is read and changed. What the person changes is mailed to the bot (the daemon does that).
// Ideas (Backlog.md's drafts) sit above the lanes: noted, not accepted. Accept puts one last in the queue;
// a queued task's page can send it back. The default statuses are shown as Queue, Now and Done (laneName).
// `readOnly` (a bot on another computer, its board read from there): the same lanes, cards and
// Timeline, and no way to change anything: no add, drag or Accept, and a line saying where to.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MessageSquareIcon, PlusIcon } from 'lucide-react'
import { api, type BotBoard } from '../api.ts'
import { assigneeKind, isDone, isWaitingOnYou, laneName, type Board, type BoardAction, type BoardTask } from '../../lib/bot/board-model.ts'
import { cutLane, dateParts, DEFAULT_SORT, DONE_SHOWN, followedDate, readSort, reorderable, SORT_INFO, SORT_MODES, writeSort, type SortMode } from '../board-sort.ts'
import { dropIndex, laneCards, moveFor, showsPosition } from '../board-view.ts'
import { deviceKV } from '../chat-seen.ts'
import { useTouchDrag } from '../use-touch-drag.ts'
import { boardViewHref, boardViewOf, taskHref, type BoardViewId } from '../bot-tabs.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { Button } from '@/components/ui/button'
import { KIND_LABELS, normalizeKind, WORK_KINDS, type WorkKind } from '../../lib/bot/work-kind.ts'
import { Card as UiCard } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle, ItemActions } from '@/components/ui/item'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { ErrorBox, ReadError, RemoteNote } from './basics.tsx'
import { LabelChip, NeedsYouChip, PriorityChip, UsageChip, WhoChip } from './board-chips.tsx'
import { DueChip } from './commitment-parts.tsx'
import { Section } from './Section.tsx'
import { TimelineView } from './Timeline.tsx'
import { WorkQueueBox } from './WorkQueueBox.tsx'

export { PriorityChip } from './board-chips.tsx'

type Act = (a: BoardAction) => Promise<boolean>

export function BoardTab({ bot, readOnly = false, viewHref }: {
  bot: string; readOnly?: boolean
  /** Where a view switch goes; the default is the bot's own Board page. A page that is not the bot's (the old Boards page) keeps the switch on itself. */
  viewHref?: (view: BoardViewId) => string
}) {
  // Another computer is asked less often: each read is a call across the network.
  const poll = usePoll(() => api.board(bot), readOnly ? 30_000 : 15_000, [bot])
  // What a change answered, until the next poll brings the files' own word.
  const [mine, setMine] = useState<BotBoard | null>(null)
  useEffect(() => setMine(null), [poll.data])
  const board = mine ?? poll.data
  const [error, setError] = useState<string | null>(null)
  // One choice for every board on this device.
  const [sort, setSort] = useState<SortMode>(() => readSort(deviceKV))
  const onSort = (m: SortMode) => { setSort(m); writeSort(deviceKV, m) }

  const act: Act = async a => {
    if (readOnly) return false // nothing that changes the board is drawn; this is the backstop
    setError(null)
    try {
      setMine(await api.boardChange(bot, a))
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }

  // A card opens on its own page.
  const onOpen = (id: string) => navigate(taskHref(bot, id))

  if (!board) return poll.error ? <ReadError error={poll.error} remote={readOnly} /> : <div className="spin">Loading the board…</div>
  return (
    <BoardViews bot={bot} statuses={board.statuses} viewHref={viewHref}
      notes={<>
        {error && <ErrorBox error={error} />}
        {poll.error && !error && (readOnly
          ? <RemoteNote>{poll.error} Showing the board as it was.</RemoteNote>
          : <ErrorBox error={`${poll.error}. Showing the last good board.`} />)}
      </>}>
      <BoardView bot={bot} board={board} act={act} onOpen={onOpen} sort={sort} onSort={onSort} readOnly={readOnly} />
    </BoardViews>
  )
}

/** The Board / Timeline switch and what it shows: the Board is the default, the Timeline is what changed on it. The address picks the view. */
export function BoardViews({ bot, statuses, viewHref, notes, children }: {
  bot: string; statuses: string[]; viewHref?: (view: BoardViewId) => string; notes?: ReactNode; children: ReactNode
}) {
  const view = boardViewOf(usePathname())
  return (
    <>
      <Tabs value={view} activationMode="manual" onValueChange={v => navigate((viewHref ?? (w => boardViewHref(bot, w)))(v as BoardViewId))} className="mb-3">
        <TabsList aria-label="Show the" className="h-10 max-desk:h-11 pointer-coarse:h-11">
          <TabsTrigger value="board" className="px-4">Board</TabsTrigger>
          <TabsTrigger value="timeline" className="px-4">Timeline</TabsTrigger>
        </TabsList>
      </Tabs>
      {notes}
      {view === 'timeline' ? <TimelineView key={bot} bot={bot} statuses={statuses} /> : children}
    </>
  )
}

/** The lanes and their cards, for a board already read. */
export function BoardView({ bot, board, act, onOpen = () => {}, sort = DEFAULT_SORT, onSort = () => {}, now = Date.now(), readOnly = false }: {
  bot: string; board: Board; act: Act
  /** Look, do not touch: no add, no drag, no Accept (a bot on another computer). */
  readOnly?: boolean
  /** What a tap on a card does: open its page. */
  onOpen?: (id: string) => void
  /** How the lanes are ordered, and what changes it. */
  sort?: SortMode; onSort?: (m: SortMode) => void
  /** The time the cards' ages are told from (a test fixes it). */
  now?: number
}) {
  const [adding, setAdding] = useState<string | null>(null)
  const ideas = board.ideas ?? []
  // The Done lanes opened to every card; per visit, not remembered.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<{ lane: string; index: number } | null>(null)

  const dragFrom = drag ? board.tasks.find(t => t.id === drag)?.status : undefined
  // Another place in the same lane means something only in the Queue's lanes; elsewhere it is not a drop at all.
  const droppable = (lane: string) => !!drag && moveFor(sort, drag, dragFrom, lane, 0, isDone(lane, board.statuses)) !== null

  const drop = (lane: string) => {
    const move = drag && over?.lane === lane ? moveFor(sort, drag, dragFrom, lane, over.index, isDone(lane, board.statuses)) : null
    if (move) void act(move)
    setDrag(null)
    setOver(null)
  }

  // The same drag by finger: long-press lifts a card, the drop asks for what the mouse drop asks.
  const lanesRef = useRef<HTMLDivElement>(null)
  const boardRef = useRef(board)
  boardRef.current = board
  useTouchDrag(lanesRef, !readOnly, {
    onLift: id => setDrag(id),
    onTarget: t => setOver(o => (o?.lane === t?.lane && o?.index === t?.index ? o : t)),
    onDrop: (id, t) => {
      const b = boardRef.current
      const move = t ? moveFor(sort, id, b.tasks.find(x => x.id === id)?.status, t.lane, t.index, isDone(t.lane, b.statuses)) : null
      if (move) void act(move)
      setDrag(null)
      setOver(null)
    },
    onCancel: () => { setDrag(null); setOver(null) },
  })

  return (
    <div data-testid="board">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div data-testid="board-sort">
          <Select value={sort} onValueChange={v => onSort(v as SortMode)}>
            <SelectTrigger aria-label="Sort cards" className="gap-1.5 rounded-full bg-card px-3 text-sm data-[size=default]:h-10 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11">
              <span className="text-muted-foreground">Sort:</span>
              <b>{SORT_INFO[sort].label}</b>
            </SelectTrigger>
            <SelectContent position="popper" align="start" sideOffset={4}>
              {SORT_MODES.map(m => <SelectItem key={m} value={m} className="max-desk:min-h-11 pointer-coarse:min-h-11">{SORT_INFO[m].label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <span className="text-xs text-faint min-w-0">{readOnly ? SORT_INFO[sort].hint.replace(/\. Open a card to move it$/, '') : SORT_INFO[sort].hint}</span>
      </div>
      {!board.tasks.length && (
        <UiCard className="mb-3 border border-dashed border-border px-3.5 py-3 leading-[1.45] ring-0" data-testid="board-empty">
          <b>Nothing on {bot}'s board yet.</b>
          <span className="muted">
            {' '}As {bot} works it keeps its to-do list here, and anything it needs from you shows up assigned to you.{readOnly ? '' : ' You can add a task too.'}
          </span>
        </UiCard>
      )}
      {!!board.warnings?.length && (
        <UiCard className="mb-3 border border-dashed border-border px-3.5 py-3 leading-[1.45] ring-0" data-testid="board-warnings">
          <b>{board.hiddenCards ? `${board.hiddenCards} cards not shown: archive done cards` : 'Some card files are not shown'}</b>
          <ul className="muted mt-1 list-disc pl-5">{board.warnings.map(w => <li key={w}>{w}</li>)}</ul>
        </UiCard>
      )}
      <div ref={lanesRef} className="mb-2 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto pb-2 [-webkit-overflow-scrolling:touch] max-desk:overscroll-x-contain" data-testid="board-lanes">
        {board.statuses.map(status => {
          const finished = isDone(status, board.statuses)
          const cards = laneCards(board, status, sort)
          const { shown, hidden } = cutLane(cards, finished, expanded.has(status))
          const others = cards.filter(c => c.id !== drag)
          const shownOthers = shown.filter(c => c.id !== drag)
          const hot = over?.lane === status && droppable(status)
          const line = hot && reorderable(sort, finished) ? over!.index : -1
          const numbered = showsPosition(sort, status, board.statuses)
          const follow = followedDate(sort, finished)
          return (
            <section
              key={status}
              className="min-w-0 flex-[0_0_min(84vw,320px)] snap-start desk:min-w-60 desk:flex-1 desk:snap-align-none"
              data-lane={status}
              onDragOver={e => {
                if (readOnly || !drag || !droppable(status)) return
                e.preventDefault()
                if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.testid === 'lane-cards' || (e.target as HTMLElement).dataset.slot === 'card') setOver({ lane: status, index: others.length })
              }}
              onDrop={e => { e.preventDefault(); if (!readOnly) drop(status) }}
            >
              <UiCard className={cn('gap-0 py-0', hot && 'ring-2 ring-brand')}>
              <LaneHead title={laneName(status, board.statuses)} count={cards.length} addLabel={`Add a task to ${laneName(status, board.statuses)}`} onAdd={readOnly ? undefined : () => setAdding(adding === status ? null : status)} />
              {!readOnly && adding === status && (
                <AddCard
                  kinds
                  onAdd={async (title, kind) => { if (await act({ action: 'add', title, status, assignee: [`@${bot}`], ...(kind ? { labels: [kind] } : {}) })) setAdding(null) }}
                  onCancel={() => setAdding(null)}
                />
              )}
              <div className="flex max-h-[min(68dvh,640px)] min-h-[90px] flex-col gap-2 overflow-y-auto p-2.5" data-testid="lane-cards">
                {shown.map((c, i) => (
                  <div key={c.id} className="contents">
                    {line >= 0 && others[line]?.id === c.id && <div className="h-[3px] rounded-[2px] bg-brand flex-none -my-[3px]" />}
                    <BoardCard
                      task={c}
                      bot={bot}
                      now={now}
                      follow={follow}
                      position={numbered ? i + 1 : undefined}
                      dragging={drag === c.id}
                      draggable={!readOnly}
                      onOpen={() => onOpen(c.id)}
                      onDragStart={() => setDrag(c.id)}
                      onDragEnd={() => { setDrag(null); setOver(null) }}
                      onOver={after => drag && setOver({ lane: status, index: dropIndex(cards, drag, c.id, after) })}
                    />
                  </div>
                ))}
                {line >= shownOthers.length && <div className="h-[3px] rounded-[2px] bg-brand flex-none -my-[3px]" />}
                {hidden > 0 && <MoreButton onClick={() => setExpanded(new Set([...expanded, status]))}>Show all {cards.length}</MoreButton>}
                {finished && expanded.has(status) && cards.length > DONE_SHOWN && (
                  <MoreButton onClick={() => setExpanded(new Set([...expanded].filter(s => s !== status)))}>Show fewer</MoreButton>
                )}
                {!cards.length && !adding && <div className="text-faint text-sm text-center py-[18px]">Nothing here</div>}
              </div>
              </UiCard>
            </section>
          )
        })}
      </div>
      {/* The cards first; under them the ideas, then the queue's settings, folded. */}
      <Ideas ideas={ideas} act={act} readOnly={readOnly} />
      {!readOnly && <WorkQueueBox bot={bot} />}
    </div>
  )
}

const IDEAS_SHOWN = 3

/** Ideas: what is noted but not asked for. Each has an Accept button; accepted, it is last in the queue. */
function Ideas({ ideas, act, readOnly = false }: { ideas: BoardTask[]; act: Act; readOnly?: boolean }) {
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const shown = all ? ideas : ideas.slice(0, IDEAS_SHOWN)
  return (
    <Section
      title="Ideas"
      note={<>{ideas.length} · noted, not accepted yet</>}
      action={readOnly ? undefined : <PlusButton label="Note an idea" onClick={() => setAdding(!adding)} />}
      testid="board-ideas"
      className="mb-3"
    >
      <UiCard className="gap-0 py-0">
        {!readOnly && adding && (
          <AddCard
            placeholder="An idea, not asked for yet"
            onAdd={async title => { if (await act({ action: 'idea', title })) setAdding(false) }}
            onCancel={() => setAdding(false)}
          />
        )}
        {shown.length > 0 && (
          <ItemGroup className="gap-2 p-2.5">
            {shown.map(i => (
              <Item key={i.id} variant="outline" size="sm" className="flex-nowrap border-dashed bg-muted/40" data-idea={i.id}>
                <ItemContent className="min-w-0">
                  <ItemTitle className="line-clamp-none text-sm [overflow-wrap:anywhere]">{i.title}</ItemTitle>
                  {i.description && <ItemDescription className="text-xs">{i.description}</ItemDescription>}
                </ItemContent>
                {!readOnly && (
                  <ItemActions>
                    <Button size="sm" disabled={busy === i.id} onClick={() => { setBusy(i.id); void act({ action: 'accept', id: i.id }).then(() => setBusy(null)) }} aria-label={`Accept ${i.title}`}>Accept</Button>
                  </ItemActions>
                )}
              </Item>
            ))}
            {!all && ideas.length > IDEAS_SHOWN && <MoreButton onClick={() => setAll(true)}>Show all {ideas.length}</MoreButton>}
          </ItemGroup>
        )}
        {!ideas.length && !adding && <div className="py-2.5 text-center text-sm text-faint">Nothing noted yet</div>}
      </UiCard>
    </Section>
  )
}

/** The lane's title row: its name, how many cards, and the + that opens its add form (none without `onAdd`). */
export function LaneHead({ title, count, addLabel, onAdd }: { title: string; count: number; addLabel: string; onAdd?: () => void }) {
  return (
    <header className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-sm">
      <b>{title}</b>
      <span className="text-xs tabular-nums text-faint">{count}</span>
      {onAdd && <span className="ml-auto"><PlusButton label={addLabel} onClick={onAdd} /></span>}
    </header>
  )
}

function PlusButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <Button variant="outline" size="icon-sm" title={label} aria-label={label} onClick={onClick}><PlusIcon aria-hidden /></Button>
}

/** "Show all 13" / "Show fewer" at the foot of a list. */
export function MoreButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <Button variant="outline" size="sm" className="w-full border-dashed text-xs" onClick={onClick}>{children}</Button>
}

/** A card, as the Board and Home's Board view draw it. `owner`: whose it is, over the title (Home's, where the lanes mix bots). */
export function BoardCard({ task, bot, now, follow, position, dragging = false, draggable = true, owner, stand = false, onOpen, onDragStart = () => {}, onDragEnd = () => {}, onOver = () => {} }: {
  task: BoardTask; bot: string; now: number; follow: 'updated' | 'created' | null; dragging?: boolean
  owner?: ReactNode
  /** Stands out: the card waits on the person. */
  stand?: boolean
  /** It can be dragged to another lane or place (not on a read-only board). */
  draggable?: boolean
  /** Its place in the queue (1 = next), in the first lane of the Queue; none elsewhere. */
  position?: number
  onOpen: () => void; onDragStart?: () => void; onDragEnd?: () => void; onOver?: (after: boolean) => void
}) {
  const dates = dateParts(task, now)
  return (
    <UiCard
      role="article"
      size="sm"
      className={cn('shrink-0 gap-0 bg-raised px-3 py-2.5 text-left outline-none ring-border hover:ring-foreground/25 focus-visible:ring-2 focus-visible:ring-info', draggable ? 'cursor-grab pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]' : 'cursor-pointer', dragging && 'opacity-40', stand && 'ring-2 ring-warn/70')}
      data-waiting={stand ? 'yes' : undefined}
      draggable={draggable}
      data-task={task.id}
      onClick={onOpen}
      onKeyDown={e => { if (e.key === 'Enter') onOpen() }}
      tabIndex={0}
      onDragStart={e => { if (!draggable) return; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', task.id); onDragStart() }}
      onDragEnd={onDragEnd}
      onDragOver={e => {
        if (!draggable) return
        e.preventDefault()
        e.stopPropagation()
        const r = e.currentTarget.getBoundingClientRect()
        onOver(e.clientY > r.top + r.height / 2)
      }}
    >
      {owner}
      <div className="text-sm leading-snug font-medium [overflow-wrap:anywhere]">{position !== undefined && <span className="inline-block min-w-5 mr-[7px] px-[5px] border border-line rounded-full bg-surface text-dim font-semibold tabular-nums text-xs leading-[18px] text-center align-[1px]" title={`${position === 1 ? 'Next up' : `Number ${position} in the queue`}`} data-testid="card-position">{position}</span>}{task.title}</div>
      <div className="mt-[7px] flex flex-wrap items-center gap-[5px] empty:hidden">
        <DueChip task={task} now={now} />
        <PriorityChip priority={task.priority} />
        <UsageChip usage={task.usage} />
        {isWaitingOnYou(task) && <NeedsYouChip />}
        {task.assignee.filter(a => !(isWaitingOnYou(task) && assigneeKind(a, bot) === 'human')).map(a => <WhoChip key={a} assignee={a} bot={bot} waiting={isWaitingOnYou(task)} />)}
        {task.labels.map(l => <LabelChip key={l} label={l} />)}
        {task.comments.length > 0 && <span className="inline-flex items-center gap-1 text-xs text-faint" title={`${task.comments.length} note${task.comments.length === 1 ? '' : 's'}`}><MessageSquareIcon aria-hidden className="size-3" />{task.comments.length}</span>}
      </div>
      {dates.length > 0 && (
        <div className="mt-1.5 text-xs tabular-nums text-faint" data-testid="card-dates">
          {dates.map((d, i) => (
            <span key={d.kind}>{i > 0 && ' · '}<span className={d.kind === follow || dates.length === 1 ? 'text-dim' : undefined}>{d.text}</span></span>
          ))}
        </div>
      )}
    </UiCard>
  )
}

function AddCard({ onAdd, onCancel, placeholder = 'What needs doing?', kinds = false }: { onAdd: (title: string, kind?: WorkKind) => Promise<void>; onCancel: () => void; placeholder?: string; /** Offer the kind of work as a simple choice (none = unlabeled). */ kinds?: boolean }) {
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('')
  return (
    <form className="flex gap-1.5 px-2.5 pt-2.5" onSubmit={e => { e.preventDefault(); if (title.trim()) void onAdd(title.trim(), normalizeKind(kind) ?? undefined) }}>
      <Input autoFocus value={title} placeholder={placeholder} aria-label={placeholder} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') onCancel() }} maxLength={200} />
      {kinds && <select value={kind} onChange={e => setKind(e.target.value)} aria-label="Kind of work" className="h-9 max-w-[7rem] rounded-md border bg-transparent px-1 text-xs max-desk:h-11"><option value="">No kind</option>{WORK_KINDS.map(k => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}</select>}
      <Button size="sm" className="max-desk:h-11" type="submit" disabled={!title.trim()}>Add</Button>
    </form>
  )
}
