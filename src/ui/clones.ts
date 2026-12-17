// A CLONE is the owner's word for an instance (commands/instances.ts): a live copy of an agent, sharing its living brain, started for one
// task. Everywhere one shows it is marked a clone and is never the agent itself; the original is in charge.
// Pure, so the tests compile it. Internal names (instance, routes) stay.

import { cloneTitle } from '../lib/jobs/instance-title.ts'

export { cloneHref } from '../lib/jobs/clone-chat.ts'

export interface CloneFacts { id: string; agent: string; task: string; title?: string; card?: string; state?: string }

/** The clones under each agent, in the order given (oldest first is the list's order); agents with none are absent. */
export function groupClones<C extends { agent: string }>(clones: readonly C[]): Map<string, C[]> {
  const out = new Map<string, C[]>()
  for (const c of clones) out.set(c.agent, [...(out.get(c.agent) ?? []), c])
  return out
}

/** The row's name: 'helperbot · clone i-063d' (the id shortened to its first four hex digits after `i-`). */
export const cloneName = (c: Pick<CloneFacts, 'id' | 'agent'>): string => `${c.agent} · clone ${shortId(c.id)}`

/** i-063dabcd -> i-063d: enough to tell clones of one agent apart. */
export const shortId = (id: string): string => (/^i-[a-f0-9]{8}$/.test(id) ? id.slice(0, 6) : id)

/** The row's one line: its card when it has one, else its title (never the long brief). */
export function cloneLine(c: Pick<CloneFacts, 'task' | 'title' | 'card'>): string {
  const title = cloneTitle(c)
  return c.card ? `${c.card}${title ? ` · ${title}` : ''}` : title
}

/** The sidebar's line when the clones list could not be read: the last list it had stays shown, and the next poll asks again. */
export const CLONES_RETRYING = "Couldn't load clones, retrying"

/** The quiet line on the agent's own chat: '2 clones running', nothing when none. */
export const clonesRunning = (n: number): string => (n <= 0 ? '' : `${n} ${n === 1 ? 'clone' : 'clones'} running`)

/** The label a clone's messages carry in its chat, so it is never read as the agent itself. */
export const cloneSpeaker = (c: Pick<CloneFacts, 'id' | 'agent'>): string => `clone ${shortId(c.id)} of ${c.agent}`

/** The Start a clone form's words. */
export const cloneFormTitle = (agent: string): string => `Start a clone of ${agent}`
export const cloneFormText = (agent: string): string => `A clone of ${agent} works on one task, sharing its living brain. Talk to it here.`

/** Misses in a row before a clone that was in the running list is taken as ended (one poll can miss a job file being rewritten). */
export const CLONE_MISSES_TO_END = 2

/**
 * Whether a clone's page shows its message box. `loaded` = the clones list has been read at least once; `clone` = this clone as that
 * list has it (running ones only); `misses` = polls in a row that loaded but did not have it. A running clone (on this computer or a
 * worker) shows the box; while the list is not read yet, or after one stray miss, it stays (a send to an ended clone says so);
 * only a clone that stays out of the running list, or is marked ended, is 'ended'.
 */
export function cloneComposer(o: { loaded: boolean; clone?: { state?: string } | undefined; misses: number }): 'show' | 'ended' {
  if (o.clone) return o.clone.state === 'ended' ? 'ended' : 'show'
  if (!o.loaded) return 'show'
  return o.misses >= CLONE_MISSES_TO_END ? 'ended' : 'show'
}

/** The clone's header words when your message has waited too long for its terminal (see cloneUnseen). */
export const CLONE_UNSEEN_NOTE = "hasn't seen your message"

export { UNSEEN_AFTER_MS, cloneUnseen } from '../lib/jobs/clone-unseen.ts'

/** The one line shown instead of the box once a clone has ended. */
export const CLONE_ENDED_NOTE = 'This clone has ended, so it can no longer be messaged. Its messages are below.'

/** What the Continue button is, said plainly beside it: a new clone that has read the old chat, not the old session. */
export const CLONE_CONTINUE_NOTE = 'Starts a new clone on the same computer and gives it this chat and its card to read. It is a new clone, not this session, which is gone.'
