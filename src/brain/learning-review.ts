// The learning review: the brain changes waiting on the owner (the digest card's "things I didn't save on my own"), and a plain history of what the
// agent has learned ("Day by day"), built from the change queue and the growth log. No new store: it only reads
// (brain-changes.ts records, teach.ts growth log). The route is GET /api/brain-changes/review?bot=<agent>.

import type { ChangeRecord } from './brain-changes.ts'
import { fromOwnDay, heldMarks } from './own-held.ts'
import type { GrowthEntry } from './teach.ts'
import type { PendingGeneralize } from './generalize.ts'

export const REVIEW_TEXT_CAP = 300
export const LEARNED_CAP = 200

export type { LearnedRow, ReviewRow } from './learning-review-types.ts'
import type { LearnedRow, ReviewRow } from './learning-review-types.ts'

const clean = (s: string): string => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
const cap = (s: string): string => (s.length > REVIEW_TEXT_CAP ? `${s.slice(0, REVIEW_TEXT_CAP - 1)}…` : s)

/** The note's first line after the front matter, capped. */
export function firstLine(content: string): string {
  let body = content
  if (/^---\r?\n/.test(body)) { const end = body.indexOf('\n---', 3); body = end >= 0 ? body.slice(end + 4) : '' }
  const line = body.split('\n').map(l => l.trim()).find(l => l !== '') ?? ''
  return cap(clean(line))
}

/** A skill's preview: its name and when to use it, from its header ("drawing-logos: Use when ..."), else its first line. */
function skillLine(content: string): string {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? ''
  const get = (k: string) => new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(head)?.[1]?.trim().replace(/^(["'])(.*)\1$/, '$2') ?? ''
  const name = get('name')
  const description = get('description')
  return name && description ? cap(clean(`${name}: ${description}`)) : firstLine(content)
}

/** The line a change would add, as one short string. */
export const textOf = (r: Pick<ChangeRecord, 'kind' | 'content'>): string => (r.kind === 'instructions' ? cap(clean(r.content.trim())) : r.kind === 'skill' ? skillLine(r.content) : firstLine(r.content))

const isDream = (r: Pick<ChangeRecord, 'name'>): boolean => r.name.startsWith('dream-')

/** Why it was added: its own reason, or for a line from dreaming the sources it cited. */
/** The reason in words, or nothing: a dream's citation is where it came from (the From line), not a reason. */
export const whyOf = (r: ChangeRecord): string => r.why?.trim() ?? ''

/** Where it came from, as a stable word the page words itself. */
export function triggerOf(r: ChangeRecord): string {
  if (r.trigger) return r.trigger
  if (isDream(r)) return fromOwnDay(r) ? 'dream-own' : r.outside ? 'dream-outside' : 'dream-owner'
  return r.source.startsWith('job:') ? 'job' : r.source.split(':')[0] || 'unknown'
}

/** Can the owner ask for this line to be made general: a rule or note, not an undo, not itself a rewrite, with no request out and no rewrite waiting. Held (outside) text cannot be: it is never sent to the Steward, the owner keeps it first. */
function canGeneralize(r: ChangeRecord, all: readonly ChangeRecord[], pending: Readonly<Record<string, unknown>>): boolean {
  if (r.kind === 'skill' || r.undoes || r.generalizes || r.flagged || r.replacedBy || r.trigger === 'undo' || pending[r.id]) return false
  if (r.state !== 'queued') return false
  return !all.some(x => x.generalizes?.of === r.id && (x.state === 'queued' || x.state === 'quarantined'))
}

/** Sources shown only to a caller that may read held text: a held change's text is outside input. */
export function reviewRows(records: readonly ChangeRecord[], canReadHeld: boolean, pending: Readonly<Record<string, Pick<PendingGeneralize, 'card'>>> = {}): ReviewRow[] {
  const byId = new Map(records.map(r => [r.id, r]))
  return records
    .filter(r => r.state === 'queued' || r.state === 'quarantined')
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(r => {
      const hidden = r.state === 'quarantined' && !canReadHeld
      return {
        id: r.id, kind: r.kind, state: r.state as 'queued' | 'quarantined', name: r.name,
        // A rule is shown whole: a yes is to the very words on the row.
        text: hidden ? null : r.kind === 'instructions' ? clean(r.content.trim()) : textOf(r), ...(r.kind === 'instructions' && r.op === 'archive' ? { removes: true as const } : {}), why: hidden ? '' : whyOf(r), trigger: triggerOf(r), source: r.source, outside: r.outside ?? null, ...heldMarks(r), createdAt: r.createdAt,
        ...(r.generalizes ? { generalizes: { of: r.generalizes.of, before: hidden ? null : (byId.get(r.generalizes.of) ? textOf(byId.get(r.generalizes.of)!) : null), ...(r.generalizes.rev ? { rev: r.generalizes.rev } : {}), ...(r.generalizes.asks?.length ? { asks: r.generalizes.asks } : {}), ...(r.generalizes.earlier?.length && !hidden ? { earlier: r.generalizes.earlier.map(t => (r.kind === 'instructions' ? cap(clean(t.trim())) : firstLine(t))) } : {}) } } : {}),
        ...(r.generalizes ? (pending[r.generalizes.of] ? { generalizing: { card: pending[r.generalizes.of]!.card } } : {}) : pending[r.id] ? { generalizing: { card: pending[r.id]!.card } } : {}),
        ...(canGeneralize(r, records, pending) ? { generalizable: true } : {}),
      }
    })
}

/** The rule an accepted growth line added: the bullet in `after` that `before` did not have (not simply the last one). */
function addedRule(g: Pick<GrowthEntry, 'before' | 'after' | 'change'>): string {
  const bullets = (t: string): string[] => t.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2))
  const had = new Set(bullets(g.before))
  const added = bullets(g.after).find(b => !had.has(b))
  return added ? cap(clean(added)) : g.change
}

/** Accepted / promoted / undone changes and growth-log lines, newest first, one row per change, at most LEARNED_CAP. */
export function learnedRows(records: readonly ChangeRecord[], growth: readonly GrowthEntry[], pending: Readonly<Record<string, Pick<PendingGeneralize, 'card'>>> = {}): LearnedRow[] {
  const out = new Map<string, LearnedRow>()
  const undoneIds = new Set(records.filter(r => r.undoes && r.state === 'accepted').map(r => r.undoes!))
  const hidden = new Set<string>()
  const flaggedIds = new Set(records.filter(r => r.flagged).map(r => r.id))
  // A rule the owner restored was added again as a new change: that one is listed; the old row and its undo are not.
  const restoredIds = new Set(records.filter(r => r.restored).map(r => r.id))
  // A line the owner had made more general was replaced: only the new one is listed (the old row and its undo are not).
  const replacedIds = new Set(records.filter(r => r.replacedBy).map(r => r.id))
  const proposed = new Set(records.filter(r => r.generalizes && (r.state === 'queued' || r.state === 'quarantined')).map(r => r.generalizes!.of))
  for (const r of records) if (r.replacedBy) hidden.add(r.id)
  for (const r of records) if (r.restored) hidden.add(r.id)
  for (const g of growth) if (g.event === 'accepted' && g.undoes) undoneIds.add(g.undoes)
  for (const r of records) {
    if (r.state !== 'accepted') continue
    const undo = !!r.undoes
    // Flagging a rule undoes it: the flagged row says so, so the undo's own row is not listed too.
    if (undo && (flaggedIds.has(r.undoes!) || restoredIds.has(r.undoes!) || replacedIds.has(r.undoes!))) { hidden.add(r.id); continue }
    if (hidden.has(r.id)) continue
    out.set(r.id, {
      ...(r.auto ? { auto: true as const } : {}), ...(r.flagged ? { flagged: true, flaggedAt: r.flagged.at, restorable: true } : {}),
      flaggable: !r.already && !undo && !r.flagged && !undoneIds.has(r.id) && r.kind !== 'skill' && (r.kind === 'instructions' || r.op === 'add'),
      ...(!r.already && !undo && !r.flagged && !undoneIds.has(r.id) && r.kind !== 'skill' && (r.kind === 'instructions' || r.op === 'add') && !pending[r.id] && !proposed.has(r.id) ? { generalizable: true } : {}),
      ...(pending[r.id] ? { generalizing: { card: pending[r.id]!.card } } : {}),
      ...(r.kind === 'note' && !undo ? { file: `memory/${r.name}.md` } : {}),
      id: r.id, kind: r.kind, text: undo ? `Undid ${r.undoes}: ${textOf(r)}` : textOf(r), from: triggerOf(r), source: r.source, why: whyOf(r),
      how: undo ? 'undone' : r.promotedBy ? 'promoted' : 'accepted', ...(r.promotedBy === 'agent' ? { byAgent: true as const } : {}), at: r.decidedAt ?? r.createdAt, ...(r.undoes ? { undoes: r.undoes } : {}),
    })
  }
  // Growth lines cover changes whose record was pruned; a change already listed from its record is not listed twice.
  const flaggedInLog = new Set<string>()
  for (const g of [...growth].sort((a, b) => a.t - b.t)) { if (g.event === 'flagged') flaggedInLog.add(g.change); else if (g.event === 'restored') flaggedInLog.delete(g.change) }
  for (const g of growth) {
    // A yes to a rule that was there already taught nothing new.
    if (g.event !== 'accepted' || g.decision === 'already there' || out.has(g.change) || hidden.has(g.change)) continue
    out.set(g.change, {
      id: g.change, kind: g.kind, text: g.undoes ? `Undid ${g.undoes}` : addedRule(g),
      ...(g.auto ? { auto: true as const } : {}), ...(flaggedInLog.has(g.change) ? { flagged: true } : {}),
      // Its record is gone (pruned), and Flag needs it: no button. Undo it with a new /learn undo instead.
      flaggable: false,
      from: g.trigger, ...(g.source ? { source: g.source } : {}), why: g.why ?? '', how: g.undoes ? 'undone' : 'accepted', at: g.t, ...(g.undoes ? { undoes: g.undoes } : {}),
    })
  }
  return [...out.values()].sort((a, b) => b.at - a.at).slice(0, LEARNED_CAP)
}

/** The owner's local day, YYYY-MM-DD (the page groups by it, and the daily digest is kept under it). */
export const localDay = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
