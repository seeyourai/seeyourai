// A job's events as changes to the card it came from. Pure, and mechanical: no model decides
// what lands on the card. Two board actions are made here, `note` and `link`, on the job's own card. Its status stays the asking
// bot's call (or the owner's): a job only proposes "done", in its closing note. The one exception is a job whose change this
// computer itself saw merged: mayFinishCard says when, and job-files.ts then marks that card done.
//
// Restart-safe: the job file keeps how many events are on the card (`card.written`), so after a
// restart only the events not written yet are planned again, and nothing is written twice.

import { isHuman, isStoppedByYou, isWaitingOnYou, type BoardAction, type BoardTask } from '../lib/core/board-model.ts'
import { inProgressLane } from './card-where.ts'
import { displayStatus, harnessBillingLabel } from './run-record.ts'
import { isFinal, LATE_LINE, type Job, type JobCard, type JobEvent } from './job-store.ts'
import { diffStatBlock } from './diff-stat.ts'
import { commitsReadyLine } from './job-bundle.ts'
import { earlierLines } from './job-limit.ts'
import { filesFetchCommand, outputLines } from './job-outputs.ts'

/** At most one note a minute from a job's progress; what comes in between is joined into the next. */
export const NOTE_EVERY_MS = 60_000
const NOTE_MAX = 3000
const RESULT_LINES = 6
const RESULT_CHARS = 600

export interface CardPlan {
  actions: BoardAction[]
  /** The card's state once these actions are written. */
  card: JobCard
}

/** Who a job's notes are signed by: `job j-abc on worker-box`. */
export const jobAuthor = (job: Pick<Job, 'id' | 'worker'>): string => `job ${job.id} on ${job.worker}`

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** The first lines of a result, for the closing note. */
export function firstLines(text: string, n = RESULT_LINES, max = RESULT_CHARS): string {
  const lines = text.split('\n').map(l => l.trimEnd()).filter(l => l.trim())
  const head = lines.slice(0, n).join('\n')
  if (head.length > max) return `${head.slice(0, max).trimEnd()}…`
  return lines.length > n ? `${head}\n…` : head
}

/**
 * Does this job's end mark its card done, from its record alone? Only a change this computer saw merged (its landing's own end, never
 * the job's word), in a job that then ended done, for the agent whose card it is. `tip`: the last commit the job brought back, null
 * when that cannot be told: work that came after what was merged is not done.
 */
export function endsCard(job: Job, tip: string | null | undefined): boolean {
  if (job.land?.state !== 'landed' || job.status !== 'done' || job.outcome === 'blocked' || job.unansweredQuestion || job.commitsLost) return false
  if (!job.card || job.card.bot.toLowerCase() !== job.agent?.toLowerCase()) return false
  return tip === undefined || tip === job.land.commit
}

/** May it be moved, as it stands on the board now? Only from the lane it was put in for the job: anywhere else, somebody moved it. Nor one that is on hold. */
export const mayFinishCard = (t: Pick<BoardTask, 'status' | 'assignee' | 'labels'>, statuses: readonly string[]): boolean =>
  t.status === inProgressLane(statuses) && !t.assignee.some(isHuman) && !isWaitingOnYou(t) && !isStoppedByYou(t) && !t.labels.some(l => /^(blocked|on[ -]?hold|hold)$/i.test(l.trim()))

/**
 * What to write on the card now. `events` are the job's events from number `from` on (all of them when it is 0);
 * `job.card.written` says how many are on already. A rate-limited note waits (written stays
 * where it is) until a minute has passed, or the job ends, and then goes on joined.
 */
export function planCard(job: Job, events: readonly JobEvent[], now: number, from = 0): CardPlan | null {
  const card = job.card
  if (!card || card.closed) return null
  const actions: BoardAction[] = []
  const next: JobCard = { ...card }
  const id = card.id
  const goes = job.continues ? ` It goes on from job ${job.continues}.` : ''
  const starter = job.startedByClone ? ` Requested by clone ${job.startedByClone}.` : ''

  if (!next.started && job.status !== 'queued' && !(isFinal(job.status) && job.claimedAt === undefined)) {
    actions.push({ action: 'note', id, text: `Started on ${job.worker}, job ${job.id}. (${harnessBillingLabel(job)})${goes}${starter}` })
    next.started = true
  }

  const final = isFinal(job.status)
  const pending = events.slice(Math.max(0, card.written - from))
  // Only the job's own deliberate notes go on the card. Progress chatter stays in the job log
  // (`seeyourai job logs <id>`); a note the closing note already says is dropped.
  const closingText = final && job.result ? oneLine(job.result) : ''
  const texts = pending.filter((e): e is Extract<JobEvent, { type: 'note' }> => e.type === 'note').map(e => oneLine(e.text)).filter(t => t && !(closingText && closingText.includes(t)))
  const mayNote = final || now - card.noteAt >= NOTE_EVERY_MS
  if (pending.length && (mayNote || !texts.length)) {
    if (texts.length) {
      const joined = texts.join('\n')
      actions.push({ action: 'note', id, text: joined.length > NOTE_MAX ? `${joined.slice(0, NOTE_MAX)}…` : joined })
      next.noteAt = now
    }
    for (const e of pending) if (e.type === 'link') actions.push({ action: 'link', id, url: e.url, label: e.label ?? `job ${job.id}` })
    next.written = from + events.length
  }

  if (final) {
    const head = job.status === 'done' && job.outcome === 'blocked' ? `Job ${job.id} on ${job.worker} ended blocked: it reported it could not finish the task. Do not move this card to done.`
      : card.done ? `Job ${job.id} on ${job.worker} finished: its change is merged${job.land?.url ? ` (${job.land.url})` : ''}, so this card is marked done.`
      : job.status === 'done' ? `Job ${job.id} on ${job.worker} finished; it proposes this card is done (check before moving it).`
      : displayStatus(job) === 'cancelled' ? `Job ${job.id} on ${job.worker} was cancelled${job.reason && job.reason !== 'cancelled' ? ` (${job.reason})` : ''}.`
      : `Job ${job.id} on ${job.worker} failed${job.reason ? ` (${job.reason})` : ''}.`
    // An end that came after a lost connection replaces the earlier "failed (the worker disconnected)" note, and says so.
    const late = job.deliveredLate ? ` It was ${LATE_LINE}.` : ''
    const result = job.result ? `\n\n${firstLines(job.result)}` : ''
    // What its commits changed, worked out by the worker (workers/diff-stat.ts): counts and the biggest files, never contents.
    const changed = (job.bundle?.unfinished ? `\n\n${commitsReadyLine(job.id, job.bundle)}` : '') + earlierLines(job).map(l => `\n\n${l}`).join('') + (job.diffStat ? `\n\nCommits: ${diffStatBlock(job.diffStat)}` : '')
    // The files it brought back (workers/job-outputs.ts): name, type and size each, and the command that copies them.
    const files = job.files?.length ? `\n\nFiles (${job.files.length}), on the job's page or with ${filesFetchCommand(job.id)}:\n${outputLines(job.files).join('\n')}` : ''
    const left = job.filesLeft?.length ? `\n\nFiles left out: ${job.filesLeft.map(l => `${l.name} (${l.why})`).join('; ')}` : ''
    actions.push({ action: 'note', id, text: `${head} (${harnessBillingLabel(job)})${late}${next.started ? '' : starter}${result}${changed}${files}${left}\n\nFull log: seeyourai job logs ${job.id}` })
    next.closed = true
    next.written = from + events.length
  }
  return actions.length || next.written !== card.written || next.closed !== card.closed ? { actions, card: next } : null
}

/** The brief a job from a card is sent: the card as read on this computer, then anything the bot added. */
export function cardBrief(task: { id: string; title: string; description: string; acceptance?: { text: string; checked: boolean }[] }, extra: string): string {
  const parts = [`Task ${task.id}: ${task.title}`]
  if (task.description.trim()) parts.push(`Description:\n${task.description.trim()}`)
  if (task.acceptance?.length) parts.push(`Acceptance criteria:\n${task.acceptance.map(c => `- [${c.checked ? 'x' : ' '}] ${c.text}`).join('\n')}`)
  if (extra.trim()) parts.push(extra.trim())
  return parts.join('\n\n')
}
