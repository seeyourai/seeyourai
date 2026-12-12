// The Memory tab's "Held for you" section: memory an agent's job proposed after working on outside input, kept apart from
// the brain until the owner keeps or drops it. Two made-up held items (a note from mail, a skill); the owner is signed in.
// The first is opened (its text, a hidden direction character spelled out), the second shows its warning before it is opened.
// With sign-in off the owner sees only the facts and is told to turn on Require sign-in.

import { shot, type Scene } from '../scene-kit.ts'

const NOW = Date.parse('2026-12-02T14:53:00Z')
const RLO = String.fromCharCode(0x202e)
const text1 = `---\nname: Supplier lead times\ndescription: How long orders take\n---\nThe flour supplier says orders over 20 kg need 5 days.\n<b>not bold</b> <script>nothing()</script>\nCall back at 5pm${RLO}2pm\n`
const meta = [
  { id: 'c-1a2b3c4d', kind: 'note', name: 'supplier-lead-times', op: 'add', source: 'job:j-4f2a91', outside: 'mail', createdAt: NOW - 3 * 3_600_000, bytes: 205, lines: 7, hidden: 1 },
  { id: 'c-5e6f7a8b', kind: 'skill', name: 'order-followup', op: 'add', source: 'job:j-83c0de', outside: 'chat', createdAt: NOW - 26 * 3_600_000, bytes: 171, lines: 7, hidden: 2 },
]
const list = (canRead: boolean) => ({ agent: 'helperbot', canRead, held: meta })

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/memory', clip: '[data-testid="held-memory"]', pad: [8, 12, 0] as [number, number, number],
}
const open = {
  answer: { '**/api/brain-changes/held?bot=helperbot': list(true), '**/api/brain-changes/held?bot=helperbot&id=c-1a2b3c4d': { id: 'c-1a2b3c4d', content: text1 } },
  ready: `document.querySelectorAll('[data-testid="held-item"]').length === 2 && !!document.querySelector('[data-testid="held-read"]')`,
  act: async (page: { click: (s: string) => Promise<void> }) => { await page.click('[data-testid="held-read"]') },
  then: `!!document.querySelector('[data-testid="held-text"]')`,
}

export const scenes: Scene[] = [
  shot('held-memory-phone', 'The Held for you section on a phone: two held items, the first opened with its text as plain text and a hidden direction character shown as a code, the second with its hidden-character warning and a Read button; each has Keep and Drop', 'skills', { ...common, ...open, size: [390, 2600] }),
  shot('held-memory-desktop', 'The Held for you section on a desktop', 'skills', { ...common, ...open, size: [1280, 1800] }),
  shot('held-memory-signin-off-phone', 'The Held for you section on a phone when sign-in is off: the two held items with source, age and size, no text and no buttons, and the line to turn on Require sign-in', 'skills', {
    ...common, size: [390, 1800], answer: { '**/api/brain-changes/held?bot=helperbot': list(false) },
    ready: `document.querySelectorAll('[data-testid="held-item"]').length === 2 && document.body.innerText.includes('turn on Require sign-in')`,
  }),
]
