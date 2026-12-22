// Runs: what ran, where and what it cost, one row per job record (workers/job-store.ts), for an
// agent, a card or a computer. Shows only what the record has: an unknown cost says so. The list
// is the same everywhere; `hide` leaves out the one fact the page already names.

import { api, relative } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { awayLine, packageLine, runLine, runsOf, runState, runWhatParts, type RunHide } from '../run-rows.ts'
import { Badge } from '@/components/ui/badge'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import { Section } from './Section.tsx'
import { JobDetail } from './JobDetail.tsx'
import { useState } from 'react'
import { Link } from './bot-parts.tsx'
import { computerHref } from '../computer-page.ts'
import { placedWords } from '../../workers/view.ts'

const SHOWN = 20
export type RunsFilter = { agent: string; card?: string } | { worker: string }

export function RunsList({ filter, hide, title = 'Runs', testid = 'runs' }: { filter: RunsFilter; hide: RunHide; title?: string; testid?: string }) {
  const [open, setOpen] = useState<string | null>(null)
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
            const st = runState(j)
            const what = runWhatParts(j, hide)
            return (
              <Item key={j.id} id={`run-${j.id}`} role="listitem" variant="muted" size="sm" data-testid={`run-${j.id}`} className="cursor-pointer hover:bg-muted/70" onClick={() => setOpen(j.id)}
                tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(j.id) } }}>
                <ItemContent>
                  <ItemTitle className="flex-wrap">
                    <Badge variant={st.tone}>{st.text}</Badge>
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {what.text.join(' · ')}
                      {what.computer && <>{what.text.length > 0 && ' · '}<Link to={computerHref(what.computer.name)} className="linkish inline-flex min-h-6 items-center" data-testid="run-computer" onClick={e => e.stopPropagation()}>on {what.computer.label}</Link></>}
                    </span>
                  </ItemTitle>
                  <ItemDescription className="text-xs" data-testid="run-line">{runLine(j)}</ItemDescription>
                  {awayLine(j) && <ItemDescription className="text-xs text-warn" data-testid="run-away">{awayLine(j)}</ItemDescription>}
                  {j.placed && <ItemDescription className="text-xs" data-testid="run-placed">{placedWords(j.placed)}</ItemDescription>}
                  {packageLine(j) && <ItemDescription className="text-xs" data-testid="run-package">{packageLine(j)}</ItemDescription>}
                  <ItemDescription className="text-xs text-faint">
                    {relative(new Date(j.endedAt ?? j.startedAt ?? j.createdAt).toISOString())}{j.reason && j.outcome !== 'done' ? ` · ${j.reason}` : ''}
                  </ItemDescription>
                </ItemContent>
              </Item>
            )
          })}
        </ItemGroup>
      )}
      <JobDetail id={open} onClose={() => setOpen(null)} />
    </Section>
  )
}
