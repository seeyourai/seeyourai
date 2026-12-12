// Clones (commands/instances.ts): live copies of an agent, started for one task each. Each running clone is an indented row under its
// agent in the left list, marked "clone", and opens as its own chat. Start a clone is in the agent's menus.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const drawn = `${tabOpen('Chat')} && document.body.innerText.includes('is it going to rain tomorrow')`
const NOW = Date.parse('2026-12-02T14:53:00Z')
const READY = { bot: 'helperbot', state: 'ready', detail: 'It is running and can be reached.', channels: [{ name: 'web', health: 'connected' }] }

const INSTANCES = {
  isOwner: true, now: NOW,
  instances: [
    { id: 'i-3f9a1c20', agent: 'helperbot', task: 'Sort the tomato notes into one plan for the spring beds', state: 'running', created: NOW - 12 * 60_000, address: 'helperbot+i-3f9a1c20', thread: 'i-3f9a1c20', card: 'HELP-7' },
    { id: 'i-9c04be71', agent: 'helperbot', task: 'Check the seed order against the garden calendar', state: 'running', created: NOW - 95 * 60_000, address: 'helperbot+i-9c04be71', thread: 'i-9c04be71', card: 'HELP-9' },
  ],
}

export const scenes: Scene[] = [
  shot('clones-sidebar-phone', 'The phone\'s Menu open: the agent with two clones as indented rows under it, each marked "clone" with its card and task', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844], ready: drawn,
    answer: { '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES },
    act: async page => {
      await page.locator('.menu-btn').click()
      await page.waitForFunction(`document.querySelectorAll('[data-slot="sidebar"][data-mobile="true"] [data-testid="sidebar-clone"]').length === 2 && document.getAnimations().every(a => a.playState !== 'running')`)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
  shot('clone-chat-phone', 'One clone\'s own chat on a phone: named "helperbot · clone i-3f9a" with a clone badge, "A clone of helperbot, which is in charge", and its task', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot/clone/i-3f9a1c20', size: [390, 844],
    ready: `!!document.querySelector('[data-testid="clone-task"]') && document.body.innerText.includes('sunny beds')`,
    answer: {
      '**/api/bot/helperbot/state': READY, '**/api/instances*': INSTANCES,
      '**/api/chat/helperbot/threads/i-3f9a1c20*': { messages: [
        { id: 'c1', direction: 'out', ts: '2026-12-02T14:42:00Z', text: 'Hello. I am a clone of helperbot, working on the tomato notes. I will report back to helperbot when the plan is done.' },
        { id: 'c2', direction: 'in', ts: '2026-12-02T14:47:00Z', text: 'Which beds are you planning first?' },
        { id: 'c3', direction: 'out', ts: '2026-12-02T14:48:00Z', text: 'The two sunny beds by the fence. Helperbot decides anything beyond that.' },
      ] },
    },
  }),
]
