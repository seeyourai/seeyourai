// "This harness": its version, whether its remote has more (or, in a binary install, whether
// there is a newer release), and an Update button. commands/update-routes.ts answers;
// `seeyourai update` does the work, and restarts the dashboard that serves this page, so the
// page waits for it to come back.

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, type HarnessUpdateInfo, type HarnessUpdateRun } from '../api.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ErrorBox, Loading } from './basics.tsx'
import { Section } from './Section.tsx'
import { AndroidAppRow } from './AppNotice.tsx'
import { WhatsNew } from './WhatsNew.tsx'
import { comparable } from '../update-home.ts'

const OUTCOME: Record<NonNullable<HarnessUpdateRun['outcome']>, { text: string; tone: 'ok' | 'warn' | 'err' }> = {
  'updated': { text: 'Updated', tone: 'ok' },
  'up-to-date': { text: 'Already up to date', tone: 'ok' },
  'rolled-back': { text: 'Rolled back', tone: 'err' },
  'rollback-unhealthy': { text: 'Rollback did not fully recover', tone: 'err' },
  'failed': { text: 'Not updated', tone: 'err' },
  'blocked': { text: 'Not updated', tone: 'warn' },
}
/** A finished run that did not update: the same update can be tried again (the Update button's own path). */
export const retryable = (run: Pick<HarnessUpdateRun, 'outcome'>): boolean => run.outcome === 'failed' || run.outcome === 'rolled-back' || run.outcome === 'rollback-unhealthy'
const when = (iso?: string) => { try { return iso ? new Date(iso).toLocaleString() : '' } catch { return '' } }

export function HarnessPanel() {
  const [info, setInfo] = useState<HarnessUpdateInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)
  // The run this page started (or found going), until it is done.
  const [waiting, setWaiting] = useState<string | null>(null)
  const [down, setDown] = useState(false)
  const [finished, setFinished] = useState<HarnessUpdateRun | null>(null)
  const waitingRef = useRef(waiting)
  waitingRef.current = waiting

  const load = useCallback(async (refresh = false) => {
    try {
      const i = await api.harnessUpdate(refresh)
      setInfo(i); setError(null); setDown(false)
      const w = waitingRef.current
      if (!w && i.updating && i.run) setWaiting(i.run.id)
      if (w && i.run && i.run.id === w && (i.run.state === 'done' || i.run.interrupted)) { setFinished(i.run); setWaiting(null) }
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) { setHidden(true); return }
      // While an update restarts the dashboard, not answering is expected.
      if (waitingRef.current) setDown(true)
      else setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), waiting ? 2000 : 5 * 60_000)
    return () => clearInterval(t)
  }, [load, waiting])

  const [starting, setStarting] = useState(false)
  const update = async () => {
    // The commit or release shown: the run installs that one and no other.
    const to = info?.binary ? (info.target ? { version: info.target } : null) : info?.newSha ? { expect: info.newSha } : null
    if (!info || !to) return
    const what = 'version' in to ? `${info.downgrade ? `Downgrade from ${info.version} to` : 'Update to'} ${to.version}` : `Update the harness to ${to.expect.slice(0, 7)}`
    if (!confirm(`${what}? The dashboard restarts (this page waits for it). Agents keep running and pick it up on their next restart.`)) return
    setStarting(true); setFinished(null)
    try {
      const r = await api.startHarnessUpdate(to)
      setWaiting(r.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setStarting(false) }
  }

  if (hidden) return null
  return <HarnessCard info={info} error={error} waiting={!!waiting} down={down} finished={finished} starting={starting} onUpdate={() => void update()} onCheck={() => void load(true)} />
}

export interface HarnessCardProps {
  info: HarnessUpdateInfo | null
  error: string | null
  /** An update is going. */
  waiting: boolean
  /** ...and the dashboard does not answer (it is restarting). */
  down: boolean
  /** The run this page waited for, once done. */
  finished: HarnessUpdateRun | null
  starting: boolean
  onUpdate: () => void
  onCheck: () => void
}

/** What the panel shows, from what it knows. */
export function HarnessCard({ info, error, waiting, down, finished, starting, onUpdate, onCheck }: HarnessCardProps) {
  const run = finished ?? info?.run ?? null
  const o = run?.outcome ? OUTCOME[run.outcome] : null
  return (
    <div data-testid="harness-update">
      <Section title="This harness" action={!waiting && <Button variant="outline" size="sm" onClick={onCheck}>Check now</Button>}>
      <Card>
        <CardContent>
        {error && <ErrorBox error={error} />}
        {!info && !error && <Loading what="Looking" />}
        {info && (
          <div className="small">
            <b>{info.version ? `v${info.version}` : 'seeyourai'}</b>
            {info.sha && <span className="muted"> · {info.branch ?? 'detached'} @ <code>{info.sha}</code></span>}
            {info.checkedAt && !waiting && <span className="tiny faint"> · checked {when(info.checkedAt)}</span>}
          </div>
        )}
        <AndroidAppRow />
        {waiting && (
          <p className="small mt-2.5" data-testid="harness-updating">
            Updating… {down ? 'the dashboard is restarting; waiting for it to come back.' : 'this takes a minute.'}
          </p>
        )}
        {!waiting && info?.blocked && <p className="small muted mt-2.5">Cannot update from here: {info.blocked}</p>}
        {!waiting && info && !info.blocked && info.available === false && <p className="small muted mt-2.5">Up to date with {info.target}.</p>}
        {!waiting && info?.binary && info.available && (
          <div className="mt-2.5" data-testid="harness-release">
            <b className="small">{info.downgrade ? `Older release: ${info.target} (installing it is a downgrade)` : `New release: ${info.target}`}</b>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button disabled={starting} onClick={onUpdate}>{info.downgrade ? 'Downgrade' : 'Update'}</Button>
              {!info.downgrade && comparable(info.version) && comparable(info.latest) && <WhatsNew from={info.version} to={info.latest} />}
            </div>
          </div>
        )}
        {!waiting && !info?.binary && info?.available && (
          <div className="mt-2.5">
            <b className="small">Update available: {info.ahead} commit{info.ahead === 1 ? '' : 's'}</b>
            <ul className="small mt-1.5 mb-2.5 mx-0 pl-[18px]">
              {(info.commits ?? []).map(c => <li key={c.sha}><code>{c.sha}</code> {c.subject}</li>)}
              {(info.ahead ?? 0) > (info.commits?.length ?? 0) && <li className="muted">… and {(info.ahead ?? 0) - (info.commits?.length ?? 0)} more</li>}
            </ul>
            <Button disabled={starting} onClick={onUpdate}>Update</Button>
          </div>
        )}
        {!waiting && run && run.state === 'done' && o && (
          <div className="mt-3" data-testid="harness-last-run">
            <Badge variant={o.tone === 'ok' ? 'ok' : o.tone === 'warn' ? 'warn' : 'destructive'}>{o.text}</Badge>
            <span className="tiny faint"> {finished ? '' : 'last run '}{when(run.finishedAt)}{run.oldVersion ? ` · ${run.oldVersion}${run.newVersion ? ` → ${run.newVersion}` : ''}` : run.oldSha ? ` · ${run.oldSha.slice(0, 7)}${run.newSha ? ` → ${run.newSha.slice(0, 7)}` : ''}` : ''}</span>
            {run.outcome === 'rollback-unhealthy' && run.restored !== undefined && (
              <div className="small mt-1" data-testid="harness-restored"><b>{run.oldVersion ? (run.restored ? `The binary was put back to ${run.oldVersion}.` : 'The binary was NOT put back.') : run.restored ? `The checkout was restored to ${run.oldSha?.slice(0, 7) ?? 'the old commit'}.` : 'The checkout was NOT restored.'}</b></div>
            )}
            {run.reason && <div className="small mt-1">{run.reason}</div>}
            {retryable(run) && info && (info.binary ? !!info.target : !!info.newSha) && <Button size="sm" className="mt-2" disabled={starting} onClick={onUpdate} data-testid="harness-retry">Retry update</Button>}
            {run.todo && <div className="small mt-1">{run.todo}</div>}
            {finished && run.outcome === 'updated' && <Button size="sm" className="mt-2" onClick={() => location.reload()}>Reload the page</Button>}
            {run.log.length > 0 && (
              <details className="mt-1.5">
                <summary className="tiny faint">Output</summary>
                <pre className="tiny whitespace-pre-wrap">{run.log.join('\n')}</pre>
              </details>
            )}
          </div>
        )}
        {!waiting && run?.interrupted && (
          <div className="mt-3">
            <Badge variant="destructive">Interrupted</Badge>
            <div className="small mt-1">The update's process ended part way. Retry it here, or run <code>seeyourai update</code> on the machine to see where it is.</div>
            {(info?.binary ? !!info.target : !!info?.newSha) && <Button size="sm" className="mt-2" disabled={starting} onClick={onUpdate} data-testid="harness-retry">Retry update</Button>}
            {run.restore && <div className="small mt-1" data-testid="harness-restore">If the dashboard misbehaves, put the old code back with <code>{run.restore}</code>, then <code>seeyourai daemon restart</code>.</div>}
            {(run.childLog?.length ?? 0) > 0 && <pre className="tiny whitespace-pre-wrap">{run.childLog!.join('\n')}</pre>}
          </div>
        )}
        </CardContent>
      </Card>
      </Section>
    </div>
  )
}
