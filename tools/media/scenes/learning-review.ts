// The Memory tab's learning section as a daily digest: the card "What I learned today" (the agent's own short message, three
// counts, and the decisions still waiting on the owner inside it), then "Day by day": one collapsible card per local day with
// its rules and notes, each with Flag (or Restore once taken back). Made-up items for helperbot, a bakery's helper; the owner
// is signed in. The held note is opened (its whole text, a hidden direction character spelled out), so Keep is live, and
// Yesterday is opened. With sign-in off the held text stays hidden.

import { shot, type Scene } from '../scene-kit.ts'

const NOW = Date.parse('2026-12-02T14:53:00Z')
const H = 3_600_000
const D = 24 * H
const RLO = String.fromCharCode(0x202e)
const heldText = `---\nname: Supplier lead times\ndescription: How long orders take\n---\nFlour needs 5 days' notice, butter 3.\nLast pickup 5pm${RLO}2pm Fridays.\n`

const review = (canRead: boolean) => [
  { id: 'c-1a2b3c4d', kind: 'note', state: 'quarantined', name: 'dream-fact-1', text: canRead ? 'Supplier lead times: flour needs 5 days\' notice, butter 3.' : null, why: '', trigger: 'dream-outside', source: 'mail:mail7', outside: 'dream', createdAt: NOW - 1 * H },
  { id: 'c-2b3c4d5e', kind: 'instructions', state: 'queued', name: 'taught', text: 'Check the oven calendar before confirming a custom cake.', why: 'Two cakes landed in the same oven slot this week.', trigger: 'agent', source: 'agent', outside: null, askable: { version: 'example' }, waits: 'The agent did not point to a message where you said it.', createdAt: NOW - 2 * H },
  { id: 'c-3c4d5e6f', kind: 'note', state: 'queued', name: 'oven-calendar', text: 'Check the oven calendar before confirming any custom order, for example a wedding cake on a day the oven is booked.', why: '', trigger: 'generalize', source: 'generalize:HELP-7', outside: null, createdAt: NOW - 30 * 60_000, generalizes: { of: 'c-0a000009', before: 'Two cakes landed in the same oven slot on 12-01, so check the oven calendar in the shared sheet before confirming cake orders.' } },
]

const row = (id: string, at: number, o: object) => ({ id, kind: 'note', text: '', from: 'dream-owner', source: 'web:main#m-1 2026-12-01', how: 'accepted', why: '', at, auto: true, flaggable: true, generalizable: true, ...o })
const learned = [
  row('c-0a000001', NOW - 6 * H, { kind: 'instructions', text: 'Quote wedding cakes with a 20% deposit.', from: 'owner:/learn', source: 'owner' }),
  row('c-0a000002', NOW - 7 * H, { kind: 'instructions', text: 'Start with the short answer.', from: 'agent', source: 'agent:helperbot', said: { text: 'From now on, always start with the short answer', at: NOW - 7 * H } }),
  row('c-0a000003', NOW - 5 * H, { text: 'Saturday hours are now 7am-2pm.', why: "you're closing early on weekends" }),
  row('c-0a000004', NOW - 4 * H, { text: 'Corner cafe orders 4 dozen croissants every Friday.', source: 'telegram:#4 2026-12-02', generalizable: undefined, generalizing: { card: 'HELP-8' } }),
  row('c-0a000005', NOW - 3 * H, { text: 'Rye flour is out of stock until 12-22.' }),
  { ...row('c-0b000001', NOW - D - 2 * H, { text: 'Closed every Monday in January.' }), flagged: true, flaggedAt: NOW - D - 1 * H, flaggable: false, restorable: true },
  row('c-0b000002', NOW - D - 3 * H, { kind: 'instructions', text: 'Use grams, not cups, in recipes for staff.', why: 'you corrected a recipe twice' }),
  row('c-0b000003', NOW - D - 4 * H, { text: 'Holiday pre-orders close on 12-20.', from: 'owner:/learn', source: 'owner' }),
  row('c-0b000004', NOW - D - 5 * H, { text: 'Delivery van is in the shop until Thursday.', source: 'telegram:#2 2026-12-01' }),
  row('c-0c000001', NOW - 2 * D - 3 * H, { text: 'Holiday menu is final.' }),
  row('c-0c000002', NOW - 2 * D - 4 * H, { text: 'The new card reader takes tap and chip.' }),
  row('c-0c000003', NOW - 2 * D - 5 * H, { text: 'Staff schedule goes out on Sundays.' }),
  row('c-0d000001', NOW - 3 * D - 3 * H, { text: 'The oven service is on the 9th.' }),
  row('c-0e000001', NOW - 4 * D - 3 * H, { text: 'Deliveries come on Tuesdays.' }),
].sort((a, b) => b.at - a.at)

const ownEdits = [
  { id: 'e-5a6b7c8d', path: 'memory/saturday-hours.md', kind: 'note', op: 'changed', at: NOW - 90 * 60_000, name: 'saturday-hours', summary: 'Open 7am-2pm, last pickup 1:45pm', undoable: true },
  { id: 'e-6b7c8d9e', path: 'SOUL.md', kind: 'soul', op: 'changed', at: NOW - 3 * H, name: 'SOUL.md', summary: 'Keep replies to customers short and warm.', undoable: true },
]

const digest = { day: '2026-12-02', at: NOW - 30 * 60_000, text: "Saturdays now close at **2pm**, so I'll stop offering 2:30 pickups. Rye flour is **out until 12-22**, and I'll ask for a **20% deposit** on wedding cakes from now on." }

const body = (canRead: boolean) => ({ agent: 'helperbot', canReadHeld: canRead, auto: true, review: review(canRead), ownEdits, learned, digest })

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/memory', clip: '[data-testid="learning"]', pad: [8, 12, 0] as [number, number, number],
}
const open = {
  answer: {
    '**/api/brain-changes/review?bot=helperbot': body(true),
    '**/api/brain-changes/held?bot=helperbot&id=c-1a2b3c4d': { id: 'c-1a2b3c4d', content: heldText },
  },
  ready: `document.querySelectorAll('[data-testid="review-row"]').length === 3 && document.querySelectorAll('[data-testid="learned-day-card"]').length === 3 && document.querySelectorAll('[data-testid="learned-earlier"]').length === 1 && document.querySelectorAll('[data-testid="stat-need"]').length === 1`,
  act: async (page: { click: (s: string) => Promise<void> }) => {
    await page.click('[data-testid="review-row"]:nth-child(1) [data-testid="review-read-all"]')
    await page.click('[data-testid="learned-day-card"]:nth-child(2) [data-testid="learned-day"]')
  },
  then: `document.body.innerText.includes('Last pickup 5pm') && document.querySelectorAll('[data-testid="learned-restore"]').length === 1 && document.querySelectorAll('[data-testid="learned-flag"]').length > 0`,
}

/** The second row is the rule the agent would like. Its Accept is held, or refused as the dashboard refuses it. */
const RULE = '[data-testid="review-row"]:nth-child(2)'
const pressed = {
  ...common, size: [390, 1500] as [number, number], ready: open.ready,
  answer: { ...open.answer, '**/api/brain-changes/c-2b3c4d5e?bot=helperbot': { change: { id: 'c-2b3c4d5e', content: 'Check the oven calendar before confirming a custom cake.', fileHash: 'a'.repeat(64) } } },
  act: async (page: { click: (s: string) => Promise<void> }) => { await page.click(`${RULE} [data-testid="review-accept"]`) },
}

export const scenes: Scene[] = [
  shot('learning-adding-phone', 'The same list just after Accept was pressed on the rule: that button shows a spinner and "Adding…", its row waits, and the buttons of the other rows stay usable', 'skills', {
    ...pressed, hold: ['**/api/brain-changes/c-2b3c4d5e/accept'],
    then: `document.querySelector('${RULE} [data-testid="review-accept"]').textContent === 'Adding…' && !document.querySelector('[data-testid="review-row"]:nth-child(3) [data-testid="review-accept"]').disabled`,
  }),
  shot('learning-refused-phone', 'The same list after a refusal: the rule\'s row says in plain words why it was not added and what to do next, with its buttons still there', 'skills', {
    ...pressed, answer: { ...pressed.answer, '**/api/brain-changes/c-2b3c4d5e/accept': { __status: 409, body: { error: 'CLAUDE.md is a link to another file, and a rule is only written to the agent\'s own' } } },
    then: `!!document.querySelector('${RULE} [data-testid="review-refused"]')`,
  }),
  shot('learning-review-phone', 'The Memory tab on a phone, as a daily digest: a card "What I learned today" with the agent\'s own short message, three counts (saved, rules, need you), and the three things it did not save on its own inside it (a held note from a mail, opened in full with a hidden direction character spelled out, and a rule it would like); then Day by day, one card per day: Today open with its rules and notes, each with Flag; Yesterday open with one line taken back (struck through, with Restore); older days closed, and an Earlier days button', 'skills', { ...common, ...open, size: [390, 2200] }),
  shot('learning-review-desktop', 'The Memory tab on a desktop: the daily digest card and Day by day', 'skills', { ...common, ...open, size: [1280, 1600] }),
  shot('learning-review-signin-off-phone', 'The digest card on a phone when sign-in is off: the held note shows where it came from but not its text, and has no Keep button', 'skills', {
    ...common, size: [390, 1400], answer: { '**/api/brain-changes/review?bot=helperbot': body(false) },
    ready: `document.querySelectorAll('[data-testid="review-row"]').length === 3 && document.body.innerText.includes('Turn on Require sign-in')`,
  }),
]
