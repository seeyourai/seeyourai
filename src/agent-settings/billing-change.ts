// "Bill to" of a Claude Code agent, as its Settings page and `seeyourai agent billing` show and
// change it (agent-settings/billing.ts has the mechanism). Whether a key is saved is said; the key
// itself never leaves here: not in a state, an error, or a log line.

import { readFile } from 'node:fs/promises'
import { botEnvPath } from '../lib/core/declared.ts'
import { parseEnvFile, type EnvRecord } from '../lib/core/env-file.ts'
import { isRestrictedBot } from '../lib/core/restricted.ts'
import { harnessOf } from '../harness/which.ts'
import { API_KEY_KEY, BILL_TO_KEY, billingOf, dropHandSettings, handSettingsLabel, keyProblem, workspaceProblem, WORKSPACE_KEY, type BillTo } from './billing.ts'
import { configSet, configUnset } from '../agents/index.ts'

/** Said wherever an API key is chosen. */
export const CREDIT_WARNING = "Billed to the key's organization balance. Promotional credit may not apply; if that balance is empty the agent stops with 'Credit balance is too low'. Check the Console first."

export interface BillingPaths {
  seeyouraiHome: string
  botsDir: string
  bot: string
}

export interface BillingState {
  bot: string
  /** Bill to is a Claude Code setting; on a local model or another tool it does not apply. */
  applies: boolean
  to: BillTo
  hasKey: boolean
  workspace: string
  /** A `--settings …` written into BOT_CMD by hand, which the owner may remove: its flag and file, never inline contents. */
  handSettings: string | null
  /** A locked-down agent: its `--settings` holds its lockdown, so Bill to a key and removing it are not offered. */
  restricted: boolean
}

export const RESTRICTED_REFUSAL = "This agent is locked down and its launch command's --settings holds the lockdown rules. Billing a key or removing that --settings would strip them, so it is not offered here."

export class BillingError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

async function envOf(p: BillingPaths): Promise<EnvRecord> {
  const f = botEnvPath(p.botsDir, p.bot)
  if (!(await Bun.file(f).exists())) throw new BillingError(`unknown agent: ${p.bot}`, 404)
  return parseEnvFile(await readFile(f, 'utf8'))
}

export async function readBilling(p: BillingPaths): Promise<BillingState> {
  const env = await envOf(p)
  const b = billingOf(env)
  return {
    bot: p.bot,
    applies: harnessOf(env).harness.account === 'claude-plan' && !(env.BOT_PROVIDER ?? '').trim(),
    ...b,
    handSettings: handSettingsLabel(env.BOT_CMD ?? ''),
    restricted: isRestrictedBot(env, env.BOT_CMD ?? ''),
  }
}

export interface BillingChange {
  to?: BillTo
  /** A new key. Empty is not a removal: `removeKey` is. */
  key?: string
  removeKey?: boolean
  /** '' clears it. */
  workspace?: string
  /** Take the hand-written `--settings …` out of BOT_CMD. */
  dropHandSettings?: boolean
}

/** One change, checked whole before anything is written. `changed` false = it already was. */
export async function setBilling(p: BillingPaths, c: BillingChange): Promise<{ changed: boolean }> {
  const env = await envOf(p)
  const now = await readBilling(p)
  if (c.to && c.to !== 'plan' && c.to !== 'api-key') throw new BillingError('Bill to is plan or api-key.')
  if (c.to === 'api-key' && !now.applies) throw new BillingError('Bill to applies to Claude Code agents on Claude only.', 409)
  if (now.restricted && (c.to === 'api-key' || c.dropHandSettings)) throw new BillingError(RESTRICTED_REFUSAL, 409)
  const key = c.key?.trim()
  if (key !== undefined) {
    const bad = keyProblem(key)
    if (bad) throw new BillingError(bad)
  }
  const workspace = c.workspace?.trim()
  if (workspace !== undefined && workspaceProblem(workspace)) throw new BillingError(workspaceProblem(workspace)!)
  if ((c.to ?? now.to) === 'api-key' && now.handSettings && !c.dropHandSettings) {
    throw new BillingError('BOT_CMD has its own --settings, and a second one may replace it: remove that first (drop-hand-settings), then bill the key.', 409)
  }
  const hasKey = key ? true : c.removeKey ? false : now.hasKey
  const to = c.to ?? now.to
  if (to === 'api-key' && !hasKey) throw new BillingError('Save an API key first: without one it cannot bill a key.')

  const writes: [string, string | null][] = []
  if (key && key !== (env[API_KEY_KEY] ?? '').trim()) writes.push([API_KEY_KEY, key])
  if (c.removeKey && now.hasKey) writes.push([API_KEY_KEY, null])
  if (workspace !== undefined && workspace !== now.workspace) writes.push([WORKSPACE_KEY, workspace || null])
  if (c.to && c.to !== now.to) writes.push([BILL_TO_KEY, c.to === 'plan' ? null : 'api-key'])
  if (c.dropHandSettings && env.BOT_CMD && now.handSettings) writes.push(['BOT_CMD', dropHandSettings(env.BOT_CMD)])
  for (const [k, v] of writes) await (v === null ? configUnset(p.botsDir, p.bot, k) : configSet(p.botsDir, p.bot, k, v))
  // The files are not touched here: a live session's --settings still reads them. The watchdog
  // writes or removes them before the next launch, so every change applies at the restart.
  return { changed: writes.length > 0 }
}

/** One line for the CLI. */
export function describeBilling(s: BillingState): string[] {
  const out = [!s.applies
    ? `${s.bot}: Bill to does not apply (it is not a Claude Code agent on Claude).`
    : s.to === 'api-key'
      ? `${s.bot} bills an Anthropic API key${s.workspace ? ` (workspace ${s.workspace})` : ''}.`
      : `${s.bot} bills its plan (the signed-in Claude subscription).`]
  out.push(s.hasKey ? 'An API key is saved.' : 'No API key is saved.')
  if (s.handSettings) out.push(`BOT_CMD has a hand-written ${s.handSettings}; remove it with --drop-hand-settings.`)
  if (s.applies && s.to === 'api-key') out.push(CREDIT_WARNING)
  return out
}
