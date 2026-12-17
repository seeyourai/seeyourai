// Typing "/" in the chat box (chat-slash.ts): the agent's skills, filtered as you type. The skills are invented.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const skill = (name: string, description: string) => ({ name, source: 'brain', path: `/home/demo/helperbot/.claude/skills/${name}/SKILL.md`, description, wins: true })
const REPORT = {
  bot: 'helperbot', harness: 'claude-code', read: ['brain'], sync: { skills: 'off', plugins: 'off' }, clashes: [], errors: [],
  skills: [
    skill('garden-log', 'Keep a garden log'),
    skill('weekly-plan', 'Draft the plan for the week from the board'),
    skill('trip-notes', 'Turn a trip into notes'),
  ],
}

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, maxChanged: COMPOSER_NOISE, path: '/bot/helperbot',
  answer: { '**/api/bot-skill-sources*': REPORT },
  ready: `${tabOpen('Chat')} && !!document.querySelector('.chat-composer textarea')`,
  act: async (page: { locator: (s: string) => { fill: (t: string) => Promise<void> } }) => { await page.locator('.chat-composer textarea').fill('/') },
  then: `document.querySelectorAll('[data-testid="slash-option"]').length === 3`,
}

const mid = { ...common, act: async (page: { locator: (s: string) => { fill: (t: string) => Promise<void> } }) => { await page.locator('.chat-composer textarea').fill('Before the trip, please use /') } }

export const scenes: Scene[] = [
  shot('chat-slash-phone', 'Typing / in the chat box lists the agent\'s skills above the box (phone)', 'chat-reply', { ...common, size: [390, 844] }),
  shot('chat-slash-desktop', 'Typing / in the chat box lists the agent\'s skills above the box (desktop)', 'chat-reply', { ...common, size: [1280, 800] }),
  shot('chat-slash-mid-phone', 'Typing / after a space in the middle of a message lists the skills (phone)', 'chat-reply', { ...mid, size: [390, 844] }),
]
