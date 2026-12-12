// An agent's History tab (components/BotHistory.tsx): one timeline across web chat, Telegram, mail,
// a schedule and a work session, a chip on each line. The route's answer is stood in for with
// invented lines (the real route is tested on its own); helperbot is made up.

import { shot, type Scene } from '../scene-kit.ts'
import type { HistoryLine } from '../../../src/ui/api.ts'

const at = (hhmm: string) => `2026-12-02T${hhmm}:00.000Z`
const items: HistoryLine[] = [
  { key: 'a1', ts: at('08:00'), source: 'schedule', direction: 'in', from: 'plant-check', text: 'Ran plant-check: 3 beds watered, tomatoes need staking.' },
  { key: 'a2', ts: at('09:12'), source: 'web', direction: 'in', thread: 'main', text: 'What is on the list for the garden this week?' },
  { key: 'a3', ts: at('09:12'), source: 'web', direction: 'out', thread: 'main', text: 'Stake the tomatoes, order mulch, and move the basil to the sunny bed.' },
  { key: 'a4', ts: at('10:30'), source: 'telegram', direction: 'in', from: 'Alex', text: 'Can you add compost to the shopping list?' },
  { key: 'a5', ts: at('10:31'), source: 'telegram', direction: 'out', to: 'Alex', text: 'Added compost to the shopping list.' },
  { key: 'a6', ts: at('11:05'), source: 'mail', direction: 'in', from: 'demo-agent', subject: 'Watering log', text: 'The watering log is ready for you to read.' },
  { key: 'a7', ts: at('13:20'), source: 'session', direction: 'in', text: 'Fix the date in the watering log.' },
  { key: 'a8', ts: at('13:21'), source: 'session', direction: 'out', kind: 'tools', text: 'Edit, Bash', tools: ['Edit', 'Bash'] },
  { key: 'a9', ts: at('13:22'), source: 'session', direction: 'out', text: 'Fixed: the log now shows the right date.' },
]
const page = { bot: 'helperbot', items, cursor: null, more: false, partial: false }

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/history', answer: { '**/api/bot/helperbot/history*': page },
  ready: `document.querySelectorAll('[data-testid="history-line"]').length === ${items.length}`,
}

export const scenes: Scene[] = [
  shot('history-phone', "An agent's History tab on a phone: web chat, Telegram, mail, a schedule and a work session in one timeline, a chip on each line", 'history', { ...common, size: [390, 1090] }),
  shot('history-desktop', "An agent's History tab on a desktop", 'history', { ...common, size: [1280, 1010] }),
]
