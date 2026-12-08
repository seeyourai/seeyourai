// A card read in the side pane (wide screen): the key and title, status, who it is with, priority, labels,
// the description, the latest notes, its links and when it changed. Read only; "Open full" goes to the card's
// page (TaskPage), where it is edited, and Back (or Esc) returns to the list. Drawn from the bot's board that
// the dashboard already holds, so it asks the daemon for nothing, and a card of a bot on another computer
// reads the same way.

import { useEffect } from 'react'
import { ArrowLeftIcon, ExternalLinkIcon } from 'lucide-react'
import { botLabel } from '../bot-identity.ts'
import { assigneeKind, findCard, isWaitingOnYou, laneName, type Board, type BoardTask } from '../../lib/bot/board-model.ts'
import { linkWords } from '../../lib/bot/board-links.ts'
import { taskHref } from '../bot-tabs.ts'
import { fullDate, parseTaskDate, shortDate } from '../board-sort.ts'
import { shortAgo } from '../right-now.ts'
import { assigneeWords, statusTone } from '../task-page.ts'
import { closePreview } from '../card-preview.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import { Link } from './bot-parts.tsx'
import { Markdown } from './Markdown.tsx'
import { RichText } from './RichText.tsx'
import { NeedsYouChip, PriorityChip, WHO_BADGE } from './board-chips.tsx'
import { STATUS_BADGE } from './TaskPage.tsx'

/** How many of the newest notes the preview shows. */
export const NOTES_SHOWN = 3

/** A note's time as the pane says it: "12 min ago" for the last day, else the date. */
export function noteWhen(created: string, now: number): string {
  const ms = parseTaskDate(created)
  if (ms === null) return created
  return now - ms < 24 * 3_600_000 && now >= ms ? (shortAgo(ms, now) === 'just now' ? 'just now' : `${shortAgo(ms, now)} ago`) : shortDate(ms, now)
}

function Heading({ children }: { children: string }) {
  return <h3 className="m-0 px-1 text-[11.5px] font-semibold uppercase tracking-[.08em] text-faint">{children}</h3>
}

/** The preview, from known data (tests and pictures draw it the same way). `task` null: the card is not on this board. */
export function CardPreview({ bot, id, board, now, onClose }: { bot: string; id: string; board: Pick<Board, 'statuses' | 'tasks' | 'prefix' | 'prefixAliases'> | null; now: number; onClose: () => void }) {
  const task: BoardTask | null = board ? findCard(board.tasks, id, board.prefix, board.prefixAliases) ?? null : null
  const page = taskHref(bot, task?.id ?? id)
  const notes = task ? task.comments.slice(-NOTES_SHOWN).reverse() : []
  const links = task?.links ?? []
  const updated = task ? (task.updated || task.created) : ''
  return (
    <div className="flex flex-col gap-4" data-testid="card-preview" data-card={task?.id ?? id}>
      <div className="flex items-center justify-between gap-1">
        <Button type="button" variant="ghost" size="sm" onClick={onClose} data-testid="card-preview-back" title="Back to the list (Esc)">
          <ArrowLeftIcon /> Back
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link to={page} data-testid="card-preview-open"><ExternalLinkIcon /> Open full</Link>
        </Button>
      </div>
      {!task ? (
        <p className="m-0 px-1 text-sm text-muted-foreground" data-testid="card-preview-missing">{id} is not on {botLabel(bot)}'s board any more.</p>
      ) : (
        <>
          <header className="flex flex-col gap-2 px-1">
            <Link to={page} className="mono-sm w-fit font-semibold text-[var(--info)] no-underline hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring rounded-sm cursor-pointer" data-testid="card-preview-key" title={`Open ${task.id.toUpperCase()}`}>{task.id.toUpperCase()}</Link>
            <h2 className="m-0 text-xl leading-tight font-bold tracking-[-0.01em] [overflow-wrap:anywhere]" data-testid="card-preview-title">{task.title}</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={STATUS_BADGE[statusTone(task.status, board!.statuses)]} data-testid="card-preview-status">{laneName(task.status, board!.statuses)}</Badge>
              <PriorityChip priority={task.priority} />
              {isWaitingOnYou(task) && <NeedsYouChip />}
              <Badge variant={WHO_BADGE[task.assignee.length ? assigneeKind(task.assignee[0]!, bot) : 'other']} data-testid="card-preview-assignee">{assigneeWords(task, bot)}</Badge>
              {task.labels.map(l => <Badge key={l} variant="dashed">{l}</Badge>)}
            </div>
          </header>
          <Separator />
          {task.description.trim() && (
            <section className="flex flex-col gap-1.5" aria-label="Description" data-testid="card-preview-description">
              <Heading>Description</Heading>
              <div className="px-1 text-sm"><Markdown text={task.description} /></div>
            </section>
          )}
          {notes.length > 0 && (
            <section className="flex flex-col gap-1.5" aria-label="Latest notes" data-testid="card-preview-notes">
              <Heading>Latest notes</Heading>
              <ItemGroup className="gap-1.5">
                {notes.map((c, i) => (
                  <Item key={i} role="listitem" variant="muted" size="sm">
                    <ItemContent>
                      <ItemDescription className="text-xs text-faint">{c.author ? (assigneeKind(c.author, bot) === 'human' ? 'you' : c.author.replace(/^@/, '')) : 'someone'}{c.created ? ` · ${noteWhen(c.created, now)}` : ''}</ItemDescription>
                      <div className="min-w-0 text-sm [overflow-wrap:anywhere]"><RichText text={c.body} /></div>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            </section>
          )}
          {links.length > 0 && (
            <section className="flex flex-col gap-1.5" aria-label="Links" data-testid="card-preview-links">
              <Heading>Links</Heading>
              <ItemGroup className="gap-0">
                {links.map(l => {
                  const w = linkWords(l)
                  return (
                    <Item key={l.url} asChild size="xs" role="listitem" className="cursor-pointer hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                      <a href={l.url} target="_blank" rel="noopener noreferrer" data-kind={w.kind} data-testid="card-preview-link">
                        <ItemContent className="min-w-0 gap-0">
                          <ItemTitle className="w-auto font-normal text-[var(--info)] [overflow-wrap:anywhere] group-hover/item:underline">{w.title}<ExternalLinkIcon className="size-3 shrink-0" aria-hidden="true" data-testid="card-preview-link-icon" /></ItemTitle>
                          <ItemDescription className="text-xs text-faint [overflow-wrap:anywhere]">{w.sub}</ItemDescription>
                        </ItemContent>
                      </a>
                    </Item>
                  )
                })}
              </ItemGroup>
            </section>
          )}
          {updated && <p className="m-0 px-1 text-xs text-muted-foreground" data-testid="card-preview-updated">{task.updated ? 'Updated' : 'Created'} {fullDate(updated)}</p>}
        </>
      )}
    </div>
  )
}

/** The preview in the pane's place: closes on Esc (not while typing in a field). */
export function CardPreviewPane({ bot, id, board, now }: { bot: string; id: string; board: Board | null; now: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      closePreview()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <aside className="absolute inset-0 flex flex-col overflow-y-auto overscroll-contain pb-3" aria-label="Card preview" data-testid="right-now" data-collapsed="false" data-preview="true">
      <CardPreview bot={bot} id={id} board={board} now={now} onClose={closePreview} />
    </aside>
  )
}
