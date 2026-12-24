// Home's Feed, the first of its views: "What we learned today" across every agent (each agent's own short message, three
// counts, and what waits on the owner with Accept / Decline), the agent filter, then one stream of what the agents learned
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

const rows = [
  row('helperbot', 22 * M, { kind: 'task', change: 'finished', card: 'HELP-41', text: 'Put the pickup time on every order email' }),
  row('helperbot', 41 * M, { kind: 'rule', change: 'learned', text: 'Quote wedding cakes with a 20% deposit.', from: 'owner:/learn', source: 'owner' }),
  row('researchbot', 2 * H + 48 * M, { kind: 'rule', change: 'auto', text: 'Send the weekly supplier summary on Friday at 8 AM, not Sunday.', source: 'web:main#m-4 2026-12-02', why: 'you corrected it twice' }),
  row('researchbot', 3 * H + 5 * M, { kind: 'task', change: 'started', card: 'RES-12', text: 'Compare rye flour prices from three suppliers' }),
  row('helperbot', 3 * H + 33 * M, { kind: 'note', change: 'added', name: 'saturday-hours', text: 'Open 7am-2pm, last pickup 1:45pm' }),
  row('helperbot', 4 * H + 10 * M, { kind: 'note', change: 'auto', text: 'Rye flour is out of stock until 12-22.', source: 'telegram:#4 2026-12-02' }),
  row('helperbot', 5 * H, { kind: 'note', change: 'learned', text: 'Recipes for staff should always be doubled.', taken: true }),
  row('researchbot', 6 * H, { kind: 'task', change: 'finished', card: 'RES-11', text: 'Send the weekly supplier summary' }),
  row('helperbot', 7 * H + 40 * M, { kind: 'dream', change: 'dream', text: 'Read 14 items, kept 3, 1 held for you.' }),
  row('researchbot', 8 * H, { kind: 'soul', change: 'changed', name: 'SOUL.md', text: 'Lead with the cheapest option, then the fastest.' }),
  // Yesterday
  row('homebot', D + 1 * H, { kind: 'task', change: 'finished', card: 'HOME-7', text: 'Make a planting calendar for spring' }),
  row('homebot', D + 1 * H + 26 * M, { kind: 'note', change: 'auto', text: 'Tomatoes go in after the last frost, around mid-May.', source: 'telegram:#2 2026-12-01' }),
  row('helperbot', D + 2 * H, { kind: 'task', change: 'started', card: 'HELP-41', text: 'Put the pickup time on every order email' }),
  row('helperbot', D + 3 * H, { kind: 'rule', change: 'learned', text: 'Use grams, not cups, in recipes for staff.', from: 'agent', source: 'agent:helperbot' }),
  row('researchbot', D + 4 * H, { kind: 'skill', change: 'proposed', text: 'comparing-suppliers: Use when asked which supplier is cheapest', from: 'dream-skill', source: 'dream:work' }),
  // Two days ago (folded)
  row('helperbot', 2 * D + 2 * H, { kind: 'task', change: 'finished', card: 'HELP-39', text: 'Print the holiday menu' }),
  row('homebot', 2 * D + 3 * H, { kind: 'note', change: 'auto', text: 'Seed packets are in the shed drawer.' }),
  row('helperbot', 2 * D + 4 * H, { kind: 'note', change: 'auto', text: 'Holiday pre-orders close on 12-20.' }),
  row('researchbot', 2 * D + 5 * H, { kind: 'note', change: 'learned', text: 'The mill delivers on Tuesdays only.' }),
]

const day = (ago: number) => new Date(NOW - ago * D).toISOString().slice(0, 10)

const feed = {
  agents: ['helperbot', 'homebot', 'researchbot'],
  canReadHeld: true,
  days: [0, 1, 2, 3, 4, 5, 6].map(day),
  waiting: [
    { agent: 'helperbot', id: 'c-1a2b3c4d', kind: 'instructions', state: 'queued', name: 'taught', text: 'Ask before booking anything that costs money, even when the price was agreed earlier.', why: 'you stopped two bookings this week', trigger: 'agent', source: 'agent', outside: null, askable: { version: 'example' }, waits: 'It is about money.', createdAt: NOW - 40 * M },
    { agent: 'helperbot', id: 'c-3c4d5e61', kind: 'note', state: 'quarantined', name: 'held-1', text: 'The test browser could not start in the sandbox.', why: '', trigger: 'job', source: 'job:j-1a1b2c3', outside: 'agent', sorts: true, createdAt: NOW - 55 * M },
    { agent: 'helperbot', id: 'c-3c4d5e62', kind: 'note', state: 'quarantined', name: 'held-2', text: 'The oven timer note was already saved.', why: '', trigger: 'job', source: 'job:j-2a1b2c3', outside: 'agent', sorts: true, createdAt: NOW - 95 * M },
    { agent: 'helperbot', id: 'c-3c4d5e63', kind: 'note', state: 'quarantined', name: 'held-3', text: 'Retry the supplier export after the cache clears.', why: '', trigger: 'job', source: 'job:j-3a1b2c3', outside: 'agent', sorts: true, createdAt: NOW - 130 * M },
    { agent: 'researchbot', id: 'c-2b3c4d5e', kind: 'note', state: 'queued', name: 'later-folder', text: 'Price quotes live in the "Quotes" folder, newest first.', why: '', trigger: 'dream-owner', source: 'web:main#m-6 2026-12-02', outside: null, createdAt: NOW - 70 * M },
  ],
  rows,
  digests: [
    { agent: 'helperbot', day: day(0), at: NOW - 20 * M, text: "I'll ask for a **20% deposit** on wedding cakes from now on, and Saturdays now close at **2pm**." },
    { agent: 'researchbot', day: day(0), at: NOW - 2 * H, text: 'The supplier summary goes out **Friday morning** now, not Sunday.' },
  ],
  missed: [{ agent: 'researchbot', day: day(1), outcome: 'missed' }],
}

const ready = `!!document.querySelector('[data-testid="home-feed"]') && document.querySelectorAll('[data-testid="feed-row"]').length >= 10
  && document.querySelectorAll('[data-testid="review-row"]').length === 1 && !!document.querySelector('[data-testid="feed-sorting"]') && !!document.querySelector('[data-testid="feed-missed"]')
  && !!document.querySelector('[data-testid="feed-day-folded"]') && !/Loading|Reading what/.test(document.body.innerText)`

const common = {
  path: '/', motion: 'reduce' as const, storage: { 'sya:home-view': 'feed' },
  answer: { '**/api/brain-changes/feed*': feed },
  ready,
}

export const scenes: Scene[] = [
  shot('home-feed-desktop', 'Home\'s Feed on a desktop: "What we learned today" across every agent with each agent\'s own message, three counts, one rule waiting with Accept and Decline, one folded line of what the agents can sort themselves (queued notes, and held notes from their own jobs); the agent filter; then Today and Yesterday as one stream of rules, notes, the agent\'s own edits, the nightly dream and cards started and finished, each with its agent; a quiet agent and a missed dream each said in one line; an older day folded', 'bots', { ...common, size: [1280, 1900] }),
  shot('home-feed-phone', 'Home\'s Feed on a phone: the same card, the filter as a row of chips, and the stream day by day', 'bots', { ...common, size: [390, 2600] }),
]
