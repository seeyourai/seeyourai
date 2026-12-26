// Every job on one page, the Jobs tab of Activity (and of one agent's Activity: `bot`): what needs an answer, what runs on which
// computer, what waits and why, and what finished lately. One read (GET /api/jobs/overview). A row opens the job's own page, where it
// is answered or cancelled; a waiting row also has the job menu (Run next). The rows and their words are the Runs lists'.

import { useState, type ReactNode } from 'react'
import { jobsFilterOf, jobsHref, type JobsFilter } from '../activity-view.ts'
import { jobHref } from '../job-detail.ts'
import { api } from '../api.ts'
import type { JobsOverview, OverviewJob } from '../../workers/view.ts'
import { computerHref } from '../computer-page.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { choicesOf, computerShort, countsOf, finishedMore, firstReasons, freeElsewhere, freeWords, fullWords, groupWords, jobTitle, menuJob, offerWords, queuedFacts, runningFacts, runningWords, startOfToday, waitingWords } from '../jobs-page.ts'
import { runLine, whenLine } from '../run-rows.ts'
import { useBotNames } from '../useBotLabel.ts'
import { Button } from '@/components/ui/button'
import { ItemDescription, ItemGroup } from '@/components/ui/item'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Empty, Panel } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { JobRowMenu } from './RowMenu.tsx'
import { AwayLine, ComputerLink, RunRow } from './RunsList.tsx'
import { Section, SectionStack } from './Section.tsx'

const ALL = '__all__'

function Filter({ label, all, value, names, nameOf, onChange }: { label: string; all: string; value?: string; names: readonly string[]; nameOf: (name: string) => string; onChange: (name?: string) => void }) {
  const choices = choicesOf(names, value)
  // The address may write a name in other capitals.
  const on = choices.find(n => n.toLowerCase() === value?.toLowerCase())
  return (
    <Select value={on ?? ALL} onValueChange={v => onChange(v === ALL ? undefined : v)}>
      <SelectTrigger aria-label={label} className="min-w-0 max-desk:flex-1 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11" data-testid={`jobs-filter-${label.toLowerCase()}`}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{all}</SelectItem>
        {choices.map(n => <SelectItem key={n} value={n}>{nameOf(n)}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

const Line = ({ children, className = '', testid }: { children: ReactNode; className?: string; testid?: string }) => (
  <ItemDescription className={`text-xs [overflow-wrap:anywhere] ${className}`} data-testid={testid}>{children}</ItemDescription>
)

/** Every computer jobs can run on, also the idle ones: what runs, how many more it would start now, and what waits there. */
function ComputersTable({ rows, everyAgent }: { rows: NonNullable<JobsOverview['table']>; everyAgent: boolean }) {
  const open = freeElsewhere(rows)
  return (
    <Section title="Computers" testid="jobs-computers">
      <table className="w-full border-collapse text-sm tabular-nums">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="pb-1 font-normal">Computer</th>
            <th scope="col" className="pb-1 pl-2 text-right font-normal">Running</th>
            <th scope="col" className="pb-1 pl-3 text-right font-normal">Free</th>
            <th scope="col" className="pb-1 pl-3 text-right font-normal">Waiting</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.name} className="border-t border-border" data-testid={`jobs-computer-${r.name}`}>
              <th scope="row" className="py-1 text-left font-normal [overflow-wrap:anywhere]">
                <Link to={computerHref(r.name)} className="linkish inline-flex min-h-7 items-center">{computerShort(r.name)}</Link>
              </th>
              <td className="py-1 pl-2 text-right whitespace-nowrap">{runningWords(r)}</td>
              <td className={`py-1 pl-3 text-right whitespace-nowrap ${open.has(r.name) ? 'font-semibold text-ok' : r.free > 0 ? '' : 'text-muted-foreground'}`} data-testid="computer-free">{freeWords(r)}</td>
              <td className={`py-1 pl-3 text-right ${r.waiting ? 'font-semibold' : 'text-muted-foreground'}`}>{r.waiting}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {everyAgent && <p className="m-0 text-xs text-muted-foreground">Counts every agent's jobs.</p>}
    </Section>
  )
}

/** A waiting row's right-click or long press: the side menu's job menu, with Run next. Cancel stays on the job's page. */
const QueuedMenu = ({ j, children }: { j: OverviewJob; children: ReactNode }) => (
  <JobRowMenu j={menuJob(j)} agent={j.card?.bot ?? j.agent ?? ''} isOwner={false} open={() => navigate(jobHref(j.id))} onPick={() => {}}>{children}</JobRowMenu>
)

/** The waiting jobs, grouped by what they wait for. */
function Queue({ groups, waiting, now, agent }: { groups: NonNullable<JobsOverview['queue']>; waiting: readonly OverviewJob[]; now: number; agent: (j: OverviewJob) => string[] }) {
  const byId = new Map(waiting.map(j => [j.id, j]))
  return groups.map(g => {
    const head = groupWords(g)
    return (
      <div key={`${g.for} ${g.computer}`} role="group" aria-label={head.what} className="flex min-w-0 flex-col gap-1.5" data-testid="jobs-queue-group">
        <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]"><b className="text-sm font-medium text-fg">{head.what}</b>{head.why && `: ${head.why}`}</p>
        <ItemGroup className="gap-1.5">
          {g.jobs.map(q => {
            const j = byId.get(q.id)
            const offer = offerWords(q)
            return j && (
              <QueuedMenu key={j.id} j={j}>
                <RunRow j={j} title={jobTitle(j)} under="Queued">
                  <Line testid="job-waits">{[...agent(j), ...queuedFacts(j, q, now)].join(' · ')}{offer && <> · <span className="text-ok">{offer}</span></>}</Line>
                  {j.interrupted && <AwayLine j={j} />}
                </RunRow>
              </QueuedMenu>
            )
          })}
        </ItemGroup>
      </div>
    )
  })
}

/** The lists of an answer already read. `bot`: on that agent's own page, where its name says nothing new. */
export function JobsLists({ data, now, bot, filtered = false, everyAgent = false, onMore }: { data: JobsOverview; now: number; bot?: string; filtered?: boolean; /** An agent is picked, which the table does not follow. */ everyAgent?: boolean; onMore: (count: number) => void }) {
  const nameOf = useBotNames()
  const { asking, running, waiting, finished, counts, queue } = data
  // An agent's own page is about its jobs, not about the computers; an older computer sends no table.
  const table = !bot && data.table?.length ? <ComputersTable rows={data.table} everyAgent={everyAgent} /> : null
  const agent = (j: OverviewJob): string[] => (bot || !j.agent ? [] : [nameOf(j.agent)])
  const more = finishedMore(finished)
  const reasons = firstReasons(waiting, now)
  const runs = running.reduce((n, g) => n + g.jobs.length, 0)
  const hidden = (shown: number, all: number) => all > shown && <p className="m-0 text-xs text-muted-foreground">{all - shown} more are not shown. Pick an agent or a computer to see fewer.</p>
  const askingLive = asking.filter(j => !j.outcome)
  if (!asking.length && !running.length && !waiting.length && finished.total === 0) {
    return <>{table}<Empty><span data-testid="jobs-empty">{filtered ? 'No jobs match. Pick another agent or computer.' : 'No jobs yet. A job is work an agent hands to one of your computers; it shows here from the moment it is asked for.'}</span></Empty></>
  }
  return (
    <>
      {table}
      {asking.length > 0 && (
        <Section title="Needs an answer" note={`${asking.length}`} testid="jobs-asking">
          <ItemGroup className="gap-1.5">
            {asking.map(j => (
              <RunRow key={j.id} j={j} title={jobTitle(j)} className="border-warn/50">
                {j.asks && <Line className="line-clamp-3 text-sm text-fg" testid="job-asks">{j.asks}</Line>}
                <Line>{[...agent(j), ...(j.outcome ? [] : runningFacts(j, now))].map(w => `${w} · `)}<ComputerLink name={j.worker} label={computerShort(j.worker)} />{j.outcome ? ` · ${whenLine(j, now)}` : ''}</Line>
              </RunRow>
            ))}
          </ItemGroup>
        </Section>
      )}
      <Section title="Running now" className="gap-3" testid="jobs-running">
        {running.length === 0 && <div className="text-sm text-muted-foreground">{askingLive.length ? 'Nothing else is running.' : 'Nothing is running.'}</div>}
        {running.map(({ computer, jobs }) => (
          <div key={computer.name} role="group" aria-label={computerShort(computer.name)} className="flex min-w-0 flex-col gap-1.5" data-testid={`jobs-on-${computer.name}`}>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <Link to={computerHref(computer.name)} className="linkish inline-flex min-h-6 items-center text-sm font-medium [overflow-wrap:anywhere]">{computerShort(computer.name)}</Link>
              {/* The table above already says how many of how many run there. */}
              <span data-testid="computer-full">{table && data.table!.some(r => r.name === computer.name) ? computer.usage : fullWords(computer)}</span>
            </div>
            <ItemGroup className="gap-1.5">
              {jobs.map(j => (
                <RunRow key={j.id} j={j} title={jobTitle(j)} under="Running">
                  <Line>{[...agent(j), ...runningFacts(j, now)].join(' · ')}</Line>
                  {j.step && <Line className="line-clamp-1 text-faint" testid="job-step">{j.step}</Line>}
                  <AwayLine j={j} />
                </RunRow>
              ))}
            </ItemGroup>
          </div>
        ))}
        {hidden(runs + askingLive.length, counts.running)}
      </Section>
      {queue && queue.length > 0 ? (
        <Section title="Waiting" note={`${counts.waiting}, by what they wait for`} className="gap-3" testid="jobs-waiting">
          <Queue groups={queue} waiting={waiting} now={now} agent={agent} />
          {hidden(waiting.length, counts.waiting)}
        </Section>
      ) : waiting.length > 0 && (
        <Section title="Waiting" note={`${counts.waiting}, in the order they start`} testid="jobs-waiting">
          <ItemGroup className="gap-1.5">
            {waiting.map(j => (
              <QueuedMenu key={j.id} j={j}>
                <RunRow j={j} title={jobTitle(j)} under="Queued">
                  <Line testid="job-waits">{[...agent(j), waitingWords(j)].join(' · ')}</Line>
                  {reasons.has(j.id) && <AwayLine j={j} />}
                </RunRow>
              </QueuedMenu>
            ))}
          </ItemGroup>
          {hidden(waiting.length, counts.waiting)}
        </Section>
      )}
      <Section title="Finished lately" testid="jobs-finished">
        {finished.jobs.length === 0 && <div className="text-sm text-muted-foreground">{asking.length > askingLive.length ? 'Nothing else finished today.' : 'Nothing finished today.'}</div>}
        <ItemGroup className="gap-1.5">
          {finished.jobs.map(j => (
            <RunRow key={j.id} j={j} title={jobTitle(j)} className={j.outcome === 'failed' ? 'border-err/50' : ''}>
              <Line className={j.outcome === 'failed' ? 'text-err' : ''} testid="job-ended">{whenLine(j, now)}</Line>
              <Line>{[...agent(j), runLine(j, now)].map(w => `${w} · `)}<ComputerLink name={j.worker} label={computerShort(j.worker)} /></Line>
            </RunRow>
          ))}
        </ItemGroup>
        {more.next !== null && <Button type="button" variant="outline" className="w-full border-dashed bg-transparent max-desk:h-11" onClick={() => onMore(more.next!)} data-testid="jobs-more">Show more</Button>}
        {more.line && <p className="m-0 text-xs text-muted-foreground">{more.line}</p>}
      </Section>
    </>
  )
}

export function JobsList({ bot }: { bot?: string }) {
  const filter = jobsFilterOf(usePathname())
  const agent = bot ?? filter.agent
  const { computer } = filter
  const nameOf = useBotNames()
  // How many finished ones were asked for, and for which filters: other filters start at today's again.
  const key = `${agent ?? ''}/${computer ?? ''}`
  const [asked, setAsked] = useState<{ key: string; finished: number } | null>(null)
  const finished = asked?.key === key ? asked.finished : undefined
  const poll = usePoll(() => api.jobsOverview({ since: startOfToday(Date.now()), ...(agent ? { agent } : {}), ...(computer ? { computer } : {}), ...(finished ? { finished } : {}) }), 10_000, [key, finished])
  const pick = (f: JobsFilter) => navigate(jobsHref(f, bot))
  return (
    <Panel state={poll} what="Reading the jobs">
      {data => (
        <SectionStack data-testid="jobs-page">
          <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-sm text-muted-foreground" data-testid="jobs-counts">
            {countsOf(data.counts).map(c => <li key={c.word} className={c.bad ? 'text-err' : ''}><b className={`text-lg font-semibold tabular-nums ${c.bad ? '' : 'text-fg'}`}>{c.n}</b> {c.word}</li>)}
          </ul>
          {(data.agents.length > 1 || data.computers.length > 1 || !!filter.agent || !!computer) && (
            <div className="flex min-w-0 gap-2">
              {!bot && <Filter label="Agent" all="All agents" value={agent} names={data.agents} nameOf={n => nameOf(n)} onChange={a => pick({ ...filter, agent: a })} />}
              <Filter label="Computer" all="All computers" value={computer} names={data.computers} nameOf={computerShort} onChange={c => pick({ ...filter, computer: c })} />
            </div>
          )}
          <JobsLists data={data} now={Date.now()} bot={bot} filtered={!!agent || !!computer} everyAgent={!!filter.agent} onMore={n => setAsked({ key, finished: n })} />
          {bot && <Link to={jobsHref()} className="linkish inline-flex min-h-11 items-center self-start text-sm" data-testid="jobs-all">Jobs of every agent</Link>}
        </SectionStack>
      )}
    </Panel>
  )
}
