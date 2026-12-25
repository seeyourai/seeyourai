// Runs: what ran, where and what it cost, one row per job record (workers/job-store.ts), for an
// agent, a card or a computer. Shows only what the record has: an unknown cost says so. The list
// is the same everywhere; `hide` leaves out the one fact the page already names.

import type { ComponentProps, ReactNode } from 'react'
import { api } from '../api.ts'
import { navigate, usePoll } from '../hooks.ts'
import { jobHref } from '../job-detail.ts'
import { awayLine, packageLine, runLine, runsOf, runState, runWhatParts, whenLine, type RunHide } from '../run-rows.ts'
import { Badge } from '@/components/ui/badge'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import { Section } from './Section.tsx'
import { Link } from './bot-parts.tsx'
import { computerHref } from '../computer-page.ts'
import { placedWords, type RunRecordJob } from '../../workers/view.ts'
import { computerLabel } from '../../lib/core/local-worker.ts'

const SHOWN = 20
export type RunsFilter = { agent: string; card?: string } | { worker: string }

/** One job as a row that opens its page: its state, what it is, and the lines under it. The Runs lists and the Jobs page draw the same one. */
export function RunRow({ j, title, under, className = '', children, ...rest }: { j: RunRecordJob; title: ReactNode; /** The state the heading over the rows says already: a row has a badge only when it is another. */ under?: string; className?: string; children: ReactNode } & Omit<ComponentProps<typeof Item>, 'title'>) {
  const st = runState(j)
  const open = () => navigate(jobHref(j.id))
  return (
    <Item {...rest} id={`run-${j.id}`} role="listitem" variant="muted" size="sm" data-testid={`run-${j.id}`} className={`cursor-pointer hover:bg-muted/70 ${className}`} onClick={open}
      tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() } }}>
      <ItemContent className="min-w-0">
        <ItemTitle className="flex-wrap">
          {st.text !== under && <Badge variant={st.tone}>{st.text}</Badge>}
          <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
        </ItemTitle>
        {children}
      </ItemContent>
    </Item>
  )
}

/** "on demo-linux", to that computer's page (a tap on it does not open the row). */
export const ComputerLink = ({ name, label = computerLabel(name) }: { name: string; label?: string }) => (
  <Link to={computerHref(name)} className="linkish inline-flex min-h-6 items-center" data-testid="run-computer" onClick={e => e.stopPropagation()}>on {label}</Link>
)

/** Why it does not go on by itself now (run-rows.ts awayLine); nothing when there is no such reason. */
export function AwayLine({ j }: { j: RunRecordJob }) {
  const line = awayLine(j)
  return line && <ItemDescription className="line-clamp-none text-xs text-warn" data-testid="run-away">{line}</ItemDescription>
}

export function RunsList({ filter, hide, title = 'Runs', testid = 'runs' }: { filter: RunsFilter; hide: RunHide; title?: string; testid?: string }) {
  const poll = usePoll(() => api.jobs({ ...filter, limit: `${SHOWN}` }), 15_000, [JSON.stringify(filter)])
  // Not allowed (a limited device) or not answered: no list, and no error shouted at the page.
  if (!poll.data) return null
  // The server filters; this keeps a list to what the page asked for even if an older computer ignores a filter.
  const same = (a?: string, b?: string) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase()
  const runs = runsOf(poll.data.jobs).filter(j =>
    ('worker' in filter ? j.worker === filter.worker : same(j.agent, filter.agent) && (!filter.card || same(j.card?.id, filter.card))))
  const total = poll.data.total ?? runs.length // an older computer sends every run and no total
  return (
    <Section title={title} note={runs.length ? (total > SHOWN ? `${SHOWN} of ${total}` : `${total}`) : undefined} testid={testid}>
      {runs.length === 0 ? (
        <div className="text-sm text-muted-foreground" data-testid="runs-empty">Nothing has run yet.</div>
      ) : (
        <ItemGroup className="gap-1.5">
          {runs.slice(0, SHOWN).map(j => {
            const what = runWhatParts(j, hide)
            return (
              <RunRow key={j.id} j={j} title={<>
                {what.text.join(' · ')}
                {what.computer && <>{what.text.length > 0 && ' · '}<ComputerLink name={what.computer.name} /></>}
              </>}>
                <ItemDescription className="text-xs" data-testid="run-line">{runLine(j)}</ItemDescription>
                <AwayLine j={j} />
                {j.placed && <ItemDescription className="text-xs" data-testid="run-placed">{placedWords(j.placed)}</ItemDescription>}
                {packageLine(j) && <ItemDescription className="text-xs" data-testid="run-package">{packageLine(j)}</ItemDescription>}
                <ItemDescription className="text-xs text-faint">{whenLine(j)}</ItemDescription>
              </RunRow>
            )
          })}
        </ItemGroup>
      )}
    </Section>
  )
}
