// The Host's exposure review: a request in its chat thread to read the exposure report
// (lib/system/exposure.ts) and answer with the top risks and up to five actions, each a decision card.
// Asked three ways: the owner's button on the Exposure page, once a week, and whenever the report's
// list of biggest exposures changes. The request carries no report data: the Host reads the
// report itself (`seeyourai internal exposure`).

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { maintainerOf } from '../lib/bot/maintainer-store.ts'
import { collectExposure } from '../lib/system/exposure.ts'
import { appendMessage } from './chat.ts'

export const REVIEW_FILE = 'exposure-review.json'
export const WEEK_MS = 7 * 24 * 60 * 60_000
/** The check itself (it runs git) is made at most this often. */
const CHECK_EVERY_MS = 60 * 60_000

export type ReviewReason = 'owner' | 'weekly' | 'changed'

const WHY: Record<ReviewReason, string> = {
  owner: 'The owner asked for it.',
  weekly: 'This is the weekly review.',
  changed: 'The list of biggest exposures changed.',
}

/** What the Host is asked. Short: its own instructions say how to answer. */
export const reviewRequest = (reason: ReviewReason): string =>
  `Exposure review. ${WHY[reason]} Read the report with \`seeyourai internal exposure\`, then post one short summary here: the top risks in plain words and up to 5 recommended actions, each as a decision card (Do it / Not now), the one you recommend first.`

interface ReviewState { signature?: string; askedAt?: number; checkedAt?: number }

const statePath = (home: string): string => join(home, REVIEW_FILE)
function readState(home: string): ReviewState {
  try { return JSON.parse(readFileSync(statePath(home), 'utf8')) as ReviewState } catch { return {} }
}

/** Put the request in the Host's main thread. Null = this computer has no Host. */
const OWNER_ASK_EVERY_MS = 10 * 60_000

export async function askMaintainerReview(home: string, reason: ReviewReason, now = Date.now(), signature?: string): Promise<{ maintainer: string } | null> {
  const m = maintainerOf(home)
  if (!m) return null
  // One ask from the page per 10 minutes: a loop of requests (any program here can reach the route) never floods the Host.
  const last = readState(home).askedAt
  if (reason === 'owner' && last !== undefined && now - last < OWNER_ASK_EVERY_MS) return { maintainer: m.name }
  await appendMessage(home, m.name, 'main', 'in', reviewRequest(reason), undefined, undefined, undefined, undefined, undefined, undefined, 'harness')
  const prev = readState(home)
  await writeFileAtomic(statePath(home), JSON.stringify({ ...prev, askedAt: now, ...(signature ? { signature } : {}) }) + '\n')
  return { maintainer: m.name }
}

/** Called by the tick: asks for a review when a week has passed or the biggest exposures changed. Never throws. */
export async function reviewIfDue(home: string, now = Date.now(), o: { git?: boolean; userHome?: string } = {}): Promise<ReviewReason | null> {
  try {
    if (!maintainerOf(home)) return null
    const st = readState(home)
    if (st.checkedAt !== undefined && now - st.checkedAt < CHECK_EVERY_MS) return null
    const report = await collectExposure({ home, ...(o.git === false ? { git: false } : {}), ...(o.userHome ? { userHome: o.userHome } : {}) })
    const changed = st.signature !== undefined && st.signature !== report.signature
    const weekly = st.askedAt === undefined || now - st.askedAt >= WEEK_MS
    const reason: ReviewReason | null = changed ? 'changed' : weekly ? 'weekly' : null
    if (!reason) {
      await writeFileAtomic(statePath(home), JSON.stringify({ ...st, checkedAt: now }) + '\n')
      return null
    }
    await askMaintainerReview(home, reason, now, report.signature)
    await writeFileAtomic(statePath(home), JSON.stringify({ ...readState(home), checkedAt: now }) + '\n')
    return reason
  } catch {
    // A failed check still counts as a check: it is tried again after CHECK_EVERY_MS, not on every tick.
    await writeFileAtomic(statePath(home), JSON.stringify({ ...readState(home), checkedAt: now }) + '\n').catch(() => {})
    return null
  }
}
