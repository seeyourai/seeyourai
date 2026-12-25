// A CLONE is the owner's word for an instance (instances/instances.ts): a live copy of an agent, sharing its living brain, started for one
// task. Everywhere one shows it is marked a clone and is never the agent itself; the original is in charge.
// Pure, so the tests compile it. Internal names (instance, routes) stay.

import { cloneTitle } from '../instances/view.ts'

export { cloneHref } from '../instances/view.ts'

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

/** The quiet line on the agent's own chat: '2 clones running', nothing when none. `waiting`: how many of the `n` have not started yet. */
export const clonesRunning = (n: number, waiting = 0): string => {
  if (n <= 0) return ''
  const clones = (k: number) => `${k} ${k === 1 ? 'clone' : 'clones'}`
  return !waiting ? `${clones(n)} running` : waiting >= n ? `${clones(n)} waiting` : `${clones(n - waiting)} running, ${waiting} waiting`
}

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

export { UNSEEN_AFTER_MS, cloneUnseen } from '../instances/view.ts'

/** The one line shown instead of the box once a clone has ended. */
export const CLONE_ENDED_NOTE = 'This clone has ended, so it can no longer be messaged. Its messages are below.'

/** What the Continue button is, said plainly beside it: a new clone that has read the old chat, not the old session. */
export const CLONE_CONTINUE_NOTE = 'Starts a new clone on the same computer and gives it this chat and its card to read. It is a new clone, not this session, which is gone.'

export interface CloneStatus { kind: 'working' | 'idle' | 'needs-you' | 'waiting' | 'unknown'; label: string }

/** "3h", "25m", "2d": how long ago, in one short unit pair. */
const agoWords = (ms: number): string => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  return m < 1 ? '<1m' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
}

/** What a running clone's row says it is doing: working, "needs you" (a prompt waits for an answer), "idle 3h" (since its last activity), or nothing known (an older server sends no liveness). Green is only for working. */
export function cloneStatus(c: { waiting?: string; working?: boolean; waitingForAnswer?: boolean; lastActivityAt?: number; lastChat?: { ts: string }; created: number }, now: number): CloneStatus {
  if (c.waiting) return { kind: 'waiting', label: 'waiting' }
  if (c.waitingForAnswer) return { kind: 'needs-you', label: 'needs you' }
  if (c.working === true) return { kind: 'working', label: 'working' }
  if (c.working === false) {
    const chat = c.lastChat ? Date.parse(c.lastChat.ts) : NaN
    const at = Math.max(c.lastActivityAt ?? 0, Number.isFinite(chat) ? chat : 0) || c.created
    return { kind: 'idle', label: `idle ${agoWords(now - at)}` }
  }
  return { kind: 'unknown', label: '' }
}

/** The running clones that wait for an answer, for Home's "Waiting on you". */
export const clonesNeedingYou = <C extends { state: string; waitingForAnswer?: boolean }>(cs: readonly C[]): C[] => cs.filter(c => c.state === 'running' && c.waitingForAnswer === true)
