// The helpers (sub-agents) of a bot's live session: tap "N helpers at work" and this opens, a list with
// what each one is doing, and a tap on a row shows its last steps. On a phone it rises from the bottom,
// beside the chat it is a pane from the right. Read only while open (lib/claude/helpers.ts).

import { useState, type ReactNode } from 'react'
import { ArrowLeftIcon, CheckIcon, LoaderCircleIcon } from 'lucide-react'
import { api, shortModel, type Helper } from '../api.ts'
import { botLabel } from '../bot-identity.ts'
import { shortAgo } from '../right-now.ts'
import { useSessionScope } from '../hooks.ts'
import { useNow } from '../canvas/useRefresh.ts'
import { useSharedPoll } from '../shared-poll.ts'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from './ui/item.tsx'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from './ui/sheet.tsx'

const POLL_MS = 10_000

/** "running 12 min" or "done 5 min ago". */
export function helperTime(h: Pick<Helper, 'running' | 'startedAt' | 'lastAt'>, now: number): string {
  if (h.running) return `running ${shortAgo(Date.parse(h.startedAt), now).replace(/ ago$/, '')}`
  const ago = shortAgo(Date.parse(h.lastAt), now)
  return ago === 'just now' ? 'done just now' : `done ${ago.replace(/ ago$/, '')} ago`
}

function Detail({ bot, h, now, onBack }: { bot: string; h: Helper; now: number; onBack: () => void }) {
  const steps = useSharedPoll(`helper-steps:${bot}:${h.id}`, () => api.helperSteps(bot, h.id), POLL_MS)
  const list = [...(steps.data?.steps ?? [])].reverse()
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4" data-testid="helper-detail">
      <Button type="button" variant="ghost" size="sm" className="self-start" onClick={onBack}><ArrowLeftIcon />All helpers</Button>
      <div className="flex flex-col gap-1">
        <span className="font-semibold leading-snug">{h.description ?? h.agentType ?? 'Helper'}</span>
        <span className="text-xs text-muted-foreground">{helperTime(h, now)}{h.model ? ` · ${shortModel(h.model)}` : ''}</span>
      </div>
      {list.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">{steps.data ? 'No steps yet.' : 'Loading…'}</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Recent steps">
          {list.map((s, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3 text-sm" data-testid="helper-step">
              <span className="min-w-0 break-words">{s.text}</span>
              {s.at && <span className="shrink-0 text-xs text-faint">{shortAgo(Date.parse(s.at), now)}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** The sheet's content, from known data (the pictures and tests draw it the same way). */
export function HelpersList({ bot, helpers, now, onPick }: { bot: string; helpers: Helper[] | null; now: number; onPick: (h: Helper) => void }) {
  if (helpers === null) return <p className="m-0 px-4 text-sm text-muted-foreground">Loading…</p>
  if (helpers.length === 0) {
    return <p className="m-0 px-4 pb-4 text-sm text-muted-foreground" data-testid="helpers-empty">No helpers right now. {botLabel(bot)} has not started one in the last 2 hours.</p>
  }
  return (
    <ItemGroup className="gap-0 overflow-y-auto px-2 pb-4" data-testid="helpers-list">
      {helpers.map(h => (
        <Item key={h.id} asChild size="sm">
          <button type="button" className="w-full text-left" data-testid="helper-row" onClick={() => onPick(h)}>
            <ItemMedia>
              {h.running
                ? <LoaderCircleIcon className="size-4 text-ok motion-safe:animate-spin" aria-label="running" />
                : <CheckIcon className="size-4 text-muted-foreground" aria-label="done" />}
            </ItemMedia>
            <ItemContent className="min-w-0 gap-0.5">
              <ItemTitle className="line-clamp-2 font-medium">{h.description ?? h.agentType ?? 'Helper'}</ItemTitle>
              <span className="text-xs text-muted-foreground">{helperTime(h, now)}</span>
              {h.step && <span className="truncate text-xs text-faint" data-testid="helper-step-line">{h.step}</span>}
            </ItemContent>
            {h.model && <Badge variant="outline" className="shrink-0 font-mono">{shortModel(h.model)}</Badge>}
          </button>
        </Item>
      ))}
    </ItemGroup>
  )
}

function Body({ bot }: { bot: string }) {
  const now = useNow()
  const [picked, setPicked] = useState<string | null>(null)
  const res = useSharedPoll(`helpers:${bot}`, () => api.helpers(bot), POLL_MS)
  const helpers = res.data?.helpers ?? null
  const h = picked ? helpers?.find(x => x.id === picked) : undefined
  if (h) return <Detail bot={bot} h={h} now={now} onBack={() => setPicked(null)} />
  return <HelpersList bot={bot} helpers={res.error && !helpers ? [] : helpers} now={now} onPick={x => setPicked(x.id)} />
}

/**
 * `children` is the thing that is tapped. `side`: 'bottom' on a phone, 'right' beside the chat.
 * A chat-only device may not read the list (it names tasks and files), so it gets `plain`: the count, not tappable.
 */
export function HelpersSheet({ bot, side, children, plain }: { bot: string; side: 'bottom' | 'right'; children: ReactNode; plain: ReactNode }) {
  const [open, setOpen] = useState(false)
  const scope = useSessionScope()
  if (scope === 'chat') return <>{plain}</>
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{children}</SheetTrigger>
      <SheetContent side={side} className={side === 'bottom' ? 'max-h-[80dvh]' : undefined} data-testid="helpers-sheet">
        <SheetHeader className="pr-12">
          <SheetTitle>Helpers</SheetTitle>
          <SheetDescription>Sub-agents in {botLabel(bot)}'s session. Tap one to see its last steps.</SheetDescription>
        </SheetHeader>
        {open && <Body bot={bot} />}
      </SheetContent>
    </Sheet>
  )
}
