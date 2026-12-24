// The learning section at the top of an agent's Memory tab, as a daily digest: a card "What I learned today" (the agent's own
// short message when it wrote one, three counts, and the decisions still waiting on the owner), then "Day by day": one
// collapsible card per local day, each line with Flag (or Restore once taken back). It reuses the accept / decline / keep /
// drop / flag / restore routes; the change queue and growth log are the only stores.
// Held text is outside input: it is drawn as a React text node with hidden characters spelled out, never as markup.
// The agent's digest is untrusted text too: only its **bold** pairs become <strong>, nothing else is markup.

import { Fragment, useReducer, useRef, useState } from 'react'
import { CheckIcon, LoaderCircleIcon } from 'lucide-react'
import { showHidden } from '../../brain/held-text.ts'
import type { LearnedRow, LearningDigest, OwnEditRow, ReviewRow } from '../../brain/learning-review-types.ts'
import { api } from '../api.ts'
import { fromLabel, lapsingWords, learnedFrom, sourceWords } from '../learning-words.ts'
export { fromLabel, sourceWords }
import { usePoll } from '../hooks.ts'
import { botLabel } from '../bot-identity.ts'
import { rowAnswers, type AnswerWords, type RowAnswer, type RowAnswers, type RowButton } from '../row-answers.ts'
import { heldAge } from '../held-memory.ts'
import { AskedNote, AskOnRow, NewVersion, SAY_IT } from '../brain/AskChanges.tsx'
import { ErrorBox } from './basics.tsx'
import { Fold } from './Fold.tsx'
import { Textarea } from './ui/textarea.tsx'
import { sha256Hex } from './TaughtCards.tsx'
import { Avatar, AvatarFallback } from './ui/avatar.tsx'
import { Button } from './ui/button.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible.tsx'

/** The trigger on a skill the nightly dream proposed from the agent's notes (brain-care/dream-skills.ts). */
const DREAM_SKILL = 'dream-skill'

export const kindLabel = (r: Pick<ReviewRow, 'kind' | 'state'> & { trigger?: string }): string =>
  r.state === 'quarantined' ? 'Held: from outside' : r.kind === 'instructions' ? 'Rule' : r.kind === 'skill' ? (r.trigger === DREAM_SKILL ? 'New skill proposed' : 'Skill') : 'Memory note'

/** A note's whole text without its header: the header's `name:` as a title, then the body. */
export function noteParts(text: string): { title: string | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { title: null, body: text }
  const name = /^name:\s*(.+)$/m.exec(m[1]!)?.[1]?.trim() ?? null
  return { title: name || null, body: text.slice(m[0].length).replace(/^\s+/, '') }
}

/** The local day, YYYY-MM-DD, so the history groups by the owner's own days. */
export const dayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const timeOf = (t: number): string => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** The pending request, in words: "Rewriting… (card HELP-4)". */
export const generalizingText = (g: { card: string }): string => `Rewriting… (card ${g.card})`

/** The pending revision, in words. */
export const revisingText = (g: { card: string }): string => `The Steward is revising it… (card ${g.card})`

/** "Revision 2 · your requests: shorter; add an example" (only from the second revision on). */
export const revisionLine = (g: { rev?: number; asks?: readonly string[] }): string | null =>
  g.rev && g.rev > 1 ? `Revision ${g.rev}${g.asks?.length ? ` · your requests: ${g.asks.join('; ')}` : ''}` : null

/** What a pressed button shows while its answer is on its way: the spinner and "Adding…" in place of its word. */
function Pressed({ answer, button, children }: { answer?: RowAnswer; button: RowButton; children: string }) {
  return answer?.phase === 'busy' && answer.button === button
    ? <><LoaderCircleIcon className="motion-safe:animate-spin" aria-hidden="true" />{answer.text}</>
    : <>{children}</>
}

/** The pressed button keeps its full strength while it works; the others on the row are dimmed. */
const lit = (answer: RowAnswer | undefined, button: RowButton): string => (answer?.phase === 'busy' && answer.button === button ? ' disabled:opacity-100' : '')

/** Decline · Change it… · Accept for a rewrite waiting on the owner. "Change it…" opens a box; sending it asks the Steward for another revision on the same card. */
export function RewriteDecision({ busy, answer, working, onDecline, onAccept, onChange, defaultOpen = false, defaultAsk = '' }: {
  busy?: boolean; answer?: RowAnswer; working?: boolean; onDecline?: () => void; onAccept?: () => void; onChange?: (ask: string) => void; defaultOpen?: boolean; defaultAsk?: string
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [ask, setAsk] = useState(defaultAsk)
  const off = busy || working
  return (
    <div className="flex flex-col gap-2 pt-1">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className={`min-h-11 flex-1${lit(answer, 'decline')}`} disabled={busy} onClick={onDecline} data-testid="review-decline"><Pressed answer={answer} button="decline">Decline</Pressed></Button>
        <Button variant="outline" className="min-h-11 flex-1" disabled={off || open} onClick={() => setOpen(true)} data-testid="review-change">Change it…</Button>
        <Button className={`min-h-11 flex-1${lit(answer, 'accept')}`} disabled={off} onClick={onAccept} data-testid="review-accept"><Pressed answer={answer} button="accept">Accept</Pressed></Button>
      </div>
      {open && (
        <div className="flex flex-col gap-2" data-testid="review-change-box">
          <label className="text-xs text-muted-foreground" htmlFor="review-change-ask">What should change? The Steward writes a new version from the original, and you see it here.</label>
          <Textarea id="review-change-ask" value={ask} maxLength={500} rows={2} onChange={e => setAsk(e.target.value)} className="text-sm" data-testid="review-change-ask" />
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => { setOpen(false); setAsk('') }} data-testid="review-change-cancel">Cancel</Button>
            <Button size="sm" disabled={off || !ask.trim()} onClick={() => { onChange?.(ask.trim()); setOpen(false); setAsk('') }} data-testid="review-change-send">Send to Steward</Button>
          </div>
        </div>
      )}
    </div>
  )
}

/** "Rewrite…", on a line that is already learned: opens a small box where the owner says what to change, then sends it to the Steward. */
export function RewriteAsk({ busy, onSend, testid, className = '' }: { busy?: boolean; onSend?: (ask: string) => void; testid: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const [ask, setAsk] = useState('')
  if (!open) return <Button variant="outline" size="sm" className={`self-start ${className}`} disabled={busy} onClick={() => setOpen(true)} data-testid={testid}>Rewrite…</Button>
  return (
    <div className="flex flex-col gap-2 pt-1" data-testid={`${testid}-box`}>
      <label className="text-xs text-muted-foreground" htmlFor={`${testid}-ask`}>What should change? Your Steward rewrites it, and you see the before and after.</label>
      <Textarea id={`${testid}-ask`} value={ask} maxLength={500} rows={2} placeholder={SAY_IT} onChange={e => setAsk(e.target.value)} className="text-sm" data-testid={`${testid}-ask`} />
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => { setOpen(false); setAsk('') }} data-testid={`${testid}-cancel`}>Cancel</Button>
        <Button size="sm" disabled={busy || !ask.trim()} onClick={() => { onSend?.(ask.trim()); setOpen(false); setAsk('') }} data-testid={`${testid}-send`}>Send to Steward</Button>
      </div>
    </div>
  )
}

export function ReviewRowView({ row, now, canRead = true, busy: off, answer, onSeen, full, onReadAll, onAccept, onDecline, onKeep, onDrop, askTo, onAsk, onRevise, reviseOpen, agent }: {
  row: ReviewRow; now?: number; canRead?: boolean; busy?: boolean
  /** What the owner's last press on this row is doing, did, or why it was refused. */
  answer?: RowAnswer
  /** The owner has read the refusal of a row that is not waiting any more. */
  onSeen?: () => void
  /** Whose it is, drawn before the tag (Home's feed lists every agent's). */
  agent?: React.ReactNode
  /** The whole text, once the owner opened it (a note or held change shows its first line until then). */
  full?: string
  onReadAll?: () => void
  onAccept?: () => void; onDecline?: () => void; onKeep?: () => void; onDrop?: () => void
  /** The agent that made it, and Ask for changes: rejects when the words could not be sent. */
  askTo?: string; onAsk?: (words: string) => Promise<void>
  /** Change it…: ask for another revision of a waiting rewrite. */
  onRevise?: (ask: string) => void; reviseOpen?: boolean
}) {
  // A rewrite waiting for the owner has its own Decline / Accept, even when it is outside text (it is shown in full, Before and After).
  const rewrite = row.generalizes !== undefined
  const busy = off || answer?.phase === 'busy'
  /** Answered, or not waiting any more: there is nothing left to press. */
  const over = answer?.phase === 'done' || answer?.gone === true
  const held = row.state === 'quarantined' && !rewrite
  const outsideText = row.state === 'quarantined'
  // A note is accepted whole: its first line is a preview. Held outside input is kept only after the owner has read all of it.
  const whole = row.kind === 'instructions' || full !== undefined || rewrite
  const shown = full ?? row.text
  // Only when the server's own check says so (`sorts`): the label alone never takes the warning away.
  const ownDay = row.outside === 'dream-own' && !!row.sorts
  const own = row.outside === 'agent' || ownDay
  const tag = rewrite ? "Rewritten as you asked" : held ? (ownDay ? "From the agent's own day · held" : own ? 'A job wrote this for its agent · held' : `⚠ ${fromOutside(row)} · held`) : row.kind === 'instructions' && row.trigger === 'agent' ? "I'd like a new rule" : kindLabel(row)
  return (
    <li className={`flex min-w-0 flex-col gap-1 rounded-lg border bg-card p-2.5 ${held ? 'border-warn/40' : 'border-line'}`} data-testid="review-row">
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
        {agent}
        <span className={`rounded-md px-1.5 py-px font-semibold ${held || outsideText ? 'bg-warn/10 text-warn' : 'bg-primary/10 text-primary'}`} data-testid="review-kind">{tag}</span>
        <span className="text-muted-foreground" data-testid="review-when">{heldAge(row.createdAt, now)}</span>
      </div>
      {shown !== null
        ? (() => {
            const { title, body } = noteParts(shown)
            const show = (t: string) => (outsideText ? showHidden(t) : t)
            return <>
              {rewrite && row.generalizes!.before !== null && <div className="min-w-0 text-sm break-words whitespace-pre-wrap text-muted-foreground line-through" data-testid="review-before"><span className="sr-only">Before: </span>{show(noteParts(row.generalizes!.before).body)}</div>}
              {rewrite && <div className="text-xs font-semibold text-muted-foreground">After</div>}
              {title && <div className="min-w-0 text-sm font-semibold break-words" data-testid="review-title">{show(title)}</div>}
              <div className="min-w-0 text-sm break-words whitespace-pre-wrap" data-testid="review-text">{show(body)}</div>
            </>
          })()
        : <div className="text-sm text-muted-foreground" data-testid="review-text">Turn on Require sign-in to read this.</div>}
      {rewrite && revisionLine(row.generalizes!) && <div className="min-w-0 text-xs break-words text-muted-foreground" data-testid="review-revision">{outsideText ? showHidden(revisionLine(row.generalizes!)!) : revisionLine(row.generalizes!)}</div>}
      {rewrite && !!row.generalizes!.earlier?.length && (
        <Collapsible data-testid="review-earlier">
          <CollapsibleTrigger className="text-xs text-muted-foreground underline" data-testid="review-earlier-toggle">Earlier revisions ({row.generalizes!.earlier.length})</CollapsibleTrigger>
          <CollapsibleContent>
            <ol className="m-0 mt-1 flex list-decimal flex-col gap-1 pl-5 text-xs text-muted-foreground">{row.generalizes!.earlier.map((t, i) => <li key={i} className="break-words whitespace-pre-wrap" data-testid="review-earlier-item">{outsideText ? showHidden(t) : t}</li>)}</ol>
          </CollapsibleContent>
        </Collapsible>
      )}
      {row.generalizing && <div className="text-xs text-muted-foreground" data-testid="review-generalizing">{rewrite ? revisingText(row.generalizing) : generalizingText(row.generalizing)}</div>}
      {!over && !held && !whole && shown !== null && onReadAll && <Button variant="link" size="sm" className="h-auto min-h-0 self-start p-0" disabled={busy} onClick={onReadAll} data-testid="review-read-all">Read all of it</Button>}
      {row.why && <div className="text-xs text-muted-foreground" data-testid="review-why">Why: {held ? showHidden(row.why) : row.why}</div>}
      <div className="text-xs text-muted-foreground" data-testid="review-from">From: {fromLabel(row)}</div>
      {row.waits && !over && <div className="text-xs text-muted-foreground" data-testid="review-waits">Waits because: {held ? showHidden(row.waits) : row.waits}</div>}
      {!over && held && !whole && shown !== null && <div className="text-xs text-muted-foreground" data-testid="review-keep-hint">{own ? 'Read all of it, then keep it in its memory or drop it.' : 'Outside text. Read all of it before you keep it: it came from outside.'}</div>}
      {!over && row.revised && <NewVersion revised={{ ...row.revised, at: new Date(row.revised.at).toISOString() }} text={row.revised.after} now={now} whole={false} />}
      {!over && row.asked && askTo && <AskedNote agent={askTo} asked={{ ...row.asked, at: new Date(row.asked.at).toISOString() }} now={now} />}
      {!over && row.askable && canRead && askTo && onAsk && <AskOnRow agent={askTo} again={!!row.asked} busy={busy} onSend={onAsk} />}
      <span className="sr-only" role="status" data-testid="review-status">{answer && answer.phase !== 'refused' ? answer.text : ''}</span>
      {answer?.phase === 'done' && <div className="flex min-h-11 items-center gap-2 pt-1 text-sm font-medium text-ok" aria-hidden="true" data-testid="review-done"><CheckIcon className="size-4 shrink-0" />{answer.text}</div>}
      {answer?.phase === 'refused' && <div className="mt-1 min-w-0 rounded-md border border-warn/40 bg-warn/10 px-2.5 py-2 text-sm break-words" role="alert" data-testid="review-refused">{answer.text}{!answer.gone && answer.next ? ` ${answer.next}` : ''}</div>}
      {answer?.gone && <Button variant="outline" className="min-h-11" onClick={onSeen} data-testid="review-seen">OK, hide this</Button>}
      {!over && rewrite && !outsideText && canRead && <RewriteDecision busy={busy} answer={answer} working={!!row.generalizing} onDecline={onDecline} onAccept={onAccept} onChange={onRevise} defaultOpen={reviseOpen} />}
      {!over && !(rewrite && !outsideText) && ((held || (rewrite && outsideText)) ? canRead : true) && (
        <div className="flex gap-2 pt-1">
          {held && !whole && shown !== null && onReadAll && <Button variant="outline" className="min-h-11 flex-1" disabled={busy} onClick={onReadAll} data-testid="review-read-all">Read it</Button>}
          <Button variant={held ? 'destructive' : 'outline'} className={`min-h-11 flex-1${lit(answer, held ? 'drop' : 'decline')}`} disabled={busy} onClick={held ? onDrop : onDecline} data-testid={held ? 'review-drop' : 'review-decline'}><Pressed answer={answer} button={held ? 'drop' : 'decline'}>{held ? 'Drop' : 'Decline'}</Pressed></Button>
          <Button className={`min-h-11 flex-1${lit(answer, held ? 'keep' : 'accept')}`} disabled={busy || (held && !whole)} title={held && !whole ? 'Read all of it first' : undefined} onClick={held ? onKeep : onAccept} data-testid={held ? 'review-keep' : 'review-accept'}><Pressed answer={answer} button={held ? 'keep' : 'accept'}>{held ? 'Keep' : 'Accept'}</Pressed></Button>
        </div>
      )}
    </li>
  )
}

/** "From a mail" / "From outside": where held text came from, in words. */
const fromOutside = (r: Pick<ReviewRow, 'source' | 'trigger'>): string => { const w = sourceWords(r.source); return w ? `From ${w.split(',')[0]}` : 'From outside' }

// ------------------------------------------------------------------ the digest card

/** The agent's text with only its **bold** pairs marked up: every piece is a React text node, never HTML. */
export function boldParts(text: string): { text: string; bold: boolean }[] {
  return text.split('**').map((t, i) => ({ text: t, bold: i % 2 === 1 })).filter(p => p.text !== '')
}
const Bold = ({ text }: { text: string }) => <>{boldParts(text).map((p, i) => p.bold ? <strong key={i} className="font-semibold text-foreground">{p.text}</strong> : <Fragment key={i}>{p.text}</Fragment>)}</>

const noPeriod = (t: string): string => t.trim().replace(/[.\s]+$/, '')
/** What was saved on a day: not taken back, not an undo. */
const savedOf = (rows: readonly LearnedRow[]): LearnedRow[] => rows.filter(r => !r.flagged && r.how !== 'undone')

/** The page's own one-line summary, built without a model, for a day with no digest. */
export function fallbackSummary(today: readonly LearnedRow[]): string {
  const saved = savedOf(today)
  if (saved.length === 0) return 'I have not saved anything today.'
  const rest = saved.length - 3
  return `Today I saved ${saved.length} ${saved.length === 1 ? 'thing' : 'things'}: ${saved.slice(0, 3).map(r => summaryItem(r.text)).join('; ')}${rest > 0 ? `; and ${rest} more` : ''}.`
}

/** One saved line as it reads in the summary: its first line only, cut at a word near 80 characters. */
export function summaryItem(text: string, max = 80): string {
  const line = noPeriod(text.trim().split('\n')[0] ?? '')
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const at = cut.lastIndexOf(' ')
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/, '')}…`
}

export function DigestCard({ agent, digest: sent, learned, review, now, children, sorting, lapsing }: {
  agent: string; digest: LearningDigest | null | undefined; learned: readonly LearnedRow[]; review: readonly ReviewRow[]; now: number; children?: React.ReactNode
  /** The rows of the held notes the agent sorts itself: folded, and not counted in "need you". */
  sorting?: React.ReactNode
  /** The rows of the held notes nobody has to decide: one closed fold, in neither count. */
  lapsing?: React.ReactNode
}) {
  const today = dayOf(now)
  // The daemon's day and the browser's day can differ: a message for another day is not shown as today's.
  const digest = sent && sent.day === today ? sent : null
  const mine = learned.filter(r => dayOf(r.at) === today)
  const saved = savedOf(mine)
  const theirs = review.filter(r => r.sorts).length
  const lapse = lapsingWords(review.filter(r => r.lapses))
  const need = review.filter(r => !r.sorts && !r.lapses).length
  const when = digest ? `updated ${timeOf(digest.at)}` : ''
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5" aria-label="What I learned today" data-testid="learning-digest">
      <div className="flex items-center gap-2.5">
        <Avatar><AvatarFallback className="bg-primary/20 font-bold text-primary">{agent.slice(0, 1).toLowerCase()}</AvatarFallback></Avatar>
        <div className="min-w-0">
          <h2 className="m-0 text-sm font-semibold">What I learned today</h2>
          <div className="text-xs text-muted-foreground" data-testid="digest-when">{dayHeading(today)}{when && ` · ${when}`}</div>
        </div>
      </div>
      <p className="m-0 text-base leading-relaxed break-words text-foreground/90" data-testid="digest-summary" data-source={digest ? 'agent' : 'page'}>{digest ? <Bold text={digest.text} /> : fallbackSummary(mine)}</p>
      <div className="flex gap-2" data-testid="digest-stats">
        <Stat n={saved.length} label="saved" testid="stat-saved" />
        <Stat n={saved.filter(r => r.kind === 'instructions').length} label="rules" testid="stat-rules" />
        <Stat n={need} label="need you" testid="stat-need" hot={need > 0} />
      </div>
      {need > 0 && (
        <div className="flex flex-col gap-2 border-t border-primary/20 pt-3" data-testid="digest-decisions">
          <div className="text-sm text-muted-foreground">{need === 1 ? '1 thing I didn\'t save on my own:' : `${need} things I didn't save on my own:`}</div>
          {children}
        </div>
      )}
      {theirs > 0 && (
        <Fold testid="digest-sorting" label={<><strong className="font-semibold">{theirs} {theirs === 1 ? 'note' : 'notes'}</strong> your agent can sort itself</>}>{sorting}</Fold>
      )}
      {lapse && <Fold testid="digest-lapsing" label={<><strong className="font-semibold">{lapse.count}</strong>{lapse.tail}</>}>{lapsing}</Fold>}
    </section>
  )
}

function Stat({ n, label, testid, hot }: { n: number; label: string; testid: string; hot?: boolean }) {
  return (
    <div className="flex-1 rounded-lg bg-background/60 px-2 py-1.5" data-testid={testid}>
      <div className={`text-lg leading-tight font-bold ${hot ? 'text-primary' : ''}`}>{n}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  )
}

// ------------------------------------------------------------------ day by day

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** "Today", "Yesterday", or "Mon 12-14" for a local day YYYY-MM-DD. */
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Today'
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number]
  if (dayOf(new Date(ty, tm - 1, td - 1).getTime()) === day) return 'Yesterday'
  return `${WEEKDAYS[new Date(y, m - 1, d).getDay()]} ${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
/** The heading of the digest card: "Wed 12-16". */
const dayHeading = (day: string): string => { const [y, m, d] = day.split('-').map(Number) as [number, number, number]; return `${WEEKDAYS[new Date(y, m - 1, d).getDay()]} ${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` }

/** Where a learned line came from, in words, with why and when: "From your web chat, 12-15 · you corrected it twice · 9:12 AM". */
export function learnedSource(r: LearnedRow): string {
  const from = learnedFrom(r)
  return [from, r.why, timeOf(r.at)].filter(Boolean).join(' · ')
}

export interface DayGroup { day: string; rows: LearnedRow[] }
/** The rows (newest first) grouped by local day, newest day first. */
export function groupDays(rows: readonly LearnedRow[]): DayGroup[] {
  const days: DayGroup[] = []
  for (const r of rows) {
    const day = dayOf(r.at)
    const last = days[days.length - 1]
    if (last && last.day === day) last.rows.push(r); else days.push({ day, rows: [r] })
  }
  return days
}

/** "5 saved · 1 taken back". */
export function dayCounts(rows: readonly LearnedRow[]): string {
  const saved = savedOf(rows).length, back = rows.filter(r => r.flagged).length, undone = rows.filter(r => r.how === 'undone').length
  return [`${saved} saved`, back ? `${back} taken back` : '', undone ? `${undone} undone` : ''].filter(Boolean).join(' · ')
}
/** At most about `n` characters, cut after a whole word, with the ellipsis after it. */
export const shorten = (t: string, n = 30): string => {
  const s = noPeriod(t)
  if (s.length <= n) return s
  const cut = s.slice(0, n + 1)
  const sp = cut.lastIndexOf(' ')
  // A first word longer than the limit has no boundary to cut at: keep it whole rather than split it.
  const end = sp > 0 ? sp : (s.indexOf(' ') > 0 ? s.indexOf(' ') : s.length)
  const head = s.slice(0, end).replace(/[\s,;:.\-–]+$/, '')
  return end >= s.length ? s : `${head}…`
}
/** The first few lines of a day, short. */
export function dayGist(rows: readonly LearnedRow[]): string {
  const list = savedOf(rows)
  return list.slice(0, 3).map(r => shorten(r.text)).join(', ') + (list.length > 3 ? ` +${list.length - 3} more` : '')
}

export function LearnedRowView({ r, busy, onFlag, onRestore, onGeneralize }: { r: LearnedRow; busy?: boolean; onFlag?: (r: LearnedRow) => void; onRestore?: (r: LearnedRow) => void; onGeneralize?: (r: LearnedRow, ask: string) => void }) {
  const back = !!r.flagged
  return (
    <li className="flex min-w-0 items-start gap-2.5 px-3 py-2" data-testid="learned-row">
      <span className={`mt-px grid size-[22px] shrink-0 place-items-center rounded-md text-xs font-bold ${back ? 'bg-muted text-dim' : r.kind === 'instructions' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`} data-testid="learned-chip">{r.kind === 'instructions' ? 'R' : 'N'}</span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className={`min-w-0 text-sm break-words${back ? ' line-through text-dim' : ''}`} data-testid="learned-text">{r.how === 'promoted' ? showHidden(r.text) : r.text}</span>
        <span className="text-xs break-words text-dim" data-testid="learned-source">{back ? `You took this back${r.flaggedAt ? ` at ${timeOf(r.flaggedAt)}` : ''}` : learnedSource(r)}</span>
        {r.said && !back && <span className="text-xs break-words text-dim" data-testid="learned-said">You said: “{showHidden(r.said.text)}”</span>}
        {r.generalizing && !back && <span className="text-xs text-muted-foreground" data-testid="learned-generalizing">{generalizingText(r.generalizing)}</span>}
        {r.generalizable && !r.generalizing && !back && <RewriteAsk busy={busy} onSend={ask => onGeneralize?.(r, ask)} testid="learned-generalize" />}
      </div>
      {r.flaggable && !back && <Button variant="outline" size="sm" className="shrink-0" disabled={busy} onClick={() => onFlag?.(r)} data-testid="learned-flag">{r.byAgent || r.said ? 'Undo' : 'Flag'}</Button>}
      {back && r.restorable && <Button variant="outline" size="sm" className="shrink-0 font-semibold text-primary" disabled={busy} onClick={() => onRestore?.(r)} data-testid="learned-restore">Restore</Button>}
    </li>
  )
}

function DayCard({ g, today, open, busy, onFlag, onRestore, onGeneralize }: { g: DayGroup; today: string; open: boolean; busy?: string | null; onFlag?: (r: LearnedRow) => void; onRestore?: (r: LearnedRow) => void; onGeneralize?: (r: LearnedRow, ask: string) => void }) {
  const rules = g.rows.filter(r => r.kind === 'instructions')
  const notes = g.rows.filter(r => r.kind !== 'instructions')
  const group = (title: string, rows: LearnedRow[]) => rows.length > 0 && (
    <div>
      <h4 className="m-0 px-3 pt-2.5 pb-0.5 text-xs font-semibold text-dim" data-testid="learned-group">{title}</h4>
      <ul className="m-0 flex list-none flex-col p-0">{rows.map(r => <LearnedRowView key={r.id} r={r} busy={busy === r.id} onFlag={onFlag} onRestore={onRestore} onGeneralize={onGeneralize} />)}</ul>
    </div>
  )
  return (
    <Collapsible defaultOpen={open} className="overflow-hidden rounded-xl border bg-card" data-testid="learned-day-card">
      <CollapsibleTrigger className="flex w-full min-w-0 flex-col gap-0.5 px-3 py-3 text-left" data-testid="learned-day">
        <span className="flex items-baseline justify-between gap-2"><span className="font-semibold" data-testid="learned-day-name">{dayLabel(g.day, today)}</span><span className="text-xs text-muted-foreground" data-testid="learned-day-counts">{dayCounts(g.rows)}</span></span>
        <span className="truncate text-sm text-muted-foreground" data-testid="learned-day-gist">{dayGist(g.rows)}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t pb-1">
        {group('Rules I follow now', rules)}
        {group("Things I'll remember", notes)}
      </CollapsibleContent>
    </Collapsible>
  )
}

export const RECENT_DAYS = 3

export function DayByDay({ rows, now, busy, onFlag, onRestore, onGeneralize }: { rows: LearnedRow[]; now: number; busy?: string | null; onFlag?: (r: LearnedRow) => void; onRestore?: (r: LearnedRow) => void; onGeneralize?: (r: LearnedRow, ask: string) => void }) {
  const [all, setAll] = useState(false)
  const today = dayOf(now)
  const days = groupDays(rows)
  const shown = all ? days : days.slice(0, RECENT_DAYS)
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label="Day by day" data-testid="learned">
      <h2 className="m-0 text-xs font-semibold text-muted-foreground">Day by day</h2>
      {days.length === 0 && <div className="text-sm text-muted-foreground" data-testid="learned-empty">Nothing learned yet.</div>}
      <div className="flex flex-col gap-2" data-testid="learned-list">
        {shown.map(g => <DayCard key={g.day} g={g} today={today} open={g.day === today} busy={busy} onFlag={onFlag} onRestore={onRestore} onGeneralize={onGeneralize} />)}
      </div>
      {!all && days.length > RECENT_DAYS && <Button variant="ghost" size="sm" className="self-center text-muted-foreground" onClick={() => setAll(true)} data-testid="learned-earlier">Earlier days</Button>}
    </section>
  )
}

/** Words before the name: a note and a schedule say what they are; SOUL.md and the instructions file are named by their file. */
const OWN_LABEL: Record<OwnEditRow['kind'], string> = { note: 'memory note ', soul: '', instructions: '', schedule: 'schedule ', skill: 'skill ' }
const OWN_OP: Record<OwnEditRow['op'], string> = { added: 'Added', changed: 'Changed', removed: 'Removed' }

/** One file the agent wrote straight into its own brain: what, when, with Flag and Undo (Undo only while a copy of the old file is kept). */
export function OwnEditRowView({ r, busy, onFlag, onUndo }: { r: OwnEditRow; busy?: boolean; onFlag?: (r: OwnEditRow) => void; onUndo?: (r: OwnEditRow) => void }) {
  return (
    <li className="flex min-w-0 items-start gap-2.5 px-3 py-2" data-testid="own-edit-row">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={`min-w-0 text-sm break-words${r.undone ? ' line-through text-dim' : ''}`} data-testid="own-edit-text">{OWN_OP[r.op]} {OWN_LABEL[r.kind]}<span className="font-medium">{r.kind === 'schedule' ? r.name.replace(/^schedules\//, '').replace(/\.md$/, '') : r.name}</span>{r.summary ? `: ${r.summary}` : ''}</span>
        <span className="text-xs break-words text-dim" data-testid="own-edit-meta">{r.undone ? `You undid this${r.undoneAt ? ` at ${timeOf(r.undoneAt)}` : ''}` : `${dayOf(r.at)} · ${timeOf(r.at)}${r.flagged ? ' · flagged' : ''}${!r.undoable ? ' · no copy kept, cannot undo' : ''}`}</span>
      </div>
      {!r.undone && !r.flagged && <Button variant="outline" size="sm" className="shrink-0" disabled={busy} onClick={() => onFlag?.(r)} data-testid="own-edit-flag">Flag</Button>}
      {!r.undone && r.undoable && <Button variant="outline" size="sm" className="shrink-0 font-semibold text-primary" disabled={busy} onClick={() => onUndo?.(r)} data-testid="own-edit-undo">Undo</Button>}
    </li>
  )
}

/** "Changed by the agent": what it wrote into its own brain directly (memory notes, SOUL.md, instructions, schedules, skills), newest first. Nothing when there is none. */
export function OwnEdits({ rows, busy, onFlag, onUndo }: { rows: readonly OwnEditRow[]; busy?: string | null; onFlag?: (r: OwnEditRow) => void; onUndo?: (r: OwnEditRow) => void }) {
  if (rows.length === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label="Changed by the agent" data-testid="own-edits">
      <h2 className="m-0 text-xs font-semibold text-muted-foreground">Changed by the agent</h2>
      <ul className="m-0 flex list-none flex-col divide-y overflow-hidden rounded-xl border bg-card p-0" data-testid="own-edit-list">
        {rows.slice(0, 20).map(r => <OwnEditRowView key={r.id} r={r} busy={busy === r.id} onFlag={onFlag} onUndo={onUndo} />)}
      </ul>
    </section>
  )
}

type Act = (id: string, run: () => Promise<unknown>, words?: AnswerWords) => Promise<void>

/** The words of one press on one row, naming the agent as the page does. */
export function answerWords(bot: string, r: Pick<ReviewRow, 'kind' | 'generalizes' | 'removes'>, button: RowButton): AnswerWords {
  const place = `${botLabel(bot)}'s ${r.kind === 'instructions' ? 'instructions' : r.kind === 'skill' ? 'skills' : 'memory'}`
  const say = (doing: string, done: string, failed: string): AnswerWords => ({ button, doing, failed, done: res => ((res as { already?: boolean } | null)?.already ? `Already in ${place}` : done) })
  if (button === 'decline') return say('Declining…', 'Declined', 'Not declined')
  if (button === 'drop') return say('Dropping…', 'Dropped', 'Not dropped')
  if (button === 'keep') return say('Keeping…', `Kept in ${place}`, 'Not kept')
  if (r.generalizes) return say('Replacing…', `Replaced in ${place}`, 'Not replaced')
  if (r.removes) return say('Removing…', `Removed from ${place}`, 'Not removed')
  return say('Adding…', `Added to ${place}`, 'Not added')
}

/** Every waiting row's own answer (row-answers.ts), drawn again when one changes. */
export function useRowAnswers<R>(keyOf: (r: R) => string, reload: () => void): RowAnswers<R> {
  const [, changed] = useReducer((n: number) => n + 1, 0)
  const latest = useRef(reload)
  latest.current = reload
  const made = useRef<RowAnswers<R> | null>(null)
  return (made.current ??= rowAnswers<R>({ keyOf, changed, reload: () => latest.current() }))
}

/** Where a row's whole text is kept once read: under its version, so one that was opened is never shown for a newer one. */
export const wholeKey = (row: string, version = 1): string => `${row} ${version}`

/** The buttons of one waiting row, on the same owner-only routes as the Memory tab. `act` runs one and reloads; `onFull` keeps the whole text once read, with the version it is. */
export function reviewHandlers(bot: string, r: ReviewRow, act: Act, onFull: (id: string, content: string, version?: number) => void) {
  return {
    onAccept: () => void act(r.id, r.generalizes ? () => api.acceptRewrite(bot, r.id) : r.kind === 'instructions'
      // The yes is to the words on this row, so they are what is hashed, never what the record says by now.
      ? async () => api.acceptTaught(bot, r.id, { contentHash: await sha256Hex(r.text ?? ''), fileHash: (await api.changeOf(bot, r.id)).change.fileHash ?? '' })
      : () => api.acceptNote(bot, r.id, r.contentHash), answerWords(bot, r, 'accept')),
    onDecline: () => void act(r.id, () => (r.generalizes ? api.declineRewrite(bot, r.id) : api.declineTaught(bot, r.id)), answerWords(bot, r, 'decline')),
    askTo: bot,
    // The box says itself why the words were not sent, and keeps them, so the row has no refusal of its own to show.
    onAsk: (words: string) => new Promise<void>((sent, failed) => void act(r.id, () => api.brain.ask({ agent: bot, id: r.id, version: r.askable?.version ?? '' }, words).then(() => sent(), failed))),
    onRevise: (ask: string) => void act(r.id, () => api.reviseRewrite(bot, r.id, ask)),
    onKeep: () => void act(r.id, () => api.keepHeld(bot, r.id), answerWords(bot, r, 'keep')),
    onDrop: () => void act(r.id, () => api.dropHeld(bot, r.id), answerWords(bot, r, 'drop')),
    onReadAll: () => void act(r.id, async () => {
      if (r.state === 'quarantined') return onFull(r.id, (await api.heldText(bot, r.id)).content)
      const { change } = await api.changeOf(bot, r.id)
      onFull(r.id, change.content, change.revised?.n)
    }),
  }
}

export function LearningReview({ bot }: { bot: string }) {
  const data = usePoll(() => api.learningReview(bot), 15_000, [bot])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [full, setFull] = useState<Record<string, string>>({})
  const answers = useRowAnswers<ReviewRow>(r => r.id, data.reload)
  if (data.error && !data.data) return <section aria-label="Learning" data-testid="learning-review"><ErrorBox error={`Could not load what is waiting: ${data.error}`} /></section>
  if (!data.data) return null
  const { learned, canReadHeld } = data.data
  const review = answers.rows(data.data.review)
  const digests = data.data.digests ?? (data.data.digest ? [data.data.digest] : [])
  const act = async (id: string, run: () => Promise<unknown>) => {
    setBusy(id); setError(null)
    try { await run(); data.reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(null) }
  }
  const now = Date.now()
  const row = (r: ReviewRow) => (
    <ReviewRowView key={r.id} row={r} canRead={canReadHeld} answer={answers.of(r.id)} onSeen={() => answers.dismiss(r.id)} full={full[wholeKey(r.id, r.revised?.number)]}
      {...reviewHandlers(bot, r, answers.act, (id, content, version) => setFull(f => ({ ...f, [wholeKey(id, version)]: content })))} />
  )
  return (
    <div className="flex flex-col gap-4 pb-2" data-testid="learning">
      {error && <ErrorBox error={error} />}
      <DigestCard agent={bot} digest={digests.find(d => d.day === dayOf(now)) ?? null} learned={learned} review={review} now={now}
        sorting={<ul className="m-0 grid list-none grid-cols-1 gap-2 p-0" data-testid="review-sorting">{review.filter(r => r.sorts).map(row)}</ul>}
        lapsing={<ul className="m-0 grid list-none grid-cols-1 gap-2 p-0" data-testid="review-lapsing">{review.filter(r => r.lapses).map(row)}</ul>}>
        <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0" data-testid="review-list">{review.filter(r => !r.sorts && !r.lapses).map(row)}</ul>
      </DigestCard>
      <OwnEdits rows={data.data.ownEdits ?? []} busy={busy} onFlag={r => void act(r.id, () => api.flagOwnEdit(bot, r.id))} onUndo={r => void act(r.id, () => api.undoOwnEdit(bot, r.id))} />
      <DayByDay rows={learned} now={now} busy={busy} onFlag={r => void act(r.id, () => api.flagLearned(bot, r.id))} onRestore={r => void act(r.id, () => api.restoreLearned(bot, r.id))} onGeneralize={(r, ask) => void act(r.id, () => api.generalizeLearned(bot, r.id, ask))} />
    </div>
  )
}
