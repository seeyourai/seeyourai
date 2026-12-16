// The Memory tab's review list: everything waiting on the owner (a rule taught with /learn, lines from dreaming, a note a
// job proposed, a note held because a job worked on outside input), each with why and where it came from, and below it how
// the agent learned, day by day. Made-up items for helperbot; the owner is signed in. The held note is opened (its whole text,
// a hidden direction character spelled out), so Keep is live. With sign-in off the held text stays hidden.

import { shot, type Scene } from '../scene-kit.ts'

const NOW = Date.parse('2026-12-02T14:53:00Z')
const H = 3_600_000
const RLO = String.fromCharCode(0x202e)
const heldText = `---\nname: Supplier lead times\ndescription: How long orders take\n---\nThe flour supplier says orders over 20 kg need 5 days.\nCall back at 5pm${RLO}2pm\n`

const review = (canRead: boolean) => [
  { id: 'c-1a2b3c4d', kind: 'note', state: 'quarantined', name: 'supplier-lead-times', text: canRead ? 'The flour supplier says orders over 20 kg need 5 days.' : null, why: canRead ? 'Read in a supplier mail' : '', trigger: 'job', source: 'job:j-4f2a91', outside: 'mail', createdAt: NOW - 3 * H },
  { id: 'c-2b3c4d5e', kind: 'instructions', state: 'queued', name: 'taught', text: 'Give prices with tax included.', why: 'You keep asking for the total', trigger: 'owner:/learn', source: 'owner', outside: null, createdAt: NOW - 1 * H },
  { id: 'c-3c4d5e6f', kind: 'note', state: 'queued', name: 'dream-preference-1', text: 'PREFERENCE: Order summaries go out on Friday mornings.', why: '', trigger: 'dream-owner', source: 'web:main#a1 2026-12-01', outside: null, createdAt: NOW - 5 * H },
  { id: 'c-4d5e6f7a', kind: 'note', state: 'quarantined', name: 'dream-fact-2', text: canRead ? 'FACT: The bakery closes early on the 24th.' : null, why: '', trigger: 'dream-outside', source: 'mail:mail7', outside: 'dream', createdAt: NOW - 6 * H },
].sort((a, b) => b.createdAt - a.createdAt)

const learned = [
  { id: 'c-0a0b0c0d', kind: 'instructions', text: 'Answer in one short paragraph.', from: 'owner:/learn', how: 'accepted', why: 'Long answers', at: NOW - 20 * H },
  { id: 'c-0e0f1011', kind: 'note', text: 'The shop opens at 7 on weekdays.', from: 'dream-owner', how: 'accepted', why: '', at: NOW - 22 * H },
  { id: 'c-12131415', kind: 'note', text: 'The new oven arrives on the 9th.', from: 'job', how: 'promoted', why: '', at: NOW - 46 * H },
]

const body = (canRead: boolean) => ({ agent: 'helperbot', canReadHeld: canRead, review: review(canRead), learned })

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/memory', clip: '[data-testid="learning"]', pad: [8, 12, 0] as [number, number, number],
}
const open = {
  answer: {
    '**/api/brain-changes/review?bot=helperbot': body(true),
    '**/api/brain-changes/held?bot=helperbot&id=c-1a2b3c4d': { id: 'c-1a2b3c4d', content: heldText },
  },
  ready: `document.querySelectorAll('[data-testid="review-row"]').length === 4 && document.querySelectorAll('[data-testid="learned-row"]').length === 3`,
  act: async (page: { click: (s: string) => Promise<void> }) => { await page.click('[data-testid="review-row"]:nth-child(2) [data-testid="review-read-all"]') },
  then: `document.body.innerText.includes('Call back at 5pm')`,
}

export const scenes: Scene[] = [
  shot('learning-review-phone', 'The Memory tab on a phone: To review (4), a rule taught with /learn, a held note from a mail opened in full with a hidden direction character spelled out, a line from dreaming your chat, and a held line from dreaming outside input; each with Why and From and its buttons; then How it learned, grouped by day', 'skills', { ...common, ...open, size: [390, 2600] }),
  shot('learning-review-desktop', 'The Memory tab on a desktop: To review and How it learned', 'skills', { ...common, ...open, size: [1280, 1800] }),
  shot('learning-review-signin-off-phone', 'To review on a phone when sign-in is off: held items show where they came from but not their text, and have no Keep button', 'skills', {
    ...common, size: [390, 2200], answer: { '**/api/brain-changes/review?bot=helperbot': body(false) },
    ready: `document.querySelectorAll('[data-testid="review-row"]').length === 4 && document.body.innerText.includes('Turn on Require sign-in')`,
  }),
]
