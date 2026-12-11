// The AI tools of the example computer: what they are signed in with, their plans and usage.
// Made up. Shared by the stage that serves it and the scenes that show it as the Owner sees it.

import type { AiSetup } from '../../../src/lib/ai-setup/types.ts'

/** `spent`: tools whose meter shows nothing left (Grok with no reset time, Antigravity back at a set time). */
export function exampleAiSetup(computer: string, now: number, spent = false): AiSetup {
  const models = (...ids: string[]) => ids.map(id => ({ id, label: id }))
  const usage = (windowLabel: string, pct: number) => ({
    group: '', window: windowLabel, windowLabel, pct, remainingPct: 100 - pct, resetsAt: null,
  })
  const account = 'person@example.com'
  const setup: AiSetup = {
    computer, readAt: new Date(now).toISOString(),
    tools: [
      { id: 'claude-code', installed: { version: '2.1.10' }, signedIn: { account, plan: 'Max', org: 'Example Org' },
        usage: [usage('5-hour', 34), usage('7-day', 71)], models: models('opus', 'sonnet', 'haiku'),
        problem: "Channels are turned off by this computer's organization." },
      { id: 'codex', installed: { version: '0.90.0' }, signedIn: { account, plan: 'Plus', org: 'Example Org' },
        usage: [usage('5-hour', 12), usage('7-day', 40)], models: models('gpt-5-codex', 'gpt-5-codex-mini') },
      { id: 'antigravity', installed: { version: '1.2.0' }, signedIn: { account: null, plan: null, org: null },
        usage: [usage('5-hour', 8)], models: models('gemini-pro', 'gemini-flash') },
      { id: 'ollama', installed: { version: '0.17.0' }, signedIn: 'unknown', usage: null, models: models('qwen3:8b', 'gemma3:4b') },
      { id: 'grok', installed: { version: '1.0.0' }, signedIn: { account: 'other@example.com', plan: null, org: null },
        usage: [{ ...usage('Weekly', 3), group: 'SuperGrok', windowLabel: '7-day' }], models: models('grok-build') },
    ],
  }
  if (spent) {
    const out = (id: string, resetsAt: string | null) => {
      const tool = setup.tools.find(t => t.id === id)!
      tool.usage = tool.usage!.map(w => ({ ...w, pct: 100, remainingPct: 0, resetsAt }))
    }
    out('grok', null)
    out('antigravity', '2026-12-04T09:30:00Z')
  }
  return setup
}
