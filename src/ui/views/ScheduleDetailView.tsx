// One schedule's page (/schedules/<bot>/<name>): what it is, when it runs, its prompt, and how its
// recent runs went (GET /api/schedules/detail). Under the title are its actions (components/ScheduleActions:
// edit, run now, pause, delete); `Detail` draws them only when it is given them, so the facts read the same without.

import { useReach } from '../reach-page.ts'
import { scheduleLabel } from '../../schedules/names.ts'
import { useState } from 'react'
import { api, ApiError, type ScheduleDetail } from '../api.ts'
import { hasHiddenChars, visibleCommand } from '../check-command.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { endsWords, parseEnds } from '../../calendar/form.ts'
import { copyText } from '../copy-text.ts'
import { withWindowKey } from '../window-key-store.ts'
import { DELIVERY_WORDS, describeRunView, lastDayLine, relative } from '../format.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox, Loading } from '../components/basics.tsx'
import { BotPicture } from '../components/BotPicture.tsx'
import { Link } from '../components/bot-parts.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ItemGroup, Item } from '@/components/ui/item'
import { cn } from '@/lib/utils'
import { PropertyList, Property } from '../components/PropertyList.tsx'
import { Section, SectionStack } from '../components/Section.tsx'
import { ScheduleActions } from '../components/ScheduleActions.tsx'
import { repeatLine, runWhenIn, viewerHour12, viewerZone, whenIn, zoneNote } from '../schedule-zone.ts'

/**
 * A run's saved output, shown in a new tab. A plain link cannot carry the window key header, so it is fetched with it and
 * shown from an object URL. The tab is opened first (a click's own moment, so it is not blocked) and given the text after.
 */
async function openPayload(bot: string, id: string): Promise<void> {
  const tab = window.open('', '_blank')
  try {
    const r = await fetch(`/api/schedules/payload?bot=${encodeURIComponent(bot)}&id=${encodeURIComponent(id)}`, withWindowKey({ cache: 'no-store' }))
    if (!r.ok) throw new Error(String(r.status))
    const url = URL.createObjectURL(new Blob([await r.text()], { type: 'text/plain;charset=utf-8' }))
    if (tab) tab.location.href = url
    else window.location.href = url
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch {
    tab?.close()
  }
}

/** The tone of a run's words: the `run-*` names stay as marker classes the tests and media scenes look for. */
const RUN_TONE: Record<string, string> = { ok: 'run-ok text-ok', warn: 'run-warn text-warn', err: 'run-err text-err' }

const MONO = 'font-mono text-xs'

function CheckApproval({ d, onChanged }: { d: ScheduleDetail; onChanged?: () => void }) {
  const c = d.check
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!c) return null

  const decide = async (decision: 'approved' | 'declined') => {
    setBusy(true)
    setError(null)
    try {
      await api.approveScheduleCheck({ bot: d.bot, name: d.name, hash: c.hash, decision })
      onChanged?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      // The check changed since this page read it: nothing was approved; read it again so the new command shows.
      if (e instanceof ApiError && e.status === 409) onChanged?.()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Check before it runs">
      <Card className="gap-3 px-4" data-testid="check-approval-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {c.status === 'pending' && <Badge variant="warn" data-testid="check-status-badge">Check needs your OK</Badge>}
            {c.status === 'approved' && <Badge variant="ok" data-testid="check-status-badge">Approved</Badge>}
            {c.status === 'declined' && <Badge variant="outline" data-testid="check-status-badge">Declined</Badge>}
            <span className="text-xs text-dim">Time limit: {c.timeoutSec} seconds</span>
          </div>
        </div>
        <div className="text-xs text-dim">
          Runs as a shell command in {d.bot}'s folder before waking the agent. Exit 0 wakes the agent; any other exit skips the run.
        </div>
        <pre className="m-0 rounded-ctl border border-line-soft bg-surface p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-(--code-text)" data-testid="check-command">{visibleCommand(c.command)}</pre>
        {hasHiddenChars(c.command) && <div className="text-xs text-warn">It holds characters that draw nothing; each is shown as its code (⟨U+…⟩).</div>}
        {c.canApprove && (
          <div className="flex flex-wrap items-center gap-2" data-testid="check-approval-buttons">
            {c.status !== 'approved' && (
              <Button size="sm" onClick={() => decide('approved')} disabled={busy} data-testid="approve-check">Approve</Button>
            )}
            {c.status !== 'declined' && (
              <Button variant="outline" size="sm" onClick={() => decide('declined')} disabled={busy} data-testid="decline-check">Decline</Button>
            )}
          </div>
        )}
        {!c.canApprove && c.status === 'pending' && (
          <p className="m-0 text-sm" data-testid="check-approval-terminal">
            Only the owner, signed in, can approve it here. Or in your own terminal:
            <code className="mt-1 block break-all font-mono text-xs">seeyourai schedule approve {d.bot} {d.name}</code>
          </p>
        )}
        {error && <ErrorBox error={error} />}
      </Card>
    </Section>
  )
}

function Prompt({ d }: { d: ScheduleDetail }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  const onCopy = () => copyText(d.prompt).then(() => setCopy('copied'), () => setCopy('failed'))
  return (
    <Section title="Prompt" action={d.prompt ? <Button type="button" variant="outline" size="sm" onClick={onCopy}>{copy === 'copied' ? 'Copied' : copy === 'failed' ? 'Could not copy' : 'Copy'}</Button> : undefined}>
      <Card className="px-4">
        {d.prompt
          ? <pre className="m-0 text-sm leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] text-(--code-text)" data-testid="prompt">{d.prompt}</pre>
          : <div className="text-xs text-faint">This file has no prompt: there is nothing to run.</div>}
        {d.truncated && (
          <div className="mt-0.5 border-t border-line-soft pt-2 text-xs text-warn" data-testid="truncated">
            Only the first {Math.round(d.prompt.length / 1024)} KB of this {Math.round(d.size / 1024)} KB file is shown.
          </div>
        )}
      </Card>
    </Section>
  )
}

function Runs({ d, now }: { d: ScheduleDetail; now: number }) {
  const total = d.counts.ran + d.counts.running + d.counts.noReply + d.counts.error + d.counts.missed + (d.counts.checked ?? 0) + (d.counts.checkError ?? 0) + (d.counts.checkWaiting ?? 0)
  return (
    <Section title={`Recent runs · last ${d.days} days`}>
      <Card className="gap-1.5 px-4">
        {!d.runs.length ? (
          <div className="text-xs text-faint">{d.cron ? `Nothing was due, and nothing ran, in the last ${d.days} days.` : `No runs in the last ${d.days} days. It has no cron, so it runs only when started by hand.`}</div>
        ) : (
          <>
            <div className="text-xs text-dim">
              {lastDayLine(d.lastDay)}
              {total > d.runs.length && ` · showing the newest ${d.runs.length} of ${total}`}
            </div>
            <ItemGroup className="-mx-4 w-auto gap-0" data-testid="runs">
              {d.runs.map(v => {
                const w = describeRunView(v, now)
                return (
                  <Item key={`${v.at}-${v.outcome}`} size="xs" className="sd-run flex-nowrap items-start rounded-none border-x-0 border-t-0 border-b-line-soft px-4 last:border-b-0">
                    <span className={cn('text-xs tabular-nums', 'w-[92px] flex-none whitespace-nowrap text-faint')} title={v.due && v.due !== v.at ? `due ${whenIn(v.due, d.zone)}` : undefined}>{runWhenIn(v.at, d.zone)}</span>
                    <span className={cn('min-w-0 text-xs [overflow-wrap:anywhere]', w.tone && RUN_TONE[w.tone])} title={v.errorKind}>
                      <span className="run-mark inline-block w-[1em] text-center font-bold">{w.mark}</span> {w.text}
                      {v.way && <span className="text-faint"> · {v.way === 'channel' ? 'by channel' : 'typed'}</span>}
                      {v.payloadId && <> · <a className="text-faint underline" href="#payload" onClick={e => { e.preventDefault(); void openPayload(d.bot, v.payloadId!) }}>{v.payload ?? 'check output'}</a></>}
                    </span>
                  </Item>
                )
              })}
            </ItemGroup>
          </>
        )}
      </Card>
    </Section>
  )
}

export function Detail({ d, actions, onChanged }: { d: ScheduleDetail; actions?: React.ReactNode; onChanged?: () => void }) {
  const now = Date.parse(d.generatedAt)
  const when = (iso: string) => whenIn(iso, d.zone)
  const human = repeatLine(d.human, viewerHour12())
  const used = d.settings.filter(s => s.used)
  const unused = d.settings.filter(s => !s.used)
  return (
    <SectionStack className="sd max-w-[820px]">
      <Card className="gap-0 px-4">
        <div className="flex flex-wrap items-center gap-2">
          <BotPicture bot={d.bot} size="xs" />
          <h1 className="page m-0">{scheduleLabel(d.name)}</h1>
          {d.paused && <Badge variant="outline" data-testid="paused-badge">paused</Badge>}
          {!d.paused && d.ran && <Badge variant="outline" data-testid="done-badge">done</Badge>}
          {!d.paused && d.missed && <Badge variant="destructive" data-testid="missed-badge">missed</Badge>}
          {!d.paused && d.ended && <Badge variant="outline" data-testid="ended-badge">ended</Badge>}
          {!d.paused && d.at && !d.ran && !d.missed && <Badge variant="outline" data-testid="once-badge">once</Badge>}
          {d.check?.status === 'pending' && <Badge variant="warn" data-testid="check-approval-badge">Check needs your OK</Badge>}
          {d.check?.status === 'declined' && <Badge variant="outline" data-testid="check-declined-badge">Check declined</Badge>}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-dim">
          on <Link className="text-info" to={botTabHref(d.bot, 'schedules')}>{d.bot}</Link>
          <span className="inline-flex items-center gap-1.5"><span className={`st ${d.running ? 'ok' : 'off'}`} /> {d.running ? 'running' : 'stopped'}</span>
          {!d.running && <span className="text-faint"> · a stopped agent cannot be sent its schedules</span>}
        </div>
        {d.invalid && <div className="mt-2.5"><ErrorBox error={d.invalid} /></div>}
        {d.lead && <div className="mt-2.5 text-base text-dim [overflow-wrap:anywhere]">{d.lead}</div>}
        {actions}
      </Card>

      <CheckApproval d={d} onChanged={onChanged} />

      <Section title="When it runs">
        <PropertyList>
          <Property label="Runs" value={<b>{d.paused ? `${human} (paused)` : d.ended ? `${human} (ended)` : human}</b>} />
          {d.cron && <Property label="Cron" value={<code className={MONO}>{d.cron}</code>} />}
          {d.at && <Property label="Scheduled" value={<code className={MONO}>{d.at}</code>} />}
          {d.starts && <Property label="Starts" value={<code className={MONO}>{d.starts}</code>} />}
          {d.ends && <Property label="Ends" value={parseEnds(d.ends)?.kind === 'moment' ? `${endsWords(d.ends)} (nothing starts at or after it)` : <code className={MONO}>{d.ends}</code>} />}
          {d.count !== undefined && d.count !== null && <Property label="Limit" value={`${d.runCount ?? 0} of ${d.count} runs`} />}
          <Property label="Time" value={zoneNote(d.zone, viewerZone(), now) ?? "The clock of the computer this agent runs on"} />
          <Property label="Next" value={d.ran
            ? `Done · ran ${when(d.ran)} (${relative(d.ran, now)})`
            : d.missed
              ? `Missed · marked ${when(d.missed)} (${relative(d.missed, now)})`
              : d.ended
                ? 'Ended'
                : d.next.length
                  ? <ul className="m-0 flex list-none flex-col gap-[3px] p-0">{d.next.map(t => <li key={t}>{when(t)} <span className="text-faint">· {relative(t, now)}</span></li>)}</ul>
                  : d.paused ? 'None while it is paused' : d.cron ? 'No run in the next year' : 'Never by itself'} />
          <Property label="Delivery" value={DELIVERY_WORDS[d.delivery]} />
          {d.lastRun && <Property label="Last sent" value={`${d.lastRun.text} · ${relative(d.lastRun.at, now)}`} />}
        </PropertyList>
      </Section>

      {used.length > 0 && (
        <Section title="Options in the file">
          <PropertyList>
            {used.map(s => <Property key={s.key} label={s.label} value={<>{s.text} <code className={cn(MONO, 'text-faint')}>{s.key}</code></>} />)}
          </PropertyList>
        </Section>
      )}
      {unused.length > 0 && (
        <Section title="Other lines in the file">
          <PropertyList>
            {unused.map(s => <Property key={s.key} label={s.key} value={s.text} />)}
          </PropertyList>
          <div className="text-xs text-faint">seeyourai does not read these.</div>
        </Section>
      )}

      <Prompt d={d} />
      <Runs d={d} now={now} />

      <Section title="Where it is">
        <Card className="gap-0 px-4">
          {d.builtIn ? (
            <div className="text-xs text-dim" data-testid="built-in-where">{d.builtIn.note} It is part of seeyourai, so there is no file to edit. Turn it off for this agent with BOT_DREAMING=off in its settings, or for every agent in the computer's defaults.</div>
          ) : (
            <>
              <div className="text-xs text-dim">The file in {d.bot}'s folder (you can also edit it by hand):</div>
              <code className={cn(MONO, 'mt-1.5 block text-fg [overflow-wrap:anywhere]')} data-testid="file">{d.file}</code>
              <div className="mt-2 text-xs"><Link to={botTabHref(d.bot, 'memory', 'schedules')}>Open the schedules folder</Link></div>
            </>
          )}
        </Card>
      </Section>
    </SectionStack>
  )
}

export function ScheduleDetailView({ bot, name }: { bot: string; name: string }) {
  const { down } = useReach()
  const state = usePoll(() => api.scheduleDetail(bot, name), 60_000, [bot, name])
  // Set once it is deleted: where the file was kept.
  const [removed, setRemoved] = useState<string | null>(null)
  if (!state.data) {
    // The server says which: no such bot, or no such schedule (renamed, removed).
    if (state.error) return <><ErrorBox error={state.error} /><div className="mt-2.5 text-xs"><Link to="/schedules">Back to Schedules</Link></div></>
    return <Loading what="Reading the schedule" />
  }
  if (removed) {
    return (
      <Card className="gap-0 px-4" data-testid="schedule-removed">
        <div><b>Removed.</b> <span className="text-dim">Kept in {removed}, in {bot}'s folder.</span></div>
        <div className="mt-2.5 text-xs"><Link to="/schedules">Back to Schedules</Link></div>
      </Card>
    )
  }
  return (
    <>
      {state.error && !down && <div className="mb-2.5"><ErrorBox error="Can't reach the computer right now, retrying… (showing what was loaded before)" title={state.error} /></div>}
      <Detail d={state.data} onChanged={state.reload} actions={state.data.builtIn ? undefined : <ScheduleActions d={state.data} onChanged={state.reload} onRemoved={setRemoved} />} />
    </>
  )
}
