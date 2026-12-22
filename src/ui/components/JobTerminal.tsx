// A job's terminal on its page: what a person at that screen would see, as plain text (never HTML from a job), read only.
// On top, what runs now and for how long, with the button that stops only that command. The words are in job-detail.ts.

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { api, type JobFull } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { addTerminalPage, jobEnded, nowLine, outputOf, stopPending, type TerminalState } from '../job-detail.ts'
import { leftOutWords, type TerminalEntry } from '../../workers/view.ts'
import { Button } from './ui/button.tsx'

/** Read a job's terminal while `on`: the newest first, then only what is new. */
export function useJobTerminal(id: string, on: boolean, live: boolean): { state: TerminalState | null; error: string | null } {
  const held = useRef<TerminalState | null>(null)
  const poll = usePoll(async signal => {
    let state = held.current
    // A few answers at most in one go: a chatty job must not keep the page reading.
    for (let i = 0; i < 6; i++) {
      const page = await api.jobTerminal(id, state?.next)
      if (signal.aborted) return held.current
      state = addTerminalPage(state, page, Date.now())
      held.current = state
      if (state && !page.more) break
    }
    return state
  }, live ? 2_000 : 30_000, [id], on)
  return { state: poll.data, error: poll.error }
}

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })

const Lines = memo(function Lines({ entries }: { entries: TerminalEntry[] }) {
  const of = useMemo(() => outputOf(entries), [entries])
  return entries.map((e, i) => {
    // The end of a command that said nothing and did not fail has nothing to show.
    if (e.k === 'done' && !e.text && !e.tail && !e.left && !e.failed) return null
    return (
      <div key={i} className={`flex gap-2 ${e.k === 'cmd' ? 'mt-2' : ''}`} data-testid={`terminal-${e.k}`}>
        <time className="flex-none text-[#8b949e] select-none" dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time>
        <div className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]"><Entry e={e} of={of[i] ?? null} /></div>
      </div>
    )
  })
})

function Entry({ e, of }: { e: TerminalEntry; of: string | null }) {
  switch (e.k) {
    case 'cmd': return <span className="font-semibold text-[#fff]"><span className="text-[#7ee787]">$ </span>{e.text}</span>
    case 'say': return <span className="text-[#a5d6ff]">{e.text}</span>
    case 'owner': return <span className="font-semibold text-[#ffd8a8]">You: {e.text}</span>
    case 'tool': return <span className="text-[#8b949e]">{e.text}</span>
    case 'note': return <span className="text-[#e3b341]">{e.text}</span>
    case 'edit': return <>{e.path} <span className="text-[#7ee787]">+{e.add}</span> <span className="text-[#ffa198]">-{e.del}</span></>
    case 'done': return (
      <>
        {of && <div className="text-[#8b949e]">output of: {of.split('\n')[0]!.slice(0, 120)}</div>}
        {e.text && <div>{e.text}</div>}
        {!!e.left && <div className="text-[#e3b341]">{leftOutWords(e.left)}</div>}
        {e.tail && <div>{e.tail}</div>}
        {e.failed && <div className="text-[#ffa198]">failed</div>}
      </>
    )
  }
}

/** Runs again every second while something runs, so "2 min 10 s" counts on between two reads. `fixed` = the time to show instead (tests). */
function useSecond(on: boolean, fixed?: number): number {
  const [t, setT] = useState(() => fixed ?? Date.now())
  useEffect(() => {
    if (!on) return
    setT(Date.now())
    const h = setInterval(() => setT(Date.now()), 1_000)
    return () => clearInterval(h)
  }, [on])
  return t
}

export function JobTerminal({ job, state, error, stop, now }: { job: JobFull; state: TerminalState | null; error: string | null; stop?: ((command: string) => Promise<void>) | undefined; now?: number }) {
  const ended = jobEnded(job)
  const running = state?.running ?? []
  const here = useSecond(!ended && running.length > 0, now)
  const line = nowLine(job, running, here + (state?.ahead ?? 0))
  const [asking, setAsking] = useState<number | null>(null) // when the button was pressed (this browser's clock), until it is answered
  const [err, setErr] = useState<string | null>(null)
  const target = line.stop
  const asked = !!target && job.stopCommand?.id === target.id && !target.why
  const stopping = stopPending(asking, here) || (asked && stopPending(job.stopCommand?.at, here + (state?.ahead ?? 0)))
  const canStop = !!target && !!state?.mayStop && !!stop && !job.cancelRequested

  const box = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [atEnd, setAtEnd] = useState(true)
  const entries = state?.entries
  const toEnd = () => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; follow.current = true; setAtEnd(true) }
  useEffect(() => { if (follow.current) toEnd() }, [entries])

  return (
    <div className="flex flex-col gap-2">
      <div className={`flex flex-col gap-1.5 rounded-lg border p-2.5 ${line.stuck ? 'border-warn/60' : 'border-line'}`} data-testid="job-now">
        <div className="flex items-baseline gap-2 text-sm">
          {line.span
            ? <>
                <span className="min-w-0 flex-1 truncate font-mono text-xs" title={line.text}>{line.text}</span>
                {!!line.more && <span className="flex-none text-xs text-muted-foreground">and {line.more} more</span>}
                <span className={`flex-none tabular-nums ${line.stuck ? 'text-warn' : 'text-muted-foreground'}`} data-testid="job-now-span">{line.span}</span>
              </>
            : <span className="text-muted-foreground">{line.text}</span>}
        </div>
        {line.stuck && (
          <p className="m-0 text-xs text-warn" data-testid="job-stuck">
            Over 5 minutes with no output: it may be stuck. {canStop ? '"Stop this command" ends only this command, and the job carries on.' : 'The owner can stop only this command from a signed-in device.'}
          </p>
        )}
        {target && !line.stuck && <p className="m-0 text-xs text-muted-foreground">Its output appears here when it ends.</p>}
        {canStop && (
          <Button type="button" variant={line.stuck ? 'destructive' : 'outline'} size="sm" className="self-start" data-testid="job-stop-command" disabled={stopping}
            onClick={async () => { setAsking(Date.now()); setErr(null); try { await stop!(target!.id) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setAsking(null) } }}>
            {stopping ? 'Stopping… (up to 10 seconds)' : asked ? 'Not stopped yet: try again' : 'Stop this command'}
          </Button>
        )}
        {target?.why && <p className="m-0 text-xs text-warn [overflow-wrap:anywhere]" role="status" data-testid="job-stop-why">Not stopped: {target.why}</p>}
        {err && <p className="m-0 text-xs text-warn" role="status">{err}</p>}
      </div>

      <div className="relative">
        <div
          ref={box}
          onScroll={e => { const el = e.currentTarget; const end = el.scrollHeight - el.scrollTop - el.clientHeight < 24; follow.current = end; setAtEnd(end) }}
          className="h-[45dvh] min-h-48 overflow-y-auto rounded-md border border-line bg-[#0d1017] p-2 font-mono text-xs leading-snug text-[#e6e6e6] desk:h-[55dvh]"
          tabIndex={0} role="log" aria-live="off" aria-label="Job terminal (read only)" data-testid="job-terminal-pane"
        >
          {state?.earlier && <p className="m-0 mb-2 text-[#8b949e]" data-testid="terminal-earlier">Earlier lines are not shown. This prints all that was kept: seeyourai job logs {job.id} --full</p>}
          {entries?.length ? <Lines entries={entries} /> : <p className="m-0 text-[#8b949e]">{state ? 'Nothing here yet.' : error ? 'The terminal could not be read.' : 'Loading…'}</p>}
        </div>
        {!atEnd && <Button type="button" size="sm" className="absolute right-3 bottom-3 shadow-lg" data-testid="terminal-latest" onClick={toEnd}>Jump to latest</Button>}
      </div>
      {error && <p className="m-0 text-xs text-warn" role="status">Could not read the terminal just now: {error}</p>}
    </div>
  )
}
