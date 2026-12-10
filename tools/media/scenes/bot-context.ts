// A bot's Memory tab: the Context section (phone-first), showing what is sent to the model on
// each turn, split by startup part with token counts and % of startup tokens, plus sessions (24h) and history.

import { shot, type Scene } from '../scene-kit.ts'

const SAMPLE_CONTEXT = {
  bot: 'helperbot',
  harness: 'claude-code',
  supported: true,
  startupTokens: 12800,
  startupExact: true,
  sessions24h: 4,
  historyTokens: 2150,
  parts: [
    { id: 'system', label: 'System prompt & other', kind: 'system', tokens: 6370, exact: false, pct: 49.8 },
    { id: 'instruction:AGENTS.md', label: 'AGENTS.md', kind: 'instruction', tokens: 1980, exact: false, pct: 15.5 },
    { id: 'mcp:mail', label: 'MCP: mail', kind: 'mcp', tokens: 1800, exact: false, pct: 14.1 },
    { id: 'mcp:web', label: 'MCP: web', kind: 'mcp', tokens: 1800, exact: false, pct: 14.1 },
    { id: 'memory:memory/MEMORY.md', label: 'memory/MEMORY.md', kind: 'memory', tokens: 850, exact: false, pct: 6.6 },
  ],
}

export const scenes: Scene[] = [
  shot('bot-context-phone', 'An agent Memory tab (phone): the Context section showing sessions + sub-agents (24h), startup tokens each, sorted startup parts, and latest history', 'bots', {
    path: '/bot/helperbot/memory',
    size: [390, 2400],
    motion: 'reduce',
    clock: 'fixed',
    maxChanged: 1000,
    answer: { '**/api/bot/helperbot/context': SAMPLE_CONTEXT },
    ready: `!!document.querySelector('[data-testid="bot-context-parts"]') && !/Loading/.test(document.querySelector('[data-testid="bot-context"]')?.textContent ?? '')`,
    clip: '[data-testid="bot-context"]',
    pad: [10, 10, 10],
  }),
]
