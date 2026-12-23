// A job's terminal, read only, drawn the way Claude Code draws its own: what it said, "⏺ Bash(git status)" with the first lines of
// what came back, "⏺ Update(src/a.ts)", and at the end what runs now and for how long. Always plain text, never HTML from a job.
// The layout is ui/job-terminal.ts, the words about now ui/job-detail.ts.

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, type JobFull } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { addTerminalPage, jobEnded, nowLine, stopPending, type NowLine, type TerminalState } from '../job-detail.ts'
import { foldedLines, foldedText, terminalBlocks, type TermBlock, type TermOutput } from '../job-terminal.ts'
import type { TerminalEntry } from '../../workers/view.ts'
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

const DIM = 'text-[#8b949e]'
const GREEN = 'text-[#7ee787]'
const RED = 'text-[#ffa198]'
/** The terminal itself: dark on a light page too, as a terminal is. */
export const TERM_PANE = 'overflow-y-auto rounded-md border border-line bg-[#0d1017] p-2.5 font-mono text-xs leading-snug text-[#e6e6e6]'
/** The mark before each thing it did; the last character asks for the plain sign, where a phone would draw a picture of a button. */
const DOT = '⏺\uFE0E'

/** One thing it did: its mark, its words, and when, shown on hover (the title) or after a tap. */
function Row({ mark, tone = '', at, testid, children, under }: { mark: string; tone?: string; at: number; testid: string; children: ReactNode; under?: ReactNode }) {
  const [when, setWhen] = useState(false)
  return (
    <div className="mt-2 first:mt-0" data-testid={testid}>
      <div className="flex gap-1.5" title={at ? clock(at) : undefined} onClick={at ? () => { if (!getSelection()?.toString()) setWhen(w => !w) } : undefined}>
        <span aria-hidden className={`w-3 flex-none text-center select-none ${tone}`}>{mark}</span>
        <div className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{children}{when && <time className={`ml-2 ${DIM}`} dateTime={new Date(at).toISOString()}>{clock(at)}</time>}</div>
      </div>
      {under}
    </div>
  )
}

/** What hangs under a command: "⎿" and the lines. */
function Under({ children, tone = '' }: { children: ReactNode; tone?: string }) {
  return (
    <div className="flex gap-1.5 pl-[1.125rem]">
      <span aria-hidden className={`w-3 flex-none text-center select-none ${DIM}`}>⎿</span>
      <div className={`min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] ${tone}`}>{children}</div>
    </div>
  )
}

function More({ open, set, words }: { open: boolean; set: (o: boolean) => void; words: string }) {
  return (
    <button type="button" className={`block min-h-6 cursor-pointer border-0 bg-transparent p-0 text-left font-mono text-xs hover:text-[#fff] pointer-coarse:min-h-8 ${DIM}`} aria-expanded={open} data-testid="terminal-more" onClick={() => set(!open)}>{open ? 'Show less' : words}</button>
  )
}

function Output({ out, command }: { out: TermOutput; command: boolean }) {
  const [open, setOpen] = useState(false)
  if (!out.lines.length) return command || out.failed ? <Under tone={out.failed ? RED : DIM}>{out.failed ? 'Failed, with no output' : '(no output)'}</Under> : null
  const f = foldedLines(out.lines)
  return (
    <Under tone={out.failed ? RED : 'text-[#c9d1d9]'}>
      <div data-testid="terminal-output">{(open ? out.lines : f.shown).join('\n')}</div>
      {(f.more > 0 || f.cut) && <More open={open} set={setOpen} words={f.more ? `… +${f.more} line${f.more === 1 ? '' : 's'}` : '… the whole line'} />}
    </Under>
  )
}

function Call({ b, live }: { b: Extract<TermBlock, { kind: 'call' }>; live: boolean }) {
  const [open, setOpen] = useState(false)
  const short = foldedText(b.arg, 3, 400)
  const tone = b.out ? (b.out.failed ? RED : GREEN) : live ? 'text-[#e3b341]' : DIM
  return (
    <Row mark={DOT} tone={tone} at={b.at} testid={b.command ? 'terminal-cmd' : 'terminal-tool'}
      under={<>
        {short !== null && <div className="pl-[1.125rem]"><More open={open} set={setOpen} words="… the whole command" /></div>}
        {b.out ? <Output out={b.out} command={b.command} /> : live ? <Under tone={DIM}>Running…</Under> : null}
      </>}>
      <span className="font-semibold text-[#fff]">{b.name}</span>{b.arg && <>({open ? b.arg : short ?? b.arg})</>}
    </Row>
  )
}

function Block({ b, live }: { b: TermBlock; live: boolean }) {
  switch (b.kind) {
    case 'say': return <Row mark={DOT} tone="text-[#fff]" at={b.at} testid="terminal-say">{b.text.trim()}</Row>
    case 'owner': return <Row mark=">" tone={DIM} at={b.at} testid="terminal-owner"><span className="bg-[#21262d] text-[#fff]">{b.text.trim()}</span></Row>
    case 'note': return <Row mark="✻" tone="text-[#e3b341]" at={b.at} testid="terminal-note"><span className={DIM}>{b.text}</span></Row>
    case 'edit': return (
      <Row mark={DOT} tone={GREEN} at={b.at} testid="terminal-edit" under={<Under><span className={GREEN}>+{b.add}</span> <span className={RED}>-{b.del}</span></Under>}>
        <span className="font-semibold text-[#fff]">Update</span>({b.path})
      </Row>
    )
    case 'call': return <Call b={b} live={live} />
    case 'orphan': return <div className="mt-2 first:mt-0" data-testid="terminal-orphan"><Output out={b.out} command /></div>
  }
}

/** The entries, as Claude Code shows them. `live`: the ids that run now, joined by spaces (one string, so the lines are drawn again only when it changes). */
export const TerminalLines = memo(function TerminalLines({ entries, live = '' }: { entries: readonly TerminalEntry[]; live?: string }) {
  const blocks = useMemo(() => terminalBlocks(entries), [entries])
  const running = live ? live.split(' ') : []
  // The oldest entries are dropped as new ones come, so a place in the list is no name: the time is.
  const seen = new Map<string, number>()
  return blocks.map(b => {
    const at = `${b.kind}-${b.at}`
    const n = seen.get(at) ?? 0
    seen.set(at, n + 1)
    return <Block key={`${at}-${n}`} b={b} live={b.kind === 'call' && running.includes(b.id)} />
  })
})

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

/** What the job does now, counting on by itself. */
export function useNowLine(job: JobFull, state: TerminalState | null, fixed?: number): { line: NowLine; here: number } {
  const running = state?.running ?? []
  const here = useSecond(!jobEnded(job) && running.length > 0, fixed)
  return { line: nowLine(job, running, here + (state?.ahead ?? 0)), here }
}

/** The last line of the terminal: "✻ bun test (2 min 10 s)". */
function NowRow({ line }: { line: NowLine }) {
  return (
    <div className={`mt-3 flex gap-1.5 ${line.stuck ? 'text-[#ffa657]' : 'text-[#e3b341]'}`} data-testid="job-now">
      <span aria-hidden className="w-3 flex-none text-center select-none">✻</span>
      <span className="flex min-w-0 flex-1 flex-wrap gap-x-1.5 [overflow-wrap:anywhere]">
        <span className="line-clamp-2 min-w-0">{line.text}</span>
        {line.span && <span className={DIM}>(<span data-testid="job-now-span">{line.span}</span>{line.more ? `, and ${line.more} more` : ''})</span>}
      </span>
    </div>
  )
}

/**
 * The terminal over the height that is left, and under it Stop this command and `children` (Take over). `entries` null = still being
 * read; `log`: they come from an older computer's log, which has no output.
 */
export function JobTerminal({ job, state, entries, log = false, error, stop, now, children }: { job: JobFull; state: TerminalState | null; entries: readonly TerminalEntry[] | null; log?: boolean; error: string | null; stop?: ((command: string) => Promise<void>) | undefined; now?: number; children?: ReactNode }) {
  const ended = jobEnded(job)
  const { line, here } = useNowLine(job, state, now)
  const [asking, setAsking] = useState<number | null>(null) // when the button was pressed (this browser's clock), until it is answered
  const [err, setErr] = useState<string | null>(null)
  const target = line.stop
  const asked = !!target && job.stopCommand?.id === target.id && !target.why
  const stopping = stopPending(asking, here) || (asked && stopPending(job.stopCommand?.at, here + (state?.ahead ?? 0)))
  const canStop = !!target && !!state?.mayStop && !!stop && !job.cancelRequested

  const box = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [atEnd, setAtEnd] = useState(true)
  const toEnd = () => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; follow.current = true; setAtEnd(true) }
  useEffect(() => { if (follow.current) toEnd() }, [entries, line.text])
  // The keyboard, a banner or a button under it can make the pane shorter: it stays at its end.
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { if (follow.current) el.scrollTop = el.scrollHeight })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="job-terminal" data-no-pull>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={box}
          onScroll={e => { const el = e.currentTarget; const end = el.scrollHeight - el.scrollTop - el.clientHeight < 24; follow.current = end; setAtEnd(end) }}
          className={`min-h-0 flex-1 ${TERM_PANE}`}
          tabIndex={0} role="log" aria-live="off" aria-label="Job terminal (read only)" data-testid="job-terminal-pane"
        >
          {state?.earlier && !log && <p className={`m-0 mb-2 ${DIM}`} data-testid="terminal-earlier">Earlier lines are not shown.</p>}
          {log && <p className={`m-0 mb-2 ${DIM}`} data-testid="terminal-log">{entries?.length ? 'The terminal of this job was not recorded, only this short log.' : ended ? 'The terminal of this job was not recorded.' : 'The computer it runs on does not send its terminal.'}</p>}
          {entries?.length ? <TerminalLines entries={entries} live={(state?.running ?? []).map(r => r.id).join(' ')} /> : !log && <p className={`m-0 ${DIM}`}>{entries ? 'Nothing here yet.' : error ? 'The terminal could not be read.' : 'Loading…'}</p>}
          {!ended && !log && entries && <NowRow line={line} />}
        </div>
        {!atEnd && <Button type="button" size="sm" className="absolute right-3 bottom-3 shadow-lg" data-testid="terminal-latest" onClick={toEnd}>Jump to latest</Button>}
      </div>
      {error && <p className="m-0 flex-none text-xs text-warn" role="status">Could not read the terminal just now: {error}</p>}
      {line.stuck && (
        <p className="m-0 flex-none text-xs text-warn" data-testid="job-stuck">
          Over 5 minutes with no output: it may be stuck. {canStop ? '"Stop this command" ends only this command, and the job carries on.' : 'The owner can stop only this command from a signed-in device.'}
        </p>
      )}
      {(canStop || children) && (
        <div className="flex flex-none flex-wrap items-start gap-2 empty:hidden">
          {canStop && (
            <Button type="button" variant={line.stuck ? 'destructive' : 'outline'} size="sm" data-testid="job-stop-command" disabled={stopping}
              onClick={async () => { setAsking(Date.now()); setErr(null); try { await stop!(target!.id) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setAsking(null) } }}>
              {stopping ? 'Stopping… (up to 10 seconds)' : asked ? 'Not stopped yet: try again' : 'Stop this command'}
            </Button>
          )}
          {children}
        </div>
      )}
      {target?.why && <p className="m-0 flex-none text-xs text-warn [overflow-wrap:anywhere]" role="status" data-testid="job-stop-why">Not stopped: {target.why}</p>}
      {err && <p className="m-0 flex-none text-xs text-warn" role="status">{err}</p>}
    </div>
  )
}
