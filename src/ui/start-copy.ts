// The "Start a copy" form on an agent's Instances panel: what the owner typed, and the request it becomes.
// Pure, so the rules (task required, a tier only for a copy on this computer) are tested without a browser.

import { TIERS, TIER_NAMES, type Tier } from '../lib/jobs/model-tiers.ts'

export const THIS_COMPUTER = ''
export interface CopyForm { task: string; where: string; tier: string; harness?: '' | 'claude-code' | 'agent-sdk' }
export const EMPTY_COPY_FORM: CopyForm = { task: '', where: THIS_COMPUTER, tier: '' }
export const COPY_TIER_CHOICES: { value: string; label: string }[] = [{ value: '', label: 'Agent\'s own' }, ...TIERS.map((t: Tier) => ({ value: t, label: TIER_NAMES[t] }))]

/** Workers a copy can go to: the connected ones. */
export function copyPlaces(workers: { name: string; connected: boolean }[]): { value: string; label: string }[] {
  return [{ value: THIS_COMPUTER, label: 'This computer' }, ...workers.filter(w => w.connected).map(w => ({ value: w.name, label: w.name }))]
}

/** Why Start is off, or null when the form can go. */
export function copyFormProblem(f: CopyForm): string | null {
  return f.task.trim() ? null : 'Say what the clone should do.'
}

/** The request body. A tier only applies to a copy on this computer with Claude Code, so choosing a worker or Agent SDK drops it. */
export function copyRequest(agent: string, f: CopyForm): { agent: string; task: string; on?: string; tier?: string; runner?: 'claude-code' | 'agent-sdk' } {
  const on = f.where.trim()
  const runner = f.harness === 'agent-sdk' ? 'agent-sdk' : f.harness === 'claude-code' ? 'claude-code' : undefined
  return {
    agent,
    task: f.task.trim(),
    ...(on ? { on } : f.tier && runner !== 'agent-sdk' ? { tier: f.tier } : {}),
    ...(runner ? { runner } : {}),
  }
}
