// A job as a conversation, made from what is kept of it: its record (the task, its questions, its result) and its terminal's entries
// (what it said and ran, in order). What it ran between two messages is one fold: "worked 4 min: 12 commands, 3 files changed".
// Pure, so the tests compile it. Drawn by components/JobPage.tsx.

import { duration } from './chat-turns.ts'
import { jobEnded, type TerminalState } from './job-detail.ts'
import { resultWithoutCommitsNote, type JobEventView, type JobFull, type JobQuestion, type SessionMessage, type TerminalEntry } from '../workers/view.ts'

/** What a job did between two messages. */
export interface Work { words: string; entries: TerminalEntry[] }

/** One message. `after`: what it did next. */
export interface JobLine {
  id: string
  /** 'in' is said to the job, 'out' by it (as a chat line's). */
  direction: 'in' | 'out'
  /** When, as a chat line has it; '' when it is not known. */
  ts: string
  text: string
  kind: 'task' | 'say' | 'said' | 'question' | 'result'
  /** Who said it to the job; absent for the job's own words. */
  who?: string
  question?: JobQuestion
  /** It went into a cloud session, or is on its way there. */
  message?: SessionMessage
  after?: Work
}

/** Something typed to the job from this page: the job's record keeps no copy of it. */
export interface Said { id: string; at: number; text: string }

const iso = (at: number | undefined): string => (at ? new Date(at).toISOString() : '')

/** An older worker sends no terminal, only a log with no times and no output: the same entries, as far as it goes. */
export function entriesOfEvents(events: readonly JobEventView[]): TerminalEntry[] {
  return events.map((e, i): TerminalEntry => {
    if (e.type === 'text') return { k: 'say', at: 0, text: e.text }
    if (e.type === 'tool') return e.text.startsWith('$ ') ? { k: 'cmd', at: 0, id: `e${i}`, text: e.text.slice(2) } : { k: 'tool', at: 0, id: `e${i}`, text: e.text }
    if (e.type === 'link') return { k: 'note', at: 0, text: e.label ? `${e.label}: ${e.url}` : e.url }
    return { k: 'note', at: 0, text: e.text }
  })
}

const some = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/** "worked 4 min: 12 commands, 3 files changed". `ms` null = how long is not known. */
export function workWords(entries: readonly TerminalEntry[], ms: number | null): string {
  const commands = entries.filter(e => e.k === 'cmd').length
  const files = new Set(entries.flatMap(e => (e.k === 'edit' ? [e.path] : []))).size
  const others = entries.filter(e => e.k === 'tool').length
  const notes = entries.filter(e => e.k === 'note').length
  const what = [
    ...(commands ? [some(commands, 'command')] : []),
    ...(files ? [`${some(files, 'file')} changed`] : []),
    ...(!commands && !files && others ? [some(others, 'step')] : []),
    ...(!commands && !files && !others && notes ? [some(notes, 'note')] : []),
  ].join(', ')
  const long = ms !== null && ms >= 1_000 ? ` ${duration(ms)}` : ''
  return what ? `worked${long}: ${what}` : `worked${long}`
}

/** The end of a tool with nothing to show for it is no work of its own. */
const shows = (e: TerminalEntry): boolean => e.k !== 'done' || !!(e.text || e.tail || e.left || e.failed)

/** The conversation. `entries` null = not read yet: then only what the record says. */
export function jobLines(job: JobFull, entries: readonly TerminalEntry[] | null, said: readonly Said[] = []): JobLine[] {
  const out: JobLine[] = [{
    id: 'task', direction: 'in', kind: 'task', ts: iso(job.createdAt), who: job.agent ? `the task, from ${job.agent}` : 'the task',
    text: job.prompt?.trim() || 'What it was asked to do was not kept.',
  }]
  let work: TerminalEntry[] = []
  /** Where each command's fold is, so output that comes after the job said more still goes to it. */
  const home = new Map<string, TerminalEntry[]>()
  /** When the last message was: what the next fold's time counts from. */
  let since = job.startedAt ?? job.claimedAt ?? job.createdAt
  const fold = () => {
    if (work.some(shows)) {
      const last = work.at(-1)!.at
      out.at(-1)!.after = { words: workWords(work, last && since ? Math.max(0, last - since) : null), entries: work }
    }
    work = []
  }
  const say = (l: JobLine, at: number) => { fold(); out.push(l); if (at) since = at }

  const youOr = (by: string | undefined): string => (!by || by === 'the owner' ? 'you' : by)
  const sentAs = (question: string): Pick<JobLine, 'message'> => { const message = job.toSession?.find(m => m.question === question); return message ? { message } : {} }
  const asides: { at: number; line: JobLine }[] = [
    ...(job.questions ?? []).flatMap(q => [
      { at: q.askedAt, line: { id: `q-${q.id}`, direction: 'out' as const, kind: 'question' as const, ts: iso(q.askedAt), text: q.text, question: q } },
      ...(q.answer !== undefined ? [{ at: q.answeredAt ?? q.askedAt, line: { id: `a-${q.id}`, direction: 'in' as const, kind: 'said' as const, ts: iso(q.answeredAt), text: q.answer, who: youOr(q.answeredBy), ...sentAs(q.id) } }] : []),
    ]),
    ...(job.toSession ?? []).filter(m => m.question === undefined).map(m => ({ at: m.at, line: { id: `m-${m.n}`, direction: 'in' as const, kind: 'said' as const, ts: iso(m.at), text: m.text, who: youOr(m.by), message: m } })),
    ...said.map(s => ({ at: s.at, line: { id: s.id, direction: 'in' as const, kind: 'said' as const, ts: iso(s.at), text: s.text, who: 'you' } })),
  ].sort((a, b) => a.at - b.at)

  const seen = new Map<number, number>()
  for (const e of entries ?? []) {
    while (e.at && asides[0] && asides[0].at <= e.at) { const a = asides.shift()!; say(a.line, a.at) }
    if (e.k === 'say' || e.k === 'owner') {
      // The page keeps only the newest entries, so a place in the list is no name: the time is.
      const n = seen.get(e.at) ?? 0
      seen.set(e.at, n + 1)
      const id = `${e.k}-${e.at}-${n}`
      say(e.k === 'say' ? { id, direction: 'out', kind: 'say', ts: iso(e.at), text: e.text } : { id, direction: 'in', kind: 'said', ts: iso(e.at), text: e.text, who: 'you' }, e.at)
      continue
    }
    const own = e.k === 'done' ? home.get(e.id) : undefined
    if (own) { own.push(e); continue }
    if (e.k === 'cmd' || e.k === 'tool') home.set(e.id, work)
    work.push(e)
  }
  for (const a of asides) say(a.line, a.at)
  fold()

  // The page shows the commits themselves, so the note with the command that fetches them is left off.
  const result = jobEnded(job) ? resultWithoutCommitsNote(job).trim() : ''
  if (result) {
    // Its last words are often the result itself, or the end of it, after the summary it gave with `done`: said once.
    const last = out.at(-1)!
    if (last.kind === 'say' && last.text.trim() && result.endsWith(last.text.trim())) out[out.length - 1] = { ...last, kind: 'result', text: result }
    else out.push({ id: 'result', direction: 'out', kind: 'result', ts: iso(job.endedAt), text: result })
  }
  return out
}

/** What the page draws the job from: its terminal, or (an older worker, or a terminal that is gone) its log. Null = the terminal is still being read. */
export function jobEntries(job: Pick<JobFull, 'terminal' | 'status'>, terminal: TerminalState | null, failed: boolean, events: readonly JobEventView[]): { entries: TerminalEntry[] | null; log: boolean } {
  if (job.terminal && !terminal && !failed) return { entries: null, log: false }
  if (job.terminal && terminal && (terminal.entries.length > 0 || !jobEnded(job) || events.length === 0)) return { entries: terminal.entries, log: false }
  return { entries: entriesOfEvents(events), log: true }
}
