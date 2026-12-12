// A CLONE is the owner's word for an instance (commands/instances.ts): a live copy of an agent, sharing its living brain, started for one
// task. Everywhere one shows it is marked a clone and is never the agent itself; the original is in charge.
// Pure and import-free, so the tests compile it. Internal names (instance, routes) stay.

export interface CloneFacts { id: string; agent: string; task: string; card?: string; state?: string }

/** The clones under each agent, in the order given (oldest first is the list's order); agents with none are absent. */
export function groupClones<C extends { agent: string }>(clones: readonly C[]): Map<string, C[]> {
  const out = new Map<string, C[]>()
  for (const c of clones) out.set(c.agent, [...(out.get(c.agent) ?? []), c])
  return out
}

/** The row's name: 'tidybot · clone i-063d' (the id shortened to its first four hex digits after `i-`). */
export const cloneName = (c: Pick<CloneFacts, 'id' | 'agent'>): string => `${c.agent} · clone ${shortId(c.id)}`

/** i-063dabcd -> i-063d: enough to tell clones of one agent apart. */
export const shortId = (id: string): string => (/^i-[a-f0-9]{8}$/.test(id) ? id.slice(0, 6) : id)

/** The row's one line: its card when it has one, else its task. */
export function cloneLine(c: Pick<CloneFacts, 'task' | 'card'>): string {
  const task = c.task.replace(/\s+/g, ' ').trim()
  return c.card ? `${c.card}${task ? ` · ${task}` : ''}` : task
}

/** Where a clone's chat is. */
export const cloneHref = (agent: string, id: string): string => `/bot/${encodeURIComponent(agent)}/clone/${encodeURIComponent(id)}`

/** The quiet line on the agent's own chat: '2 clones running', nothing when none. */
export const clonesRunning = (n: number): string => (n <= 0 ? '' : `${n} ${n === 1 ? 'clone' : 'clones'} running`)

/** The label a clone's messages carry in its chat, so it is never read as the agent itself. */
export const cloneSpeaker = (c: Pick<CloneFacts, 'id' | 'agent'>): string => `clone ${shortId(c.id)} of ${c.agent}`

/** The Start a clone form's words. */
export const cloneFormTitle = (agent: string): string => `Start a clone of ${agent}`
export const cloneFormText = (agent: string): string => `A clone of ${agent} works on one task, sharing its living brain. Talk to it here.`
