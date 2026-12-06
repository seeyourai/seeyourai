// One card's page (`/bot/<name>/task/<id>`): the one way to look at a card. Read first: the title
// large, a block of properties (status, priority, who, labels, dates), the description drawn as
// Markdown, the acceptance criteria as a checklist, and this card's own feed, newest first, with a
// field at its end to leave a note. Everything edits in place and saves on change: a tap on the
// title, a property or Edit on the description changes that one thing, shows it at once, and puts
// it back with the reason if the daemon refuses (task-page.ts saveChange). The rarer actions
// (mark done, send back to ideas) are in the ⋯ menu. On a wide screen the properties sit in a
// second column. The card is read from the bot's board (api.board) and changed through the same
// route the Board uses (api.boardChange), so a bot is mailed about a change as it always was.

import { useEffect, useState, type ReactNode } from 'react'
import { api, type BotBoard } from '../api.ts'
import { assigneeKind, isDone, laneName, PRIORITIES, priorityOf, type BoardAction, type BoardTask } from '../../lib/bot/board-model.ts'
import { linkWords, MAX_LABEL, MAX_URL, normalizeLinkUrl } from '../../lib/bot/board-links.ts'
import { fullDates, queueIndex, type QueueStep } from '../board-sort.ts'
import { laneCards, parseLabels, showsPosition } from '../board-view.ts'
import { botTabHref } from '../bot-tabs.ts'
import { navigate, usePoll } from '../hooks.ts'
import { assigneeChoices, assigneeWords, criteriaProgress, labelsText, saveChange, statusTone, waitingOnYou } from '../task-page.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { PriorityChip } from './BoardTab.tsx'
import { LinkedText } from './LinkedText.tsx'
import { Markdown } from './Markdown.tsx'
import { TimelineView } from './Timeline.tsx'

/** Which property's choices are open: one at a time. */
type Open = 'status' | 'priority' | 'assignee' | 'labels' | null

export function TaskPage({ bot, id }: { bot: string; id: string }) {
  const poll = usePoll(() => api.board(bot), 15_000, [bot])
  // What the card shows now: the daemon's word, or a change shown before it has answered.
  const [shown, setShown] = useState<BoardTask | null>(null)
  // The feed is read again when the card changes.
  const [feedVersion, setFeedVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setShown(null), [poll.data, id])
  const board = poll.data
  const task = shown ?? board?.tasks.find(t => t.id === id) ?? null

  if (!board) return poll.error ? <ErrorBox error={poll.error} /> : <Loading what="Reading the card" />
  if (!task) {
    return (
      <div className="tk" data-testid="task-missing">
        <Crumb bot={bot} id={id} />
        <p className="muted">There is no card <b>{id}</b> on {bot}'s board. It may have been finished and archived, or sent back to ideas.</p>
        <Link className="btn slim ghost" to={botTabHref(bot, 'board')}>Open the board</Link>
      </div>
    )
  }
  const mine = board
  const current = task

  // One change, saved on the spot (task-page.ts). A change that is not a field of this card (done, send back) is not shown ahead.
  const act = (action: BoardAction) => {
    setError(null)
    return saveChange({
      task: current,
      action,
      show: setShown,
      send: async a => {
        const next = await api.boardChange(bot, a)
        setFeedVersion(v => v + 1)
        return next.tasks.find(t => t.id === id) ?? null
      },
    }).then(why => { if (why) setError(why); return why === null })
  }
  const leave = async (action: BoardAction) => {
    setError(null)
    try {
      await api.boardChange(bot, action)
      navigate(botTabHref(bot, 'board'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <TaskView bot={bot} board={mine} task={current} act={act} leave={leave} error={error} feedVersion={feedVersion} />
  )
}

function Crumb({ bot, id }: { bot: string; id: string }) {
  return (
    <nav className="page-crumb mb-1.5" aria-label="Breadcrumb">
      <Link to={botTabHref(bot, 'board')}>{bot}'s board</Link>
      <span aria-hidden>›</span>
      <span aria-current="page" className="mono-sm">{id}</span>
    </nav>
  )
}

/** The page for a card already read. `act` saves one change in place and says whether it went through; `leave` is a change after which the card is no longer here. */
export function TaskView({ bot, board, task, act, leave, error = null, feedVersion = 0 }: {
  bot: string
  board: BotBoard | { statuses: string[]; tasks: BoardTask[] }
  task: BoardTask
  act: (a: BoardAction) => Promise<boolean>
  leave: (a: BoardAction) => Promise<void>
  error?: string | null
  feedVersion?: number
}) {
  const [open, setOpen] = useState<Open>(null)
  const toggle = (p: Exclude<Open, null>) => setOpen(open === p ? null : p)
  const pick = async (a: BoardAction) => { setOpen(null); await act(a) }
  const statuses = board.statuses
  const tone = statusTone(task.status, statuses)
  const waiting = waitingOnYou(task, bot)
  const queue = showsPosition('queue', task.status, statuses) ? laneCards(board as BotBoard, task.status, 'queue') : undefined
  const dates = fullDates(task)

  return (
    <div className="tk" data-testid="task-page">
      <Crumb bot={bot} id={task.id} />
      <header className="mb-3">
        <div className="tk-idline">
          <span className="mono-sm faint">{task.id}</span>
          <span className={`tk-status ${tone}`}>{laneName(task.status, statuses)}</span>
          {waiting && <span className="tk-waiting">Waiting on you</span>}
          <PriorityChip priority={task.priority} />
          <span className="sp" />
          <Menu bot={bot} task={task} statuses={statuses} onDone={() => leave({ action: 'done', id: task.id })} onSendBack={() => leave({ action: 'sendback', id: task.id })} />
        </div>
        <Title task={task} act={act} />
      </header>
      {error && <ErrorBox error={error} />}

      <div className="tk-grid">
        <aside className="tk-props" aria-label="Properties" data-testid="task-props">
          <Prop label="Status" value={<span className={`tk-status ${tone}`}>{laneName(task.status, statuses)}</span>} open={open === 'status'} onToggle={() => toggle('status')}>
            {statuses.map(s => (
              <Option key={s} on={s === task.status} onPick={() => (s === task.status ? setOpen(null) : pick({ action: 'move', id: task.id, status: s }))}>{laneName(s, statuses)}</Option>
            ))}
          </Prop>
          <Prop label="Priority" value={priorityOf(task.priority) === 'none' ? <span className="muted">None</span> : <PriorityChip priority={task.priority} />} open={open === 'priority'} onToggle={() => toggle('priority')}>
            {PRIORITIES.map(p => (
              <Option key={p} on={p === priorityOf(task.priority)} onPick={() => (p === priorityOf(task.priority) ? setOpen(null) : pick({ action: 'edit', id: task.id, priority: p }))}>{p[0]!.toUpperCase() + p.slice(1)}</Option>
            ))}
          </Prop>
          <Prop label="Assignee" value={<span className={`bd-who ${task.assignee.length ? assigneeKind(task.assignee[0]!, bot) : 'other'}`}>{assigneeWords(task, bot)}</span>} open={open === 'assignee'} onToggle={() => toggle('assignee')}>
            {assigneeChoices(task, bot).map(c => (
              <Option key={c.label} on={c.on} onPick={() => (c.on ? setOpen(null) : pick({ action: 'edit', id: task.id, assignee: c.value }))}>{c.label}</Option>
            ))}
            <OtherBot onGive={name => pick({ action: 'edit', id: task.id, assignee: [name] })} />
          </Prop>
          <Prop label="Labels" value={task.labels.length ? <span className="inline-flex gap-1 flex-wrap">{task.labels.map(l => <span key={l} className="bd-label">{l}</span>)}</span> : <span className="muted">None</span>} open={open === 'labels'} onToggle={() => toggle('labels')}>
            <LabelsEditor task={task} onSave={labels => pick({ action: 'edit', id: task.id, labels })} />
          </Prop>
          {task.dependencies.length > 0 && <Row label="Depends on" value={<span className="mono-sm">{task.dependencies.join(', ')}</span>} />}
          {queue && <QueueRow task={task} queue={queue} act={act} />}
          {dates.map(d => <Row key={d} label={d.startsWith('Created') ? 'Created' : 'Updated'} value={<span className="small">{d.replace(/^(Created|Last updated) /, '')}</span>} />)}
          <LinksBox task={task} act={act} where="side" />
        </aside>

        <main className="tk-main">
          <Description task={task} act={act} />
          <LinksBox task={task} act={act} where="main" />
          {task.acceptance && <Criteria task={task} act={act} />}
          {task.notes && (
            <section className="tk-sec" aria-label="Notes">
              <h2 className="tk-h">{bot}'s notes</h2>
              <Markdown text={task.notes} />
            </section>
          )}
          <section className="tk-sec" aria-label="Activity" data-testid="task-feed">
            <h2 className="tk-h">Activity</h2>
            <TimelineView bot={bot} statuses={statuses} id={task.id} version={feedVersion} />
            <NoteBox task={task} act={act} />
          </section>
          {task.comments.length > 0 && (
            <details className="tk-all-notes">
              <summary>Every note on this card ({task.comments.length})</summary>
              {task.comments.map((c, i) => (
                <div key={i} className="mt-1.5 bg-raised rounded-[8px] px-2.5 py-2 text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <div className="tiny faint">{c.author ? (assigneeKind(c.author, bot) === 'human' ? 'you' : c.author.replace(/^@/, '')) : 'someone'}{c.created ? ` · ${c.created}` : ''}</div>
                  <div className="whitespace-pre-wrap"><LinkedText text={c.body} links /></div>
                </div>
              ))}
            </details>
          )}
        </main>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- pieces

function Menu({ bot, task, statuses, onDone, onSendBack }: { bot: string; task: BoardTask; statuses: string[]; onDone: () => void; onSendBack: () => void }) {
  const [open, setOpen] = useState(false)
  const finished = isDone(task.status, statuses)
  return (
    <div className="tk-menu">
      <button type="button" className="w-11 h-11 border border-line rounded-full bg-surface text-fg text-[20px] leading-none cursor-pointer" aria-label="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <ul className="tk-menu-list" role="menu">
          {!finished && <li role="none"><button type="button" role="menuitem" onClick={() => { setOpen(false); onDone() }}>✓ Mark done</button></li>}
          {task.status === statuses[0] && <li role="none"><button type="button" role="menuitem" data-testid="send-back" onClick={() => { setOpen(false); onSendBack() }}>Send back to ideas</button></li>}
          <li role="none"><Link className="tk-menu-link" to={botTabHref(bot, 'board')}>Open {bot}'s board</Link></li>
        </ul>
      )}
    </div>
  )
}

/** The title, large; a tap makes it a box; Enter or leaving it saves, Escape puts it back. */
function Title({ task, act }: { task: BoardTask; act: (a: BoardAction) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(task.title)
  useEffect(() => { if (!editing) setText(task.title) }, [task.title, editing])
  const save = () => {
    setEditing(false)
    const t = text.trim()
    if (t && t !== task.title) void act({ action: 'edit', id: task.id, title: t })
    else setText(task.title)
  }
  if (!editing) {
    return <h1 className="tk-title"><button type="button" className="tk-title-btn" onClick={() => setEditing(true)} aria-label={`${task.title}. Tap to rename`}>{task.title}</button></h1>
  }
  return (
    <h1 className="tk-title">
      <textarea className="field tk-title-edit" autoFocus rows={2} value={text} maxLength={200} aria-label="Title"
        onChange={e => setText(e.target.value)} onBlur={save}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur() }
          if (e.key === 'Escape') { setText(task.title); setEditing(false) }
        }} />
    </h1>
  )
}

/** A property: its name and value as one 44px row; a tap opens the choices under it. */
function Prop({ label, value, open, onToggle, children }: { label: string; value: ReactNode; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className={`tk-prop${open ? ' open' : ''}`} data-prop={label.toLowerCase()}>
      <button type="button" className="tk-row" aria-expanded={open} onClick={onToggle}>
        <span className="flex-[0_0_96px] text-[12.5px] text-dim">{label}</span>
        <span className="flex-auto min-w-0 flex items-center gap-1.5 flex-wrap [overflow-wrap:anywhere]">{value}</span>
        <span className="tk-caret" aria-hidden>▾</span>
      </button>
      {open && <div className="flex flex-col pt-1 px-2 pb-2 bg-raised border-t border-line-soft" role="listbox" aria-label={label}>{children}</div>}
    </div>
  )
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return <div className="tk-prop"><div className="tk-row static"><span className="flex-[0_0_96px] text-[12.5px] text-dim">{label}</span><span className="flex-auto min-w-0 flex items-center gap-1.5 flex-wrap [overflow-wrap:anywhere]">{value}</span></div></div>
}

function Option({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) {
  return <button type="button" role="option" aria-selected={on} className={`tk-opt${on ? ' on' : ''}`} onClick={onPick}><span className="flex-none w-4 text-accent" aria-hidden>{on ? '✓' : ''}</span>{children}</button>
}

function OtherBot({ onGive }: { onGive: (name: string) => void }) {
  const [name, setName] = useState('')
  return (
    <form className="tk-other" onSubmit={e => { e.preventDefault(); const n = name.trim().replace(/^@?/, '@'); if (n.length > 1) { onGive(n); setName('') } }}>
      <input className="field" value={name} onChange={e => setName(e.target.value)} placeholder="Another bot" aria-label="Another bot" maxLength={40} />
      <button className="btn slim ghost" type="submit" disabled={!name.trim()}>Give</button>
    </form>
  )
}

function LabelsEditor({ task, onSave }: { task: BoardTask; onSave: (labels: string[]) => void }) {
  const [text, setText] = useState(labelsText(task))
  const changed = parseLabels(text).join('|') !== task.labels.join('|')
  return (
    <form className="tk-other" onSubmit={e => { e.preventDefault(); if (changed) onSave(parseLabels(text)) }}>
      <input className="field" value={text} onChange={e => setText(e.target.value)} placeholder="comma, separated" aria-label="Labels (comma separated)" />
      <button className="btn slim" type="submit" disabled={!changed}>Save</button>
    </form>
  )
}

/** Where the card stands in the queue and the ways to move it: for a screen you cannot drag on. */
function QueueRow({ task, queue, act }: { task: BoardTask; queue: BoardTask[]; act: (a: BoardAction) => Promise<boolean> }) {
  const at = queue.findIndex(t => t.id === task.id)
  if (at < 0) return null
  const go = (step: QueueStep) => {
    const index = queueIndex(queue, task.id, step)
    if (index !== null) void act({ action: 'move', id: task.id, status: task.status, index })
  }
  return (
    <div className="tk-prop" data-testid="queue-steps">
      <div className="tk-row static"><span className="flex-[0_0_96px] text-[12.5px] text-dim">In the queue</span><span className="flex-auto min-w-0 flex items-center gap-1.5 flex-wrap [overflow-wrap:anywhere]"><b>{at + 1} of {queue.length}</b></span></div>
      <div className="tk-steps">
        <button className="btn slim ghost" disabled={queueIndex(queue, task.id, 'top') === null} onClick={() => go('top')}>To top</button>
        <button className="btn slim ghost" disabled={queueIndex(queue, task.id, 'up') === null} onClick={() => go('up')} aria-label="Move up one place">↑ Up</button>
        <button className="btn slim ghost" disabled={queueIndex(queue, task.id, 'down') === null} onClick={() => go('down')} aria-label="Move down one place">↓ Down</button>
      </div>
    </div>
  )
}

/** The description, drawn; Edit swaps it for a box with Save and Cancel. */
function Description({ task, act }: { task: BoardTask; act: (a: BoardAction) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(task.description)
  const start = () => { setText(task.description); setEditing(true) }
  return (
    <section className="tk-sec" aria-label="Description" data-testid="task-description">
      <div className="tk-sec-head">
        <h2 className="tk-h">Description</h2>
        {!editing && <button type="button" className="btn slim ghost" onClick={start}>{task.description ? 'Edit' : 'Add'}</button>}
      </div>
      {editing ? (
        <>
          <textarea className="field resize-y font-[inherit] tk-desc-edit" autoFocus rows={8} value={text} onChange={e => setText(e.target.value)} aria-label="Description" />
          <div className="bd-row">
            <button className="btn slim" disabled={text.trim() === task.description} onClick={() => { setEditing(false); void act({ action: 'edit', id: task.id, description: text }) }}>Save</button>
            <button className="btn slim ghost" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </>
      ) : task.description ? <Markdown text={task.description} /> : <p className="muted small">No description yet.</p>}
    </section>
  )
}

/** The acceptance criteria as a checklist; a tick is saved at once. */
function Criteria({ task, act }: { task: BoardTask; act: (a: BoardAction) => Promise<boolean> }) {
  return (
    <section className="tk-sec" aria-label="Acceptance criteria" data-testid="task-criteria">
      <div className="tk-sec-head"><h2 className="tk-h">Acceptance criteria</h2><span className="small muted">{criteriaProgress(task)}</span></div>
      <ul className="tk-checks">
        {(task.acceptance ?? []).map(c => (
          <li key={c.n}>
            <label className={c.checked ? 'done' : undefined}>
              <input type="checkbox" checked={c.checked} onChange={e => void act({ action: 'check', id: task.id, n: c.n, checked: e.target.checked })} />
              <span>{c.text}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** One field at the end of the feed: what is typed becomes a note on the card. */
function NoteBox({ task, act }: { task: BoardTask; act: (a: BoardAction) => Promise<boolean> }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    if (!text.trim() || busy) return
    setBusy(true)
    const ok = await act({ action: 'note', id: task.id, text })
    setBusy(false)
    if (ok) setText('')
  }
  return (
    <form className="tk-note" onSubmit={e => { e.preventDefault(); void send() }}>
      <textarea className="field resize-y font-[inherit]" rows={2} value={text} placeholder="Add a note…" aria-label="Add a note" onChange={e => setText(e.target.value)} />
      <button className="btn slim" type="submit" disabled={!text.trim() || busy}>Add note</button>
    </form>
  )
}

// ---------------------------------------------------------------- links

const GLYPHS: Record<'pull' | 'issue' | 'commit' | 'web', string> = {
  pull: 'M5 3.5a1.5 1.5 0 1 1-2 1.4v6.2a1.5 1.5 0 1 1-1 0V4.9a1.5 1.5 0 0 1 1.5-1.4zM11 12.5a1.5 1.5 0 1 0 1 0V7.5C12 6 11 5 9.5 5H8.5V3.5L6 6l2.5 2.5V7h1c.8 0 1.5.7 1.5 1.5z',
  issue: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zm0 1.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM8 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  commit: 'M8 5a3 3 0 0 1 2.9 2.25H15v1.5h-4.1A3 3 0 0 1 5.1 8.75H1v-1.5h4.1A3 3 0 0 1 8 5zm0 1.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  web: 'M6.6 9.4a2.6 2.6 0 0 1 0-3.7l2-2a2.6 2.6 0 0 1 3.7 3.7l-1 1-1-1 1-1a1.2 1.2 0 0 0-1.7-1.7l-2 2a1.2 1.2 0 0 0 0 1.7zM9.4 6.6a2.6 2.6 0 0 1 0 3.7l-2 2a2.6 2.6 0 0 1-3.7-3.7l1-1 1 1-1 1a1.2 1.2 0 0 0 1.7 1.7l2-2a1.2 1.2 0 0 0 0-1.7z',
}

/**
 * The card's links: each one a small mark, what it is ("Pull request #92", the person's label, or
 * the host), and the host or repo quietly under it. It opens in a new tab. On a phone the box sits
 * under the description (`main`), on a wide screen under the properties (`side`); the page shows
 * one of the two. An empty box is one quiet line; Edit (or Add link) opens the field to add one
 * and a remove on each.
 */
function LinksBox({ task, act, where }: { task: BoardTask; act: (a: BoardAction) => Promise<boolean>; where: 'main' | 'side' }) {
  const links = task.links ?? []
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const valid = normalizeLinkUrl(url) !== null
  const add = async () => {
    if (!valid || busy) return
    setBusy(true)
    const ok = await act({ action: 'link', id: task.id, url: url.trim(), ...(label.trim() ? { label: label.trim() } : {}) })
    setBusy(false)
    if (ok) { setUrl(''); setLabel('') }
  }
  return (
    <section className={`tk-sec tk-links tk-links-${where}`} aria-label="Links" data-testid={`task-links-${where}`}>
      <div className="tk-sec-head">
        <h2 className="tk-h">Links</h2>
        <button type="button" className="btn slim ghost" onClick={() => setEditing(!editing)}>{editing ? 'Done' : links.length ? 'Edit' : 'Add link'}</button>
      </div>
      {links.length === 0 && !editing && <p className="muted small tk-nolinks">No links yet</p>}
      {links.length > 0 && (
        <ul className="tk-linklist">
          {links.map(l => {
            const w = linkWords(l)
            return (
              <li key={l.url}>
                <a className="tk-link" href={l.url} target="_blank" rel="noopener noreferrer" data-kind={w.kind}>
                  <svg className="tk-link-ic" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d={GLYPHS[w.kind]} fill="currentColor" /></svg>
                  <span className="tk-link-txt"><span className="tk-link-title">{w.title}</span><span className="tk-link-sub">{w.sub}</span></span>
                </a>
                {editing && <button type="button" className="tk-link-x" aria-label={`Remove link ${w.title}`} onClick={() => void act({ action: 'link', id: task.id, url: l.url, remove: true })}>✕</button>}
              </li>
            )
          })}
        </ul>
      )}
      {editing && (
        <form className="tk-linkform" onSubmit={e => { e.preventDefault(); void add() }}>
          <input className="field" type="url" inputMode="url" value={url} maxLength={MAX_URL} placeholder="https://…" aria-label="Link address" onChange={e => setUrl(e.target.value)} />
          <input className="field" value={label} maxLength={MAX_LABEL} placeholder="Name (optional)" aria-label="Link name" onChange={e => setLabel(e.target.value)} />
          <button className="btn slim" type="submit" disabled={!valid || busy}>Add link</button>
        </form>
      )}
    </section>
  )
}
