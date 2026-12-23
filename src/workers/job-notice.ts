// The ONE message a card's job sends the owner, at its end (docs/HOW-WORK-FLOWS.md#the-life-of-a-job). Pure: the text,
// how a job ended, and the quiet hours; the harness sends it (jobs-service in job-files.ts), never the model,
// so it cannot be forgotten, and never for progress. A job's own words in it are data and are quoted short.

import { displayStatus, harnessBillingLabel } from './run-record.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { isFinal, LATE_LINE, type Job, type JobEvent } from './job-store.ts'
import { diffStatSummary } from './diff-stat.ts'
import { commitsReadyLine } from './job-bundle.ts'
import { earlierLines } from './job-limit.ts'
import { filesFetchCommand, kindsWords, sizeWords } from './job-outputs.ts'

/** Quiet from 21:30 to 07:00, local time. A notice that falls in them is held and joined into one morning summary. */
export const QUIET_FROM_MIN = 21 * 60 + 30
export const QUIET_UNTIL_MIN = 7 * 60

export function inQuietHours(ms: number): boolean {
  const d = new Date(ms)
  const m = d.getHours() * 60 + d.getMinutes()
  return m >= QUIET_FROM_MIN || m < QUIET_UNTIL_MIN
}

/** Every notice starts with this, so a line in the chat reads as the harness's and not as a job's. */
export const NOTICE_PREFIX = 'Job notice: '

export type NoticeKind = 'done' | 'pr' | 'blocked' | 'failed'

/** `host/owner/repo` (lower case, no `.git`) of an http(s), ssh or scp-style repo URL; null when it is not one. */
export function repoKey(url: string): string | null {
  const t = url.trim()
  let host = '', path = ''
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(t)
  if (scp) { host = scp[1]!; path = scp[2]! } else {
    try { const u = new URL(t); host = u.hostname; path = u.pathname } catch { return null }
  }
  const parts = path.replace(/\.git\/?$/i, '').split('/').filter(Boolean)
  if (!host || parts.length !== 2) return null
  return `${host}/${parts[0]}/${parts[1]}`.toLowerCase()
}

/**
 * The first pull request link the job reported THAT BELONGS TO THE JOB'S OWN REPO, as `{n, url}`; the url is
 * rebuilt from the parts that matched, never the job's text. A job with no repo, or a link into any other repo, has no PR
 * here: a job's words are data, and "PR ready" with a link of its choosing is how a notice would be turned on the owner.
 */
export function prOf(events: readonly JobEvent[], repo?: string): { n: number; url: string } | null {
  const want = repo ? repoKey(repo) : null
  if (!want) return null
  for (const e of events) {
    if (e.type !== 'link') continue
    const m = /^https?:\/\/([^\s/]+)\/([^\s/]+)\/([^\s/]+)\/pull\/(\d+)(?:[/?#]\S*)?$/i.exec(e.url)
    if (!m || `${m[1]}/${m[2]}/${m[3]}`.toLowerCase() !== want) continue
    return { n: Number(m[4]), url: `https://${m[1]}/${m[2]}/${m[3]}/pull/${m[4]}` }
  }
  return null
}

/**
 * How a finished job ended, for the notice; null = no notice (the owner stopped it themselves).
 * A job that ran out of time was cancelled by the clock, not the owner, and is a failure.
 */
export function noticeKind(job: Job, events: readonly JobEvent[]): NoticeKind | null {
  if (!isFinal(job.status)) return null
  if (displayStatus(job) === 'failed') return 'failed'
  if (job.status === 'cancelled') return null
  if (job.outcome === 'blocked') return 'blocked'
  return prOf(events, job.repo) ? 'pr' : 'done'
}

/**
 * A job's own words (and a card's title) as safe plain text for a line the harness writes: one line, short, and with
 * everything Markdown reads (links, emphasis, code, HTML) taken out, so they cannot be dressed up as a link or a notice.
 */
export const oneLine = (s: string, max: number) => {
  const t = s.replace(/"/g, "'").replace(/[\[\]()<>*_`\\~|#{}]/g, ' ').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** "14 min", "2 h 5 min", "under a minute". */
export function minutesWords(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 1) return 'under a minute'
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}

/** What is said wherever a landing whose end nobody saw is shown: the job, the card, the notice, the mail. */
export const LAND_UNKNOWN = 'unknown: it may be merged, look at the repo'

/** The notice, written to stand alone: "HELP-12 *Fix the call button*: PR #340 ready (job on demo-linux, Claude Code · plan, 14 min)." */
export function noticeText(o: { job: Job; kind: NoticeKind; title?: string; events: readonly JobEvent[] }): string {
  const { job, kind } = o
  const head = job.card ? `${job.card.id}${o.title ? ` *${oneLine(o.title, 80)}*` : ''}` : `job ${job.id}`
  const took = minutesWords((job.endedAt ?? job.createdAt) - (job.startedAt ?? job.claimedAt ?? job.createdAt))
  const where = `(job on ${computerLabel(job.worker)}, ${harnessBillingLabel(job)}, ${took})`
  // What its commits changed, in our own numbers only (no file names: those are the job's words): "Commits: 3 files changed, +120 -14."
  // The files it brought back, in counts by kind and size only (their names are the job's words, and a chat app links a name like
  // "example.com"): "Files: 3 (2 images, 1 video, 4.2 MB), on the job's page or with seeyourai job fetch j-x --files <folder>."
  const files = job.files?.length
    ? ` Files: ${job.files.length} (${kindsWords(job.files)}, ${sizeWords(job.files.reduce((n, f) => n + f.bytes, 0))}), on the job's page or with ${filesFetchCommand(job.id)}.`
    : ''
  // An end that came after a lost connection says so: whoever was told it failed hears the real end once more.
  // Its landing (workers/job-landing.ts), from this computer's own record: never the job's word for it.
  const landed = job.land?.state === 'landed'
  const landing = job.land?.state === 'running' ? ' Its change is still landing: you hear when that is over.' : job.land?.state === 'stopped' ? ` Its change was NOT merged: "${oneLine(job.land.why ?? '', 200)}".` : job.land?.state === 'unknown' ? ` Its change is ${LAND_UNKNOWN}.` : ''
  const unfinished = job.bundle?.unfinished ? ` ${commitsReadyLine(job.id, job.bundle)}.` : ''
  const earlier = earlierLines(job).map(l => ` ${l}.`).join('')
  const changed = (job.mainNote ? ` Note: ${job.mainNote}.` : '') + unfinished + earlier + landing + (job.card?.done ? ' Its card is marked done.' : '') + (job.deliveredLate ? ` It was ${LATE_LINE}.` : '') + (job.diffStat ? ` Commits: ${diffStatSummary(job.diffStat)}.` : '') + files
  switch (kind) {
    case 'pr': {
      const pr = prOf(o.events, job.repo)!
      if (landed) return `${NOTICE_PREFIX}${head}: PR #${pr.n} merged ${where}.${changed} ${pr.url}`
      return `${NOTICE_PREFIX}${head}: PR #${pr.n} ready ${where}.${changed} ${pr.url}`
    }
    case 'blocked': {
      const q = oneLine(job.result ?? '', 300)
      return `${NOTICE_PREFIX}${head}: blocked, it needs an answer ${where}.${changed}${q ? ` Question from the job: "${q}"` : ''}`
    }
    case 'failed':
      return `${NOTICE_PREFIX}${head}: failed ${where}.${changed} Reason given: "${oneLine(job.reason ?? job.result ?? 'it did not finish', 200)}"`
    default:
      return `${NOTICE_PREFIX}${head}: ${landed ? 'merged' : 'done, ready for you to check'} ${where}.${changed}`
  }
}

/** Telegram refuses a message over 4096 characters; the summary stays well under it. */
const SUMMARY_LINES = 20
const SUMMARY_CHARS = 3500

/** The one summary sent when quiet hours end: each held notice on its own line, at most 20 and under 3500 characters ("and K more"). One held notice is sent as it is. */
export function summaryText(texts: readonly string[]): string {
  if (texts.length === 1) return texts[0]!
  const head = `${NOTICE_PREFIX}${texts.length} jobs ended while you were away:`
  const lines: string[] = []
  let size = head.length
  for (const t of texts.slice(0, SUMMARY_LINES)) {
    const line = `- ${t.startsWith(NOTICE_PREFIX) ? t.slice(NOTICE_PREFIX.length) : t}`.slice(0, 400)
    if (size + line.length + 1 > SUMMARY_CHARS) break
    lines.push(line)
    size += line.length + 1
  }
  const more = texts.length - lines.length
  return `${head}\n${lines.join('\n')}${more > 0 ? `\nand ${more} more` : ''}`
}
