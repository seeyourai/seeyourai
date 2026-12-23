// Is this command run by the agent's own live session? The board's feed marks such a line `own` (feed-event.ts), and the nightly
// read counts only marked lines as the agent's own day. `by: 'bot'` cannot say it: a job, a clone, the harness and anyone with
// `--bot` write as the agent too, and what they write may rest on outside input.
//
// The environment is only a first sieve (a clone or a job can drop a variable). The proof is the process: it must stand under the
// pane of this agent's own tmux session, which the harness started. A clone has a pane of its own, a job is a child of the
// job runner, and a process cut loose from its parent leads to neither. What cannot be read counts as no.

import { execFile } from 'node:child_process'
import { isAgentSession } from '../lib/core/agent-session.ts'
import { panePids } from '../lib/system/tmux.ts'

export interface OwnSessionDeps {
  /** The pids of a tmux session's panes; empty = no such session, or not readable. */
  panes?: (session: string) => Promise<number[]>
  /** A process's parent; null = gone or not readable. */
  parentOf?: (pid: number) => Promise<number | null>
}

const psParent = (pid: number): Promise<number | null> => new Promise(res => {
  execFile('ps', ['-o', 'ppid=', '-p', String(pid)], { timeout: 5_000 }, (err, out) => {
    const n = Number((out ?? '').trim())
    res(!err && Number.isInteger(n) && n > 0 ? n : null)
  })
})

/** `session` is the agent's tmux session from its declaration, never from the environment. */
export async function inOwnSession(o: { env: Readonly<Record<string, string | undefined>>; bot: string; session: () => Promise<string | undefined>; pid: number }, d: OwnSessionDeps = {}): Promise<boolean> {
  if (!isAgentSession(o.env) || o.env.BOT_NAME !== o.bot || o.env.SEEYOURAI_INSTANCE || o.env.SEEYOURAI_JOB) return false
  try {
    const session = await o.session()
    const panes = session ? await (d.panes ?? panePids)(session) : []
    if (!panes.length) return false
    let pid: number | null = o.pid
    for (let hop = 0; hop < 64 && pid !== null && pid > 1; hop++) {
      if (panes.includes(pid)) return true
      pid = await (d.parentOf ?? psParent)(pid)
    }
  } catch { /* not proven */ }
  return false
}
