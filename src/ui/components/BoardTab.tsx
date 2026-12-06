// A bot's Board tab: what it is doing and what it needs to do, as lanes of cards side by side
// (a lane per status, each scrolling on its own; on a phone the lanes swipe). The files are
// Backlog.md's, in the bot's backlog/ folder (lib/bot/board.ts); this is a rendering of them.
// Each lane is ordered by the Sort control at the top (queue, priority, newest, oldest or title;
// board-sort.ts), remembered on this device. The Queue is the order the work is done in: its first
// lane numbers its cards, and a card is put in another place there by drag or from its sheet.
// Drag a card to another lane, or, in the Queue, to another place in its lane; tap it for its details and to leave a note. What the person changes
// here is mailed to the bot (the daemon does that).
// Ideas (Backlog.md's drafts) sit above the lanes: noted, not accepted. Accept puts one last in the queue;
// a queued task's sheet can send it back. The default statuses are shown as Queue, Now and Done (laneName).

import { useEffect, useState } from 'react'
import { api, type BotBoard } from '../api.ts'
import { assigneeKind, HUMAN, isDone, laneName, PRIORITIES, priorityOf, type Board, type BoardAction, type BoardTask } from '../../lib/bot/board-model.ts'
import { cutLane, dateParts, DEFAULT_SORT, DONE_SHOWN, followedDate, fullDates, queueIndex, readSort, reorderable, SORT_INFO, SORT_MODES, writeSort, type QueueStep, type SortMode } from '../board-sort.ts'
import { cardOpen, chipLabel, dropIndex, laneCards, moveFor, parseLabels, showsPosition } from '../board-view.ts'
import { deviceKV } from '../chat-seen.ts'
import { botTabHref, boardTaskOf } from '../bot-tabs.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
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

  // The open card is in the address (?task=), so it can be linked, reloaded and gone back from.
  const open = boardTaskOf(usePathname()) || null
  const onOpen = (id: string | null, replace = false) => {
    const url = botTabHref(bot, 'board', id ?? '')
    if (id && !replace) navigate(url, { state: { sheet: id } })
    // Closing a sheet this page opened is Back, so the history is not left with a doubled board.
    else if (!id && !replace && history.state?.sheet) history.back()
    else navigate(url, { replace: true })
  }

  // The Board is the default; the Timeline is what changed on it. A card opened (from the timeline too) is on the Board.
  const [view, setView] = useState<'board' | 'timeline'>('board')
  useEffect(() => setView('board'), [bot])
  const onTimeline = view === 'timeline' && !open

  if (!board) return poll.error ? <ErrorBox error={poll.error} /> : <div className="spin">Loading the board…</div>
  return (
    <>
      <div className="tl-switch" role="group" aria-label="Show the">
        {(['board', 'timeline'] as const).map(v => (
          <button key={v} type="button" className={`tl-seg${(v === 'timeline') === onTimeline ? ' on' : ''}`} aria-pressed={(v === 'timeline') === onTimeline} onClick={() => { setView(v); if (open && v === 'timeline') onOpen(null, true) }}>
            {v === 'board' ? 'Board' : 'Timeline'}
          </button>
        ))}
      </div>
      {error && <ErrorBox error={error} />}
      {poll.error && !error && <ErrorBox error={`${poll.error}. Showing the last good board.`} />}
      {onTimeline
        ? <TimelineView bot={bot} statuses={board.statuses} />
        : <BoardView bot={bot} board={board} act={act} open={open} onOpen={onOpen} sort={sort} onSort={onSort} />}
    </>
  )
}

/** The lanes and their cards, for a board already read. */
export function BoardView({ bot, board, act, open = null, onOpen = () => {}, sort = DEFAULT_SORT, onSort = () => {}, now = Date.now() }: {
  bot: string; board: Board; act: Act
  /** The id of the card whose details are open, and how to open one (null: close; `replace`: no new history entry). */
  open?: string | null; onOpen?: (id: string | null, replace?: boolean) => void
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
  const { task, stale } = cardOpen(board, open)
  useEffect(() => { if (stale) onOpen(null, true) }, [stale]) // eslint-disable-line react-hooks/exhaustive-deps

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
        <span className="bd-sort-hint">{SORT_INFO[sort].hint}</span>
      </div>
      {!board.tasks.length && (
        <div className="bd-empty" data-testid="board-empty">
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
                <span className="bd-count">{cards.length}</span>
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
                  <div key={c.id} style={{ display: 'contents' }}>
                    {line >= 0 && others[line]?.id === c.id && <div className="bd-drop" />}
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
                {line >= shownOthers.length && <div className="bd-drop" />}
                {hidden > 0 && <button className="bd-more" onClick={() => setExpanded(new Set([...expanded, status]))}>Show all {cards.length}</button>}
                {finished && expanded.has(status) && cards.length > DONE_SHOWN && (
                  <button className="bd-more" onClick={() => setExpanded(new Set([...expanded].filter(s => s !== status)))}>Show fewer</button>
                )}
                {!cards.length && !adding && <div className="bd-none">Nothing here</div>}
              </div>
            </section>
          )
        })}
      </div>
      {task && (
        <Sheet
          key={task.id} task={task} bot={bot} statuses={board.statuses} act={act} onClose={() => onOpen(null)}
          queue={showsPosition(sort, task.status, board.statuses) ? laneCards(board, task.status, sort) : undefined}
        />
      )}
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
    <section className="bd-ideas" data-testid="board-ideas" aria-label="Ideas">
      <header className="bd-lane-head">
        <b>Ideas</b>
        <span className="bd-count">{ideas.length}</span>
        <span className="small muted bd-ideas-hint">noted, not accepted yet</span>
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
        <div className="bd-idea-list">
          {shown.map(i => (
            <article key={i.id} className="bd-idea" data-idea={i.id}>
              <div className="bd-idea-text">
                <div className="bd-title">{i.title}</div>
                {i.description && <div className="bd-idea-desc small muted">{i.description}</div>}
              </div>
              <button className="btn slim" disabled={busy === i.id} onClick={() => { setBusy(i.id); void act({ action: 'accept', id: i.id }).then(() => setBusy(null)) }} aria-label={`Accept ${i.title}`}>Accept</button>
            </article>
          ))}
          {!all && ideas.length > IDEAS_SHOWN && <button className="bd-more" onClick={() => setAll(true)}>Show all {ideas.length}</button>}
        </div>
      )}
      {!ideas.length && !adding && <div className="bd-none bd-ideas-none">Nothing noted yet</div>}
    </section>
  )
}

function Who({ assignee, bot }: { assignee: string; bot: string }) {
  const kind = assigneeKind(assignee, bot)
  return <span className={`bd-who ${kind}`} title={kind === 'human' ? 'Assigned to you' : kind === 'self' ? `Assigned to ${bot}` : `Assigned to ${assignee}`}>{chipLabel(assignee, bot)}</span>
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
      <div className="bd-title">{position !== undefined && <span className="bd-pos" title={`${position === 1 ? 'Next up' : `Number ${position} in the queue`}`} data-testid="card-position">{position}</span>}{task.title}</div>
      <div className="bd-meta">
        <PriorityChip priority={task.priority} />
        {task.assignee.map(a => <Who key={a} assignee={a} bot={bot} />)}
        {task.labels.map(l => <span key={l} className="bd-label">{l}</span>)}
        {task.comments.length > 0 && <span className="bd-n" title={`${task.comments.length} note${task.comments.length === 1 ? '' : 's'}`}>💬 {task.comments.length}</span>}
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

/** Where a card stands in the queue, and the three ways to move it: up one, down one, to the top. */
function QueueSteps({ task, queue, act }: { task: BoardTask; queue: BoardTask[]; act: Act }) {
  const at = queue.findIndex(t => t.id === task.id)
  if (at < 0) return null
  const go = (step: QueueStep) => {
    const index = queueIndex(queue, task.id, step)
    if (index !== null) void act({ action: 'move', id: task.id, status: task.status, index })
  }
  return (
    <div className="bd-row" data-testid="queue-steps">
      <span className="small muted">In the queue</span>
      <b className="bd-where">{at + 1} of {queue.length}</b>
      <button className="btn slim ghost" disabled={queueIndex(queue, task.id, 'top') === null} onClick={() => go('top')}>To top</button>
      <button className="btn slim ghost" disabled={queueIndex(queue, task.id, 'up') === null} onClick={() => go('up')} aria-label="Move up one place">↑ Up</button>
      <button className="btn slim ghost" disabled={queueIndex(queue, task.id, 'down') === null} onClick={() => go('down')} aria-label="Move down one place">↓ Down</button>
    </div>
  )
}

/** A task's details, over the board: change it, move it, hand it over, leave a note. */
function Sheet({ task, bot, statuses, act, onClose, queue }: {
  task: BoardTask; bot: string; statuses: string[]; act: Act; onClose: () => void
  /** The cards of the queue (first lane, in the Queue), when this card is in it: it can be moved up and down from here, for a screen you cannot drag on. */
  queue?: BoardTask[]
}) {
  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description)
  const [labels, setLabels] = useState(task.labels.join(', '))
  const [note, setNote] = useState('')
  const [other, setOther] = useState('')
  const dirty = title.trim() !== task.title || description.trim() !== task.description || parseLabels(labels).join('|') !== task.labels.join('|')
  const give = (who: string[]) => act({ action: 'edit', id: task.id, assignee: who })
  const mine = task.assignee.some(a => assigneeKind(a, bot) === 'human')
  const self = task.assignee.some(a => assigneeKind(a, bot) === 'self')
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  return (
    <div className="bd-modal" role="dialog" aria-modal="true" aria-label={task.title} onClick={e => { if (e.target === e.currentTarget) onClose() }} data-testid="board-sheet">
      <div className="bd-sheet">
        <div className="bd-sheet-head">
          <span className="mono-sm faint">{task.id}</span>
          <span className="sp" />
          <button className="btn slim ghost" onClick={onClose}>Close</button>
        </div>
        {fullDates(task).length > 0 && (
          <div className="bd-when tiny faint" data-testid="board-when">
            {fullDates(task).map(t => <span key={t}>{t}</span>)}
          </div>
        )}
        {mine && task.description.trim() && (
          <div className="bd-ask" data-testid="board-ask">
            <div className="small muted">What {bot} asks of you</div>
            <div className="bd-ask-text">{task.description}</div>
          </div>
        )}
        <input className="field bd-sheet-title" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} aria-label="Title" />

        <div className="bd-row">
          <label className="small muted" htmlFor="bd-status">Status</label>
          <select id="bd-status" className="chip" value={task.status} onChange={e => void act({ action: 'move', id: task.id, status: e.target.value })}>
            {statuses.map(s => <option key={s} value={s}>{laneName(s, statuses)}</option>)}
          </select>
        </div>

        {queue && <QueueSteps task={task} queue={queue} act={act} />}

        <div className="bd-row">
          <label className="small muted" htmlFor="bd-priority">Priority</label>
          <select id="bd-priority" className="chip" value={priorityOf(task.priority)} onChange={e => void act({ action: 'edit', id: task.id, priority: e.target.value })}>
            {PRIORITIES.map(p => <option key={p}>{p}</option>)}
          </select>
        </div>

        <div className="bd-row">
          <span className="small muted">Assigned to</span>
          <button className={`chip${self ? ' on' : ''}`} onClick={() => void give([`@${bot}`])}>{bot}</button>
          <button className={`chip${mine ? ' on' : ''}`} onClick={() => void give([HUMAN])}>You</button>
          {task.assignee.filter(a => assigneeKind(a, bot) === 'other').map(a => <span key={a} className="chip on">{a}</span>)}
          <form className="bd-inline" onSubmit={e => { e.preventDefault(); const n = other.trim().replace(/^@?/, '@'); if (n.length > 1) { void give([n]); setOther('') } }}>
            <input className="field" value={other} onChange={e => setOther(e.target.value)} placeholder="another bot" aria-label="Another bot" maxLength={40} />
          </form>
        </div>

        <label className="small muted" htmlFor="bd-labels">Labels (comma separated)</label>
        <input id="bd-labels" className="field" value={labels} onChange={e => setLabels(e.target.value)} />
        <label className="small muted" htmlFor="bd-desc">Description</label>
        <textarea id="bd-desc" className="field bd-text" rows={5} value={description} onChange={e => setDescription(e.target.value)} />
        <div className="bd-row">
          <button className="btn slim" disabled={!dirty || !title.trim()} onClick={() => void act({ action: 'edit', id: task.id, title, description, labels: parseLabels(labels) })}>Save changes</button>
          {task.status !== statuses[statuses.length - 1] && !/^done$/i.test(task.status) && (
            <button className="btn slim ghost" onClick={() => void act({ action: 'done', id: task.id }).then(ok => ok && onClose())}>✓ Mark done</button>
          )}
          {task.status === statuses[0] && (
            <button className="btn slim ghost" data-testid="send-back" onClick={() => void act({ action: 'sendback', id: task.id }).then(ok => ok && onClose())}>Send back to ideas</button>
          )}
        </div>

        {task.notes && (<><div className="small muted">{bot}'s notes</div><div className="bd-notes">{task.notes}</div></>)}

        <div className="small muted">Notes</div>
        {task.comments.map((c, i) => (
          <div key={i} className="bd-comment">
            <div className="tiny faint">{c.author ? (assigneeKind(c.author, bot) === 'human' ? 'you' : c.author.replace(/^@/, '')) : 'someone'}{c.created ? ` · ${c.created}` : ''}</div>
            <div>{c.body}</div>
          </div>
        ))}
        {!task.comments.length && <div className="tiny faint">No notes yet.</div>}
        <form className="bd-note" onSubmit={e => { e.preventDefault(); if (note.trim()) void act({ action: 'note', id: task.id, text: note }).then(ok => ok && setNote('')) }}>
          <textarea className="field bd-text" rows={2} value={note} placeholder={`Leave ${bot} a note`} onChange={e => setNote(e.target.value)} aria-label="Note" />
          <button className="btn slim" type="submit" disabled={!note.trim()}>Add note</button>
        </form>
      </div>
    </div>
  )
}
