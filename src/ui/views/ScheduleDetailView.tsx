// One schedule's page (/schedules/<bot>/<name>): what it is, when it runs, its prompt, and how its
// recent runs went (GET /api/schedules/detail). Under the title are its actions (components/ScheduleActions:
// edit, run now, pause, delete); `Detail` draws them only when it is given them, so the facts read the same without.

import { useState } from 'react'
import { api, type ScheduleDetail } from '../api.ts'
import { botTabHref } from '../bot-tabs.ts'
import { copyText } from '../copy-text.ts'
import { DELIVERY_WORDS, describeRunView, lastDayLine, relative, runWhen } from '../format.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { BotPicture } from '../components/BotPicture.tsx'
import { Link } from '../components/bot-parts.tsx'
import { Badge } from '@/components/ui/badge'
import { ScheduleActions } from '../components/ScheduleActions.tsx'

const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function Facts({ rows }: { rows: [label: string, value: React.ReactNode][] }) {
  return (
    <dl className="sd-facts">
      {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  )
}

function Prompt({ d }: { d: ScheduleDetail }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  const onCopy = () => copyText(d.prompt).then(() => setCopy('copied'), () => setCopy('failed'))
  return (
    <>
      <div className="row between">
        <div className="h2">Prompt</div>
        {d.prompt && <button type="button" className="btn ghost slim" onClick={onCopy}>{copy === 'copied' ? 'Copied' : copy === 'failed' ? 'Could not copy' : 'Copy'}</button>}
      </div>
      <div className="card">
        {d.prompt
          ? <pre className="m-0 text-[12.5px] leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] text-(--code-text)" data-testid="prompt">{d.prompt}</pre>
          : <div className="faint small">This file has no prompt: there is nothing to run.</div>}
        {d.truncated && (
          <div className="small mt-2.5 pt-2 border-t border-line-soft text-warn" data-testid="truncated">
            Only the first {Math.round(d.prompt.length / 1024)} KB of this {Math.round(d.size / 1024)} KB file is shown.
          </div>
        )}
      </div>
    </>
  )
}

function Runs({ d, now }: { d: ScheduleDetail; now: number }) {
  const total = d.counts.ran + d.counts.running + d.counts.noReply + d.counts.error + d.counts.missed
  return (
    <>
      <div className="h2">Recent runs · last {d.days} days</div>
      <div className="card">
        {!d.runs.length ? (
          <div className="faint small">{d.cron ? `Nothing was due, and nothing ran, in the last ${d.days} days.` : `No runs in the last ${d.days} days. It has no cron, so it runs only when started by hand.`}</div>
        ) : (
          <>
            <div className="small muted">
              {lastDayLine(d.lastDay)}
              {total > d.runs.length && ` · showing the newest ${d.runs.length} of ${total}`}
            </div>
            <div className="list mt-1.5" data-testid="runs">
              {d.runs.map(v => {
                const w = describeRunView(v, now)
                return (
                  <div className="item sd-run" key={`${v.at}-${v.outcome}`}>
                    <span className="when" title={v.due && v.due !== v.at ? `due ${when(v.due)}` : undefined}>{runWhen(v.at)}</span>
                    <span className={`small sd-run-text ${w.tone ? `run-${w.tone}` : ''}`} title={v.errorKind}>
                      <span className="run-mark">{w.mark}</span> {w.text}
                      {v.way && <span className="faint"> · {v.way === 'channel' ? 'by channel' : 'typed'}</span>}
                    </span>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </>
  )
}

export function Detail({ d, actions }: { d: ScheduleDetail; actions?: React.ReactNode }) {
  const now = Date.parse(d.generatedAt)
  const used = d.settings.filter(s => s.used)
  const unused = d.settings.filter(s => !s.used)
  return (
    <div className="sd">
      <div className="card">
        <div className="row gap-2 flex-wrap">
          <BotPicture bot={d.bot} size="xs" />
          <h1 className="text-[21px] m-0 font-[weight:650] tracking-[-.01em] [overflow-wrap:anywhere]">{d.name}</h1>
          {d.paused && <Badge variant="dashed" data-testid="paused-badge">paused</Badge>}
        </div>
        <div className="small muted sd-on">
          on <Link to={botTabHref(d.bot, 'schedules')}>{d.bot}</Link>
          <span className="inline-flex items-center gap-1.5"><span className={`st ${d.running ? 'ok' : 'off'}`} /> {d.running ? 'running' : 'stopped'}</span>
          {!d.running && <span className="faint"> · a stopped bot cannot be sent its schedules</span>}
        </div>
        {d.lead && <div className="mt-2.5 text-dim text-[14px] [overflow-wrap:anywhere]">{d.lead}</div>}
        {actions}
      </div>

      <div className="h2">When it runs</div>
      <div className="card">
        <Facts rows={[
          ['Runs', <b key="h">{d.paused ? `${d.human} (paused)` : d.human}</b>],
          ...(d.cron ? [['Cron', <code key="c" className="mono-sm">{d.cron}</code>] as [string, React.ReactNode]] : []),
          ['Time', 'The clock of the computer this bot runs on'],
          ['Next', d.next.length
            ? <ul key="n" className="m-0 p-0 list-none flex flex-col gap-[3px]">{d.next.map(t => <li key={t}>{when(t)} <span className="faint">· {relative(t, now)}</span></li>)}</ul>
            : d.paused ? 'None while it is paused' : d.cron ? 'No run in the next year' : 'Never by itself'],
          ['Delivery', DELIVERY_WORDS[d.delivery]],
          ...(d.lastRun ? [['Last sent', `${d.lastRun.text} · ${relative(d.lastRun.at, now)}`] as [string, React.ReactNode]] : []),
        ]} />
      </div>

      {used.length > 0 && (
        <>
          <div className="h2">Options in the file</div>
          <div className="card"><Facts rows={used.map(s => [s.label, <>{s.text} <code className="mono-sm faint">{s.key}</code></>])} /></div>
        </>
      )}
      {unused.length > 0 && (
        <>
          <div className="h2">Other lines in the file</div>
          <div className="card">
            <Facts rows={unused.map(s => [s.key, s.text])} />
            <div className="tiny faint mt-2">seeyourai does not read these.</div>
          </div>
        </>
      )}

      <Prompt d={d} />
      <Runs d={d} now={now} />

      <div className="h2">Where it is</div>
      <div className="card">
        <div className="small muted">The file in {d.bot}'s folder (you can also edit it by hand):</div>
        <code className="mono-sm block mt-1.5 [overflow-wrap:anywhere] text-fg" data-testid="file">{d.file}</code>
        <div className="small mt-2"><Link to={botTabHref(d.bot, 'memory', 'schedules')}>Open the schedules folder</Link></div>
      </div>
    </div>
  )
}

export function ScheduleDetailView({ bot, name }: { bot: string; name: string }) {
  const state = usePoll(() => api.scheduleDetail(bot, name), 60_000, [bot, name])
  // Set once it is deleted: where the file was kept.
  const [removed, setRemoved] = useState<string | null>(null)
  if (!state.data) {
    // The server says which: no such bot, or no such schedule (renamed, removed).
    if (state.error) return <><ErrorBox error={state.error} /><div className="small mt-2.5"><Link to="/schedules">Back to Schedules</Link></div></>
    return <Loading what="Reading the schedule" />
  }
  if (removed) {
    return (
      <div className="card" data-testid="schedule-removed">
        <b>Removed.</b> <span className="muted">Kept in {removed}, in {bot}'s folder.</span>
        <div className="small mt-2.5"><Link to="/schedules">Back to Schedules</Link></div>
      </div>
    )
  }
  return (
    <>
      {state.error && <div className="mb-2.5"><ErrorBox error={`${state.error} — showing the last good data`} /></div>}
      <Detail d={state.data} actions={<ScheduleActions d={state.data} onChanged={state.reload} onRemoved={setRemoved} />} />
    </>
  )
}
