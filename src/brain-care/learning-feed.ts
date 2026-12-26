// The Activity feed's "learning" events: what an agent learned and how its memory changed, read from
// what is already on disk, one row per event. No content bodies: a title or one line, the agent, the
// state and the time. A held (quarantined) change says only that something is held, never its text.
//   - the brain-change queue (brain/brain-changes.ts): proposed, declined, held, flagged
//   - learnedRows (brain/learning-review.ts): accepted, kept after review, undone
//   - the nightly dream's log (brain/dream-log-file.ts)
//   - what the agent wrote straight into its own brain (brain/own-edits.ts): notes, SOUL.md, instructions, schedules

import { readFileSync } from 'node:fs'
import { oneLine } from '../lib/core/one-line.ts'
import { listChanges, type ChangeRecord } from '../brain/brain-changes.ts'
import { learnedRows, textOf, triggerOf, whyOf } from '../brain/learning-review.ts'
import { heldMarks } from '../brain/own-held.ts'
import { wasDropped } from '../brain/quarantine.ts'
import { sourceWords } from '../brain/source-words.ts'
import { readGrowth } from '../brain/teach.ts'
import { ownEditRows, type OwnEditRow } from '../brain/own-edits.ts'
import { dreamLogPath } from '../brain/dream-log-file.ts'
import type { ActivityEvent } from '../commands/activity.ts'
import type { FeedEvent, LearningChange } from '../board/view.ts'
import { readSlotsAsked, slotsAskedWords } from '../lib/core/slots-asked.ts'

/** What became of a change, for the row's badge. */
export type LearningState = 'proposed' | 'learned' | 'declined' | 'withdrawn' | 'flagged' | 'held' | 'dream' | 'edited'

/** Dream-log lines read per agent (the newest). */
const DREAM_LINES = 30
const TITLE = 140

const title = (r: ChangeRecord): string => oneLine(r.kind === 'instructions' ? textOf(r) : r.name, TITLE)
const what = (r: ChangeRecord): string => (r.kind === 'instructions' ? 'a rule' : r.kind === 'skill' ? 'a skill' : 'a note')

/** Who a held change waits for: the agent, nobody (it goes by itself), or the owner. */
const heldFor = (r: ChangeRecord): 'agent-sorts' | 'lapses' | 'owner' => { const m = heldMarks(r); return m.sorts ? 'agent-sorts' : m.lapses ? 'lapses' : 'owner' }
const HELD_TEXT = { owner: 'A change is held for your review', 'agent-sorts': 'A note is held until the agent sorts it', lapses: 'A note from the nightly read was set aside: nothing to do, it goes by itself' }
const fromWords = (source: string | undefined): string => { const w = sourceWords(source ?? ''); return w ? `, from ${w}` : '' }
/** ", by the agent, from the board, 12-14": who dropped a held change and what it rested on. Its text is gone. */
const droppedWords = (r: ChangeRecord): string => `${r.droppedBy === 'agent' ? ', by the agent' : r.droppedBy === 'owner' ? ', by you' : ''}${fromWords(r.source)}`

function ev(bot: string, ts: number, change: LearningState, text: string, detail?: string): ActivityEvent {
  return { ts: new Date(ts).toISOString(), bot, kind: 'learning', text, change, ...(detail ? { detail } : {}) }
}

/** One agent's learning events from its change queue, growth log and dream log. */
export async function learningEvents(home: string, bot: string): Promise<ActivityEvent[]> {
  const out: ActivityEvent[] = []
  try {
    const records = await listChanges(home, bot)
    const growth = await readGrowth(home, bot).catch(() => [])
    for (const r of records) {
      if (r.state === 'quarantined') out.push(ev(bot, r.createdAt, 'held', HELD_TEXT[heldFor(r)]))
      else if (wasDropped(r)) out.push(ev(bot, r.decidedAt ?? r.createdAt, 'declined', oneLine(`Dropped ${what(r).replace(/^a /, 'the held ')} ${r.name}${droppedWords(r)}`, TITLE)))
      else if (r.state === 'queued') out.push(ev(bot, r.createdAt, 'proposed', r.kind === 'skill' && triggerOf(r) === 'dream-skill' ? `New skill proposed: ${title(r)}` : `Proposed ${what(r)} for review: ${title(r)}`, r.kind === 'skill' ? textOf(r) : undefined))
      else if (r.state === 'declined') out.push(ev(bot, r.decidedAt ?? r.createdAt, 'declined', `Declined ${what(r)}: ${title(r)}`))
      else if (r.state === 'withdrawn') out.push(ev(bot, r.decidedAt ?? r.createdAt, 'withdrawn', `Withdrawn ${what(r)} (no longer waiting): ${title(r)}`))
      if (r.flagged) out.push(ev(bot, r.flagged.at, 'flagged', `Taken back with Flag: ${title(r)}`))
    }
    for (const l of learnedRows(records, growth)) {
      const text = l.how === 'undone' ? l.text : l.byAgent ? `Kept by the agent${fromWords(l.source)}: ${l.text}` : l.how === 'promoted' ? `Kept after review: ${l.text}` : `${l.auto ? 'Learned on its own' : 'Learned'}: ${l.text}`
      out.push(ev(bot, l.at, 'learned', oneLine(text, TITLE)))
    }
  } catch { /* a bad name or an unreadable queue: no rows from it */ }
  out.push(...dreamEvents(home, bot))
  for (const e of ownEditRows(home, bot)) out.push(ev(bot, e.at, 'edited', oneLine(ownEditText(e), TITLE)))
  return out
}

const OWN_WHAT: Record<OwnEditRow['kind'], string> = { note: 'the note ', soul: '', instructions: '', schedule: 'the schedule ', skill: 'the skill ' }
const OWN_OP: Record<OwnEditRow['op'], string> = { added: 'Added', changed: 'Changed', removed: 'Removed' }

/** "Changed SOUL.md on its own: Keep replies short." (an undone one says so). */
export function ownEditText(e: Pick<OwnEditRow, 'kind' | 'op' | 'name' | 'summary' | 'undone'>): string {
  const name = e.kind === 'schedule' ? e.name.replace(/^schedules\//, '').replace(/\.md$/, '') : e.name
  return `${OWN_OP[e.op]} ${OWN_WHAT[e.kind]}${name} on its own${e.summary ? `: ${e.summary}` : ''}${e.undone ? ' (you undid it)' : ''}`
}

/** The nightly dream's own runs (log.jsonl), newest DREAM_LINES. */
export function dreamEvents(home: string, bot: string): ActivityEvent[] {
  let text = ''
  try { text = readFileSync(dreamLogPath(home, bot), 'utf8') } catch { return [] }
  const out: ActivityEvent[] = []
  for (const l of text.split('\n').slice(-DREAM_LINES - 1)) {
    if (!l.trim()) continue
    try {
      const d = JSON.parse(l) as { startedAt?: string; finishedAt?: string; outcome?: string; line?: string }
      const ts = Date.parse(d.finishedAt ?? d.startedAt ?? '')
      if (Number.isNaN(ts)) continue
      const said = d.outcome === 'failed' ? 'The nightly dream did not finish' : d.outcome === 'deferred' ? 'The nightly dream was put off' : d.line ? `The nightly dream ran: ${oneLine(d.line, TITLE)}` : 'The nightly dream ran'
      out.push(ev(bot, ts, 'dream', said))
    } catch { /* a torn line */ }
  }
  return out
}

// ---------------------------------------------------------------- the Tasks timeline

function fe(bot: string, ts: number, change: LearningChange, title: string, o: { why?: string; from?: string; text?: string; how?: string } = {}): FeedEvent {
  const at = new Date(ts)
  return {
    ts: (Number.isNaN(at.getTime()) ? new Date(0) : at).toISOString(), bot, id: `learning-${change}-${ts}`, title, kind: 'learning', change, by: 'unknown',
    ...(o.why ? { why: oneLine(o.why, TITLE) } : {}), ...(o.from ? { from: o.from } : {}), ...(o.how ? { to: o.how } : {}), ...(o.text ? { text: oneLine(o.text, TITLE) } : {}),
  }
}

/**
 * One agent's learning lines as board-feed lines (kind 'learning'), newest first, for the Tasks timeline.
 * Read from the same places as learningEvents; nothing is written, and a held change carries no text.
 * `from` is the trigger, `text` the source and `to` how it was saved, so the page words the Why as the Memory tab does.
 */
export async function learningFeedEvents(home: string, bot: string): Promise<FeedEvent[]> {
  const out: FeedEvent[] = []
  try {
    const records = await listChanges(home, bot)
    const growth = await readGrowth(home, bot).catch(() => [])
    for (const r of records) {
      if (r.state === 'quarantined') out.push(fe(bot, r.createdAt, 'held', '', { how: heldFor(r) }))
      else if (wasDropped(r)) out.push(fe(bot, r.decidedAt ?? r.createdAt, 'declined', oneLine(r.name, TITLE), { from: triggerOf(r), text: r.source, how: `dropped-${r.droppedBy ?? 'unknown'}` }))
      else if (r.state === 'queued') out.push(fe(bot, r.createdAt, 'proposed', title(r), { why: whyOf(r), from: triggerOf(r), text: r.source }))
      else if (r.state === 'declined') out.push(fe(bot, r.decidedAt ?? r.createdAt, 'declined', title(r), { why: whyOf(r) }))
      else if (r.state === 'withdrawn') out.push(fe(bot, r.decidedAt ?? r.createdAt, 'withdrawn', title(r), { why: whyOf(r) }))
      if (r.flagged) out.push(fe(bot, r.flagged.at, 'flagged', title(r), { why: r.flagged.reason }))
      if (r.restored) out.push(fe(bot, r.restored.at, 'restored', title(r)))
    }
    for (const l of learnedRows(records, growth)) {
      const change: LearningChange = l.how === 'undone' ? 'undone' : l.how === 'promoted' ? 'kept' : l.auto ? 'auto' : 'learned'
      out.push(fe(bot, l.at, change, oneLine(l.text, TITLE), { why: l.why, from: l.from, text: l.source, how: l.byAgent ? 'agent-kept' : l.how }))
    }
  } catch { /* a bad name or an unreadable queue: no rows from it */ }
  for (const d of dreamFeedEvents(home, bot)) out.push(d)
  // How many jobs a computer runs at once, changed by this agent because the owner asked (workers/slots-ask.ts). A damaged record shows no line.
  for (const r of await readSlotsAsked(home) ?? []) {
    if (r.agent !== bot) continue
    out.push({ ...fe(bot, r.at, 'setting', slotsAskedWords(r), { text: r.said }), id: `learning-setting-${r.id}`, ...(r.undoneAt === undefined ? { undo: r.id } : {}) })
  }
  return out.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
}

function dreamFeedEvents(home: string, bot: string): FeedEvent[] {
  return dreamEvents(home, bot).map(d => {
    const line = d.text.replace(/^The nightly dream ran:?\s*/, '')
    return fe(bot, Date.parse(d.ts), 'dream', d.text.startsWith('The nightly dream ran') ? line : d.text)
  })
}

/** Learning lines for the feed route: the newest first, older than `before` when given. `owner`: the reader may press Undo. */
export async function learningFeed(home: string, bot: string, before?: string, owner = false): Promise<FeedEvent[]> {
  return (await learningFeedEvents(home, bot)).filter(e => !before || e.ts < before).map(e => owner || e.undo === undefined ? e : (({ undo: _, ...rest }) => rest)(e))
}
