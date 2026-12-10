// The API key an Agent SDK job is billed to, found ON THE COMPUTER THAT RUNS THE JOB. A key stays where it was
// put: it is never in an agent package, a job, an event, a log or the record, and it is never sent to another
// computer. A worker with no key for the job refuses it, in words.
//
// Where it looks, in order, for the job's agent:
//   1. the agent's own Agent SDK key file (`seeyourai agent config <agent> sdk-key`),
//   2. the agent's own "bill to an API key" key (`seeyourai agent billing <agent> api-key`),
//   3. this computer's key for jobs: `<home>/job-credentials/anthropic-api-key` (mode 600, one line).
// The agent's own keys (1, 2) are used only for a job from this computer itself, or from a main computer the agent
// allows (`BOT_JOBS_FROM` in its declaration: a list of main-computer ids); otherwise only the jobs key (3).
// A key file that is refused (others can read it) fails the job with the reason: it never falls through to another key.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { botEnvPath, botsDirOf } from '../bot/bot-roster.ts'
import { API_KEY_KEY, keyProblem } from '../bot/billing.ts'
import { parseEnvFile } from '../bot/env-file.ts'
import { readSdkKey, sdkAuthFileOf } from '../harness/sdk-auth.ts'

/** This computer's own key for Agent SDK jobs. */
export const computerKeyFile = (home: string): string => join(home, 'job-credentials', 'anthropic-api-key')

const AGENT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export type FoundKey = { key: string; from: 'agent sdk key' | 'agent billing key' | 'this computer' }

/** A key file that exists but may not be used (others can read it): the job fails with this, it does not look further. */
export class KeyFileError extends Error {}

/** A rule of the agent's declaration that is not accepted (said as it is; the job fails with it, nothing falls back to another key). */
export class KeyRuleError extends Error {}

/**
 * Does the agent's declaration allow jobs from this main computer (`BOT_JOBS_FROM`: a list of main-computer ids)?
 * `*` (any main computer) is not accepted: an agent's key is handed out one main computer at a time.
 */
export function agentAllowsJobsFrom(decl: Record<string, string>, primaryNodeId: string | undefined): boolean {
  const list = (decl.BOT_JOBS_FROM ?? '').split(',').map(x => x.trim()).filter(Boolean)
  if (list.some(x => x.includes('*'))) throw new KeyRuleError("BOT_JOBS_FROM=* is not accepted: list the main computer's id (or ids, comma separated) instead of a wildcard")
  return !!primaryNodeId && list.includes(primaryNodeId)
}

const readKeyFile = (file: string): Promise<string | null> =>
  readSdkKey(file).catch(e => { throw new KeyFileError(e instanceof Error ? e.message : String(e)) })

export async function findJobApiKey(o: { home: string; agent?: string; /** the job comes from this computer's own runner */ local?: boolean; primaryNodeId?: string }): Promise<FoundKey | null> {
  if (o.agent && AGENT_NAME_RE.test(o.agent)) {
    const raw = await readFile(botEnvPath(botsDirOf(o.home), o.agent), 'utf8').then(parseEnvFile, () => null)
    if (raw && (o.local || agentAllowsJobsFrom(raw, o.primaryNodeId))) {
      const sdk = await readKeyFile(sdkAuthFileOf(o.home, o.agent, raw))
      if (sdk) return { key: sdk, from: 'agent sdk key' }
      const billed = (raw[API_KEY_KEY] ?? '').trim()
      if (billed && !keyProblem(billed)) return { key: billed, from: 'agent billing key' }
    }
  }
  const own = await readKeyFile(computerKeyFile(o.home))
  return own ? { key: own, from: 'this computer' } : null
}

/** Why a job cannot run for want of a key: no key on this computer, said without naming one. */
export const noKeyMessage = (agent: string | undefined): string =>
  `this job runs on the Agent SDK and needs an Anthropic API key on this computer, and there is none${agent ? ` for ${agent}` : ''}: ` +
  'give the agent one here (seeyourai agent config <agent> sdk-key), or put one in the jobs key file (docs/WORKERS.md), or run the job on Claude Code (runner:claude-code)'
