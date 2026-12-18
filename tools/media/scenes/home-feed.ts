// Home's Feed, the first of its views: "What we learned today" across every agent (each agent's own short message, three
// counts, and the one thing held for the owner: a note from a mail, with Read it first, then Drop / Keep), the agent filter, then one
// stream of what the agents learned (saved on its own by default, each saved line with Request changes)
// and which cards they started and finished, day by day: Today and Yesterday open, an older day folded, a quiet agent and a
// missed nightly dream each said in one line, "Working on now" folded below. Made-up rows for the example machine's agents
// (a bakery's helper, a researcher, a home helper), answered in place of the feed so the picture does not depend on the
// machine's own memory. The owner is signed in.

import { shot, type Scene } from '../scene-kit.ts'

const NOW = Date.parse('2026-12-02T14:53:00Z')
const M = 60_000
const H = 60 * M
const D = 24 * H

const row = (agent: string, ago: number, o: object) => ({ key: `${agent}-${ago}`, agent, at: NOW - ago, kind: 'note', change: 'learned', text: '', from: 'dream-owner', source: 'web:main#m-1 2026-12-02', ...o })
/** A line saved on its own (apply, then review): the owner answers it with Request changes. */
const saved = (agent: string, ago: number, id: string, o: object) => row(agent, ago, { change: 'auto', changeId: id, ...o })

const rows = [
  row('helperbot', 22 * M, { kind: 'task', change: 'finished', card: 'HELP-41', text: 'Put the pickup time on every order email' }),
  // The agent's own rule: saved when it proposed it, with why; the owner answers with Request changes.
  saved('helperbot', 40 * M, 'c-1a2b3c4d', { kind: 'rule', title: 'New rule: Ask before paid bookings', text: 'Ask before booking anything that costs money, even when the price was agreed earlier.', from: 'agent', source: 'agent:helperbot', why: 'you stopped two bookings this week' }),
  saved('helperbot', 41 * M, 'c-1a2b3c4e', { kind: 'rule', title: 'New rule: Wedding cakes take a 20% deposit', text: 'Quote wedding cakes with a 20% deposit.', from: 'owner:/learn', source: 'owner' }),
  saved('researchbot', 70 * M, 'c-2b3c4d5e', { title: 'Note: Quotes folder', says: 'Price quotes live in the "Quotes" folder, newest first', text: 'Price quotes live in the "Quotes" folder, newest first.', source: 'web:main#m-6 2026-12-02' }),
  saved('researchbot', 2 * H + 48 * M, 'c-2b3c4d5f', { kind: 'rule', title: 'New rule: Supplier summary on Friday mornings', text: 'Send the weekly supplier summary on Friday at 8 AM, not Sunday.', source: 'web:main#m-4 2026-12-02', why: 'you corrected it twice' }),
  row('researchbot', 3 * H + 5 * M, { kind: 'task', change: 'started', card: 'RES-12', text: 'Compare rye flour prices from three suppliers' }),
  row('helperbot', 3 * H + 33 * M, { kind: 'note', change: 'added', name: 'saturday-hours', text: 'Open 7am-2pm, last pickup 1:45pm' }),
  saved('helperbot', 4 * H + 10 * M, 'c-3c4d5e6f', { title: 'Note: rye flour out until 12-22', text: 'Rye flour is out of stock until 12-22.', source: 'telegram:#4 2026-12-02' }),
  row('helperbot', 5 * H, { kind: 'note', change: 'learned', title: 'Note: double staff recipes', text: 'Recipes for staff should always be doubled.', taken: true }),
  row('researchbot', 6 * H, { kind: 'task', change: 'finished', card: 'RES-11', text: 'Send the weekly supplier summary' }),
  row('helperbot', 7 * H + 40 * M, { kind: 'dream', change: 'dream', text: 'Read 14 items, kept 3, 1 held for you.' }),
  row('researchbot', 8 * H, { kind: 'soul', change: 'changed', name: 'SOUL.md', text: 'Lead with the cheapest option, then the fastest.' }),
  // Yesterday
  row('homebot', D + 1 * H, { kind: 'task', change: 'finished', card: 'HOME-7', text: 'Make a planting calendar for spring' }),
  saved('homebot', D + 1 * H + 26 * M, 'c-4d5e6f70', { title: 'Note: when tomatoes go in', text: 'Tomatoes go in after the last frost, around mid-May.', source: 'telegram:#2 2026-12-01' }),
  row('helperbot', D + 2 * H, { kind: 'task', change: 'started', card: 'HELP-41', text: 'Put the pickup time on every order email' }),
  saved('helperbot', D + 3 * H, 'c-5e6f7081', { kind: 'rule', title: 'New rule: Grams, not cups, for staff', text: 'Use grams, not cups, in recipes for staff.', from: 'agent', source: 'agent:helperbot' }),
  saved('researchbot', D + 4 * H, 'c-6f708192', { kind: 'skill', title: 'New skill: comparing suppliers', text: 'comparing-suppliers: Use when asked which supplier is cheapest', from: 'dream-skill', source: 'dream:work' }),
  // Two days ago (folded)
  row('helperbot', 2 * D + 2 * H, { kind: 'task', change: 'finished', card: 'HELP-39', text: 'Print the holiday menu' }),
  row('homebot', 2 * D + 3 * H, { kind: 'note', change: 'auto', title: 'Note: seed packets', text: 'Seed packets are in the shed drawer.' }),
  row('helperbot', 2 * D + 4 * H, { kind: 'note', change: 'auto', title: 'Note: holiday pre-order deadline', text: 'Holiday pre-orders close on 12-20.' }),
  row('researchbot', 2 * D + 5 * H, { kind: 'note', change: 'learned', title: 'Note: mill delivery day', text: 'The mill delivers on Tuesdays only.' }),
]

const day = (ago: number) => new Date(NOW - ago * D).toISOString().slice(0, 10)

const feed = {
  agents: ['helperbot', 'homebot', 'researchbot'],
  canReadHeld: true,
  days: [0, 1, 2, 3, 4, 5, 6].map(day),
  // Waiting: a rule for the owner, three notes held from one agent's jobs (one line), and a note the agents can sort themselves (one line).
  waiting: [
    { agent: 'helperbot', id: 'c-1a2b3c4d', kind: 'instructions', state: 'queued', name: 'taught', title: 'New rule: Confirm large orders by phone', text: 'Confirm any order over 40 pieces by phone before starting it.', why: 'two large orders had the wrong date this week', trigger: 'agent', source: 'agent', outside: null, createdAt: NOW - 40 * M },
    { agent: 'helperbot', id: 'c-3c4d5e61', kind: 'note', state: 'quarantined', name: 'held-1', title: 'Note, held for review', text: 'The test browser could not start in the sandbox.', why: '', trigger: 'job', source: 'job:j-1a1b2c3', outside: 'agent', createdAt: NOW - 55 * M },
    { agent: 'helperbot', id: 'c-3c4d5e62', kind: 'note', state: 'quarantined', name: 'held-2', title: 'Note, held for review', text: 'The oven timer note was already saved.', why: '', trigger: 'job', source: 'job:j-2a1b2c3', outside: 'agent', createdAt: NOW - 95 * M },
    { agent: 'helperbot', id: 'c-3c4d5e63', kind: 'note', state: 'quarantined', name: 'held-3', title: 'Note, held for review', text: 'Retry the supplier export after the cache clears.', why: '', trigger: 'job', source: 'job:j-3a1b2c3', outside: 'agent', createdAt: NOW - 130 * M },
    { agent: 'researchbot', id: 'c-2b3c4d5e', kind: 'note', state: 'queued', name: 'later-folder', title: 'Note: where price quotes live', text: 'Price quotes live in the "Quotes" folder, newest first.', why: '', trigger: 'dream-owner', source: 'web:main#m-6 2026-12-02', outside: null, createdAt: NOW - 70 * M },
  ],
  rows,
  digests: [
    { agent: 'helperbot', day: day(0), at: NOW - 20 * M, text: "I'll ask for a **20% deposit** on wedding cakes from now on, and Saturdays now close at **2pm**." },
    { agent: 'researchbot', day: day(0), at: NOW - 2 * H, text: 'The supplier summary goes out **Friday morning** now, not Sunday.' },
  ],
  missed: [{ agent: 'researchbot', day: day(1), outcome: 'missed' }],
}

const ready = `!!document.querySelector('[data-testid="home-feed"]') && document.querySelectorAll('[data-testid="feed-row"]').length >= 10
  && document.querySelectorAll('[data-testid="review-row"]').length === 1 && !!document.querySelector('[data-testid="feed-held-group"]') && !!document.querySelector('[data-testid="feed-sorting"]') && !!document.querySelector('[data-testid="feed-missed"]')
  && !!document.querySelector('[data-testid="feed-day-folded"]') && !/Loading|Reading what/.test(document.body.innerText)`

const common = {
  path: '/', motion: 'reduce' as const, storage: { 'sya:home-view': 'feed' },
  answer: { '**/api/brain-changes/feed*': feed },
  ready,
}

/** Each learning row is its one-line title; one is opened (the chevron) to show its full text under the title. */
const openOne = {
  act: async (page: { click: (s: string) => Promise<void> }) => { await page.click('[data-testid="feed-row"]:has-text("Ask before paid bookings") [data-testid="feed-open"]') },
  then: `!!document.querySelector('[data-testid="feed-detail"]')`,
}

/** Approve first (BOT_LEARN_AUTO=off): the agent's own rule and note wait on the card with Accept and Request changes. */
const firstFeed = {
  ...feed,
  waiting: [
    { agent: 'helperbot', id: 'c-1a2b3c4d', kind: 'instructions', state: 'queued', name: 'taught', title: 'New rule: Confirm large orders by phone', text: 'Confirm any order over 40 pieces by phone before starting it.', why: 'two large orders had the wrong date this week', trigger: 'agent', source: 'agent', outside: null, createdAt: NOW - 40 * M },
    { agent: 'researchbot', id: 'c-2b3c4d5e', kind: 'note', state: 'queued', name: 'later-folder', title: 'Note: where price quotes live', text: 'Price quotes live in the "Quotes" folder, newest first.', why: '', trigger: 'dream-owner', source: 'web:main#m-6 2026-12-02', outside: null, createdAt: NOW - 70 * M },
  ],
  rows: rows.filter(r => !['c-1a2b3c4d', 'c-2b3c4d5e'].includes((r as { changeId?: string }).changeId ?? '')).map(r => (r.change === 'auto' ? { ...r, change: 'learned' } : r)),
}

/** The agent's own rule with Request changes open: the quick picks, the owner's reason typed, and Send. */
const openRequest = {
  path: '/', motion: 'reduce' as const, storage: { 'sya:home-view': 'feed' },
  answer: { '**/api/brain-changes/feed*': feed },
  ready,
  clip: '[data-testid="feed-row"]:has([data-testid="review-request-box"])', pad: [8, 12, 8] as [number, number, number],
  act: async (page: { click: (s: string) => Promise<void>; fill: (s: string, v: string) => Promise<void> }) => {
    const row = '[data-testid="feed-row"]:has-text("Ask before paid bookings")'
    await page.click(`${row} [data-testid="feed-open"]`)
    await page.click(`${row} [data-testid="review-request"]`)
    await page.click(`${row} [data-testid="review-chip-simpler"]`)
    await page.fill(`${row} [data-testid="review-request-why"]`, 'Only for anything over $50. Small supply orders are fine without asking.')
  },
  then: `document.querySelectorAll('[data-testid="review-request-box"]').length === 1 && !!document.querySelector('[data-testid="feed-detail"]') && document.querySelector('[data-testid="review-chip-simpler"]')?.getAttribute('aria-pressed') === 'true' && !!document.querySelector('[data-testid="review-request-why"]')?.value`,
}

export const scenes: Scene[] = [
  shot('home-feed-desktop', 'Home\'s Feed on a desktop, each learning item a one-line title (one opened to show its full text): "What we learned today" across every agent with each agent\'s own message, three counts, one rule waiting with Accept and Request changes, a folded line of three notes from one agent\'s jobs, and a folded line of what the agents can sort themselves; the agent filter; then Today and Yesterday as one stream: rules, notes and a skill the agents saved on their own, each with where it came from, why and Request changes, the agent\'s own edits, the nightly dream and cards started and finished, each with its agent; a quiet agent and a missed dream each said in one line; an older day folded', 'bots', { ...common, ...openOne, size: [1280, 2100] }),
  shot('home-feed-phone', 'Home\'s Feed on a phone: the same card, the filter as a row of chips, and the stream day by day, each saved line with Request changes', 'bots', { ...common, ...openOne, size: [390, 3000] }),
  shot('home-feed-request-changes-desktop', 'A rule the agent saved on its own, in Home\'s Feed on a desktop, with Request changes open: the quick picks (Simpler, more general picked; Drop one part; We don\'t need this), a why box with the owner\'s reason typed, Cancel and Send', 'bots', { ...openRequest, size: [1280, 1200] }),
  shot('home-feed-request-changes-phone', 'The same Request changes box open on a phone', 'bots', { ...openRequest, size: [390, 1400] }),
  shot('home-feed-approve-first-desktop', 'Home\'s Feed when the owner reviews first (BOT_LEARN_AUTO=off): the agent\'s own rule and a note wait on the card with Request changes and Accept', 'bots', {
    ...common, size: [1280, 2100], answer: { '**/api/brain-changes/feed*': firstFeed },
    ready: ready.replace("&& !!document.querySelector('[data-testid=\"feed-held-group\"]')", ''),
  }),
]
