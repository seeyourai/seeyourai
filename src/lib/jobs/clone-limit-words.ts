// The words for a clone blocked by a plan limit. Pure, and free of node imports: the dashboard uses it too.

/** What the server knows of a blocked clone. resetsAt (ms) is absent when the meter did not say. */
export interface CloneLimit { since: number; resetsAt?: number }

/** One plain line for the clone's thread, once per limit window. Only a clone on this computer can be restarted from here. */
export function limitThreadLine(l: CloneLimit, now: number, o: { canRestart: boolean }, when: (ms: number) => string = defaultWhen): string {
  const back = l.resetsAt !== undefined && l.resetsAt > now ? ` The limit resets ${when(l.resetsAt)}.` : ''
  return `This clone is blocked by a plan limit: its Claude login is out of plan, so it cannot answer.${back} ${o.canRestart
    ? 'Restart it to use the login this computer has now; it continues from its session.'
    : 'It runs on another computer and cannot be restarted from here: wait for the reset, or end it and start a new one.'}`
}

/** The words for a status line or a list. */
export function limitWords(l: { resetsAt?: number }, now: number, when: (ms: number) => string = defaultWhen): string {
  return l.resetsAt !== undefined && l.resetsAt > now ? `blocked by a plan limit, resets ${when(l.resetsAt)}` : 'blocked by a plan limit'
}

function defaultWhen(ms: number): string {
  return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}
