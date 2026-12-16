// "To review" and "How it learned", at the top of an agent's Memory tab: every brain change waiting on the owner (a taught
// rule, a memory note, a line held from outside input), each with why it was added and where it came from, and a plain
// history of what was accepted. It reuses the accept / decline / keep / drop routes; the queue is the only store.
// Held text is outside input: it is drawn as a React text node with hidden characters spelled out, never as markup.

import { useState } from 'react'
import { showHidden } from '../../lib/jobs/held-text.ts'
import type { LearnedRow, ReviewRow } from '../../lib/jobs/learning-review-types.ts'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { heldAge } from '../held-memory.ts'
import { ErrorBox } from './basics.tsx'
import { Section } from './Section.tsx'
import { sha256Hex } from './TaughtCards.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'

export const kindLabel = (r: Pick<ReviewRow, 'kind' | 'state'>): string =>
  r.state === 'quarantined' ? 'Held: from outside' : r.kind === 'instructions' ? 'Rule' : r.kind === 'skill' ? 'Skill' : 'Memory note'

/** A dream's citation ("web:main#a1 2026-12-01", "mail:m7", "telegram:#4 2026-12-02 +2 more") in words: "your web chat, 12-01". */
export function sourceWords(source: string): string {
  const first = source.split(',')[0]!.trim()
  if (!first) return ''
  const day = /(\d{4})-(\d{2})-(\d{2})/.exec(first)
  const kind = first.split(':')[0]
  const what = kind === 'mail' ? 'a mail' : kind === 'telegram' ? 'your Telegram chat' : kind === 'board' ? 'the board' : kind === 'job' ? 'a job' : first.includes('#') ? 'your web chat' : ''
  if (!what) return ''
  const more = source.includes(',') || / \+\d+ more$/.test(source) ? ' and more' : ''
  return `${what}${day ? `, ${day[2]}-${day[3]}` : ''}${more}`
}

/** A note's whole text without its header: the header's `name:` as a title, then the body. */
export function noteParts(text: string): { title: string | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { title: null, body: text }
  const name = /^name:\s*(.+)$/m.exec(m[1]!)?.[1]?.trim() ?? null
  return { title: name || null, body: text.slice(m[0].length).replace(/^\s+/, '') }
}

/** Where a line came from, in words (there is no job page to link to yet, so a job shows as its id). */
export function fromLabel(r: { trigger: string; source: string; outside?: string | null }): string {
  switch (r.trigger) {
    case 'owner:/learn': return 'you, with /learn'
    case 'agent': return 'the agent'
    case 'undo': return 'an undo'
    case 'dream-owner': return `dreaming, from ${sourceWords(r.source) || 'your chat'}`
    case 'dream-outside': { const w = sourceWords(r.source); return w ? `dreaming, from ${w} (outside input)` : 'dreaming, from outside input' }
    case 'job': return `job ${r.source.slice(4)}${r.outside ? `, working on outside input (${r.outside})` : ''}`
    default: return r.trigger
  }
}

/** The local day, YYYY-MM-DD, so the history groups by the owner's own days. */
export const dayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const timeOf = (t: number): string => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function ReviewRowView({ row, now, canRead = true, busy, full, onReadAll, onAccept, onDecline, onKeep, onDrop }: {
  row: ReviewRow; now?: number; canRead?: boolean; busy?: boolean
  /** The whole text, once the owner opened it (a note or held change shows its first line until then). */
  full?: string
  onReadAll?: () => void
  onAccept?: () => void; onDecline?: () => void; onKeep?: () => void; onDrop?: () => void
}) {
  const held = row.state === 'quarantined'
  // A note is accepted whole: its first line is a preview. Held outside input is kept only after the owner has read all of it.
  const whole = row.kind === 'instructions' || full !== undefined
  const shown = full ?? row.text
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-md border p-3" data-testid="review-row">
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
        <Badge variant="outline" data-testid="review-kind">{kindLabel(row)}</Badge>
        <span className="text-muted-foreground" data-testid="review-when">{heldAge(row.createdAt, now)}</span>
      </div>
      {shown !== null
        ? (() => {
            const { title, body } = noteParts(shown)
            const show = (t: string) => (held ? showHidden(t) : t)
            return <>
              {title && <div className="min-w-0 text-sm font-medium break-words" data-testid="review-title">{show(title)}</div>}
              <div className="min-w-0 text-sm break-words whitespace-pre-wrap" data-testid="review-text">{show(body)}</div>
            </>
          })()
        : <div className="text-sm text-muted-foreground" data-testid="review-text">Turn on Require sign-in to read this.</div>}
      {!whole && shown !== null && onReadAll && <Button variant="link" size="sm" className="h-auto min-h-0 self-start p-0" disabled={busy} onClick={onReadAll} data-testid="review-read-all">Read all of it</Button>}
      {row.why && <div className="text-xs text-muted-foreground" data-testid="review-why">Why: {held ? showHidden(row.why) : row.why}</div>}
      <div className="text-xs text-muted-foreground" data-testid="review-from">From: {fromLabel(row)}</div>
      {held && !whole && shown !== null && <div className="text-xs text-muted-foreground" data-testid="review-keep-hint">Read all of it before you keep it: it came from outside.</div>}
      {(held ? canRead : true) && (
        <div className="flex gap-2 pt-1">
          <Button className="min-h-11 flex-1" disabled={busy || (held && !whole)} title={held && !whole ? 'Read all of it first' : undefined} onClick={held ? onKeep : onAccept} data-testid={held ? 'review-keep' : 'review-accept'}>{held ? 'Keep' : 'Accept'}</Button>
          <Button variant={held ? 'destructive' : 'outline'} className="min-h-11 flex-1" disabled={busy} onClick={held ? onDrop : onDecline} data-testid={held ? 'review-drop' : 'review-decline'}>{held ? 'Drop' : 'Decline'}</Button>
        </div>
      )}
    </li>
  )
}

export function LearnedList({ rows, busy, onFlag }: { rows: LearnedRow[]; busy?: string | null; onFlag?: (r: LearnedRow) => void }) {
  if (rows.length === 0) return <div className="text-sm text-muted-foreground" data-testid="learned-empty">Nothing learned yet.</div>
  const days: { day: string; rows: LearnedRow[] }[] = []
  for (const r of rows) {
    const day = dayOf(r.at)
    const last = days[days.length - 1]
    if (last && last.day === day) last.rows.push(r); else days.push({ day, rows: [r] })
  }
  return (
    <div className="flex flex-col gap-3" data-testid="learned-list">
      {days.map(d => (
        <div key={d.day} className="flex flex-col gap-1">
          <h3 className="m-0 text-xs font-semibold text-dim" data-testid="learned-day">{d.day}</h3>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {d.rows.map(r => (
              <li key={r.id} className="flex min-w-0 items-start gap-2 text-sm" data-testid="learned-row">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className={`min-w-0 break-words${r.flagged ? ' line-through text-muted-foreground' : ''}`} data-testid="learned-text">{r.how === 'promoted' ? showHidden(r.text) : r.text}</span>
                  <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span>from {fromLabel({ trigger: r.from, source: '' })} · {r.how === 'promoted' ? 'kept' : r.how} {timeOf(r.at)}</span>
                    {r.auto && !r.flagged && <Badge variant="outline" data-testid="learned-auto">auto</Badge>}
                    {r.flagged && <Badge variant="outline" data-testid="learned-flagged">flagged</Badge>}
                  </span>
                </div>
                {r.flaggable && !r.flagged && <Button variant="outline" size="sm" className="shrink-0" disabled={busy === r.id} onClick={() => onFlag?.(r)} data-testid="learned-flag">Flag</Button>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

export function LearningReview({ bot }: { bot: string }) {
  const data = usePoll(() => api.learningReview(bot), 15_000, [bot])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [full, setFull] = useState<Record<string, string>>({})
  if (data.error && !data.data) return <Section title="To review" testid="learning-review"><ErrorBox error={`Could not load what is waiting: ${data.error}`} /></Section>
  if (!data.data) return null
  const { review, learned, canReadHeld, auto } = data.data
  const act = async (id: string, run: () => Promise<unknown>) => {
    setBusy(id); setError(null)
    try { await run(); data.reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(null) }
  }
  const acceptRow = (r: ReviewRow) => r.kind === 'instructions'
    ? act(r.id, async () => { const c = (await api.changeOf(bot, r.id)).change; return api.acceptTaught(bot, r.id, { contentHash: await sha256Hex(c.content), fileHash: c.fileHash ?? '' }) })
    : act(r.id, () => api.acceptNote(bot, r.id))
  const readAll = (r: ReviewRow) => act(r.id, async () => {
    const content = r.state === 'quarantined' ? (await api.heldText(bot, r.id)).content : (await api.changeOf(bot, r.id)).change.content
    setFull(f => ({ ...f, [r.id]: content }))
  })
  return (
    <div className="flex flex-col gap-4 pb-2" data-testid="learning">
      <Section title={`To review (${review.length})`} testid="learning-review">
        {error && <ErrorBox error={error} />}
        {auto && <div className="text-xs text-muted-foreground" data-testid="review-auto-note">Lines from your own words are saved on their own; flag any in How it learned.</div>}
        {review.length === 0
          ? <div className="text-sm text-muted-foreground" data-testid="review-empty">Nothing to review.</div>
          : <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0">
              {review.map(r => (
                <ReviewRowView key={r.id} row={r} canRead={canReadHeld} busy={busy === r.id} full={full[r.id]} onReadAll={() => void readAll(r)}
                  onAccept={() => void acceptRow(r)}
                  onDecline={() => void act(r.id, () => api.declineTaught(bot, r.id))}
                  onKeep={() => void act(r.id, () => api.keepHeld(bot, r.id))}
                  onDrop={() => void act(r.id, () => api.dropHeld(bot, r.id))} />
              ))}
            </ul>}
      </Section>
      <Section title="How it learned" testid="learned">
        <LearnedList rows={learned} busy={busy} onFlag={r => void act(r.id, () => api.flagLearned(bot, r.id))} />
      </Section>
    </div>
  )
}
