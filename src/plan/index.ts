// The AI plans: what is left of them, what was used, and the meter that remembers it.
//
//   const r = await planLeft.claude({ home })            the 5-hour and 7-day windows, read at most once a minute
//   const { bots } = await planUsage.sessions({ bots })      tokens and cost per agent, from the transcripts on this computer
//   planMeterAt(home).samplesToSend(after, computer)     what a worker tells the main computer
//
// Numbers and plan names only: never a key, never a line of text. ./cost.ts is public too: pure arithmetic of what work cost, for the
// board and the jobs. ./view.ts is for the dashboard page, ./app.ts for the program that puts the pieces together (tests/layers.test.ts).

import { planAdvice } from './advice.ts'
import { agyLimits } from './agy-limits.ts'
import { gatherCapacity, gatherCapacityInput, isCapacityWindow } from './capacity.ts'
import { codexLimits } from './codex-limits.ts'
import { grokLimits } from './grok-limits.ts'
import { cachedPlan, exhaustedPlanReset, planLimits, readCredentials } from './limits.ts'
import {
  bucketsToSend, type CostBuckets, forgetRemoteBuckets, parseWireBuckets, parseWireSamples, recordRemoteBuckets, recordRemoteSamples, samplesToSend,
  type WireMeterSample,
} from './meter.ts'
import { gatherTelemetry } from './telemetry.ts'
import { gatherUsage } from './usage.ts'

/** What is left, asked of each provider. An answer says why when it cannot be read; none of these throws. */
export const planLeft = {
  claude: planLimits,
  codex: codexLimits,
  grok: grokLimits,
  antigravity: agyLimits,
  /** When the window that is used up starts again, or null when none is. */
  usedUpUntil: exhaustedPlanReset,
  /** The plan's name as last read, without asking. */
  savedName: cachedPlan,
  /** Claude Code's own sign-in on this computer, for reading the limits. */
  credentials: readCredentials,
  /** A sentence on how to spend what is left. */
  advice: planAdvice,
}

/** What was used, from the transcripts on this computer. */
export const planUsage = {
  /** Tokens and cost per agent and session, and per 10 minutes. */
  sessions: gatherUsage,
  /** Each tool call and turn, secrets masked. */
  events: gatherTelemetry,
  /** Who is busy now, and how full their context is. */
  capacity: gatherCapacity,
  capacityInput: gatherCapacityInput,
  isCapacityWindow,
}

/** The meter's memory across computers: a worker sends what is new, the main computer keeps it under the worker's name. */
export interface PlanMeter {
  samplesToSend(afterMs: number, computer: string): WireMeterSample[]
  /** Keeps what a worker sent; anything that is not a sample is dropped. */
  receiveSamples(computer: string, sent: unknown): void
  /** The same for its cost per 10 minutes; returns how many were taken. */
  receiveCosts(computer: string, sent: unknown, now: number): number
  /** Drops a worker's costs, when it is removed. */
  forget(computer: string): void
}

export function planMeterAt(home: string): PlanMeter {
  return {
    samplesToSend: (after, computer) => samplesToSend(home, after, computer),
    receiveSamples: (computer, sent) => { recordRemoteSamples(home, computer, parseWireSamples(sent)) },
    receiveCosts(computer, sent, now) {
      const buckets = parseWireBuckets(sent, now)
      recordRemoteBuckets(home, computer, buckets, now)
      return Object.keys(buckets).length
    },
    forget: computer => forgetRemoteBuckets(home, computer),
  }
}

/** The part of this computer's costs a worker has not sent yet. */
export const costsToSend = bucketsToSend
export type { CostBuckets }
export type { CapacityBot } from './capacity.ts'
export type { PlanLimits, PlanLimitsResult } from './limits.ts'
export type { ProviderLimitsOpts } from './provider-limits.ts'
export { providerPlans } from './provider-refresh.ts'
export type { ProviderPlan } from './provider-refresh.ts'
