// What a page may show of the Claude cloud accounts: shapes, limits and words, with no files and no Node.

import { CREDIT_READING_MAX_AGE_MS } from '../../ai-setup/view.ts'
import { offWords } from '../../lib/core/local-worker.ts'
import type { SessionMessage } from '../run-record.ts'

/** The most an owner may set as an account's jobs at once. */
export const CLOUD_LIMIT_MAX = 20
export const CLOUD_LABEL_MAX = 80

/** The accounts file is there and cannot be read: said wherever the accounts would be. The file is named, never its full path. */
export const CLOUD_UNREADABLE = 'The list of Claude cloud accounts cannot be read'
export const CLOUD_UNREADABLE_HELP = 'Nothing in it is changed, and cloud jobs wait. On the computer that runs this dashboard, mend cloud-accounts.json in its auth folder, or make it readable again.'
/** Entries of the file that are not understood. */
export const unusableWords = (entries: readonly string[]): string => `Cannot be used, and kept as written in cloud-accounts.json: ${entries.join(', ')}.`

/** A session whose job has ended: the owner archives it on claude.ai, then takes it off the list. */
export interface CloudSessionToClear {
  /** The session's id; `url` opens it. */
  session: string
  url: string
  job: string
  /** The first line of what the job was asked. */
  title: string
  endedAt: number
  /** The job was cancelled or failed: nothing can stop a session from here, so it may still be working. */
  mayRun?: true
  /** Its commits did not come back, as far as is known: the branch they are on. */
  notBack?: { repo: string; branch: string }
}

/** What to do before one is archived, in words; [] when nothing. The branch is named beside it. */
export const clearWarnings = (s: Pick<CloudSessionToClear, 'mayRun' | 'notBack'>): string[] => [
  ...(s.notBack ? ['Its commits did not come back: look at the branch first.'] : []),
  ...(s.mayRun ? ['It may still be running: stop it there first.'] : []),
]

/** A repo of an account, for the owner only. Never its routine's address or token. */
export interface CloudRepoRow { repo: string; model?: string; on: boolean; mainNotProtected?: true }

/** What is known of an account's plan. Empty: nothing. */
export interface CloudCreditRow {
  /** When the reading was taken. */
  at?: number
  used?: { window: string; pct: number; resetsAt: string | null }[]
  /** It is used up: why, and until when. */
  spent?: string
}

/** How much of the plan is used and how old that is, or that it is not known. */
export function cloudCreditWords(c: CloudCreditRow, now: number): string {
  const min = c.at === undefined ? null : Math.max(0, Math.floor((now - c.at) / 60_000))
  const ago = min === null ? '' : min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} days ago`
  if (c.spent) return `Plan used up: ${c.spent}${ago ? ` · read ${ago}` : ''}`
  if (c.at === undefined || !c.used?.length || now - c.at > CREDIT_READING_MAX_AGE_MS) return `Credit not known${ago ? ` · last read ${ago}` : ''}`
  const used = c.used.map(w => `${w.window} ${w.resetsAt && Date.parse(w.resetsAt) <= now ? 'reset since' : `${Math.round(w.pct)}%`}`)
  return `Plan used: ${used.join(', ')} · read ${ago}`
}

/** One account as a computer, in GET /api/workers. */
export interface CloudAccountRow {
  /** What a job's --on takes: `cloud.<account>`. */
  name: string
  /** The email of its plan, or what the owner calls it; the account's own name when they gave none. */
  label: string
  /** Its jobs that run now, and that wait for it. */
  running: number
  waiting: number
  maxAtOnce: number
  /** The owner switched it off: it takes no jobs. `maxAtOnce` is what it runs when on again. */
  off?: true
  /** How many repos are set up, for a caller that may not see which. */
  repoCount: number
  toClearCount: number
  /** Owner only. */
  credit?: CloudCreditRow
  /** Owner only. */
  repos?: CloudRepoRow[]
  /** Owner only: repos of this account whose entry cannot be used. */
  unusableRepos?: string[]
  toClear?: CloudSessionToClear[]
}

/** How far a message to a session got, for the line under it. `ended`: its job is over. `asks`: a question of the job is open, which holds what is no answer (talk.ts). */
export function sessionMessageWords(m: Pick<SessionMessage, 'state' | 'why' | 'question'>, ended: boolean, asks = false): string {
  switch (m.state) {
    case 'waiting': return ended ? 'Not sent: the job ended first.' : asks && !m.question ? 'Not sent yet: it goes in once the open question is answered.' : 'Not sent yet.'
    case 'sent': return ended ? 'Sent.' : 'Sent. The session reads it between two steps.'
    case 'read': return 'Read by the session.'
    case 'refused': return `Not sent: ${m.why ?? 'no reason is known'}`
    case 'unsure': return `It may not have arrived${m.why ? `: ${m.why}` : ''}. ${ended ? 'Look at claude.ai.' : 'It is not sent again by itself: look at claude.ai, or send it again.'}`
  }
}

/** What the text of the routine is to say. */
export const ROUTINE_TEXT = 'Do what the text sent with this run says.'
/** Where a routine is made. The Claude app has no API trigger, so it is opened in a web browser. */
export const ROUTINES_PAGE = 'claude.ai/code/routines'
/** What the owner does on GitHub and claude.ai before an account or a repo is added: the words of docs/WORKERS.md, "Claude cloud" (tests/cloud-accounts.test.ts compares them). */
export const CLOUD_SET_UP: readonly string[] = [
  'On GitHub, install the Claude app for that one repo, and protect its default branch.',
  `In a web browser (the Claude app has no API trigger), open ${ROUTINES_PAGE}, choose "New task" and pick the repo, model and environment.`,
  `Under "Instructions" write "${ROUTINE_TEXT}" Under "Advanced settings" > "Connectors", remove them all.`,
  'Under "Trigger", add "API". Copy the curl example, then the token ("token shown once").',
]

/** What the "Send a test job" button asks for. */
export const CLOUD_TEST_TASK = 'This is a test that Claude cloud jobs work here. Add a file named sya-cloud-test.md with the one line "It works.", commit it on your branch, and change nothing else.'

/** "2 of 5 jobs · 1 waiting", or "Nothing running". */
export const cloudJobsWords = (a: Pick<CloudAccountRow, 'running' | 'waiting' | 'maxAtOnce' | 'off'>): string =>
  [a.off ? offWords(a.running) : a.running ? `${a.running} of ${a.maxAtOnce} jobs` : 'Nothing running', ...(a.waiting ? [`${a.waiting} waiting`] : [])].join(' · ')

export const toClearWords = (n: number): string => `${n} ${n === 1 ? 'session' : 'sessions'} to clear`

/** `https://github.com/example/shop` as `example/shop`. */
export const repoName = (repo: string): string => repo.replace(/^https:\/\/github\.com\//, '')
