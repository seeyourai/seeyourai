// Take over a running job, under its terminal: the button (in the row of the terminal's own), then a box whose messages the job's own session works on one by one,
// "Stop this turn" and "Hand it back", with one line on what is happening. Only the owner, signed in here, gets the buttons
// (the computer checks it again for every message). The words are in workers/take-over-view.ts.

import { useState } from 'react'
import type { JobFull } from '../api.ts'
import { TAKE_OVER, takeOverLine, takeOverOffer } from '../../workers/view.ts'
import { Reply } from './JobReply.tsx'
import { Button } from './ui/button.tsx'

export interface TakeOverActions {
  start: () => Promise<void>
  say: (text: string) => Promise<void>
  stopTurn: () => Promise<void>
  handBack: () => Promise<void>
}

export function JobTakeOver({ job, mayDrive, actions, draft }: { job: JobFull; mayDrive: boolean; actions: TakeOverActions; /** What is typed to it, kept while the other view shows. */ draft?: [string, (text: string) => void] }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const act = (fn: () => Promise<void>) => async () => {
    setBusy(true); setErr(null)
    try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const failed = err && <p className="m-0 basis-full text-xs text-warn" role="status" data-testid="job-take-over-error">{err}</p>
  const t = job.status === 'running' && !job.cancelRequested ? job.takeOver : undefined

  if (!t) {
    const offer = mayDrive ? takeOverOffer(job) : null
    if (!offer) return null
    return (
      <div className="contents" data-testid="job-take-over-offer">
        {offer.can && <Button type="button" variant="outline" size="sm" data-testid="job-take-over" disabled={busy} onClick={() => void act(actions.start)()}>{busy ? 'Taking over…' : 'Take over'}</Button>}
        <p className="m-0 basis-full text-xs text-muted-foreground">{offer.can ? 'Take over stops the job where it is, so you can tell it what to do yourself. Then you hand it back, and it goes on.' : offer.why}</p>
        {failed}
      </div>
    )
  }
  const stopping = t.stopTurn !== undefined && t.stopTurn === t.turn
  const buttons = (
    <>
      {t.state === 'turn' && <Button type="button" variant="outline" size="sm" data-testid="job-take-over-stop" disabled={busy || stopping} onClick={() => void act(actions.stopTurn)()}>{stopping ? 'Stopping…' : 'Stop this turn'}</Button>}
      {!t.back && <Button type="button" variant="outline" size="sm" data-testid="job-hand-back" disabled={busy} onClick={() => void act(actions.handBack)()}>Hand it back</Button>}
    </>
  )
  return (
    <div className="flex basis-full flex-col gap-2 rounded-lg border border-warn/60 p-2.5" data-testid="job-taken-over">
      <p className="m-0 text-sm" role="status" data-testid="job-take-over-line">{mayDrive ? takeOverLine(t) : 'Its owner has taken over this job. It goes on by itself when they hand it back.'}</p>
      {mayDrive && !t.back && <Reply label="Send" placeholder="Tell the job what to do now" testid="job-take-over-box" multiline max={TAKE_OVER.chars} send={actions.say} beside={buttons} {...(draft ? { draft } : {})} />}
      {mayDrive && t.back && <div className="flex flex-wrap gap-2">{buttons}</div>}
      {failed}
    </div>
  )
}
