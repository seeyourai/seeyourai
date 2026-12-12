// SYA-645: Agent SDK as its own harness choice — pure tests for the picker option list,
// the one-line hint, and the harness + billing label across run rows, job notices and cards.

import { describe, expect, test } from 'bun:test'
import { AGENT_SDK_HINT, agentSdkOptionLabel, CLAUDE_CODE_OPTION_LABEL, claudeHarnessOptions } from '../src/ui/harness-choices.ts'
import { harnessBillingLabel } from '../src/lib/jobs/run-record.ts'
import { runLine } from '../src/ui/run-rows.ts'
import { noticeText } from '../src/lib/jobs/job-notice.ts'
import { planCard } from '../src/lib/jobs/job-card.ts'
import type { Job } from '../src/lib/jobs/job-store.ts'

const baseJob = (o: Partial<Job> = {}): Job => ({
  id: 'j-abc123',
  worker: 'demo-linux',
  prompt: 'x',
  status: 'done',
  createdAt: 0,
  startedAt: 0,
  claimedAt: 0,
  endedAt: 5 * 60_000,
  timeoutSec: 1800,
  seq: 1,
  events: 0,
  eventBytes: 0,
  card: { bot: 'helperbot', id: 'SYA-645', written: 0, noteAt: 0, started: false, closed: false },
  ...o,
})

describe('harness picker options', () => {
  test('lists Claude Code (plan) and Claude Agent SDK (API key, billed per token, up to $N) separately', () => {
    const opts = claudeHarnessOptions({ maxBudgetUsd: 12 })
    expect(opts).toEqual([
      { value: 'claude-code', label: 'Claude Code — your plan' },
      {
        value: 'agent-sdk',
        label: 'Claude Agent SDK — API key, billed per token, up to $12',
        hint: 'It uses an Anthropic API key and its credit, not your plan.',
      },
    ])
    expect(CLAUDE_CODE_OPTION_LABEL).toBe('Claude Code — your plan')
    expect(AGENT_SDK_HINT).toBe('It uses an Anthropic API key and its credit, not your plan.')
  })

  test('defaults cap to $5 and supports custom sdkValue and disabled reasons', () => {
    expect(agentSdkOptionLabel()).toBe('Claude Agent SDK — API key, billed per token, up to $5')
    expect(agentSdkOptionLabel(0)).toBe('Claude Agent SDK — API key, billed per token, up to $5')
    const opts = claudeHarnessOptions({ sdkValue: 'claude-agent-sdk', claudeDisabled: 'out of credit' })
    expect(opts[0]).toEqual({ value: 'claude-code', label: 'Claude Code — your plan', disabled: true, reason: 'out of credit' })
    expect(opts[1]!.value).toBe('claude-agent-sdk')
  })
})

describe('harness and billing label', () => {
  test('formats Claude Agent SDK with API key and cost vs Claude Code with plan', () => {
    expect(harnessBillingLabel({ runner: 'agent-sdk', billing: 'api-key', costUsd: 0.42 })).toBe('Claude Agent SDK · API key · $0.42')
    expect(harnessBillingLabel({ runner: 'agent-sdk' })).toBe('Claude Agent SDK · API key')
    expect(harnessBillingLabel({ runner: 'claude-code', billing: 'plan' })).toBe('Claude Code · plan')
    expect(harnessBillingLabel({ runner: 'claude-code' })).toBe('Claude Code · billing unknown')
    expect(harnessBillingLabel({ harness: 'ollama' })).toBe('Ollama · free (local)')
  })

  test('run rows, job notices and cards all show which harness ran and what paid for it', () => {
    const sdk = baseJob({ runner: 'agent-sdk', billing: 'api-key', costUsd: 0.42 })
    expect(runLine(sdk)).toStartWith('Claude Agent SDK · API key · $0.42')
    expect(noticeText({ job: sdk, kind: 'done', title: 'Test card', events: [] })).toContain('Claude Agent SDK · API key · $0.42')
    const sdkCard = planCard(sdk, [], 5 * 60_000)!.actions.map(a => (a as { text: string }).text).join('\n')
    expect(sdkCard).toContain('Claude Agent SDK · API key · $0.42')

    const cc = baseJob({ runner: 'claude-code', billing: 'plan' })
    expect(runLine(cc)).toStartWith('Claude Code · plan')
    expect(noticeText({ job: cc, kind: 'done', title: 'Test card', events: [] })).toContain('Claude Code · plan')
    const ccCard = planCard(cc, [], 5 * 60_000)!.actions.map(a => (a as { text: string }).text).join('\n')
    expect(ccCard).toContain('Claude Code · plan')
  })
})
