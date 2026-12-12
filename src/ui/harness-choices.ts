// The two Claude harness choices for every harness/tool picker in the UI (Run now, Work the queue,
// Runs on, Start a copy): Claude Code on your plan vs Claude Agent SDK on an Anthropic API key.
// Pure, so the tests compile it without React or Node.

import { DEFAULT_MAX_BUDGET_USD } from '../lib/jobs/job-runner.ts'

export const CLAUDE_CODE_OPTION_LABEL = 'Claude Code — your plan'
export const AGENT_SDK_HINT = 'It uses an Anthropic API key and its credit, not your plan.'

export function agentSdkOptionLabel(maxBudgetUsd?: number): string {
  const cap = typeof maxBudgetUsd === 'number' && Number.isFinite(maxBudgetUsd) && maxBudgetUsd > 0 ? maxBudgetUsd : DEFAULT_MAX_BUDGET_USD
  return `Claude Agent SDK — API key, billed per token, up to $${cap}`
}

export interface HarnessPickerOption {
  value: string
  label: string
  hint?: string
  disabled?: boolean
  reason?: string
}

/** The two Claude harness options: Claude Code (your plan) and Claude Agent SDK (API key, billed per token, up to $N). */
export function claudeHarnessOptions(o: {
  maxBudgetUsd?: number
  claudeDisabled?: string
  sdkDisabled?: string
  sdkValue?: string
} = {}): HarnessPickerOption[] {
  return [
    {
      value: 'claude-code',
      label: CLAUDE_CODE_OPTION_LABEL,
      ...(o.claudeDisabled ? { disabled: true, reason: o.claudeDisabled, } : {}),
    },
    {
      value: o.sdkValue ?? 'agent-sdk',
      label: agentSdkOptionLabel(o.maxBudgetUsd),
      hint: AGENT_SDK_HINT,
      ...(o.sdkDisabled ? { disabled: true, reason: o.sdkDisabled } : {}),
    },
  ]
}
