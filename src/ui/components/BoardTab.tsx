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

import { useEffect, useState } from 'react'
import { api, type BotBoard } from '../api.ts'
import { assigneeKind, isDone, laneName, priorityOf, type Board, type BoardAction, type BoardTask } from '../../lib/bot/board-model.ts'
import { cutLane, dateParts, DEFAULT_SORT, DONE_SHOWN, followedDate, readSort, reorderable, SORT_INFO, SORT_MODES, writeSort, type SortMode } from '../board-sort.ts'
import { chipLabel, dropIndex, laneCards, moveFor, showsPosition } from '../board-view.ts'
import { deviceKV } from '../chat-seen.ts'
import { taskHref } from '../bot-tabs.ts'
import { navigate, usePoll } from '../hooks.ts'
import { ErrorBox } from './basics.tsx'
import { TimelineView } from './Timeline.tsx'

type Act = (a: BoardAction) => Promise<boolean>

export function BoardTab({ bot }: { bot: string }) {
  const poll = usePoll(() => api.board(bot), 15_000, [bot])
  // What a change answered, until the next poll brings the files' own word.
  const [mine, setMine] = useState<BotBoard | null>(null)
  useEffect(() => setMine(null), [poll.data])
  const board = mine ?? poll.data
  const [error, setError] = useState<string | null>(null)
  // One choice for every board on this device.
  const [sort, setSort] = useState<SortMode>(() => readSort(deviceKV))
  const onSort = (m: SortMode) => { setSort(m); writeSort(deviceKV, m) }

  const act: Act = async a => {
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

  // The Board is the default; the Timeline is what changed on it.
  const [view, setView] = useState<'board' | 'timeline'>('board')
  useEffect(() => setView('board'), [bot])
  const onTimeline = view === 'timeline'

  if (!board) return poll.error ? <ErrorBox error={poll.error} /> : <div className="spin">Loading the board…</div>
  return (
    <>
      <div className="tl-switch" role="group" aria-label="Show the">
        {(['board', 'timeline'] as const).map(v => (
          <button key={v} type="button" className={`tl-seg${(v === 'timeline') === onTimeline ? ' on' : ''}`} aria-pressed={(v === 'timeline') === onTimeline} onClick={() => setView(v)}>
            {v === 'board' ? 'Board' : 'Timeline'}
          </button>
        ))}
      </div>
      {error && <ErrorBox error={error} />}
      {poll.error && !error && <ErrorBox error={`${poll.error}. Showing the last good board.`} />}
      {onTimeline
        ? <TimelineView bot={bot} statuses={board.statuses} />
        : <BoardView bot={bot} board={board} act={act} onOpen={onOpen} sort={sort} onSort={onSort} />}
    </>
  )
}

/** The lanes and their cards, for a board already read. */
export function BoardView({ bot, board, act, onOpen = () => {}, sort = DEFAULT_SORT, onSort = () => {}, now = Date.now() }: {
  bot: string; board: Board; act: Act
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

  return (
    <div className="bd" data-testid="board">
      <div className="bd-bar">
        <label className="bd-sort" data-testid="board-sort">
          <span className="bd-sort-k">Sort:</span>
          <b>{SORT_INFO[sort].label}</b>
          <span className="bd-sort-v" aria-hidden="true">▾</span>
          <select value={sort} onChange={e => onSort(e.target.value as SortMode)} aria-label="Sort cards">
            {SORT_MODES.map(m => <option key={m} value={m}>{SORT_INFO[m].label}</option>)}
          </select>
        </label>
        <span className="text-xs text-faint min-w-0">{SORT_INFO[sort].hint}</span>
      </div>
      {!board.tasks.length && (
        <div className="bg-surface border border-dashed border-line rounded-card px-3.5 py-3 mb-3 leading-[1.45]" data-testid="board-empty">
          <b>Nothing on {bot}'s board yet.</b>
          <span className="muted">
            {' '}As {bot} works it keeps its to-do list here, and anything it needs from you shows up assigned to you. You can add a task too.
          </span>
        </div>
      )}
      <Ideas ideas={ideas} act={act} />
      <div className="bd-lanes" data-testid="board-lanes">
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
              className={`bd-lane${hot ? ' over' : ''}`}
              data-lane={status}
              onDragOver={e => {
                if (!drag || !droppable(status)) return
                e.preventDefault()
                if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('bd-cards')) setOver({ lane: status, index: others.length })
              }}
              onDrop={e => { e.preventDefault(); drop(status) }}
            >
              <header className="bd-lane-head">
                <b>{laneName(status, board.statuses)}</b>
                <span className="text-[11.5px] text-faint font-mono">{cards.length}</span>
                <span className="sp" />
                <button className="bd-plus" title={`Add a task to ${laneName(status, board.statuses)}`} aria-label={`Add a task to ${laneName(status, board.statuses)}`} onClick={() => setAdding(adding === status ? null : status)}>＋</button>
              </header>
              {adding === status && (
                <AddCard
                  onAdd={async title => { if (await act({ action: 'add', title, status, assignee: [`@${bot}`] })) setAdding(null) }}
                  onCancel={() => setAdding(null)}
                />
              )}
              <div className="bd-cards">
                {shown.map((c, i) => (
                  <div key={c.id} className="contents">
                    {line >= 0 && others[line]?.id === c.id && <div className="h-[3px] rounded-[2px] bg-accent flex-none -my-[3px]" />}
                    <Card
                      task={c}
                      bot={bot}
                      now={now}
                      follow={follow}
                      position={numbered ? i + 1 : undefined}
                      dragging={drag === c.id}
                      onOpen={() => onOpen(c.id)}
                      onDragStart={() => setDrag(c.id)}
                      onDragEnd={() => { setDrag(null); setOver(null) }}
                      onOver={after => drag && setOver({ lane: status, index: dropIndex(cards, drag, c.id, after) })}
                    />
                  </div>
                ))}
                {line >= shownOthers.length && <div className="h-[3px] rounded-[2px] bg-accent flex-none -my-[3px]" />}
                {hidden > 0 && <button className="bd-more" onClick={() => setExpanded(new Set([...expanded, status]))}>Show all {cards.length}</button>}
                {finished && expanded.has(status) && cards.length > DONE_SHOWN && (
                  <button className="bd-more" onClick={() => setExpanded(new Set([...expanded].filter(s => s !== status)))}>Show fewer</button>
                )}
                {!cards.length && !adding && <div className="text-faint text-[12.5px] text-center py-[18px]">Nothing here</div>}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

const IDEAS_SHOWN = 3

/** Ideas: what is noted but not asked for. Each has an Accept button; accepted, it is last in the queue. */
function Ideas({ ideas, act }: { ideas: BoardTask[]; act: Act }) {
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const shown = all ? ideas : ideas.slice(0, IDEAS_SHOWN)
  return (
    <section className="bg-surface border border-line rounded-card mb-3 flex flex-col min-w-0" data-testid="board-ideas" aria-label="Ideas">
      <header className="bd-lane-head">
        <b>Ideas</b>
        <span className="text-[11.5px] text-faint font-mono">{ideas.length}</span>
        <span className="small muted whitespace-nowrap overflow-hidden text-ellipsis min-w-0">noted, not accepted yet</span>
        <span className="sp" />
        <button className="bd-plus" title="Note an idea" aria-label="Note an idea" onClick={() => setAdding(!adding)}>＋</button>
      </header>
      {adding && (
        <AddCard
          placeholder="An idea, not asked for yet"
          onAdd={async title => { if (await act({ action: 'idea', title })) setAdding(false) }}
          onCancel={() => setAdding(false)}
        />
      )}
      {shown.length > 0 && (
        <div className="flex flex-col gap-2 p-2.5">
          {shown.map(i => (
            <article key={i.id} className="bd-idea" data-idea={i.id}>
              <div className="flex-auto min-w-0">
                <div className="text-[13.5px] leading-[1.35] [overflow-wrap:anywhere]">{i.title}</div>
                {i.description && <div className="small muted line-clamp-2 mt-0.5">{i.description}</div>}
              </div>
              <button className="btn slim" disabled={busy === i.id} onClick={() => { setBusy(i.id); void act({ action: 'accept', id: i.id }).then(() => setBusy(null)) }} aria-label={`Accept ${i.title}`}>Accept</button>
            </article>
          ))}
          {!all && ideas.length > IDEAS_SHOWN && <button className="bd-more" onClick={() => setAll(true)}>Show all {ideas.length}</button>}
        </div>
      )}
      {!ideas.length && !adding && <div className="text-faint text-[12.5px] text-center py-2.5">Nothing noted yet</div>}
    </section>
  )
}

function Who({ assignee, bot }: { assignee: string; bot: string }) {
  const kind = assigneeKind(assignee, bot)
  return <span className={`bd-who ${kind}`} title={kind === 'human' ? 'Assigned to you: it waits for your input' : kind === 'self' ? `Assigned to ${bot}` : `Assigned to ${assignee}`}>{chipLabel(assignee, bot)}</span>
}

/** The priority as a small chip; nothing for none. */
export function PriorityChip({ priority }: { priority: string | undefined }) {
  const p = priorityOf(priority)
  return p === 'none' ? null : <span className={`bd-pri ${p}`} title={`${p} priority`}>{p}</span>
}

function Card({ task, bot, now, follow, position, dragging, onOpen, onDragStart, onDragEnd, onOver }: {
  task: BoardTask; bot: string; now: number; follow: 'updated' | 'created' | null; dragging: boolean
  /** Its place in the queue (1 = next), in the first lane of the Queue; none elsewhere. */
  position?: number
  onOpen: () => void; onDragStart: () => void; onDragEnd: () => void; onOver: (after: boolean) => void
}) {
  const p = priorityOf(task.priority)
  const dates = dateParts(task, now)
  return (
    <article
      className={`bd-card${p === 'none' ? '' : ` pri-${p}`}${dragging ? ' dragging' : ''}`}
      draggable
      data-task={task.id}
      onClick={onOpen}
      onKeyDown={e => { if (e.key === 'Enter') onOpen() }}
      tabIndex={0}
      onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', task.id); onDragStart() }}
      onDragEnd={onDragEnd}
      onDragOver={e => {
        e.preventDefault()
        e.stopPropagation()
        const r = e.currentTarget.getBoundingClientRect()
        onOver(e.clientY > r.top + r.height / 2)
      }}
    >
      <div className="text-[13.5px] leading-[1.35] [overflow-wrap:anywhere]">{position !== undefined && <span className="inline-block min-w-5 mr-[7px] px-[5px] border border-line rounded-full bg-surface text-dim font-mono font-semibold text-[11px] leading-[18px] text-center align-[1px]" title={`${position === 1 ? 'Next up' : `Number ${position} in the queue`}`} data-testid="card-position">{position}</span>}{task.title}</div>
      <div className="bd-meta">
        <PriorityChip priority={task.priority} />
        {task.assignee.map(a => <Who key={a} assignee={a} bot={bot} />)}
        {task.labels.map(l => <span key={l} className="bd-label">{l}</span>)}
        {task.comments.length > 0 && <span className="text-[11px] text-faint" title={`${task.comments.length} note${task.comments.length === 1 ? '' : 's'}`}>💬 {task.comments.length}</span>}
      </div>
      {dates.length > 0 && (
        <div className="bd-dates" data-testid="card-dates">
          {dates.map((d, i) => (
            <span key={d.kind}>{i > 0 && ' · '}<span className={d.kind === follow || dates.length === 1 ? 'by' : undefined}>{d.text}</span></span>
          ))}
        </div>
      )}
    </article>
  )
}

function AddCard({ onAdd, onCancel, placeholder = 'What needs doing?' }: { onAdd: (title: string) => Promise<void>; onCancel: () => void; placeholder?: string }) {
  const [title, setTitle] = useState('')
  return (
    <form className="bd-add" onSubmit={e => { e.preventDefault(); if (title.trim()) void onAdd(title.trim()) }}>
      <input className="field" autoFocus value={title} placeholder={placeholder} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') onCancel() }} maxLength={200} />
      <button className="btn slim" type="submit" disabled={!title.trim()}>Add</button>
    </form>
  )
}
