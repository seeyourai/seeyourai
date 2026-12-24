// The block of one turn (chat-turns.ts): a header that says the turn's state ("Working for 3 min",
// "Done in 6 min", "Stopped after 4 min"), the agent's answers as they are drawn today, then what
// the turn made, each a tap to open the way the chat opens it now (a picture or a video in the
// viewer, a file as a download, a pull request in a new tab). A tap on the header folds out what is
// known of the turn: when it was sent, reached the agent, was picked up and last answered, and the
// counts. A screen reader hears the state once when it changes, never the ticking clock.

import { useState, type ReactNode } from 'react'
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, CircleAlertIcon, ClockIcon, FileIcon, FilmIcon, GitPullRequestIcon, MusicIcon } from 'lucide-react'
import type { Made, Turn, TurnView } from '../chat-turns.ts'
import { KIND_WORD } from '../chat-turns.ts'
import { attachmentDownloadUrl, safeDownloadName } from '../chat-files.ts'

const clock = (at: number | undefined): string => {
  if (at === undefined) return ''
  const d = new Date(at)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

const STATE_TEXT: Record<TurnView['state'], string> = { working: 'text-info', done: 'text-ok', stopped: 'text-err-text', 'last-active': 'text-dim' }

function StateIcon({ state }: { state: TurnView['state'] }) {
  if (state === 'working') return <span className="mt-1.5 size-2 shrink-0 rounded-full bg-info motion-safe:animate-pulse" aria-hidden="true" data-testid="chat-turn-dot" />
  if (state === 'done') return <CheckIcon className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden="true" />
  if (state === 'stopped') return <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-err" aria-hidden="true" />
  return <ClockIcon className="mt-0.5 size-4 shrink-0 text-dim" aria-hidden="true" />
}

function MadeIcon({ m }: { m: Made }) {
  if (m.kind === 'image') return <img src={m.url} alt="" loading="lazy" className="size-9 shrink-0 rounded-ctl border border-line object-cover" />
  const Icon = m.kind === 'pr' ? GitPullRequestIcon : m.kind === 'video' ? FilmIcon : m.kind === 'audio' ? MusicIcon : FileIcon
  return <span className="flex size-9 shrink-0 items-center justify-center rounded-ctl bg-muted text-dim" aria-hidden="true"><Icon className="size-4" /></span>
}

const ROW = 'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-ctl border-0 bg-transparent px-1 py-1 text-left text-fg no-underline hover:bg-accent cursor-pointer'

/** One thing the turn made. */
function MadeRow({ m, onOpen }: { m: Made; onOpen: (url: string) => void }) {
  const body = (
    <>
      <MadeIcon m={m} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm wrap-anywhere">{m.name}</span>
        <span className="text-xs text-dim">{KIND_WORD[m.kind]}</span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-faint" aria-hidden="true" />
    </>
  )
  if (m.kind === 'image' || m.kind === 'video') {
    return <button type="button" className={ROW} onClick={() => onOpen(m.url)} data-testid="chat-turn-made-item" data-kind={m.kind}>{body}</button>
  }
  if (m.kind === 'pr') {
    return <a className={ROW} href={m.url} target="_blank" rel="noopener noreferrer" data-testid="chat-turn-made-item" data-kind={m.kind}>{body}</a>
  }
  return <a className={ROW} href={attachmentDownloadUrl(m.url, m.label)} download={safeDownloadName(m.name, m.stored ?? '')} data-testid="chat-turn-made-item" data-kind={m.kind}>{body}</a>
}

interface TurnBlockProps {
  /** A computer's chat: no box round the answers, and the pictures side by side (ChatThread `wide`). */
  wide?: boolean
  view: TurnView
  /** What gets a row under "Made in this turn" (chat-turns.ts madeRows). */
  rows: readonly Made[]
  turn: Turn
  /** The agent, as the chat names it. */
  label: string
  /** What holds it up while it works (a permission prompt). */
  action?: string
  onOpen: (url: string) => void
  children?: ReactNode
}

/** One picture the turn made, as a thumbnail with its name under it (a computer's chat). */
function MadePicture({ m, onOpen }: { m: Made; onOpen: (url: string) => void }) {
  return (
    <button type="button" className="group/pic flex w-29.5 min-w-0 cursor-pointer flex-col gap-1 rounded-lg border-0 bg-transparent p-0 text-left font-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onOpen(m.url)} title={m.name} data-testid="chat-turn-made-item" data-kind={m.kind}>
      <img src={m.url} alt="" loading="lazy" className="h-18.5 w-full rounded-lg border border-line object-cover group-hover/pic:border-(--border-strong)" />
      <span className="w-full truncate text-xs text-dim">{m.name}</span>
    </button>
  )
}

/**
 * The block around a turn's answers. `view` null: no block (a quick reply, or not known yet), only the answers, in the
 * same place of the same element, so they are not drawn anew when a header comes or goes.
 */
export function TurnBlock(p: TurnBlockProps | { view: null; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const view = p.view
  const wide = !!view && !!p.wide
  const pictures = wide ? p.rows.filter(m => m.kind === 'image') : []
  const list = !view ? [] : wide ? p.rows.filter(m => m.kind !== 'image') : p.rows
  return (
    <div {...(view
      ? { role: 'group', className: `chat-turn flex min-w-0 max-w-full flex-col gap-2 ${wide ? 'w-[88%] self-start' : 'rounded-card border border-line bg-surface p-2 desk:max-w-[min(94%,720px)] desk:self-start'}`, 'data-testid': 'chat-turn', 'data-state': view.state, 'aria-label': `${p.label}: ${view.spoken}` }
      : { className: 'contents' })}>
      {view && <TurnHead {...p} open={open} onToggle={() => setOpen(o => !o)} />}
      {p.children}
      {view && p.rows.length > 0 && (
        <div className="flex flex-col gap-1" data-testid="chat-turn-made">
          <p className="m-0 px-1 text-xs font-medium text-dim">Made in this turn</p>
          {pictures.length > 0 && <div className="flex flex-wrap gap-2 px-1 py-1">{pictures.map(m => <MadePicture key={m.url} m={m} onOpen={p.onOpen} />)}</div>}
          {list.map(m => <MadeRow key={m.url} m={m} onOpen={p.onOpen} />)}
        </div>
      )}
    </div>
  )
}

/** The header, its folded-out facts, and what holds the turn up or stopped it. */
function TurnHead({ view, turn, label, action, open, onToggle }: TurnBlockProps & { open: boolean; onToggle: () => void }) {
  const stopped = view.state === 'stopped'
  const facts: [string, string][] = []
  const add = (k: string, at: number | undefined) => { const t = clock(at); if (t) facts.push([k, t]) }
  add('Sent', turn.sent)
  add(`Reached ${label}`, turn.reached)
  add('Picked up', turn.pickedUp)
  add(stopped && turn.failure ? 'Stopped' : 'Last answer', turn.failure?.at ?? turn.lastAnswer)
  const counts = [
    `${turn.asks.length} ${turn.asks.length === 1 ? 'message' : 'messages'} from you`,
    `${turn.replies} ${turn.replies === 1 ? 'answer' : 'answers'}`,
    ...(view.made.length ? [`${view.made.length} made`] : []),
  ].join(' · ')
  return (
    <>
      <button type="button" className={`flex w-full min-w-0 items-start gap-2 rounded-ctl border-0 bg-transparent p-1 text-left text-sm font-medium cursor-pointer hover:bg-accent ${STATE_TEXT[view.state]}`}
        aria-expanded={open} onClick={onToggle} data-testid="chat-turn-header">
        <StateIcon state={view.state} />
        <span className="min-w-0 flex-1 wrap-anywhere" data-testid="chat-turn-title">{view.header}</span>
        {view.count && <span className="shrink-0 text-xs font-normal text-dim" data-testid="chat-turn-count">{view.count}</span>}
        {open ? <ChevronDownIcon className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden="true" /> : <ChevronRightIcon className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden="true" />}
      </button>
      {/* The state, said once when it changes: the header's clock is not a live region. */}
      <span className="sr-only" role="status">{view.spoken}</span>
      {open && (
        <div className="flex flex-col gap-1 px-1 text-xs text-dim" data-testid="chat-turn-steps">
          {facts.map(([k, v]) => <span key={k} className="wrap-anywhere">{k} {v}</span>)}
          <span className="wrap-anywhere">{counts}</span>
        </div>
      )}
      {view.state === 'working' && action && <p className="m-0 px-1 text-xs text-dim wrap-anywhere" data-testid="chat-turn-action">{action}</p>}
      {stopped && view.reason && <p className="m-0 px-1 text-sm text-err-text wrap-anywhere" data-testid="chat-turn-reason">{view.reason}</p>}
    </>
  )
}
