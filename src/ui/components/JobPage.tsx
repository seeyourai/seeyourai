// One job on a page of its own (/job/<id>), laid out as a clone's chat is (CloneChat.tsx). Chat: the task, what the job says, what it
// did in between folded to a line, its questions with a box to answer them, its result with what it brought back. Terminal: the same
// session as Claude Code shows one (JobTerminal.tsx). Everything comes from the job's record and its terminal's entries; the same
// routes as the CLI (workers/job-routes.ts). The page changes nothing on this computer's disk.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRightIcon, EllipsisIcon } from 'lucide-react'
import { api, type JobFull, type JobEventView } from '../api.ts'
import { navigate, usePoll } from '../hooks.ts'
import { useSharedPoll } from '../shared-poll.ts'
import { botTabHref, taskHref } from '../../lib/core/bot-tabs.ts'
import { findCard, type Board } from '../../lib/core/board-model.ts'
import { computerLabel, isCloudWorker } from '../../lib/core/local-worker.ts'
import { diffStatSummary, filesFetchCommand, filesWords, manifestView, movedWords, pickable, pickUpCommand, sessionMessageWords, shownKind, sizeWords, takeOverLine, UNFINISHED_WORDS, withRunRecord, type JobQuestion } from '../../workers/view.ts'
import { titleOf } from '../agent-jobs.ts'
import { JOB_CAPS } from '../chat-caps.ts'
import { cloneHref } from '../clones.ts'
import { computerHref } from '../computer-page.ts'
import { copyText } from '../copy-text.ts'
import { jobEntries, jobLines, type JobLine, type Said, type Work } from '../job-chat.ts'
import { canSay, jobEnded, jobFileUrl, jobHref, openQuestions, type TerminalState } from '../job-detail.ts'
import { foldedText } from '../job-terminal.ts'
import { sessionStore } from '../open-state.ts'
import { count } from '../package-plain.ts'
import type { PageView } from '../page-view.ts'
import { cancelJobQuestion } from '../row-menu.ts'
import { awayLine, runDuration, runLine, runState } from '../run-rows.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { PackageBody } from './BotPackage.tsx'
import { ChatThread, type ChatSender } from './ChatThread.tsx'
import { Reply } from './JobReply.tsx'
import { JobTakeOver, type TakeOverActions } from './JobTakeOver.tsx'
import { JobTerminal, TERM_PANE, TerminalLines, useJobTerminal, useNowLine } from './JobTerminal.tsx'
import { AskDialog, type Ask } from './RowMenu.tsx'
import { usePageView, ViewSwitch } from './ViewSwitch.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'

export interface JobActions {
  answer: (question: string, text: string) => Promise<void>
  /** Says something to the job; what comes back is a note about when it is read, if there is one. */
  say: (text: string) => Promise<string | void>
  cancel: () => Promise<void>
  /** Move a waiting job to the front of its computer's line. */
  runNext?: () => Promise<void>
  /** End one running command, by its id in the terminal. */
  stopCommand?: (command: string) => Promise<void>
  /** Take the job over, write to it, and hand it back (JobTakeOver.tsx). */
  takeOver?: TakeOverActions
}

/** A quiet line that opens, on the reading width of the chat. */
function Fold({ words, testid, children }: { words: string; testid: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // The last one of the chat opens below the edge: bring it in.
  useEffect(() => { if (open) box.current?.scrollIntoView({ block: 'nearest' }) }, [open])
  return (
    <Collapsible ref={box} open={open} onOpenChange={setOpen} className="min-w-0" data-testid={testid}>
      <CollapsibleTrigger className="group flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-10">
        <ChevronRightIcon aria-hidden className="size-3.5 flex-none transition-transform group-data-[state=open]:rotate-90" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{words}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pb-1">{children}</CollapsibleContent>
    </Collapsible>
  )
}

const WorkFold = ({ work }: { work: Work }) => (
  <Fold words={work.words} testid="job-work"><div className={`max-h-80 ${TERM_PANE}`}><TerminalLines entries={work.entries} /></div></Fold>
)

/** A question of the job's that waits: the box is under the question. */
function Answer({ q, send }: { q: JobQuestion; send: (text: string) => Promise<void> }) {
  return (
    <div className="ml-10 flex max-w-xl flex-col gap-2 rounded-lg border border-warn/50 p-2.5 max-desk:ml-0" data-testid={`job-question-${q.id}`}>
      <span className="text-xs text-warn">{q.alarm ? 'It asked for a secret. Never type a password or a key here.' : 'It waits for your answer.'}</span>
      <Reply label="Answer" placeholder="Your answer" testid={`job-answer-${q.id}`} multiline send={send} />
    </div>
  )
}

/** What it brought back: its commits, and its files. Pictures and videos are shown, from the file route, which serves nothing else as itself. */
function Made({ job }: { job: JobFull }) {
  const files = job.files ?? []
  const commits = job.bundleExpired ? 'Its commits were kept two weeks and have been removed.' : job.commitsLost
  const quiet = 'm-0 text-xs text-muted-foreground'
  return (
    <>
      {job.bundle && !job.bundleExpired && <p className="m-0 text-sm" data-testid="job-commits">{count(job.bundle.commits, 'commit')} came back{job.diffStat ? `: ${diffStatSummary(job.diffStat)}` : ''}.</p>}
      {job.bundle?.unfinished && !job.bundleExpired && <p className="m-0 text-sm text-warn" data-testid="job-unfinished">Note: {UNFINISHED_WORDS}. Nobody has checked it.</p>}
      {commits && <p className="m-0 text-sm text-warn" data-testid="job-commits">{commits}</p>}
      {(files.length > 0 || job.filesLeft?.length || job.filesExpired) ? (
        <section className="flex flex-col gap-2" aria-label="Files" data-testid="job-files">
          {files.length > 0 && <p className="m-0 text-sm">{filesWords(files.length)} came back.</p>}
          {job.filesExpired && files.length === 0 && <p className="m-0 text-sm text-warn">Its files were kept two weeks and have been removed.</p>}
          <div className="grid max-w-3xl grid-cols-2 gap-2">
            {files.map(f => {
              const kind = shownKind(f.name)
              const src = jobFileUrl(job.id, f.name)
              return (
                <div key={f.name} className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-line p-2" data-testid={`job-file-${f.name}`}>
                  {/* One height for all: a picture that arrives late does not push the end of the chat away. */}
                  {kind === 'image' && <a href={src} target="_blank" rel="noopener noreferrer"><img src={src} alt={f.name} className="h-28 w-full sm:h-52 rounded-md bg-muted object-contain" data-testid="job-file-image" /></a>}
                  {kind === 'video' && <video src={src} controls preload="metadata" className="h-28 w-full sm:h-52 rounded-md bg-muted" data-testid="job-file-video" />}
                  <div className="flex flex-wrap items-center gap-x-2 text-xs">
                    <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{f.name}</span>
                    <span className="text-muted-foreground">{sizeWords(f.bytes)}</span>
                    <a className="linkish ml-auto inline-flex min-h-6 items-center" href={jobFileUrl(job.id, f.name, true)} download={f.name} data-testid="job-file-download">Download</a>
                  </div>
                </div>
              )
            })}
          </div>
          {(job.filesLeft ?? []).map((l, i) => <p key={i} className={`${quiet} [overflow-wrap:anywhere]`} data-testid="job-files-left">Left out: <span className="font-mono">{l.name}</span>, {l.why}</p>)}
        </section>
      ) : null}
    </>
  )
}

/** "What it was given", closed. Open, how much of what; the names, and what the packer had to say about them, are one tap further. */
function Given({ job, now }: { job: JobFull; now: number }) {
  const [names, setNames] = useState(false)
  const v = job.package ? manifestView(job.package) : null
  const c = job.package?.manifest?.counts
  const parts = c ? [...(c.instructions ? ['its instructions'] : []), ...(c.skills ? [count(c.skills, 'skill')] : []), ...(c.memory ? [count(c.memory, 'note')] : []), ...(c.mcp ? [count(c.mcp, 'tool connection')] : [])] : []
  return (
    <Fold words="What it was given" testid="job-given">
      <div className="flex flex-col items-start gap-2 pl-5 text-xs text-muted-foreground">
        <p className="m-0" data-testid="job-given-counts">{!job.package ? 'Only the task.' : !c ? "What it was given wasn't recorded for this job." : parts.length ? `The task, ${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : 'Only the task.'}</p>
        <p className="m-0" data-testid="job-run-line">Ran with {runLine(job, now)}</p>
        {v && <Button type="button" variant="outline" size="sm" aria-expanded={names} onClick={() => setNames(n => !n)} data-testid="job-given-names">{names ? 'Hide the names' : 'Show the names'}</Button>}
        {v && names && <div className="w-full text-foreground" data-testid="job-package"><PackageBody v={v} title="What this job was given" /></div>}
      </div>
    </Fold>
  )
}

/** The line over the message box while it runs: what it does now. */
function Now({ job, state, fixed, toTerminal }: { job: JobFull; state: TerminalState | null; fixed?: number | undefined; toTerminal: () => void }) {
  const { line } = useNowLine(job, state, fixed)
  const look = (words: string) => <Button type="button" variant="link" size="sm" className="h-auto flex-none p-0 text-xs" onClick={toTerminal}>{words}</Button>
  const box = 'm-0 flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground'
  if (job.cancelRequested) return <p className={box} data-testid="job-doing">Cancelling…</p>
  if (job.takeOver) return <p className={box} data-testid="job-doing"><span className="min-w-0">{state?.mayStop ? takeOverLine(job.takeOver) : 'Its owner has taken over this job.'}</span>{look(state?.mayStop ? 'Write to it in Terminal' : 'Open Terminal')}</p>
  if (openQuestions(job).length) return <p className={`${box} text-warn`} data-testid="job-doing">Waiting for your answer.</p>
  if (job.status !== 'queued' && !job.terminal && !job.away) return <p className={box} data-testid="job-doing">Working.</p>
  if (!line.span) return <p className={box} data-testid="job-doing">{line.text}</p>
  return (
    <p className={box} data-testid="job-doing">
      <span className="flex-none">Running</span><span className="min-w-0 truncate font-mono text-foreground" title={line.text}>{line.text}</span>
      <span className={`flex-none tabular-nums ${line.stuck ? 'text-warn' : ''}`}>{line.span}</span>
      {line.stuck && look('It may be stuck')}
    </p>
  )
}

/** The page from known data (the tests draw it the same way). */
export function JobPageView({ job: raw, events, actions, title, view, onView, now: fixed, terminal = null, terminalError = null, said = [] }: {
  job: JobFull; events: readonly JobEventView[]; actions: JobActions
  /** Its card's title, when it has one and it is known. */
  title?: string | undefined
  view: PageView; onView: (v: PageView) => void
  now?: number | undefined
  /** What its terminal shows (null = not read yet). */
  terminal?: TerminalState | null; terminalError?: string | null
  said?: readonly Said[]
}) {
  const job = useMemo(() => withRunRecord(raw) as JobFull, [raw])
  const now = fixed ?? Date.now()
  const agent = job.agent ?? job.card?.bot ?? ''
  const label = useBotLabel(agent, agent || 'the job')
  const st = runState(job)
  const ended = jobEnded(job)
  const dur = runDuration(job, now)
  const away = awayLine(job, now)
  const moved = movedWords(job, !!job.firstInLine)
  const { entries, log } = useMemo(() => jobEntries(job, terminal, !!terminalError, events), [job, terminal, terminalError, events])
  const lines = useMemo(() => jobLines(job, entries, said), [job, entries, said])
  const byId = useMemo(() => new Map(lines.map(l => [l.id, l])), [lines])
  const [whole, setWhole] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [ask, setAsk] = useState<Ask>(null)
  const [busy, setBusy] = useState(false)
  const driving = useState('')
  const [copied, setCopied] = useState<string | null>(null)
  const cancel = async () => {
    setBusy(true)
    try { await actions.cancel(); setAsk(null) } catch (e) { setAsk({ kind: 'error', text: e instanceof Error ? e.message : String(e) }) } finally { setBusy(false) }
  }
  const runNext = () => actions.runNext?.().catch((e: unknown) => setAsk({ kind: 'error', text: e instanceof Error ? e.message : String(e) }))
  const copy = (command: string, how = 'Run it in a terminal, in your own checkout.') => void copyText(command).then(() => setCopied(`Copied. ${how}`), () => setCopied(`Could not copy. The command is: ${command}`))
  const of = (l: { id: string }): JobLine | undefined => byId.get(l.id)
  const sender: ChatSender = {
    text: async text => { setNote(null); const n = await actions.say(text); if (n) setNote(n); return { id: '' } },
    files: async () => { throw new Error('A job takes no files.') },
  }
  const quiet = 'm-0 text-xs text-muted-foreground'
  const after = (l: { id: string }): ReactNode => {
    const line = of(l)
    if (!line) return null
    const q = line.question
    const gap = line.kind !== 'task' ? null
      : !entries ? 'Reading what it did…'
        : terminal?.earlier && !log ? 'Its first steps are not shown here: only the newest are kept.'
          : log && ended ? (entries.length ? 'Its terminal was not recorded: this is only the short log it kept.' : 'What it said and did was not recorded.') : null
    if (!gap && !line.after && !(q && q.answer === undefined)) return null
    return (
      <>
        {gap && <p className={`${quiet} self-center text-center`} data-testid="job-gap">{gap}</p>}
        {q && q.answer === undefined && (ended ? <p className={quiet}>It ended before this was answered.</p> : <Answer q={q} send={t => actions.answer(q.id, t)} />)}
        {line.after && <WorkFold work={line.after} />}
      </>
    )
  }
  const footer = (l: { id: string; text: string }): ReactNode => {
    const line = of(l)
    if (line?.kind === 'task' && foldedText(line.text) !== null) return <Button type="button" variant="link" size="sm" className="h-auto min-h-8 p-0 text-xs" aria-expanded={whole} onClick={() => setWhole(w => !w)} data-testid="job-task-more">{whole ? 'Show less' : 'Show the whole task'}</Button>
    if (line?.message) return <span className={`text-xs ${line.message.state === 'refused' || line.message.state === 'unsure' ? 'text-warn' : 'text-muted-foreground'}`} data-testid={`job-message-${line.message.n}`}>{sessionMessageWords(line.message, ended, job.questions?.some(q => q.answer === undefined))}</span>
    if (!ended && line === lines.at(-1) && said.some(s => s.id === l.id)) return <span className="text-xs text-muted-foreground">It reads this at its next turn.</span>
    return null
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="job-page">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="m-0 text-lg leading-tight [overflow-wrap:anywhere]" data-testid="job-title"><span className="line-clamp-2">{title ?? titleOf(job.prompt, job.card?.id) ?? 'Job'}</span></h1>
          <p className="m-0 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground" data-testid="job-sub">
            <Badge variant={st.tone} data-testid="job-state">{st.text}</Badge>{!canSay(job) && !job.takeOver && openQuestions(job).length === 0 && <Badge variant="outline" data-testid="job-read-only">read only</Badge>}
            {agent && <span>a job of <Link to={botTabHref(agent, 'chat')}>{label}</Link></span>}
            <span data-testid="job-worker">on <Link to={computerHref(job.worker)}>{computerLabel(job.worker)}</Link></span>
            {dur && <span data-testid="job-duration">{ended ? 'took' : 'running'} {dur}</span>}
            {job.card && <Link to={taskHref(job.card.bot, job.card.id)} data-testid="job-card">card {job.card.id}</Link>}
          </p>
          {moved && <p className="m-0 mt-1 text-xs text-muted-foreground" data-testid="job-moved">{moved}</p>}
          {away && <p className="m-0 mt-1 text-xs text-warn">{away}</p>}
          {job.earlier?.map(e => <p key={e.run} className="m-0 mt-1 text-xs text-muted-foreground" data-testid="job-earlier">{count(e.commits, 'commit')} from run {e.run}, before {e.lost ? 'its worker was lost' : e.signIn ? 'its sign-in had expired' : 'its plan hit its limit'}, {e.commits === 1 ? 'is' : 'are'} kept apart.</p>)}
          {job.continues && <p className="m-0 mt-1 text-xs text-muted-foreground" data-testid="job-continues">Goes on from <Link to={jobHref(job.continues)}>{job.continues}</Link></p>}
          {!!job.continuedBy?.length && <p className="m-0 mt-1 flex flex-wrap gap-x-1.5 text-xs text-muted-foreground" data-testid="job-continued-by">Picked up by {job.continuedBy.map(id => <Link key={id} to={jobHref(id)}>{id}</Link>)}</p>}
          {copied && <p className="m-0 mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]" role="status" data-testid="job-copied">{copied}</p>}
          {job.reason && job.outcome !== 'done' && <p className="m-0 mt-1 text-xs text-warn [overflow-wrap:anywhere]" data-testid="job-reason">{job.reason}</p>}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="icon-lg" className="shrink-0 rounded-full text-muted-foreground max-lg:size-10" aria-label="Job menu" data-testid="job-menu-button"><EllipsisIcon aria-hidden /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52" data-testid="job-menu">
            {agent && <DropdownMenuItem asChild className="min-h-10 text-sm"><Link to={botTabHref(agent, 'chat')}>Go to {label}</Link></DropdownMenuItem>}
            {job.card && <DropdownMenuItem asChild className="min-h-10 text-sm"><Link to={taskHref(job.card.bot, job.card.id)}>Open its card</Link></DropdownMenuItem>}
            {job.bundle && !job.bundleExpired && <DropdownMenuItem className="min-h-10 text-sm" onSelect={() => copy(`seeyourai job fetch ${job.id}`)} data-testid="job-copy-fetch">Copy command for its commits</DropdownMenuItem>}
            {job.earlier?.map(e => <DropdownMenuItem key={e.run} className="min-h-10 text-sm" onSelect={() => copy(`seeyourai job fetch ${job.id} --run ${e.run}`)} data-testid="job-copy-earlier">Copy command for the commits of run {e.run}</DropdownMenuItem>)}
            {!!job.files?.length && <DropdownMenuItem className="min-h-10 text-sm" onSelect={() => copy(filesFetchCommand(job.id))} data-testid="job-copy-files">Copy command for its files</DropdownMenuItem>}
            {ended && pickable(job) && <DropdownMenuItem className="min-h-10 text-sm" onSelect={() => copy(pickUpCommand(job.id), 'Run it in a terminal, with what the new job should do in place of the dots.')} data-testid="job-copy-pick-up">Copy command to go on</DropdownMenuItem>}
            {job.status === 'queued' && job.firstInLine === false && !job.instance && !job.clone && <DropdownMenuItem className="min-h-10 text-sm" onSelect={() => void runNext()} data-testid="job-run-next">Run next</DropdownMenuItem>}
            {!ended && <DropdownMenuItem variant="destructive" className="min-h-10 text-sm" disabled={!!job.cancelRequested} onSelect={() => setAsk({ kind: 'cancel' })} data-testid="job-cancel">{job.cancelRequested ? 'Cancelling…' : 'Cancel this job…'}</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {job.clone ? (
        <p className="m-0 text-sm" data-testid="job-conversation">
          {agent ? <>This ran a clone. <Link to={cloneHref(agent, job.clone.id)} className="linkish">Open the clone's chat</Link></> : "This ran a clone. Its chat is on its agent's page."}
        </p>
      ) : (
        <>
          <ViewSwitch name="job" view={view} onView={onView} />
          {view === 'terminal' && (
            <JobTerminal job={job} state={terminal} entries={entries} log={log} error={terminalError} stop={actions.stopCommand} {...(fixed === undefined ? {} : { now: fixed })}>
              {job.terminal && actions.takeOver && <JobTakeOver job={job} mayDrive={!!terminal?.mayStop} actions={actions.takeOver} draft={driving} />}
            </JobTerminal>
          )}
          <div className={view === 'terminal' ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
            <ChatThread
              bot={agent || 'job'}
              thread={job.id}
              lines={lines}
              // A question that waits has its own box, right under it: one place to type.
              composer={canSay(job) && openQuestions(job).length === 0}
              readOnly={ended}
              sender={sender}
              ownEdits={false}
              links
              // A job is not its agent: nothing the agent does, or is asked, belongs in this thread, and its Stop is not here.
              caps={JOB_CAPS}
              interrupt={{ run: () => Promise.resolve({ ok: false, state: 'not supported' }), working: false }}
              youLabel="you"
              botLabel={agent ? `${label}'s job` : 'the job'}
              whoOf={l => of(l)?.who}
              formatText={l => (of(l)?.kind === 'task' && !whole ? foldedText(l.text) ?? l.text : l.text)}
              lineFooter={footer}
              rowAfter={after}
              composerNote={<>{note && <p className={`${quiet} px-1`} role="status">{note}</p>}<Now job={job} state={terminal} fixed={fixed} toTerminal={() => onView('terminal')} /></>}
              tail={<div className="flex flex-col gap-3 empty:hidden">{ended && <Made job={job} />}<Given job={job} now={now} /></div>}
            />
          </div>
        </>
      )}
      <AskDialog ask={ask} busy={busy} title="Cancel this job?" text={cancelJobQuestion(job.worker)} yes={() => void cancel()} yesLabel="Cancel job" noLabel="Keep it" close={() => setAsk(null)} testid="job-cancel-yes" />
    </div>
  )
}

const saidKey = (id: string): string => `sya:job-said:${id}`
/** What was typed to the job here: its record keeps no copy, so this tab does, until it is closed. */
function readSaid(id: string): Said[] {
  try { const v: unknown = JSON.parse(sessionStore()?.getItem(saidKey(id)) ?? '[]'); return Array.isArray(v) ? v as Said[] : [] } catch { return [] }
}

export function JobPage({ id }: { id: string }) {
  const [view, setView] = usePageView()
  const [live, setLive] = useState(true)
  const poll = usePoll(() => api.jobDetail(id), live ? 3_000 : 30_000, [id], true)
  const job = poll.data?.job
  useEffect(() => { if (job) setLive(!jobEnded(job)) }, [job?.status])
  const terminal = useJobTerminal(id, !!job?.terminal && !job.clone, live)
  const board = job?.card?.bot
  const cards = useSharedPoll<Board | null>(board ? `board:${board}` : 'board-off', () => (board ? api.board(board) : Promise.resolve(null)), 30_000)
  const title = job?.card && cards.data ? findCard(cards.data.tasks, job.card.id, cards.data.prefix, cards.data.prefixAliases)?.title : undefined
  const [said, setSaid] = useState(() => readSaid(id))
  // A clone that runs has a chat of its own: that is its page.
  const chat = job?.clone && job.agent && !jobEnded(job) ? cloneHref(job.agent, job.clone.id) : null
  useEffect(() => { if (chat) navigate(chat, { replace: true }) }, [chat])
  if (chat) return null
  if (!job) return poll.error ? <ErrorBox error={poll.error} /> : <Loading what="Opening the job" />
  const actions: JobActions = {
    answer: async (q, text) => { await api.answerJob(id, text, q); poll.reload() },
    say: async text => {
      const r = await api.sayJob(id, text)
      // The record keeps what goes into a cloud session, and how far it got.
      if (isCloudWorker(job.worker)) { poll.reload(); return undefined }
      const at = Date.now() + (terminal.state?.ahead ?? 0)
      // Added to what is there now: another message may have gone out while this one was on its way.
      const next = [...readSaid(id), { id: `said-${at}-${text.length}`, at, text }]
      try { sessionStore()?.setItem(saidKey(id), JSON.stringify(next)) } catch { /* only this page shows it, then */ }
      setSaid(s => [...s, next.at(-1)!])
      poll.reload()
      return r.queued ? r.note : undefined
    },
    cancel: async () => { await api.cancelJob(id); poll.reload() },
    runNext: async () => { await api.runNextJob(id); poll.reload() },
    stopCommand: async command => { await api.stopJobCommand(id, command); poll.reload() },
    takeOver: {
      start: async () => { await api.takeOverJob(id); poll.reload() },
      say: async text => { await api.takeOverSay(id, text); poll.reload() },
      stopTurn: async () => { await api.takeOverStop(id); poll.reload() },
      handBack: async () => { await api.handBackJob(id); poll.reload() },
    },
  }
  return <JobPageView job={job} events={poll.data?.events ?? NO_EVENTS} actions={actions} title={title} view={view} onView={setView} terminal={terminal.state} terminalError={terminal.error} said={said} />
}

const NO_EVENTS: readonly JobEventView[] = []
