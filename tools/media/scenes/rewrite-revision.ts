// A rewrite waiting on the owner when they review first (BOT_LEARN_AUTO=off; by default a rewrite is saved on its own), at
// revision 2: the original struck through (Before), the latest After, the line "Revision 2 · your requests: ...", and
// Request changes / Accept. The second scene has the Request changes box open with a quick pick
// chosen. Made-up items for helperbot, a bakery's helper; the owner is signed in.

import { shot, type Scene } from '../scene-kit.ts'

const NOW = Date.parse('2026-12-02T14:53:00Z')

const review = [
  {
    id: 'c-3c4d5e6f', kind: 'note', state: 'queued', name: 'oven-calendar',
    text: 'Check the oven calendar before confirming any custom order, and say which day it is booked.', why: '', trigger: 'generalize', source: 'generalize:HELP-9', outside: null, createdAt: NOW - 30 * 60_000,
    generalizes: {
      of: 'c-0a000009', rev: 2,
      before: 'Two cakes landed in the same oven slot on 12-01, so check the oven calendar in the shared sheet before confirming cake orders.',
      asks: ['Make it more general and keep one short example.', 'Say what to tell the customer if the oven is booked.'],
      earlier: ['Check the oven calendar before confirming any custom order, for example a wedding cake on a day the oven is booked.'],
    },
  },
]
const body = { agent: 'helperbot', canReadHeld: true, auto: true, review, learned: [], digest: null }

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/memory', clip: '[data-testid="review-row"]', pad: [8, 12, 8] as [number, number, number],
  answer: { '**/api/brain-changes/review?bot=helperbot': body },
  ready: `document.querySelectorAll('[data-testid="review-row"]').length === 1 && document.querySelectorAll('[data-testid="review-request"]').length === 1 && document.querySelectorAll('[data-testid="review-revision"]').length === 1`,
}

export const scenes: Scene[] = [
  shot('rewrite-revision-phone', 'With review first (BOT_LEARN_AUTO=off), a rewrite waiting on the owner at revision 2, on a phone: "Rewritten as you asked", the original struck through, After with the latest text, "Revision 2 · your requests: ...", an Earlier revisions link, and two buttons: Request changes and Accept', 'skills', { ...common, size: [390, 1000] }),
  shot('rewrite-revision-desktop', 'The same rewrite card at revision 2 on a desktop', 'skills', { ...common, size: [1280, 700] }),
  shot('rewrite-change-box-phone', 'The same card with the Request changes box open on a phone: quick picks (Simpler, more general, picked; Drop one part; We don\'t need this; Keep the original), a why box, Cancel and Send', 'skills', {
    ...common, size: [390, 1200],
    act: async (page: { click: (s: string) => Promise<void> }) => { await page.click('[data-testid="review-request"]'); await page.click('[data-testid="review-chip-simpler"]') },
    then: `document.querySelectorAll('[data-testid="review-request-box"]').length === 1 && document.querySelector('[data-testid="review-chip-simpler"]')?.getAttribute('aria-pressed') === 'true'`,
  }),
  shot('rewrite-change-box-desktop', 'The same card with the Request changes box open on a desktop', 'skills', {
    ...common, size: [1280, 800],
    act: async (page: { click: (s: string) => Promise<void> }) => { await page.click('[data-testid="review-request"]'); await page.click('[data-testid="review-chip-simpler"]') },
    then: `document.querySelectorAll('[data-testid="review-request-box"]').length === 1 && document.querySelector('[data-testid="review-chip-simpler"]')?.getAttribute('aria-pressed') === 'true'`,
  }),
]
