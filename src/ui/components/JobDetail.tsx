// One run, opened from a row of Runs: its state, computer and time, the result, its terminal (JobTerminal.tsx) or, from an
// older worker, only the event log (live while it runs), the questions it asked (each with an Answer box), a Say box for a job that reads messages, Cancel, and
// for a repo job whose commits came back the `seeyourai job fetch` command to copy, and the files it brought back (pictures and
// videos shown, everything a download). The browser never writes
// a checkout: fetching is the owner's own command at their terminal. Same routes the CLI uses (workers/job-routes.ts).

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, relative, type JobFull, type JobEventView } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Link } from './bot-parts.tsx'
import { computerHref } from '../computer-page.ts'
import { copyText } from '../copy-text.ts'
import { Disclosure } from './Disclosure.tsx'
import { JobTerminal, useJobTerminal } from './JobTerminal.tsx'
import { canSay, cloneLastReply, commitsWords, eventText, fetchCommandFor, jobEnded, jobFileUrl, openQuestions, type TerminalState } from '../job-detail.ts'
import { filesFetchCommand, filesWords, manifestView, shownKind, sizeWords, withRunRecord } from '../../workers/view.ts'
import { computerLabel } from '../../lib/core/local-worker.ts'
import { cloneHref } from '../clones.ts'
import { awayLine, runDuration, runLine, runState } from '../run-rows.ts'
import { PackageBody } from './BotPackage.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Input } from './ui/input.tsx'
import { Textarea } from './ui/textarea.tsx'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet.tsx'

export interface JobDetailActions {
  answer: (question: string, text: string) => Promise<void>
  say: (text: string) => Promise<string | void>
  cancel: () => Promise<void>
  /** End one running command, by its id in the terminal. */
  stopCommand?: (command: string) => Promise<void>
  copy: (text: string) => Promise<void> | void
}

function Block({ title, testid, children }: { title: string; testid: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5" aria-label={title} data-testid={testid}>
      <h3 className="m-0 text-xs font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

function Reply({ label, placeholder, send, testid, multiline }: { label: string; placeholder: string; send: (text: string) => Promise<string | void>; testid: string; multiline?: boolean }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const go = async () => {
    if (!text.trim() || busy) return
    setBusy(true); setNote(null)
    try { const n = await send(text.trim()); setText(''); if (n) setNote(n) } catch (e) { setNote(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-1.5" data-testid={testid}>
      {multiline
        ? <Textarea aria-label={label} placeholder={placeholder} value={text} onChange={e => setText(e.target.value)} />
        : <Input aria-label={label} placeholder={placeholder} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void go() }} />}
      <Button type="button" size="sm" className="self-start" disabled={busy || !text.trim()} onClick={() => void go()}>{busy ? 'Sending…' : label}</Button>
      {note && <p className="m-0 text-xs text-warn" role="status" data-testid={`${testid}-note`}>{note}</p>}
    </div>
  )
}

/** The checkout box and the command it makes, with a copy button. */
function FetchCommand({ job, copy }: { job: JobFull; copy: JobDetailActions['copy'] }) {
  const [checkout, setCheckout] = useState('')
  const [copied, setCopied] = useState(false)
  const cmd = fetchCommandFor(job.id, checkout)
  return (
    <div className="flex flex-col gap-1.5" data-testid="job-fetch">
      <p className="m-0 text-sm">{commitsWords(job.bundle!.commits)} ready. Run this in your own terminal; they land as branch <code>job/{job.id}</code> in that checkout, for you to review.</p>
      <Input aria-label="Your checkout" placeholder="/path/to/your/checkout" value={checkout} onChange={e => setCheckout(e.target.value)} />
      <pre className="m-0 overflow-x-auto rounded-lg bg-muted p-2.5 text-xs" data-testid="job-fetch-command"><code>{cmd}</code></pre>
      <Button type="button" variant="outline" size="sm" className="self-start" data-testid="job-fetch-copy"
        onClick={async () => { await copy(cmd); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>{copied ? 'Copied' : 'Copy command'}</Button>
    </div>
  )
}

/**
 * The files a job brought back. Pictures and videos (the short list in workers/job-output-words.ts) are shown, each from the
 * dashboard's own file route, which serves nothing else as itself; every file has a download link, and the command that copies
 * them all is there to copy. What was left out is said, with why.
 */
function FilesBlock({ job, copy }: { job: JobFull; copy: JobDetailActions['copy'] }) {
  const files = job.files ?? []
  const [copied, setCopied] = useState(false)
  const cmd = filesFetchCommand(job.id)
  return (
    <Block title="Files" testid="job-files">
      {files.length > 0 && <p className="m-0 text-sm">{filesWords(files.length)} came back. They came from another computer: pictures and videos are shown here, everything else is a download.</p>}
      {job.filesExpired && files.length === 0 && <p className="m-0 text-sm text-warn">Its files were kept two weeks and have been removed.</p>}
      {files.map(f => {
        const kind = shownKind(f.name)
        const src = jobFileUrl(job.id, f.name)
        return (
          <div key={f.name} className="flex flex-col gap-1.5 rounded-lg border border-line p-2.5" data-testid={`job-file-${f.name}`}>
            {kind === 'image' && <img src={src} alt={f.name} loading="lazy" className="max-h-72 max-w-full self-start rounded-md" data-testid="job-file-image" />}
            {kind === 'video' && <video src={src} controls preload="metadata" className="max-h-72 max-w-full self-start rounded-md" data-testid="job-file-video" />}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-mono [overflow-wrap:anywhere]">{f.name}</span>
              <span className="text-xs text-muted-foreground">{f.type} · {sizeWords(f.bytes)}</span>
              <a className="linkish text-xs" href={jobFileUrl(job.id, f.name, true)} download={f.name} data-testid="job-file-download">Download</a>
            </div>
          </div>
        )
      })}
      {files.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <pre className="m-0 overflow-x-auto rounded-lg bg-muted p-2.5 text-xs" data-testid="job-files-command"><code>{cmd}</code></pre>
          <Button type="button" variant="outline" size="sm" className="self-start" data-testid="job-files-copy"
            onClick={async () => { await copy(cmd); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>{copied ? 'Copied' : 'Copy command'}</Button>
        </div>
      )}
      {(job.filesLeft ?? []).length > 0 && (
        <div className="flex flex-col gap-0.5" data-testid="job-files-left">
          <p className="m-0 text-xs font-semibold text-warn">Left out</p>
          {job.filesLeft!.map((l, i) => <p key={i} className="m-0 text-xs text-warn [overflow-wrap:anywhere]"><span className="font-mono">{l.name}</span>: {l.why}</p>)}
        </div>
      )}
    </Block>
  )
}

/** The view from known data (the tests and the pictures draw it the same way). */
export function JobDetailView({ job: raw, events, actions, now = Date.now(), lastReply, terminal = null, terminalError }: { job: JobFull; events: JobEventView[]; actions: JobDetailActions; now?: number; /** A clone: when it last replied (ms); null/absent = no reply yet. */ lastReply?: number | null; /** What its terminal shows (null = not read yet). */ terminal?: TerminalState | null; terminalError?: string | null }) {
  const job = withRunRecord(raw) as JobFull
  const st = runState(job)
  const ended = jobEnded(job)
  const open = openQuestions(job)
  const dur = runDuration(job, now)
  const away = awayLine(job, now)
  const clone = job.clone
  const replied = lastReply ? relative(new Date(lastReply).toISOString()) : null
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!ended && log.current) log.current.scrollTop = log.current.scrollHeight }, [events.length, ended])
  // An ended job whose terminal is not there any more has its log, as before.
  const hasTerminal = !!job.terminal && !clone && (!ended || !terminal || terminal.entries.length > 0)
  const [cancelling, setCancelling] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const logLines = events.length === 0
    ? <p className="m-0 text-sm text-muted-foreground">Nothing in the log yet.</p>
    : (
      <div ref={log} className="max-h-72 overflow-y-auto rounded-lg bg-muted p-2.5 font-mono text-xs" tabIndex={0} aria-label="Event log">
        {events.map((e, i) => <div key={i} className={`[overflow-wrap:anywhere] ${e.type === 'error' ? 'text-destructive' : e.type === 'tool' ? 'text-muted-foreground' : ''}`} data-testid="job-event">{eventText(e)}</div>)}
      </div>
    )
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6" data-testid="job-detail">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={st.tone} data-testid="job-state">{st.text}</Badge>
          <span className="text-sm" data-testid="job-worker">on <Link to={computerHref(job.worker)} className="linkish">{computerLabel(job.worker)}</Link></span>
          {dur && <span className="text-sm text-muted-foreground" data-testid="job-duration">{clone && !ended ? (replied ? `open · idle since ${replied}` : 'open') : `${ended ? 'took' : 'running'} ${dur}`}</span>}
        </div>
        <span className="text-xs text-muted-foreground">{runLine(job, now)}</span>
        {away && <span className="text-xs text-warn">{away}</span>}
        {job.reason && job.outcome !== 'done' && <span className="text-xs text-warn" data-testid="job-reason">{job.reason}</span>}
        <span className="text-xs text-faint">{job.card ? `${job.card.id} · ` : ''}{job.agent ? `${job.agent} · ` : ''}{relative(new Date(job.endedAt ?? job.startedAt ?? job.createdAt).toISOString())}</span>
      </div>

      {open.length > 0 && (
        <Block title="Waiting on you" testid="job-questions">
          {open.map(q => (
            <div key={q.id} className="flex flex-col gap-1.5 rounded-lg border border-warn/50 p-2.5" data-testid={`job-question-${q.id}`}>
              <p className="m-0 text-sm [overflow-wrap:anywhere]">{q.alarm && <Badge variant="attention" className="mr-1.5">asked for a secret</Badge>}{q.text}</p>
              <Reply label="Answer" placeholder="Your answer" testid={`job-answer-${q.id}`} multiline send={t => actions.answer(q.id, t)} />
            </div>
          ))}
        </Block>
      )}

      {job.result && (
        <Block title="Result" testid="job-result"><p className="m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{job.result}</p></Block>
      )}

      {job.bundle && !job.bundleExpired
        ? <Block title="Commits" testid="job-commits"><FetchCommand job={job} copy={actions.copy} /></Block>
        : job.commitsLost || job.bundleExpired
          ? <Block title="Commits" testid="job-commits"><p className="m-0 text-sm text-warn">{job.bundleExpired ? 'Its commits were kept two weeks and have been removed.' : job.commitsLost}</p></Block>
          : null}

      {(job.files?.length || job.filesLeft?.length || job.filesExpired) ? <FilesBlock job={job} copy={actions.copy} /> : null}

      {clone
        ? (
          <Block title="Conversation" testid="job-conversation">
            {job.agent
              ? <Link to={cloneHref(job.agent, clone.id)} className="linkish text-sm" data-testid="job-conversation-link">Open this clone's chat</Link>
              : <p className="m-0 text-sm text-muted-foreground">Its chat is on the agent's page.</p>}
            <p className="m-0 text-xs text-muted-foreground" data-testid="job-last-activity">{replied ? `Last activity: replied ${replied}` : 'Last activity: no reply yet'}</p>
          </Block>
        )
        : (
          <>
            {hasTerminal && <Block title="Terminal" testid="job-terminal"><JobTerminal job={job} state={terminal} error={terminalError ?? null} stop={actions.stopCommand} now={now} /></Block>}
            {hasTerminal
              ? <Disclosure id="job-log" title="Log" count={events.length} row testid="job-log-fold">{logLines}</Disclosure>
              : <Block title={ended ? 'Log' : 'Log (live)'} testid="job-log">{logLines}</Block>}
          </>
        )}

      {canSay(job) && (
        <Block title="Say" testid="job-say">
          <Reply label="Say" placeholder="Tell the job something; it reads it at its next turn" testid="job-say-box" multiline send={async t => { const n = await actions.say(t); return n }} />
        </Block>
      )}

      {!ended && (
        <div className="flex flex-col gap-1.5">
          <Button type="button" variant="destructive" size="sm" className="self-start" data-testid="job-cancel" disabled={cancelling || !!job.cancelRequested}
            onClick={async () => { setCancelling(true); setErr(null); try { await actions.cancel() } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setCancelling(false) } }}>
            {job.cancelRequested ? 'Cancelling…' : clone ? 'End this clone' : 'Cancel this run'}
          </Button>
          {err && <p className="m-0 text-xs text-warn" role="status">{err}</p>}
        </div>
      )}

      {job.package && (
        <Block title="Package it was given" testid="job-package">
          {(() => {
            const v = manifestView(job.package)
            return v ? <PackageBody v={v} title="What this job was given" /> : <p className="m-0 text-sm text-muted-foreground" data-testid="job-package-unrecorded">Package details weren't recorded for this job.</p>
          })()}
        </Block>
      )}
    </div>
  )
}

function useWide(): boolean {
  const q = '(min-width: 768px)'
  const [wide, setWide] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches)
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return
    const m = matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

function Body({ id }: { id: string }) {
  const [live, setLive] = useState(true)
  const poll = usePoll(() => api.jobDetail(id), live ? 3_000 : 30_000, [id], true)
  const job = poll.data?.job
  useEffect(() => { if (job) setLive(!jobEnded(job)) }, [job?.status])
  const clone = job?.clone
  const thread = usePoll(async () => (clone?.thread && job?.agent ? (await api.chatThread(job.agent, clone.thread, { limit: 20 })).messages : []), 10_000, [id, clone?.thread, job?.agent])
  const terminal = useJobTerminal(id, !!job?.terminal && !clone, live)
  if (!job) return <p className="m-0 px-4 text-sm text-muted-foreground">{poll.error ?? 'Loading…'}</p>
  const actions: JobDetailActions = {
    answer: async (q, text) => { await api.answerJob(id, text, q); poll.reload() },
    say: async text => { const r = await api.sayJob(id, text); poll.reload(); return r.queued ? r.note : undefined },
    cancel: async () => { await api.cancelJob(id); poll.reload() },
    stopCommand: async command => { await api.stopJobCommand(id, command); poll.reload() },
    copy: copyText,
  }
  return <JobDetailView job={job} events={poll.data?.events ?? []} actions={actions} terminal={terminal.state} terminalError={terminal.error} {...(clone ? { lastReply: cloneLastReply(thread.data ?? []) } : {})} />
}

/** The sheet: from the right beside a list, from the bottom on a phone. Reads only while open. */
export function JobDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const wide = useWide()
  return (
    <Sheet open={id !== null} onOpenChange={o => { if (!o) onClose() }}>
      <SheetContent side={wide ? 'right' : 'bottom'} className={wide ? 'sm:max-w-lg has-data-[testid=job-terminal]:data-[side=right]:sm:max-w-3xl' : 'max-h-[88dvh]'} data-testid="job-sheet">
        <SheetHeader className="pr-12">
          <SheetTitle>Run {id}</SheetTitle>
          <SheetDescription>What it did, what it asks, and how to steer it.</SheetDescription>
        </SheetHeader>
        {id && <Body key={id} id={id} />}
      </SheetContent>
    </Sheet>
  )
}
