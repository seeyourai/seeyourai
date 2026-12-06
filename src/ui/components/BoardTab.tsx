// A bot's Board tab: what it is doing and what it needs to do, as lanes of cards side by side
// (a lane per status, each scrolling on its own; on a phone the lanes swipe). The files are
// Backlog.md's, in the bot's backlog/ folder (lib/bot/board.ts); this is a rendering of them.
// Drag a card to another lane or to another place in its lane; tap it for its details and to
// leave a note. What the person changes here is mailed to the bot (the daemon does that).

import { useEffect, useState } from 'react'
import { api, type BotBoard } from '../api.ts'
import { assigneeKind, HUMAN, PRIORITIES, priorityOf, type Board, type BoardAction, type BoardTask } from '../../lib/bot/board-model.ts'
import { cardOpen, chipLabel, dropIndex, laneOf, parseLabels } from '../board-view.ts'
import { botTabHref, boardTaskOf } from '../bot-tabs.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { ErrorBox } from './basics.tsx'

type Act = (a: BoardAction) => Promise<boolean>

export function BoardTab({ bot }: { bot: string }) {
  const poll = usePoll(() => api.board(bot), 15_000, [bot])
  // What a change answered, until the next poll brings the files' own word.
  const [mine, setMine] = useState<BotBoard | null>(null)
  useEffect(() => setMine(null), [poll.data])
  const board = mine ?? poll.data
  const [error, setError] = useState<string | null>(null)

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

  if (!board) return poll.error ? <ErrorBox error={poll.error} /> : <div className="spin">Loading the board…</div>
  return (
    <>
      {error && <ErrorBox error={error} />}
      {poll.error && !error && <ErrorBox error={`${poll.error}. Showing the last good board.`} />}
      <BoardView bot={bot} board={board} act={act} open={open} onOpen={onOpen} />
    </>
  )
}

/** The lanes and their cards, for a board already read. */
export function BoardView({ bot, board, act, open = null, onOpen = () => {} }: {
  bot: string; board: Board; act: Act
  /** The id of the card whose details are open, and how to open one (null: close; `replace`: no new history entry). */
  open?: string | null; onOpen?: (id: string | null, replace?: boolean) => void
}) {
  const [adding, setAdding] = useState<string | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<{ lane: string; index: number } | null>(null)
  const { task, stale } = cardOpen(board, open)
  useEffect(() => { if (stale) onOpen(null, true) }, [stale]) // eslint-disable-line react-hooks/exhaustive-deps

  const drop = (lane: string) => {
    if (drag && over?.lane === lane) void act({ action: 'move', id: drag, status: lane, index: over.index })
    setDrag(null)
    setOver(null)
  }

  return (
    <div className="bd" data-testid="board">
      {!board.tasks.length && (
        <div className="bd-empty" data-testid="board-empty">
          <b>Nothing on {bot}'s board yet.</b>
          <span className="muted">
            {' '}As {bot} works it keeps its to-do list here, and anything it needs from you shows up assigned to you. You can add a task too.
          </span>
        </div>
      )}
      <div className="bd-lanes" data-testid="board-lanes">
        {board.statuses.map(status => {
          const cards = laneOf(board, status)
          const others = cards.filter(c => c.id !== drag)
          const line = drag && over?.lane === status ? over.index : -1
          return (
            <section
              key={status}
              className={`bd-lane${line >= 0 ? ' over' : ''}`}
              data-lane={status}
              onDragOver={e => {
                if (!drag) return
                e.preventDefault()
                if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('bd-cards')) setOver({ lane: status, index: others.length })
              }}
              onDrop={e => { e.preventDefault(); drop(status) }}
            >
              <header className="bd-lane-head">
                <b>{status}</b>
                <span className="bd-count">{cards.length}</span>
                <span className="sp" />
                <button className="bd-plus" title={`Add a task to ${status}`} aria-label={`Add a task to ${status}`} onClick={() => setAdding(adding === status ? null : status)}>＋</button>
              </header>
              {adding === status && (
                <AddCard
                  onAdd={async title => { if (await act({ action: 'add', title, status, assignee: [`@${bot}`] })) setAdding(null) }}
                  onCancel={() => setAdding(null)}
                />
              )}
              <div className="bd-cards">
                {cards.map(c => (
                  <div key={c.id} style={{ display: 'contents' }}>
                    {line >= 0 && others[line]?.id === c.id && <div className="bd-drop" />}
                    <Card
                      task={c}
                      bot={bot}
                      dragging={drag === c.id}
                      onOpen={() => onOpen(c.id)}
                      onDragStart={() => setDrag(c.id)}
                      onDragEnd={() => { setDrag(null); setOver(null) }}
                      onOver={after => drag && setOver({ lane: status, index: dropIndex(cards, drag, c.id, after) })}
                    />
                  </div>
                ))}
                {line >= others.length && <div className="bd-drop" />}
                {!cards.length && !adding && <div className="bd-none">Nothing here</div>}
              </div>
            </section>
          )
        })}
      </div>
      {task && <Sheet key={task.id} task={task} bot={bot} statuses={board.statuses} act={act} onClose={() => onOpen(null)} />}
    </div>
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

function Card({ task, bot, dragging, onOpen, onDragStart, onDragEnd, onOver }: {
  task: BoardTask; bot: string; dragging: boolean
  onOpen: () => void; onDragStart: () => void; onDragEnd: () => void; onOver: (after: boolean) => void
}) {
  return (
    <article
      className={`bd-card${dragging ? ' dragging' : ''}`}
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
      <div className="bd-title">{task.title}</div>
      <div className="bd-meta">
        <PriorityChip priority={task.priority} />
        {task.assignee.map(a => <Who key={a} assignee={a} bot={bot} />)}
        {task.labels.map(l => <span key={l} className="bd-label">{l}</span>)}
        {task.comments.length > 0 && <span className="bd-n" title={`${task.comments.length} note${task.comments.length === 1 ? '' : 's'}`}>💬 {task.comments.length}</span>}
      </div>
    </article>
  )
}

function AddCard({ onAdd, onCancel }: { onAdd: (title: string) => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState('')
  return (
    <form className="bd-add" onSubmit={e => { e.preventDefault(); if (title.trim()) void onAdd(title.trim()) }}>
      <input className="field" autoFocus value={title} placeholder="What needs doing?" onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') onCancel() }} maxLength={200} />
      <button className="btn slim" type="submit" disabled={!title.trim()}>Add</button>
    </form>
  )
}

/** A task's details, over the board: change it, move it, hand it over, leave a note. */
function Sheet({ task, bot, statuses, act, onClose }: { task: BoardTask; bot: string; statuses: string[]; act: Act; onClose: () => void }) {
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
            {statuses.map(s => <option key={s}>{s}</option>)}
          </select>
        </div>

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
