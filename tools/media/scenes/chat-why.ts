// An agent's /why answer with its sources as chips (stages/chat-why.ts): a found note, a found skill, a note that is not
// there ("not found", muted) and "own guess". Invented data: helperbot, a garden helper.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, maxChanged: COMPOSER_NOISE, path: '/bot/helperbot',
  ready: `${tabOpen('Chat')} && document.querySelectorAll('[data-testid="why-chip"]').length === 4`,
}

export const scenes: Scene[] = [
  shot('chat-why-phone', 'An agent reply to /why with four source chips under it: a note that is found (with Fix), a skill that is found, a note that is not found (muted), and own guess (phone)', 'chat-why', { ...common, size: [390, 700] }),
  shot('chat-why-desktop', 'The same /why answer with its source chips (desktop)', 'chat-why', { ...common, size: [1280, 700] }),
]
