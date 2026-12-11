// Settings > "Where this agent's skills come from" (components/BotSettings.tsx, SkillSourcesPanel): every
// skill the agent will load, grouped by source, with a name clash and the claude.ai sync settings. The
// report is example data: an invented agent and invented skills.

import { shot, type Scene } from '../scene-kit.ts'

const skill = (name: string, source: string, path: string, description: string, extra: Record<string, unknown> = {}) => ({ name, source, path, description, wins: true, ...extra })

const REPORT = {
  bot: 'helperbot',
  harness: 'claude-code',
  read: ['built-in', 'brain', 'shared', 'user', 'synced', 'plugin'],
  sync: { skills: 'on', plugins: 'off' },
  clashes: [{ name: 'weekly-plan', winner: 'brain', others: ['synced'] }],
  errors: [],
  usage: { tracked: true, coveredFrom: '2026-11-02' },
  skills: [
    skill('seeyourai', 'built-in', '/home/demo/helperbot/.claude/skills/seeyourai/SKILL.md', 'How this agent runs, its board and its canvas', { lastUsed: '2026-12-02', uses30d: 41 }),
    skill('weekly-plan', 'brain', '/home/demo/helperbot/.claude/skills/weekly-plan/SKILL.md', 'Draft the plan for the week from the board', { lastUsed: '2026-12-01', uses30d: 9 }),
    skill('garden-log', 'brain', '/home/demo/helperbot/.claude/skills/garden-log/SKILL.md', 'Keep a garden log', { lastUsed: '2026-11-24', uses30d: 2 }),
    skill('house-style', 'user', '/home/demo/.claude/skills/house-style/SKILL.md', 'Write the way the team writes', { lastUsed: '2026-11-30', uses30d: 5 }),
    skill('weekly-plan', 'synced', '/home/demo/.claude/skills/synced/weekly-plan/SKILL.md', 'A plan template from the account', { wins: false, shadowedBy: 'brain' }),
    skill('trip-notes', 'synced', '/home/demo/.claude/skills/synced/trip-notes/SKILL.md', 'Turn a trip into notes', { lastUsed: null, uses30d: 0 }),
    skill('review', 'plugin', '/home/demo/.claude/plugins/review-tools/skills/review/SKILL.md', 'Review a change before it ships', { via: 'review-tools@example-market', lastUsed: '2026-12-01', uses30d: 3 }),
  ],
}

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/settings', clip: '[data-testid="skill-sources"]', pad: [6, 12, 12] as [number, number, number],
  answer: { '**/api/bot-skill-sources*': REPORT },
  ready: `!!document.querySelector('[data-testid="skill-source-synced"]') && document.body.innerText.includes('trip-notes')`,
}

export const scenes: Scene[] = [
  shot('bot-skill-sources-phone', "An agent's skills grouped by where they come from (built in, brain, user, synced from the claude.ai account, plugins), with a name clash shown, on a phone", 'skills', { ...common, size: [390, 7000] }),
  shot('bot-skill-sources-desktop', "An agent's skills grouped by source, on a desktop", 'skills', { ...common, size: [1280, 5000] }),
]
