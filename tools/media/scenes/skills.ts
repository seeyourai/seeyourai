// Settings > Skills (components/BotSettings.tsx, BotSkillsPanel): the skills library in the brain with a
// switch each for this bot, and the bot's own skills read-only below, on a phone and a desktop.

import { shot, type Scene } from '../scene-kit.ts'

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/settings', clip: '[data-testid="bot-skills"]', pad: [6, 12, 12] as [number, number, number],
  ready: `!!document.querySelector('[data-testid="bot-skills"] [role="switch"]') && document.body.innerText.includes('weekly-plan') && document.querySelector('#skill-garden-log')?.getAttribute('aria-checked') === 'true'`,
}

export const scenes: Scene[] = [
  shot('bot-skills-phone', "An agent's Skills setting on a phone: the skills library with a switch each (garden-log on), and the agent's own skill below, read-only", 'skills', { ...common, size: [390, 3600] }),
  shot('bot-skills-desktop', "An agent's Skills setting on a desktop", 'skills', { ...common, size: [1280, 2400] }),
]
