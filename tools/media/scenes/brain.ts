// Brain (views/BrainView.tsx, route /brain) with a made-up garden, trip and house: the map by topic, the notes around one note,
// a search, one note with its history, and a change to a note that waits for a yes. The agents are the reports stage's; the brain
// routes are answered here.

import type { BrainMap, NoteHistory, NoteLine, NoteView, Overview, Proposal, SearchPage } from '../../../src/brain-api/owner/types.ts'
import { click, pair, text, type Scene } from '../scene-kit.ts'

/** topic, agent, then its notes: id, title, one line. */
const TOPICS: [string, string, [string, string, string][]][] = [
  ['Garden beds', 'gardenbot', [
    ['bed-plan', 'Plan of the four beds', 'What grows where this year, and what follows it.'],
    ['last-frost', 'Last frost', 'Plant tender things out after 12 May.'],
    ['lemon-tree', 'Lemon tree', 'Inside by the last week of October.'],
    ['beans', 'Beans', 'The tall kind did better by the fence.'],
    ['slugs', 'Slugs', 'Copper tape works, beer traps do not.'],
    ['tomatoes', 'Tomatoes', 'Two plants are enough for the two of us.'],
    ['garlic', 'Garlic', 'In the ground before the first frost.'],
  ]],
  ['Compost', 'gardenbot', [
    ['compost-mix', 'Compost mix', 'Two parts dry leaves to one part scraps.'],
    ['compost-heat', 'Why the heap was cold', 'Too many leaves, not enough water.'],
    ['worm-bin', 'Worm bin', 'No onion, no lemon.'],
  ]],
  ['Watering', 'gardenbot', [
    ['rain-barrel', 'Rain barrel', 'Full after one wet day, lasts nine dry ones.'],
    ['watering-times', 'When to water', 'Early morning, three times a week in July.'],
  ]],
  ['Tools', 'gardenbot', [['shears', 'Shears', 'Sharpened in March, next in September.']]],
  ['Lake trip', 'tripbot', [
    ['cabin', 'The cabin', 'Bunks for six, bring sheets.'],
    ['night-train', 'Night train', 'Lower bunks, booked six weeks ahead.'],
    ['packing', 'Packing list', 'What was missing last time comes first.'],
    ['boat', 'Boat hire', 'Cheaper after four in the afternoon.'],
    ['trails', 'Trails', 'The north one is flat enough for everyone.'],
  ]],
  ['Food on the way', 'tripbot', [
    ['picnic', 'Picnic stops', 'The third lay-by has shade and a tap.'],
    ['bakery', 'Bakery by the station', 'Opens at six, sold out by nine.'],
  ]],
  ['House', 'tripbot', [
    ['boiler', 'Boiler', 'Serviced every autumn.'],
    ['paint', 'Paint colors', 'The hall is the pale green one.'],
    ['spare-key', 'Spare key', 'With the neighbor at number four.'],
  ]],
]
const LINKS: Record<string, [string, string][]> = {
  gardenbot: [
    ['bed-plan', 'last-frost'], ['last-frost', 'lemon-tree'], ['last-frost', 'tomatoes'], ['garlic', 'last-frost'], ['bed-plan', 'beans'], ['bed-plan', 'compost-mix'], ['beans', 'slugs'],
    ['compost-heat', 'compost-mix'], ['worm-bin', 'compost-mix'], ['tomatoes', 'watering-times'], ['watering-times', 'rain-barrel'], ['shears', 'lemon-tree'],
  ],
  tripbot: [['cabin', 'packing'], ['cabin', 'boat'], ['cabin', 'trails'], ['night-train', 'packing'], ['picnic', 'trails'], ['bakery', 'night-train'], ['spare-key', 'packing']],
}
const DAYS: [string, string][] = [['2026-12-02', 'today'], ['2026-12-01', '1 day'], ['2026-11-29', '3 days'], ['2026-11-20', '12 days'], ['2026-11-08', '24 days'], ['2026-10-04', '59 days'], ['2026-08-15', '109 days']]

const nodes: NoteLine[] = TOPICS.flatMap(([topic, agent, notes]) => notes.map(([id, title, line], i): NoteLine => {
  const [changed, age] = DAYS[(i + topic.length) % DAYS.length]!
  return { agent, id, title, line, type: 'project', topic, changed, age, private: false, outdated: false, replaced_by: null }
}))
const map: BrainMap = { nodes, links: Object.entries(LINKS).flatMap(([agent, l]) => l.map(([from, to]) => ({ agent, from, to }))), left_out: 0, links_left_out: 0 }

const counts = (agent: string, waiting: number) => {
  const mine = nodes.filter(n => !agent || n.agent === agent)
  const fresh = mine.filter(n => n.changed >= '2026-11-26').length
  return { notes: mine.length, by_type: [{ type: 'project', count: mine.length }], rules: 6, skills: 2, new_this_week: fresh, changed_this_week: fresh, waiting, private: 0, outdated: 0, left_out: 0 }
}
const overview: Overview = {
  all: { ...counts('', 4), agents: 2 },
  agents: [
    { ...counts('gardenbot', 3), agent: 'gardenbot', label: 'gardenbot', has_memory: true, health: [] },
    { ...counts('tripbot', 1), agent: 'tripbot', label: 'tripbot', has_memory: true, health: [] },
  ],
}

const line = (id: string): NoteLine => nodes.find(n => n.id === id)!
const linked = (id: string) => ({ id, title: line(id).title, line: line(id).line, missing: false })
const note: NoteView = {
  ...line('last-frost'), changed: '2026-11-30', age: '2 days', state: 'text', cut: false, hidden_characters: 0, can_edit: true, version: 'example', outdated_since: null,
  text: '---\nname: Last frost\n---\n\nPlant tender things out **after 12 May**. The bottom of the garden is colder, so wait one more week there.\n\n- Tomatoes and beans: from 12 May\n- By the lower fence: from 19 May\n- Garlic does not mind\n',
  written_by: { note: 'gardenbot', git: null }, made: '2026-03-14', links_out: ['lemon-tree', 'tomatoes'].map(linked), links_in: ['bed-plan', 'garlic'].map(linked),
}
const change = (id: string, at: string, by: string, what: string, before: string[], after: string[]) => ({ id, at, by, what, before, after, cut: false })
const history: NoteHistory = {
  agent: 'gardenbot', id: 'last-frost', kept: 'git', message: '', next_cursor: null,
  changes: [
    change('a1b2c3d', '2026-11-30T09:12:00Z', 'gardenbot', 'One more week by the lower fence', ['The bottom of the garden is colder.'], ['The bottom of the garden is colder, so wait one more week there.']),
    change('b2c3d4e', '2026-05-20T17:40:00Z', 'gardenbot', 'Later, after the cold night in May', ['Plant tender things out **after 5 May**.'], ['Plant tender things out **after 12 May**.']),
    change('c3d4e5f', '2026-04-02T08:05:00Z', 'gardenbot', 'Garlic is fine', [], ['- Garlic does not mind']),
    change('d4e5f6a', '2026-03-14T10:00:00Z', 'gardenbot', 'First written', [], ['Plant tender things out **after 5 May**.']),
  ],
}
const found: SearchPage = {
  total: 4, next_cursor: null, left_out: 0,
  items: [
    { ...line('last-frost'), why: [{ where: 'title', words: ['frost'] }, { where: 'text', words: ['tomatoes'] }], excerpt: 'Plant tender things out after 12 May. … Tomatoes and beans: from 12 May' },
    { ...line('garlic'), why: [{ where: 'line', words: ['frost'] }], excerpt: 'In the ground before the first frost.' },
    { ...line('tomatoes'), why: [{ where: 'title', words: ['tomatoes'] }], excerpt: 'Two plants are enough for the two of us.' },
    { ...line('lemon-tree'), why: [{ where: 'text', words: ['frost'] }], excerpt: 'It lost its leaves in the frost of the first year, so it comes in early.' },
  ],
}
const proposal: Proposal = {
  id: 'c-00000001', agent: 'gardenbot', kind: 'note', action: 'change', title: 'lemon-tree', held: false, can_change: true, hidden_characters: 0, expired: false, can_ask: true, asked: null, revised: null, version: 'example',
  before: 'The lemon tree stands by the south wall.\nBring it inside by the last week of October.\nWater it once a week in winter.\n',
  text: 'The lemon tree stands by the south wall.\nBring it inside by the middle of October.\nWater it every ten days in winter.\n',
  saves: { summary: 'When the lemon tree comes inside, and how to water it in winter.', type: 'project', topic: null, computer: 'local', private: false, loses_private: false },
  why: 'You said it came in too late this year.', waits: 'It is from your own words, but it was not saved by itself.', from: 'gardenbot, from a chat', chat: 'your web chat, 12-01', links: [linked('last-frost')], made: '2026-12-02T12:50:00Z',
}
const more: Proposal[] = [2, 3].map(n => ({ ...proposal, id: `c-0000000${n}`, action: 'add', before: null }))
const proposals = { items: [proposal, ...more, { ...more[0]!, id: 'c-00000004', agent: 'tripbot' }], applied: [{ agent: 'gardenbot', id: 'c-00000005', text: 'Give temperatures in Celsius only.', said: 'From now on give me the weather in Celsius only', chat: 'your web chat, 12-02', at: '2026-12-02T12:40:00Z' }] }

const answer = {
  '**/api/brain-view/overview': overview, '**/api/brain-view/map?*': map, '**/api/brain-view/search?*': found,
  '**/api/brain-view/note?*': note, '**/api/brain-view/history?*': history, '**/api/brain-view/proposals*': proposals,
}
const base = { motion: 'reduce', clock: 'fixed', answer } as const
const has = (testid: string, n = 1): string => `document.querySelectorAll('[data-testid="${testid}"]').length >= ${n}`

export const scenes: Scene[] = [
  ...pair('brain-explore-topic', 'Brain, by topic: a map of what the agents know, bigger for more notes and joined where notes link, and the picked topic with its newest notes', 'reports', {
    ...base, path: '/brain?pick=Garden+beds', ready: `${has('bubble-map')} && ${has('picked')}`,
  }),
  ...pair('brain-explore-connections', 'Brain, connections: the notes around one picked note, two steps out', 'reports', {
    ...base, path: '/brain?by=links&pick=gardenbot%2Flast-frost', ready: `${has('bubble-map')} && ${has('picked')}`,
  }),
  ...pair('brain-search', 'Brain, search: the words marked in each result, with why it matched, the agent, kind and date', 'reports', {
    ...base, path: '/brain?view=search&words=frost+tomatoes', ready: `${has('why', 4)}`,
  }),
  ...pair('brain-note', 'One note: its text, who wrote it and how often it changed, the notes it links and that link to it, and one change of its history open', 'reports', {
    ...base, path: '/brain/gardenbot/last-frost', ready: has('history-change', 4), act: click('[data-testid="history-change"] button', 'One more week'), then: has('before-after'), fullPage: true,
  }),
  ...pair('brain-leave', 'One note being changed, and a tap on another note: it asks before the typed words are left behind, with Keep editing first', 'reports', {
    ...base, path: '/brain/gardenbot/last-frost', ready: has('history-change', 4),
    act: async page => {
      await page.getByRole('button', { name: 'Edit', exact: true }).click()
      await page.getByRole('textbox', { name: 'Text of Last frost' }).fill('Plant tender things out after 20 May this year.\n')
      await page.getByRole('link', { name: /^Tomatoes/ }).first().click()
    },
    then: has('leave-ask'),
  }),
  ...pair('brain-waiting', 'Brain, waiting for you: one change to a note, before and after, why and from which chat, with Accept, Change, Ask for changes and Reject', 'reports', {
    ...base, path: '/brain?view=waiting', ready: `${has('proposal')} && ${text('1 of 4')}`,
    // On a phone the answers are below the first screen.
    act: async page => { await page.evaluate(`document.querySelector('[data-testid="copy-link"]').scrollIntoView({ block: 'end' })`) },
  }),
]
