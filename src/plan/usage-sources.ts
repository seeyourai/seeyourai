// Where work is written down, for the reports that add all of it up (spend.ts, usage-window-run.ts): the job records, the folders of
// the other Claude accounts, and which sessions on this computer are clones.

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { claudeAccountsRoot } from '../ai-setup/index.ts'
import { botsDirOf, readDeclared } from '../lib/core/declared.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { type Job, jobsAt } from '../workers/index.ts'

export interface UsageSources {
  /** Every job record, without its words. */
  jobs: Job[]
  /** The `projects` folders beside the usual one: each added Claude account's, and an agent's that is declared with a folder of its own. */
  roots: string[]
}

/** `hidden`: an agent this caller is not told about; its jobs are left out. */
export async function usageSources(home: string, hidden: (agent: string | undefined) => boolean = () => false): Promise<UsageSources> {
  // From the folders, not the list of accounts: one taken off the list keeps its history, and that was spent too.
  const root = claudeAccountsRoot(home)
  const added = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter(e => e.isDirectory() && /^a-[0-9a-f]{8}$/.test(e.name)).map(e => join(root, e.name))
  // An agent on a model of its own provider (Ollama) is no Claude account and has no price here.
  const own = ((await readDeclared(botsDirOf(home), { sort: false, unreadable: 'skip' }).catch(() => null)) ?? []).filter(d => d.env.CLAUDE_CONFIG_DIR && !d.env.BOT_PROVIDER && !hidden(d.name)).map(d => expandTilde(d.env.CLAUDE_CONFIG_DIR!))
  const jobs = (await jobsAt(home).numbers()).filter(j => !hidden(j.agent) && !hidden(j.startedBy) && !hidden(j.card?.bot))
  return { jobs, roots: [...new Set([...added, ...own])].map(d => join(d, 'projects')) }
}

export interface CloneSessionRef { id: string; /** Since when its transcript is its own: what is older was copied from the session it carries on. */ since: number; card: string }

/** The clones that ran on this computer by their Claude Code session. Their transcripts are in the agent's own project folder. */
export function cloneSessions(jobs: readonly Job[]): Map<string, CloneSessionRef> {
  const out = new Map<string, CloneSessionRef>()
  const carriesOn = new Map<string, string>()
  for (const j of jobs) {
    const c = j.clone
    if (!c?.sessionId) continue
    out.set(c.sessionId, { id: c.id, since: j.createdAt, card: c.card?.id ?? j.card?.id ?? '' })
    if (c.forkSession) carriesOn.set(c.sessionId, c.forkSession)
  }
  // A restarted clone's transcript starts with the old clone's: that part is a clone's too.
  for (const [session, ref] of out) {
    const been = new Set([session])
    for (let from = carriesOn.get(session); from && !been.has(from); from = carriesOn.get(from)) {
      been.add(from)
      const before = out.get(from)
      if (!before) break
      ref.since = Math.min(ref.since, before.since)
    }
  }
  return out
}
