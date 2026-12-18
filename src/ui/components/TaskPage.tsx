// One card's page (`/bot/<name>/task/<id>`): the one way to look at a card. Read first: the title
// large, a block of properties (status, priority, who, labels, dates), the description drawn as
// Markdown, the acceptance criteria as a checklist, and this card's own feed, newest first, with a
// field at its end to leave a note. Everything edits in place and saves on change: a tap on the
// title, a property or Edit on the description changes that one thing, shows it at once, and puts
// it back with the reason if the daemon refuses (task-page.ts saveChange). The rarer actions
// (mark done, send back to ideas) are in the ⋯ menu. On a wide screen the properties sit in a
// second column. The card is read from the bot's board (api.board) and changed through the same
// route the Board uses (api.boardChange), so a bot is mailed about a change as it always was.
// Built from components/ui (shadcn) and our Section and PropertyList: no spacing of its own.
// A card of a bot on another computer (`bot@host`) is read from there and shown read-only
// (TaskView `readOnly`): every property is a plain row, there is no Edit, tick, ⋯ menu, note
// or message box, and a line says the card is changed on that computer's own dashboard.

import { CheckIcon, XIcon } from 'lucide-react'
import { botLabel } from '../bot-identity.ts'
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { api, type BotBoard } from '../api.ts'
import { assigneeKind, findCard, isDone, laneName, PRIORITIES, priorityOf, type BoardAction, type BoardTask } from '../../lib/bot/board-model.ts'
import { linkWords, MAX_LABEL, MAX_URL, normalizeLinkUrl } from '../../lib/bot/board-links.ts'
import { fullDate, fullDates, queueIndex, type QueueStep } from '../board-sort.ts'
import { laneCards, parseLabels, showsPosition } from '../board-view.ts'
import { botTabHref, remoteParts, taskHref } from '../bot-tabs.ts'
import { isRemoteBot } from '../chat-timeline.ts'
import { navigate, usePoll } from '../hooks.ts'
import { assigneeChoices, assigneeWords, criteriaProgress, labelsText, saveChange, statusTone, waitingOnYou } from '../task-page.ts'
import { Badge } from '@/components/ui/badge'
import { KIND_LABELS, kindOfLabels, WORK_KINDS, withKind } from '../../lib/bot/work-kind.ts'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ErrorBox, Loading, ReadError, ReadOnlyNote } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { LabelChip, PriorityChip, UsageChip, WHO_BADGE } from './board-chips.tsx'
import { CommitmentActions, DueChip } from './commitment-parts.tsx'
import { isCommitment, saidAt } from '../../lib/bot/commitment-model.ts'
import { money, placesText } from '../format.ts'
import { RichText } from './RichText.tsx'
import { Markdown } from './Markdown.tsx'
import { Property, PropertyChoices, PropertyList, PropertyOption } from './PropertyList.tsx'
import { Section, SectionStack } from './Section.tsx'
import { aboutMessage, conversationAbout, parseAbout } from '../../lib/channels/task-about.ts'
import { stripSuffix, THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { useChatThread } from '../useChatThread.ts'
import { TimelineView } from './Timeline.tsx'
import { RunsList } from './RunsList.tsx'
import { RunNowBox } from './RunNowBox.tsx'

/** Which property's choices are open: one at a time. */
type Open = 'status' | 'priority' | 'kind' | 'assignee' | 'labels' | null

export function TaskPage({ bot, id }: { bot: string; id: string }) {
  const readOnly = isRemoteBot(bot)
  const poll = usePoll(() => api.board(bot), readOnly ? 30_000 : 15_000, [bot])
  // What the card shows now: the daemon's word, or a change shown before it has answered.
  const [shown, setShown] = useState<BoardTask | null>(null)
  // The feed is read again when the card changes.
  const [feedVersion, setFeedVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setShown(null), [poll.data, id])
  const board = poll.data
  const task = shown ?? (board ? findCard(board.tasks, id, board.prefix, board.prefixAliases) : undefined) ?? null
  // An address with an earlier prefix of the board (task-88 after a rename to SYA) opens the card at its address now.
  useEffect(() => { if (task && task.id !== id) navigate(taskHref(bot, task.id), { replace: true }) }, [bot, id, task?.id])

  if (!board) {
    if (!poll.error) return <Loading what="Reading the card" />
    return readOnly
      ? <SectionStack className="max-w-[1040px]"><Crumb bot={bot} id={id} /><ReadError error={poll.error} remote /></SectionStack>
      : <ErrorBox error={poll.error} />
  }
  if (!task) {
    return (
      <SectionStack className="max-w-[1040px] items-start" data-testid="task-missing">
        <Crumb bot={bot} id={id} />
        <p className="m-0 text-muted-foreground">There is no card <b>{id}</b> on {botLabel(bot)}'s board. It may have been finished and archived, or sent back to ideas.</p>
        <Link className={buttonVariants({ variant: 'outline', size: 'sm' })} to={botTabHref(bot, 'board')}>Open the board</Link>
      </SectionStack>
    )
  }
  const mine = board
  const current = task

  // One change, saved on the spot (task-page.ts). A change that is not a field of this card (done, send back) is not shown ahead.
  const act = (action: BoardAction) => {
    if (readOnly) return Promise.resolve(false) // nothing that changes the card is drawn; this is the backstop
    setError(null)
    return saveChange({
      task: current,
      action,
      show: setShown,
      send: async a => {
        const next = await api.boardChange(bot, a)
        setFeedVersion(v => v + 1)
        return findCard(next.tasks, id, next.prefix, next.prefixAliases) ?? null
      },
    }).then(why => { if (why) setError(why); return why === null })
  }
  const leave = async (action: BoardAction) => {
    if (readOnly) return
    setError(null)
    try {
      await api.boardChange(bot, action)
      navigate(botTabHref(bot, 'board'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <TaskView bot={bot} board={mine} task={current} act={act} leave={leave} error={error} feedVersion={feedVersion} readOnly={readOnly} />
  )
}

function Crumb({ bot, id }: { bot: string; id: string }) {
  return (
    <nav className="page-crumb mb-1.5" aria-label="Breadcrumb">
      <Link to={botTabHref(bot, 'board')}>{botLabel(bot)}'s board</Link>
      <span aria-hidden>›</span>
      <span aria-current="page" className="tabular-nums">{id}</span>
    </nav>
  )
}

/** The page for a card already read. `act` saves one change in place and says whether it went through; `leave` is a change after which the card is no longer here. */
export function TaskView({ bot, board, task, act, leave, error = null, feedVersion = 0, readOnly = false }: {
  bot: string
  board: BotBoard | { statuses: string[]; tasks: BoardTask[] }
  task: BoardTask
  act: (a: BoardAction) => Promise<boolean>
  leave: (a: BoardAction) => Promise<void>
  error?: string | null
  feedVersion?: number
  /** Look, do not touch: a card of a bot on another computer. */
  readOnly?: boolean
}) {
  const [open, setOpen] = useState<Open>(null)
  const toggle = (p: Exclude<Open, null>) => setOpen(open === p ? null : p)
  const pick = async (a: BoardAction) => { setOpen(null); await act(a) }
  const statuses = board.statuses
  const waiting = waitingOnYou(task, bot)
  const queue = showsPosition('queue', task.status, statuses) ? laneCards(board as BotBoard, task.status, 'queue') : undefined
  const dates = fullDates(task)
  const status = <Badge variant={STATUS_BADGE[statusTone(task.status, statuses)]} data-testid="task-status">{laneName(task.status, statuses)}</Badge>
  // A property's row opens its choices; read-only, it is a plain row.
  const toggler = (p: Exclude<Open, null>) => (readOnly ? undefined : () => toggle(p))
  const host = readOnly ? remoteParts(bot)?.host ?? bot : null

  return (
    <SectionStack className="max-w-[1040px]" data-testid="task-page">
      <header>
        <Crumb bot={bot} id={task.id} />
        <div className="flex min-h-11 flex-wrap items-center gap-2">
          <span className="tabular-nums faint">{task.id}</span>
          {status}
          {waiting && <Badge variant="attention" data-testid="task-waiting">Waiting on you</Badge>}
          <DueChip task={task} statuses={statuses} now={Date.now()} />
          <PriorityChip priority={task.priority} />
          <UsageChip usage={task.usage} />
          {!readOnly && <Menu bot={bot} task={task} statuses={statuses} onDone={() => leave({ action: 'done', id: task.id })} onSendBack={() => leave({ action: 'sendback', id: task.id })} />}
        </div>
        {task.usage?.places?.length ? <p className="m-0 mt-1 text-xs text-dim" data-testid="usage-places">Worked on in: {placesText(task.usage.places)}</p> : null}
        {task.usage?.sessions?.length ? <p className="m-0 mt-1 text-xs text-dim" data-testid="usage-sessions">Sessions: {task.usage.sessions.map(x => `${x.id} ${x.costUsd === null ? 'n/a' : money(x.costUsd)}`).join(' · ')} (see <Link to="/usage">Usage by session</Link>)</p> : null}
        <Title task={task} act={act} readOnly={readOnly} />
        {!readOnly && isCommitment(task) && <div className="mt-3"><CommitmentActions task={task} statuses={statuses} now={Date.now()} act={act} leave={leave} /></div>}
        {!readOnly && !isDone(task.status, statuses) && !isCommitment(task) && <div className="mt-3"><RunNowBox bot={bot} task={task} /></div>}
      </header>
      {host && <ReadOnlyNote host={host} />}
      {error && <ErrorBox error={error} />}

      <div className="grid grid-cols-1 gap-5 desk:grid-cols-[minmax(0,1fr)_300px] desk:gap-6">
        <SectionStack as="aside" aria-label="Properties" data-testid="task-props" className="self-start desk:col-start-2 desk:row-start-1">
          <PropertyList>
            <Property label="Status" value={status} open={open === 'status'} onToggle={toggler('status')}>
              {!readOnly && (
                <PropertyChoices label="Status">
                  {statuses.map(s => (
                    <PropertyOption key={s} on={s === task.status} onPick={() => (s === task.status ? setOpen(null) : pick({ action: 'move', id: task.id, status: s }))}>{laneName(s, statuses)}</PropertyOption>
                  ))}
                </PropertyChoices>
              )}
            </Property>
            <Property label="Priority" value={priorityOf(task.priority) === 'none' ? <span className="text-muted-foreground">None</span> : <PriorityChip priority={task.priority} />} open={open === 'priority'} onToggle={toggler('priority')}>
              {!readOnly && (
                <PropertyChoices label="Priority">
                  {PRIORITIES.map(p => (
                    <PropertyOption key={p} on={p === priorityOf(task.priority)} onPick={() => (p === priorityOf(task.priority) ? setOpen(null) : pick({ action: 'edit', id: task.id, priority: p }))}>{p[0]!.toUpperCase() + p.slice(1)}</PropertyOption>
                  ))}
                </PropertyChoices>
              )}
            </Property>
            <Property label="Kind" value={kindOfLabels(task.labels) ? <Badge variant="outline">{KIND_LABELS[kindOfLabels(task.labels)!]}</Badge> : <span className="text-muted-foreground">None</span>} open={open === 'kind'} onToggle={toggler('kind')}>
              {!readOnly && (
                <PropertyChoices label="Kind of work">
                  {WORK_KINDS.map(k => (
                    <PropertyOption key={k} on={k === kindOfLabels(task.labels)} onPick={() => (k === kindOfLabels(task.labels) ? setOpen(null) : pick({ action: 'edit', id: task.id, labels: withKind(task.labels, k) }))}>{KIND_LABELS[k]}</PropertyOption>
                  ))}
                </PropertyChoices>
              )}
            </Property>
            <Property label="Assignee" value={<Badge variant={WHO_BADGE[task.assignee.length ? assigneeKind(task.assignee[0]!, bot) : 'other']}>{assigneeWords(task, bot)}</Badge>} open={open === 'assignee'} onToggle={toggler('assignee')}>
              {!readOnly && (
                <PropertyChoices label="Assignee">
                  {assigneeChoices(task, bot).map(c => (
                    <PropertyOption key={c.label} on={c.on} onPick={() => (c.on ? setOpen(null) : pick({ action: 'edit', id: task.id, assignee: c.value }))}>{c.label}</PropertyOption>
                  ))}
                  <OtherBot onGive={name => pick({ action: 'edit', id: task.id, assignee: [name] })} />
                </PropertyChoices>
              )}
            </Property>
            <Property label="Labels" value={task.labels.length ? task.labels.map(l => <LabelChip key={l} label={l} />) : <span className="text-muted-foreground">None</span>} open={open === 'labels'} onToggle={toggler('labels')}>
              {!readOnly && (
                <PropertyChoices label="Labels">
                  <LabelsEditor task={task} onSave={labels => pick({ action: 'edit', id: task.id, labels })} />
                </PropertyChoices>
              )}
            </Property>
            {task.dependencies.length > 0 && <Property label="Depends on" value={<span className="tabular-nums">{task.dependencies.join(', ')}</span>} />}
            {queue && <QueueRow task={task} queue={queue} act={act} readOnly={readOnly} />}
            {task.due && <Property label="Due" value={<span className="text-xs" data-testid="task-due">{fullDate(task.due)}</span>} />}
            {saidAt(task.source) && <Property label="Said" value={<span className="text-xs" title={task.source}>In chat, {fullDate(saidAt(task.source)!)}</span>} />}
            {dates.map(d => <Property key={d} label={d.startsWith('Created') ? 'Created' : 'Updated'} value={<span className="text-xs">{d.replace(/^(Created|Last updated) /, '')}</span>} />)}
          </PropertyList>
          <LinksBox task={task} act={act} where="side" readOnly={readOnly} />
        </SectionStack>

        <SectionStack as="main" className="desk:col-start-1 desk:row-start-1">
          <Description task={task} act={act} readOnly={readOnly} />
          <LinksBox task={task} act={act} where="main" readOnly={readOnly} />
          {task.acceptance && <Criteria task={task} act={act} readOnly={readOnly} />}
          {task.notes && (
            <Section title={`${botLabel(bot)}'s notes`} label="Notes">
              <Markdown text={task.notes} />
            </Section>
          )}
          <Section title="Activity" testid="task-feed">
            <TimelineView bot={bot} statuses={statuses} id={task.id} version={feedVersion} />
            {!readOnly && <ReachBox bot={bot} task={task} act={act} />}
          </Section>
          {!readOnly && <RunsList filter={{ agent: bot, card: task.id }} hide="card+agent" testid="task-runs" />}
          {task.comments.length > 0 && (
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm text-muted-foreground">Every note on this card ({task.comments.length})</summary>
              <ItemGroup className="gap-1.5">
                {task.comments.map((c, i) => (
                  <Item key={i} role="listitem" variant="muted" size="sm">
                    <ItemContent>
                      <ItemDescription className="text-xs text-faint">{c.author ? (assigneeKind(c.author, bot) === 'human' ? 'you' : c.author.replace(/^@/, '')) : 'someone'}{c.created ? ` · ${c.created}` : ''}</ItemDescription>
                      <div className="min-w-0 [overflow-wrap:anywhere]"><RichText text={c.body} /></div>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            </details>
          )}
        </SectionStack>
      </div>
    </SectionStack>
  )
}

// ---------------------------------------------------------------- pieces

/** A status as a badge: the queue and the rest outlined, the lane being worked on in the brand colour, done in green. */
export const STATUS_BADGE = { todo: 'outline', doing: 'ok', done: 'outline' } as const
/** Who a card is with: you (warning colour), the bot itself, or someone else. */

function Menu({ bot, task, statuses, onDone, onSendBack }: { bot: string; task: BoardTask; statuses: string[]; onDone: () => void; onSendBack: () => void }) {
  const finished = isDone(task.status, statuses)
  const item = 'min-h-11 px-3 text-base'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon-lg" className="ml-auto rounded-full text-xl leading-none text-foreground" aria-label="More actions">⋯</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {!finished && <DropdownMenuItem className={item} onSelect={onDone}><CheckIcon aria-hidden />Mark done</DropdownMenuItem>}
        {task.status === statuses[0] && !isCommitment(task) && <DropdownMenuItem className={item} data-testid="send-back" onSelect={onSendBack}>Send back to ideas</DropdownMenuItem>}
        <DropdownMenuItem className={item} asChild><Link className="" to={botTabHref(bot, 'board')}>Open {botLabel(bot)}'s board</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The title, large; a tap makes it a box; Enter or leaving it saves, Escape puts it back. */
function Title({ task, act, readOnly = false }: { task: BoardTask; act: (a: BoardAction) => Promise<boolean>; readOnly?: boolean }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(task.title)
  useEffect(() => { if (!editing) setText(task.title) }, [task.title, editing])
  const save = () => {
    setEditing(false)
    const t = text.trim()
    if (t && t !== task.title) void act({ action: 'edit', id: task.id, title: t })
    else setText(task.title)
  }
  const h1 = 'm-0 mt-0.5 text-2xl leading-tight font-[650] tracking-[-0.02em] desk:text-2xl'
  if (readOnly) return <h1 className={`${h1} [overflow-wrap:anywhere]`} data-testid="task-title">{task.title}</h1>
  if (!editing) {
    return (
      <h1 className={h1} data-testid="task-title">
        <Button variant="ghost" className="h-auto w-full cursor-text justify-start rounded-sm px-0 text-left text-[length:inherit] leading-[inherit] font-[inherit] tracking-[inherit] whitespace-normal text-foreground [overflow-wrap:anywhere] hover:bg-muted" onClick={() => setEditing(true)} aria-label={`${task.title}. Tap to rename`}>{task.title}</Button>
      </h1>
    )
  }
  return (
    <h1 className={h1} data-testid="task-title">
      <Textarea className="resize-y text-xl font-semibold md:text-xl" autoFocus rows={2} value={text} maxLength={200} aria-label="Title"
        onChange={e => setText(e.target.value)} onBlur={save}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur() }
          if (e.key === 'Escape') { setText(task.title); setEditing(false) }
        }} />
    </h1>
  )
}

/** A name and a button on one line, inside a property's choices. */
function InlineForm({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) {
  return <form className="flex gap-1.5 px-1 pt-1.5" onSubmit={e => { e.preventDefault(); onSubmit() }}>{children}</form>
}

function OtherBot({ onGive }: { onGive: (name: string) => void }) {
  const [name, setName] = useState('')
  return (
    <InlineForm onSubmit={() => { const n = name.trim().replace(/^@?/, '@'); if (n.length > 1) { onGive(n); setName('') } }}>
      <Input value={name} onChange={e => setName(e.target.value)} placeholder="Another agent" aria-label="Another agent" maxLength={40} />
      <Button variant="outline" type="submit" disabled={!name.trim()}>Give</Button>
    </InlineForm>
  )
}

function LabelsEditor({ task, onSave }: { task: BoardTask; onSave: (labels: string[]) => void }) {
  const [text, setText] = useState(labelsText(task))
  const changed = parseLabels(text).join('|') !== task.labels.join('|')
  return (
    <InlineForm onSubmit={() => { if (changed) onSave(parseLabels(text)) }}>
      <Input value={text} onChange={e => setText(e.target.value)} placeholder="comma, separated" aria-label="Labels (comma separated)" />
      <Button type="submit" disabled={!changed}>Save</Button>
    </InlineForm>
  )
}

/** Where the card stands in the queue and the ways to move it: for a screen you cannot drag on. */
function QueueRow({ task, queue, act, readOnly = false }: { task: BoardTask; queue: BoardTask[]; act: (a: BoardAction) => Promise<boolean>; readOnly?: boolean }) {
  const at = queue.findIndex(t => t.id === task.id)
  if (at < 0) return null
  const go = (step: QueueStep) => {
    const index = queueIndex(queue, task.id, step)
    if (index !== null) void act({ action: 'move', id: task.id, status: task.status, index })
  }
  if (readOnly) return <Property label="In the queue" name="queue" testid="queue-steps" value={<b>{at + 1} of {queue.length}</b>} />
  return (
    <Property label="In the queue" name="queue" testid="queue-steps" value={<b>{at + 1} of {queue.length}</b>}>
      <Button variant="outline" size="sm" disabled={queueIndex(queue, task.id, 'top') === null} onClick={() => go('top')}>To top</Button>
      <Button variant="outline" size="sm" disabled={queueIndex(queue, task.id, 'up') === null} onClick={() => go('up')} aria-label="Move up one place">↑ Up</Button>
      <Button variant="outline" size="sm" disabled={queueIndex(queue, task.id, 'down') === null} onClick={() => go('down')} aria-label="Move down one place">↓ Down</Button>
    </Property>
  )
}

/** The description, drawn; Edit swaps it for a box with Save and Cancel. */
function Description({ task, act, readOnly = false }: { task: BoardTask; act: (a: BoardAction) => Promise<boolean>; readOnly?: boolean }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(task.description)
  const start = () => { setText(task.description); setEditing(true) }
  return (
    <Section title="Description" testid="task-description"
      action={!editing && !readOnly && <Button variant="outline" size="sm" onClick={start}>{task.description ? 'Edit' : 'Add'}</Button>}>
      {editing ? (
        <>
          <Textarea className="resize-y" autoFocus rows={8} value={text} onChange={e => setText(e.target.value)} aria-label="Description" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={text.trim() === task.description} onClick={() => { setEditing(false); void act({ action: 'edit', id: task.id, description: text }) }}>Save</Button>
            <Button variant="outline" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </>
      ) : task.description ? <Markdown text={task.description} /> : <p className="m-0 text-xs text-muted-foreground">No description yet.</p>}
    </Section>
  )
}

/** Rows in a card, one under the other with a line between: the criteria, the links. */
function ListCard({ children }: { children: ReactNode }) {
  return (
    <Card className="gap-0 py-0">
      <ItemGroup className="gap-0 [&>*+*]:border-t [&>*+*]:border-t-line-soft">{children}</ItemGroup>
    </Card>
  )
}

/** The acceptance criteria as a checklist; a tick is saved at once. */
function Criteria({ task, act, readOnly = false }: { task: BoardTask; act: (a: BoardAction) => Promise<boolean>; readOnly?: boolean }) {
  return (
    <Section title="Acceptance criteria" note={criteriaProgress(task)} testid="task-criteria">
      <ListCard>
        {(task.acceptance ?? []).map(c => (
          <Item key={c.n} role="listitem" asChild className={`min-h-11 ${readOnly ? '' : 'cursor-pointer '}flex-nowrap items-start gap-3 rounded-none px-3.5 text-base leading-snug`}>
            <label>
              <input type="checkbox" className="mt-px size-5 flex-none accent-brand" checked={c.checked} disabled={readOnly} onChange={e => void act({ action: 'check', id: task.id, n: c.n, checked: e.target.checked })} />
              <span className={c.checked ? 'text-faint line-through' : undefined}>{c.text}</span>
            </label>
          </Item>
        ))}
      </ListCard>
    </Section>
  )
}

/** What can be said at the end of the feed: a message to the bot about this card (chat; the card is not written to), or a note (saved on the card). */
function ReachBox({ bot, task, act }: { bot: string; task: BoardTask; act: (a: BoardAction) => Promise<boolean> }) {
  // Once a message is sent here the chat thread is read, to show the answer under the box.
  const [sent, setSent] = useState(false)
  return (
    <Tabs defaultValue="message" data-testid="task-reach">
      <TabsList className="w-full">
        <TabsTrigger value="message" className="min-h-9">Message {botLabel(bot)}</TabsTrigger>
        <TabsTrigger value="note" className="min-h-9">Add a note</TabsTrigger>
      </TabsList>
      <TabsContent value="message" className="flex flex-col gap-2">
        <MessageBox bot={bot} task={task} sent={sent} onSent={() => setSent(true)} />
      </TabsContent>
      <TabsContent value="note" className="flex flex-col gap-2">
        <NoteBox bot={bot} task={task} act={act} />
      </TabsContent>
    </Tabs>
  )
}

/** Enter sends on a computer (Shift+Enter is a new line); a phone has the button. */
const sendsOnEnter = (e: KeyboardEvent<HTMLTextAreaElement>) =>
  e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches

/** A chat message to the bot that carries which card it is about. Nothing is written to the card. */
function MessageBox({ bot, task, sent, onSent }: { bot: string; task: BoardTask; sent: boolean; onSent: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    const body = text.trim()
    if (!body || busy) return
    const message = aboutMessage(task.id, task.title, body)
    if (message === null) return void setError(`${task.id} is not a card id this can name.`)
    setBusy(true); setError(null)
    try {
      await api.chatSend(bot, THREAD, message)
      setText(''); onSent()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }
  return (
    <>
      <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); void send() }}>
        <Textarea className="resize-y" rows={2} value={text} placeholder={`Message ${botLabel(bot)} about this…`} aria-label={`Message ${botLabel(bot)} about this`}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (sendsOnEnter(e)) { e.preventDefault(); void send() } }} />
        <p className="m-0 text-xs text-muted-foreground">Sent to {botLabel(bot)} in chat. Not saved on this task.</p>
        {error && <ErrorBox error={error} />}
        <Button className="self-end" size="sm" type="submit" disabled={!text.trim() || busy}>{busy ? 'Sending…' : 'Send message'}</Button>
      </form>
      {sent && <AboutConversation bot={bot} id={task.id} />}
    </>
  )
}

/** Every message about this card, with the bot's answers, from the chat thread; and the way to the whole chat. */
function AboutConversation({ bot, id }: { bot: string; id: string }) {
  const { lines } = useChatThread(bot, THREAD)
  const about = conversationAbout(lines, id)
  return (
    <Section title="Conversation about this task" testid="task-conversation" action={<Link className={buttonVariants({ variant: 'outline', size: 'sm' })} to={botTabHref(bot, 'chat')}>Open chat</Link>}>
      {about.length === 0
        ? <p className="m-0 text-sm text-muted-foreground">Sent. {botLabel(bot)}'s answer shows here when it comes.</p>
        : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {about.map(l => (
              <li key={l.id} className="flex flex-col gap-0.5 text-sm" data-direction={l.direction}>
                <span className="text-xs text-muted-foreground">{l.direction === 'in' ? 'You' : bot}</span>
                <span className="whitespace-pre-wrap break-words">{stripSuffix(parseAbout(l.text)?.rest ?? l.text)}</span>
              </li>
            ))}
          </ul>
        )}
    </Section>
  )
}

/** A note: what is typed becomes a comment on the card, and the bot is told. */
function NoteBox({ bot, task, act }: { bot: string; task: BoardTask; act: (a: BoardAction) => Promise<boolean> }) {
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
    <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); void send() }}>
      <Textarea className="resize-y" rows={2} value={text} placeholder="Add a note…" aria-label="Add a note" onChange={e => setText(e.target.value)} />
      <p className="m-0 text-xs text-muted-foreground">Saved on this task. {botLabel(bot)} is told.</p>
      <Button className="self-end" size="sm" type="submit" disabled={!text.trim() || busy}>Add note</Button>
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
function LinksBox({ task, act, where, readOnly = false }: { task: BoardTask; act: (a: BoardAction) => Promise<boolean>; where: 'main' | 'side'; readOnly?: boolean }) {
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
    <Section title="Links" testid={`task-links-${where}`} className={where === 'main' ? 'desk:hidden' : 'max-desk:hidden'}
      action={readOnly ? undefined : <Button variant="outline" size="sm" onClick={() => setEditing(!editing)}>{editing ? 'Done' : links.length ? 'Edit' : 'Add link'}</Button>}>
      {links.length === 0 && !editing && <p className="m-0 text-xs text-muted-foreground">No links yet</p>}
      {links.length > 0 && (
        <ListCard>
          {links.map(l => {
            const w = linkWords(l)
            return (
              <div key={l.url} role="listitem" className="flex items-stretch">
                <Item asChild size="sm" className="min-h-11 min-w-0 flex-1 flex-nowrap rounded-none px-3.5 py-2">
                  <a href={l.url} target="_blank" rel="noopener noreferrer" data-kind={w.kind} data-testid="task-link">
                    <ItemMedia variant="icon" className="text-muted-foreground">
                      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d={GLYPHS[w.kind]} fill="currentColor" /></svg>
                    </ItemMedia>
                    <ItemContent className="min-w-0 gap-0">
                      <ItemTitle className="w-auto text-base font-normal [overflow-wrap:anywhere]">{w.title}</ItemTitle>
                      <ItemDescription className="text-xs text-faint [overflow-wrap:anywhere]">{w.sub}</ItemDescription>
                    </ItemContent>
                  </a>
                </Item>
                {editing && <Button variant="ghost" size="icon-lg" className="h-auto rounded-none border-l border-line-soft" aria-label={`Remove link ${w.title}`} onClick={() => void act({ action: 'link', id: task.id, url: l.url, remove: true })}><XIcon aria-hidden /></Button>}
              </div>
            )
          })}
        </ListCard>
      )}
      {editing && (
        <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); void add() }}>
          <Input type="url" inputMode="url" value={url} maxLength={MAX_URL} placeholder="https://…" aria-label="Link address" onChange={e => setUrl(e.target.value)} />
          <Input value={label} maxLength={MAX_LABEL} placeholder="Name (optional)" aria-label="Link name" onChange={e => setLabel(e.target.value)} />
          <Button className="self-end" size="sm" type="submit" disabled={!valid || busy}>Add link</Button>
        </form>
      )}
    </Section>
  )
}
