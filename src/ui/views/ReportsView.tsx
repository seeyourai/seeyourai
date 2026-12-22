// Reports: the write-ups agents keep (reports/index.ts). The list for all agents or one, a box that searches titles and
// text, and one report at its own address. Both are this one view, so the list is as it was on the way back.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftIcon } from 'lucide-react'
import { reportHref, reportsHref, type ReportSummary } from '../../reports/view.ts'
import { api } from '../api.ts'
import { debounce, SEARCH_DELAY_MS } from '../chat-search.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { useBots, usePeers } from '../useBotList.ts'
import { Loading } from '../components/basics.tsx'
import { BotPicture } from '../components/BotPicture.tsx'
import { Link } from '../components/bot-parts.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const ALL = '*'
const COLUMN = 'mx-auto w-full min-w-0 max-w-[680px]'

/** `2026-12-20` as this device writes a date; the day is the name's own, whatever the time zone. */
export const reportDate = (date: string): string =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })

/** `agent` and `name` are given on one report's page. */
export function ReportsView({ agent, name }: { agent?: string; name?: string }) {
  const path = usePathname()
  // The list's own query and place, kept while a report is shown over it.
  const query = useRef('')
  const scroll = useRef(0)
  const open = !!agent && !!name
  if (!open) query.current = path.split('?')[1] ?? ''
  useLayoutEffect(() => { window.scrollTo(0, open ? 0 : scroll.current) }, [open, agent, name])
  return (
    <>
      <div hidden={open}><ReportList query={query.current} onOpen={() => { scroll.current = window.scrollY }} /></div>
      {open && <OneReport key={`${agent}/${name}`} agent={agent} name={name} onElsewhere={() => { scroll.current = 0 }} />}
    </>
  )
}

function ReportList({ query, onOpen }: { query: string; onOpen: () => void }) {
  const params = new URLSearchParams(query)
  const only = params.get('agent') ?? ''
  const q = params.get('q') ?? ''
  const list = usePoll(() => api.reports({ agent: only, q }), 60_000, [only, q])
  const peers = usePeers()
  const elsewhere = !!peers.data?.peers.some(p => !p.self && p.bots.length > 0)
  const change = (next: { agent: string; q: string }) => {
    const s = new URLSearchParams(Object.entries(next).filter(([, v]) => v)).toString()
    navigate(s ? `/reports?${s}` : '/reports', { replace: true })
  }
  // What is typed shows at once; the search waits for a pause.
  const [typed, setTyped] = useState(q)
  const latest = useRef(change)
  latest.current = change
  const agentNow = useRef(only)
  agentNow.current = only
  const search = useMemo(() => debounce((words: string) => latest.current({ agent: agentNow.current, q: words }), SEARCH_DELAY_MS), [])
  useEffect(() => () => search.cancel(), [search])
  const agents = list.data?.agents ?? []
  return (
    <div className={COLUMN} data-testid="reports">
      <div className="ph mb-3"><h1>Reports</h1></div>
      <div className="mb-3 flex flex-col gap-2 desk:flex-row">
        <Input type="search" className="h-11" aria-label="Search reports" placeholder="Search titles and text" value={typed} onChange={e => { setTyped(e.target.value); search.call(e.target.value) }} />
        <Select value={only || ALL} onValueChange={v => change({ agent: v === ALL ? '' : v, q })}>
          <SelectTrigger aria-label="Agent" className="w-full data-[size=default]:h-11 desk:w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL} className="min-h-11">All agents</SelectItem>
            {[...new Set([...agents, ...(only ? [only] : [])])].map(a => <SelectItem key={a} value={a} className="min-h-11"><AgentName agent={a} /></SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {list.error && <div className="mb-2 text-sm text-warn" role="alert">{list.error}</div>}
      {!list.data ? !list.error && <Loading />
        : list.data.reports.length === 0
          ? <div className="empty" data-testid="reports-empty">{q ? 'No report matches that.' : 'No reports yet: an agent saves one when it has researched something worth keeping.'}</div>
          : <ReportRows reports={list.data.reports} onOpen={onOpen} />}
      {elsewhere && <p className="mt-3 text-xs text-faint" data-testid="reports-elsewhere">Reports of agents on other computers are on their own dashboards.</p>}
    </div>
  )
}

function AgentName({ agent }: { agent: string }) {
  return <>{useBotLabel(agent, agent)}</>
}

export function ReportRows({ reports, onOpen }: { reports: ReportSummary[]; onOpen?: () => void }) {
  return (
    <ul className="botlist m-0 list-none p-0" aria-label="Reports">
      {reports.map(r => (
        <li key={`${r.agent}/${r.name}`} className="border-t border-line-soft first:border-t-0" data-testid="report-row">
          <Link className="flex min-h-14 items-start gap-3 px-3.5 py-3 text-inherit" to={reportHref(r.agent, r.name)} onClick={e => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
            e.preventDefault()
            onOpen?.()
            // `state`: the report's Back returns through this window's own history, to the same place in the list.
            navigate(reportHref(r.agent, r.name), { state: { fromReports: true } })
          }}>
            <ReportBy report={r}>
              <span className="mt-0.5 block text-base font-semibold text-fg [overflow-wrap:anywhere]">{r.title}</span>
              {r.summary && <span className="mt-0.5 line-clamp-2 text-base leading-[1.35] text-dim [overflow-wrap:anywhere]">{r.summary}</span>}
            </ReportBy>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** The agent's picture, then its name and the date over whatever is said about the report. */
function ReportBy({ report, children }: { report: ReportSummary; children: React.ReactNode }) {
  const mine = useBots().data?.bots.find(b => b.bot === report.agent)
  return (
    <>
      <BotPicture bot={report.agent} picture={mine?.picture ?? ''} emoji={mine?.emoji ?? ''} size="md" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2 text-sm text-faint">
          <span className="min-w-0 flex-1 truncate"><AgentName agent={report.agent} /></span>
          <span className="flex-none">{reportDate(report.date)}</span>
        </span>
        {children}
      </span>
    </>
  )
}

function OneReport({ agent, name, onElsewhere }: { agent: string; name: string; onElsewhere: () => void }) {
  const report = usePoll(() => api.report(agent, name), 0, [agent, name])
  const [copied, setCopied] = useState(false)
  const back = () => {
    if ((history.state as { fromReports?: boolean } | null)?.fromReports) history.back()
    else navigate(reportsHref())
  }
  const copy = () => {
    navigator.clipboard?.writeText(location.origin + reportHref(agent, name)).then(() => setCopied(true), () => {})
  }
  return (
    <div className={COLUMN} data-testid="report">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Button type="button" variant="outline" className="h-11" onClick={back}><ArrowLeftIcon aria-hidden /> Reports</Button>
        <Button type="button" variant="ghost" className="h-11" onClick={copy}>{copied ? 'Link copied' : 'Copy link'}</Button>
      </div>
      {report.error && <div className="text-sm text-warn" role="alert">{report.error}</div>}
      {!report.data ? !report.error && <Loading /> : (
        <Card className="min-w-0 gap-3 p-4">
          <div className="flex items-center gap-3">
            <ReportBy report={report.data}><Link className="inline-flex min-h-11 items-center text-sm text-dim" to={reportsHref(agent)} onClick={onElsewhere}>All reports by this agent</Link></ReportBy>
          </div>
          <h1 className="m-0 text-2xl leading-tight font-semibold [overflow-wrap:anywhere]">{report.data.title}</h1>
          {/* Another site's picture waits for a tap: opening a report tells nobody. */}
          <Markdown text={report.data.text} bot={agent} remoteImages="tap" className="text-base leading-relaxed" />
        </Card>
      )}
    </div>
  )
}
