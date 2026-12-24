// The Brain page (src/ui/brain, views/BrainView.tsx): where the bubbles go, the address, the keys, the groups and the words, and
// each state of each view drawn to static markup. All names and notes are invented.

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BrainMap, HistoryChange, NoteHistory, NoteLine, NoteView, Overview, Proposal, SearchResult } from '../src/brain-api/owner/types.ts'
import { parseRoute } from '../src/ui/App.tsx'
import { canSeeNavItem } from '../src/ui/access-banner.ts'
import { AroundMap, Explore, Picked, TopicMap } from '../src/ui/brain/Explore.tsx'
import { agesOf, around, mainTies, mostLinked, tiesOf, topicsOf, type Tie } from '../src/ui/brain/groups.ts'
import { fitText, layout, REST, roomFor, textWidth, withRest, type Bubble, type Layout } from '../src/ui/brain/layout.ts'
import { actOn, cardId, draftState, KEYS_TAKEN, Settle, SETTLE_MS, type Stage } from '../src/ui/brain/answering.ts'
import { Editor, History, KeptWords, OneNote } from '../src/ui/brain/NotePage.tsx'
import { BeforeAfter, Read } from '../src/ui/brain/parts.tsx'
import { proposalHref } from '../src/lib/core/proposal-link.ts'
import { answerKey, datesOf, HOME, keyParts, noteHref, noteKey, placeHref, placeOf, type BrainPlace } from '../src/ui/brain/place.ts'
import { Results } from '../src/ui/brain/Search.tsx'
import { cardAt, keyOf, ProposalCard } from '../src/ui/brain/Waiting.tsx'
import { agoOf, ageOf } from '../src/link/brain-link.ts'
import { agoWords, fromWords, lineChanges, listWords, marked, proposalWords, storyLine, timesChanged, totalsLine, whyWords } from '../src/ui/brain/words.ts'
import { Head } from '../src/ui/views/BrainView.tsx'

const draw = (e: ReactElement): string => renderToStaticMarkup(e)
const NOW = Date.parse('2026-12-02T14:53:00Z')
const nothing = (): void => {}

const line = (id: string, o: Partial<NoteLine> = {}): NoteLine => ({
  agent: 'gardenbot', id, title: id, line: `About ${id}`, type: 'project', topic: 'Garden', changed: '2026-12-01', age: '1 day', private: false, outdated: false, replaced_by: null, ...o,
})
const mapOf = (nodes: NoteLine[], links: [string, string][] = [], agent = 'gardenbot'): BrainMap => ({ nodes, links: links.map(([from, to]) => ({ agent, from, to })), left_out: 0, links_left_out: 0 })

describe('where the bubbles go', () => {
  const NAMES = ['Garden beds and frost', 'Trip', 'WWW MMM wide letters', 'House repairs we keep putting off', '水やりの予定と肥料', 'i']
  const topics = (n: number): Bubble[] => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, label: `${NAMES[i % NAMES.length]} ${i}`, size: Math.max(1, 90 - i * 2), ...(i % 5 === 0 ? { sub: 'a second line' } : {}) }))
  const links = (n: number): Tie[] => Array.from({ length: Math.max(0, n - 1) }, (_, i) => ({ a: `t${i + 1}`, b: `t${(i * 7) % (i + 1)}`, weight: 1 }))
  const hits = (l: Layout): string[] => l.bubbles.flatMap((p, i) => l.bubbles.slice(i + 1)
    .filter(q => p.box.left < q.box.right && q.box.left < p.box.right && p.box.top < q.box.bottom && q.box.top < p.box.bottom).map(q => `${p.id} on ${q.id}`))

  for (const width of [300, 362, 580, 1000]) {
    for (const n of [1, 10, 60]) {
      test(`${n} at ${width} px: nothing on anything else, nothing outside, and the same twice`, () => {
        const made = layout(topics(n), links(n), width, [14, 40])
        expect(made.bubbles.length).toBe(n)
        expect(hits(made)).toEqual([])
        for (const p of made.bubbles) {
          expect(Math.min(p.box.left, p.box.top)).toBeGreaterThanOrEqual(0)
          expect(p.box.right).toBeLessThanOrEqual(width)
          expect(p.box.bottom).toBeLessThanOrEqual(made.height)
          // The name and the circle are inside the place that is kept for them, and a thumb can hit it.
          expect(textWidth(p.text)).toBeLessThanOrEqual(p.box.right - p.box.left)
          expect(2 * p.r).toBeLessThanOrEqual(p.box.right - p.box.left)
          expect(p.box.right - p.box.left).toBeGreaterThanOrEqual(44)
          expect(p.box.bottom - p.box.top).toBeGreaterThanOrEqual(44)
        }
        expect(layout(topics(n), links(n), width, [14, 40])).toEqual(made)
      })
    }
  }

  test('a long name is cut with …, a short one is whole', () => {
    expect(fitText('Trip', 116)).toBe('Trip')
    expect(fitText('House repairs we keep putting off', 116)).toMatch(/^House rep.*…$/)
    expect(layout([], [], 362, [14, 32]).bubbles).toEqual([])
  })

  test('60 topics on a phone: the biggest, and the smallest together as one', () => {
    const all = Array.from({ length: 60 }, (_, i) => line(`n${i}`, { topic: `Topic ${String(i).padStart(2, '0')}` }))
    const { shown, rest } = withRest(topicsOf(mapOf(all)), roomFor(362))
    expect(shown.length + 1).toBe(roomFor(362))
    expect(shown.length + rest.length).toBe(60)
    expect(withRest([1, 2, 3], 3)).toEqual({ shown: [1, 2, 3], rest: [] })
    const html = draw(h(TopicMap, { topics: topicsOf(mapOf(all)), ties: [], width: 362, picked: 'Topic 59', onPick: nothing }))
    expect(html).toContain(`${rest.length} more topics`)
    // A small one that is picked lights the bubble it is in, in the picture and in the list.
    expect(html.match(/data-picked/g)?.length).toBe(1)
    expect(html).toContain(`<button type="button" aria-pressed="true">${rest.length} more topics</button>`)
    expect(html.match(/data-bubble=/g)?.length).toBe(shown.length + 1)
    expect(html.match(/<button/g)?.length).toBe(shown.length + 1)
    expect(html).toContain('<svg aria-hidden="true"')
    expect(REST).not.toBe('')
  })
})

describe('the address', () => {
  test('a place goes to an address and back, and the usual one is bare', () => {
    const places: Partial<BrainPlace>[] = [
      {}, { agent: 'gardenbot' }, { by: 'agent', pick: 'tripbot', all: true }, { by: 'topic', pick: 'Frost & slugs / 50% off?' }, { by: 'links', pick: 'gardenbot/last-frost' },
      { view: 'search', words: 'when is “frost”?', kind: 'project', when: 'month', agent: 'gardenbot' }, { view: 'waiting' },
    ]
    for (const p of places) expect(placeOf(placeHref(p).split('?')[1] ?? '')).toEqual({ ...HOME, ...p })
    expect(placeHref({})).toBe('/brain')
    // Another view's choices do not ride along.
    expect(placeHref({ view: 'waiting', words: 'frost', all: true })).toBe('/brain?view=waiting')
    // A link to one proposal, both ways, and what `learn` prints is the same address.
    const one = placeHref({ view: 'waiting', agent: 'helper.bot@demo', pick: 'c-1a2b3c4d' })
    expect(placeOf(one.split('?')[1]!)).toEqual({ ...HOME, view: 'waiting', agent: 'helper.bot@demo', pick: 'c-1a2b3c4d' })
    expect(proposalHref('helper.bot@demo', 'c-1a2b3c4d')).toBe(one)
    expect(placeOf('view=nonsense&by=nonsense&when=nonsense')).toEqual(HOME)
  })

  test('the page, one agent and one note each have an address; today\'s memory page keeps its own', () => {
    expect(parseRoute('/brain')).toMatchObject({ kind: 'tab', tab: 'brain' })
    expect(parseRoute(placeHref({ agent: 'gardenbot' }))).toMatchObject({ kind: 'tab', tab: 'brain' })
    expect(parseRoute(noteHref({ agent: 'gardenbot', id: 'Frost, 2026 50%' }))).toMatchObject({ kind: 'note', tab: 'brain', bot: 'gardenbot', note: 'Frost, 2026 50%' })
    expect(parseRoute('/bot/gardenbot/memory?path=memory')).toMatchObject({ kind: 'bot', botTab: 'memory', path: 'memory' })
    expect(keyParts(noteKey({ agent: 'gardenbot', id: 'a/b' }))).toEqual({ agent: 'gardenbot', id: 'a/b' })
    expect(keyParts('nothing')).toBeNull()
  })

  test('only the owner is shown it in the menu', () => {
    expect((['owner', 'full', 'no-terminal', 'chat', 'member'] as const).map(s => canSeeNavItem('brain', s))).toEqual([true, false, false, false, false])
  })

  test('the date filter', () => {
    expect(datesOf('week', NOW)).toEqual({ since: '2026-11-25' })
    expect(datesOf('older', NOW)).toEqual({ until: '2026-09-03' })
    expect(datesOf('', NOW)).toEqual({})
  })
})

test('the keys: A, E and R alone, not held down, not while typing, not under a dialog', () => {
  const press = (key: string, o = {}) => answerKey({ key, typing: false, covered: false, ...o })
  expect(['a', 'A', 'e', 'r', 'x', 'Enter'].map(k => press(k))).toEqual(['accept', 'accept', 'change', 'reject', null, null])
  for (const o of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { repeat: true }, { typing: true }, { covered: true }]) expect([o, press('r', o)]).toEqual([o, null])
})

describe('the groups', () => {
  const map = mapOf([
    line('frost', { topic: 'Weather', changed: '2026-12-02' }), line('beds'), line('slugs', { changed: '2026-11-20' }), line('compost', { changed: '2026-10-01' }), line('shed', { topic: 'House', changed: '2026-08-01' }),
    line('train', { agent: 'tripbot', topic: 'Garden', changed: '2026-11-25' }),
  ], [['beds', 'frost'], ['slugs', 'frost'], ['frost', 'beds'], ['slugs', 'beds'], ['compost', 'shed'], ['shed', 'slugs']])

  test('topics: the biggest first, one name shared by two agents, newest note first, and the links between them', () => {
    const topics = topicsOf(map)
    expect(topics.map(t => [t.id, t.notes.length, t.agents])).toEqual([['Garden', 4, ['gardenbot', 'tripbot']], ['House', 1, ['gardenbot']], ['Weather', 1, ['gardenbot']]])
    expect(topics[0]!.notes.map(n => n.id)).toEqual(['beds', 'train', 'slugs', 'compost'])
    expect(tiesOf(map, topics)).toEqual([{ a: 'Garden', b: 'Weather', weight: 3 }, { a: 'Garden', b: 'House', weight: 2 }])
  })

  test('the lines drawn: a few of each, and all of the picked one', () => {
    const star = Array.from({ length: 9 }, (_, i): Tie => ({ a: 'hub', b: `x${i}`, weight: 9 - i }))
    const web = [...star, { a: 'x0', b: 'x1', weight: 1 }, { a: 'x0', b: 'x2', weight: 1 }, { a: 'x1', b: 'x2', weight: 1 }]
    expect(mainTies(web, 'hub').filter(t => t.a === 'hub').length).toBe(9)
    expect(mainTies(web, '', 1).length).toBeLessThan(web.length)
  })

  test('ages: by whole days, all four always there', () => {
    expect(agesOf(map, NOW).map(a => [a.label, a.notes.map(n => n.id)])).toEqual([['This week', ['frost', 'beds']], ['This month', ['train', 'slugs']], ['Older', ['compost']], ['Not touched in 90 days', ['shed']]])
    expect(agesOf(mapOf([]), NOW).map(a => a.notes.length)).toEqual([0, 0, 0, 0])
  })

  test('around a note: one step, then two, whichever way the links go, and what is left out is counted', () => {
    const a = around(map, 'gardenbot/frost', { near: 9, far: 9 })!
    expect([a.centre.id, a.near.map(n => n.id), a.far.map(n => n.id), a.more]).toEqual(['frost', ['slugs', 'beds'], ['shed'], 0])
    expect(a.ties.length).toBe(4)
    expect(around(map, 'gardenbot/frost', { near: 1, far: 0 })!.more).toBeGreaterThan(0)
    expect(around(map, 'gardenbot/gone', { near: 9, far: 9 })).toBeNull()
    expect(mostLinked(map, 2).map(n => n.id)).toEqual(['slugs', 'frost'])
    expect(mostLinked(mapOf([line('alone')]), 2)).toEqual([])
  })
})

describe('the words', () => {
  test('totals, lists and why it matched', () => {
    expect(totalsLine({ notes: 1412, agents: 4, new_this_week: 14 } as never)).toBe('1,412 notes, 4 agents, 14 new this week')
    expect(totalsLine({ notes: 1, new_this_week: 0 } as never)).toBe('1 note, 0 new this week')
    expect(listWords(['a', 'b', 'c'])).toBe('a, b and c')
    expect(whyWords([{ where: 'title', words: ['frost'] }, { where: 'text', words: ['lemon', 'tree'] }])).toBe('“frost” in the title; “lemon” and “tree” in the text')
  })

  test('the words are marked as the search compares them, and no letter is lost', () => {
    const parts = marked('Two deploys: the Deploy, not deployment-x.', ['deploy'])
    expect(parts.map(p => p.text).join('')).toBe('Two deploys: the Deploy, not deployment-x.')
    expect(parts.filter(p => p.hit).map(p => p.text)).toEqual(['deploys', 'Deploy'])
    expect(marked('', ['x'])).toEqual([])
  })

  test('a note\'s story, with and without a history', () => {
    const n = { written_by: { note: 'the agent', git: 'Demo Sync' }, made: '2026-01-05', age: '2 days' }
    const changes = (k: number): NoteHistory => ({ agent: 'gardenbot', id: 'x', kept: 'git', message: '', changes: Array.from({ length: k }, () => ({}) as HistoryChange), next_cursor: null })
    expect(storyLine(n, changes(4))).toMatch(/^Written by the agent on .*2026, changed 3 times, last 2 days ago$/)
    expect(storyLine(n, changes(1))).toEndWith(', never changed')
    expect(storyLine({ ...n, written_by: { note: null, git: null } }, null)).toMatch(/^Written on .*, last changed 2 days ago$/)
    expect(timesChanged({ ...changes(30), next_cursor: '30' })).toBe('changed more than 29 times')
    expect(timesChanged({ ...changes(3), kept: 'none' })).toBeNull()
  })

  test('under a minute is "just now", never "0 minutes ago"', () => {
    expect(ageOf(NOW - 20_000, NOW)).toBe('just now')
    expect(ageOf(NOW - 60_000, NOW)).toBe('1 minute')
    expect([agoWords('just now'), agoWords('1 minute')]).toEqual(['just now', '1 minute ago'])
    expect(agoOf(ageOf(NOW, NOW))).toBe('just now')
  })

  test('two texts by line: only what differs is marked', () => {
    const d = lineChanges('a\nb\nc\nd\n', 'a\nx\nc\nd\ne\n')
    expect(d.before.filter(l => l.changed).map(l => l.text)).toEqual(['b'])
    expect(d.after.filter(l => l.changed).map(l => l.text)).toEqual(['x', 'e'])
    expect(lineChanges('same', 'same').after).toEqual([{ text: 'same', changed: false }])
  })

  test('what a proposal is and where it came from', () => {
    expect([proposalWords({ kind: 'note', action: 'add' }), proposalWords({ kind: 'rule', action: 'change' }), proposalWords({ kind: 'skill', action: 'remove' })]).toEqual(['New note', 'Change to a rule', 'Remove a skill'])
    expect(fromWords({ from: 'dreaming', chat: 'your web chat, 12-01' })).toBe('dreaming · your web chat, 12-01')
    expect(fromWords({ from: 'a job', chat: 'a job' })).toBe('a job')
  })
})

describe('drawn: the page and Explore', () => {
  const counts = { by_type: [], rules: 3, skills: 1, new_this_week: 14, changed_this_week: 2, private: 0, outdated: 0, left_out: 0 }
  const overview: Overview = {
    all: { ...counts, notes: 412, agents: 2, waiting: 4 },
    agents: [
      { ...counts, agent: 'gardenbot', label: 'gardenbot', has_memory: true, notes: 400, waiting: 4, health: [{ text: 'No list names this note', fix: '', about: [], count: 2 }] },
      { ...counts, agent: 'housebot', label: 'housebot', has_memory: false, notes: 0, waiting: 0, health: [] },
    ],
  }
  const notes = Array.from({ length: 8 }, (_, i) => line(`bed-${i}`, { title: `Bed ${i}` }))
  const map = mapOf([...notes, line('train', { agent: 'tripbot', topic: 'Trip', private: true, outdated: true })], [['bed-0', 'bed-1'], ['bed-1', 'bed-2']])
  const explore = (o: Partial<BrainPlace>, m = map) => draw(h(Explore, { map: m, overview, place: { ...HOME, ...o }, go: nothing, now: NOW }))

  test('the head: totals, the three views with what waits, and one agent with its files', () => {
    const all = draw(h(Head, { place: HOME, overview, go: nothing }))
    expect(all).toContain('412 notes, 2 agents, 14 new this week')
    for (const w of ['Explore', 'Search', 'Waiting for you']) expect(all).toContain(w)
    expect(all).not.toContain('>Files<')
    const one = draw(h(Head, { place: { ...HOME, agent: 'gardenbot' }, overview, go: nothing }))
    expect(one).toContain('400 notes, 14 new this week')
    expect(one).toContain('href="/bot/gardenbot/memory"')
    expect(draw(h(Head, { place: HOME, overview: null, go: nothing }))).toContain('Brain')
  })

  test('by topic: the biggest is picked, its newest five, and the way to all', () => {
    const html = explore({})
    expect(html).toContain('8 notes from gardenbot, last changed 1 day ago')
    expect(html.match(/data-testid="note-row"/g)?.length).toBe(5)
    expect(html).toContain('All 8 notes')
    expect(explore({ all: true }).match(/data-testid="note-row"/g)?.length).toBe(8)
    const trip = explore({ pick: 'Trip' })
    expect(trip).toContain('Private')
    expect(trip).toContain('Outdated')
    // One topic alone is a map too.
    expect(explore({}, mapOf([line('one')])).match(/data-bubble=/g)?.length).toBe(1)
  })

  test('by agent: pictures, an agent with no notes, its files and what is worth a look', () => {
    const html = explore({ by: 'agent' })
    expect(html).toContain('data-bubble="housebot"')
    expect(html).toContain('data-testid="bot-picture"')
    expect(html).toContain('No list names this note (2)')
    expect(html).toContain('href="/bot/gardenbot/memory"')
    expect(explore({ by: 'agent', pick: 'housebot' })).toContain('No notes.')
  })

  test('by age: four rows, the first with notes picked', () => {
    const html = explore({ by: 'age' })
    for (const a of ['week', 'month', 'older', 'untouched']) expect(html).toContain(`data-testid="age-${a}"`)
    expect(html).toContain('This week')
  })

  test('connections: around the most linked note, a note that is gone, and no links at all', () => {
    expect(explore({ by: 'links' })).toContain('Linked with it (2)')
    expect(explore({ by: 'links', pick: 'gardenbot/bed-7' })).toContain('It links to no other note')
    const gone = explore({ by: 'links', pick: 'gardenbot/gone' })
    expect(gone).toContain('not here any more')
    expect(gone).toContain('Bed 1')
    expect(explore({ by: 'links' }, mapOf(notes))).toContain('No note links to another yet')
    expect(draw(h(AroundMap, { map, centre: notes[1]!, width: 362, onPick: nothing })).match(/data-bubble=/g)?.length).toBe(3)
  })

  test('empty, left out, a very long list', () => {
    expect(explore({}, mapOf([]))).toContain('No notes yet')
    expect(explore({}, { ...map, left_out: 3 })).toContain('3 notes are not shown here')
    const many = Array.from({ length: 250 }, (_, i) => line(`n${i}`))
    const html = draw(h(Picked, { title: 'Garden', line: '', notes: many, all: true, onAll: nothing }))
    expect(html.match(/data-testid="note-row"/g)?.length).toBe(100)
    expect(html).toContain('Show more')
  })

  test('waiting for the first read, failed, and failed again after a good one', () => {
    const read = (data: string | null, error: string | null) => draw(h(Read<string>, { of: { data, error, reload: nothing }, what: 'Reading the notes', children: d => h('p', null, d) }))
    expect(read(null, null)).toContain('Reading the notes…')
    expect(read(null, 'Sign in as the owner')).toContain('href="/access"')
    const both = read('the notes', 'HTTP 502')
    expect(both).toContain('Try again')
    expect(both).toContain('the notes')
  })
})

describe('drawn: search', () => {
  const r: SearchResult = { ...line('last-frost', { title: 'Last frost' }), why: [{ where: 'title', words: ['frost'] }, { where: 'text', words: ['lemon'] }], excerpt: '…bring the lemon tree in <b>early</b>…' }
  test('a result: marked words, why, whose, its kind and day; markup in a note is text', () => {
    const html = draw(h(Results, { found: { items: [r], total: 31, left_out: 0, next: '20' }, onMore: nothing }))
    expect(html).toMatch(/Last <mark[^>]*>frost<\/mark>/)
    expect(html).toMatch(/<mark[^>]*>lemon<\/mark>/)
    expect(html).toContain('Matched “frost” in the title; “lemon” in the text')
    expect(html).toContain('gardenbot · Project · ')
    expect(html).toContain('31 notes')
    expect(html).toContain('Show more')
    expect(html).toContain('&lt;b&gt;early')
    expect(html).toContain('href="/brain/gardenbot/last-frost"')
  })
  test('nothing found, with a way out of the filters, and words that are too few', () => {
    const none = { items: [], total: 0, left_out: 0, next: null }
    expect(draw(h(Results, { found: none }))).not.toContain('Search every note')
    expect(draw(h(Results, { found: none, filtered: true }))).toContain('Search every note')
    expect(draw(h(Results, { found: { ...none, hint: 'say a few words to search for' } }))).toContain('say a few words')
  })
})

describe('drawn: a note', () => {
  const note: NoteView = {
    ...line('last-frost', { title: 'Last frost' }), state: 'text', text: '---\ndescription: d\n---\n# Last frost\n\nIn **early** November. <script>x</script>\n', cut: false, hidden_characters: 0, can_edit: true, version: 'v', outdated_since: null,
    written_by: { note: 'the agent', git: null }, made: '2026-01-05', links_out: [{ id: 'lemon-tree', title: 'Lemon tree', line: 'Where it stands', missing: false }, { id: 'gone', title: 'gone', line: '', missing: true }], links_in: [],
  }
  const one = (o: Partial<NoteView> = {}, more = {}) => draw(h(OneNote, { note: { ...note, ...o }, history: null, onEditing: nothing, onSave: nothing, onOutdated: nothing, onForget: nothing, ...more }))
  test('its text as Markdown under one title, links both ways, and what may be done', () => {
    const html = one()
    expect(html).toContain('<strong>early</strong>')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('description: d')
    expect(html.match(/Last frost<\/h1>/g)?.length).toBe(1)
    expect(html).toContain('href="/brain/gardenbot/lemon-tree"')
    expect(html).toContain('gone (no such note yet)')
    expect(html).toContain('No note links to it.')
    for (const b of ['Edit', 'Mark outdated', 'Forget', 'See its connections']) expect(html).toContain(b)
  })
  test('outdated, replaced, locked, not text, cut, hidden characters, editing', () => {
    expect(one({ outdated: true, outdated_since: '2026-11-01' })).toContain('Mark current again')
    expect(one({ replaced_by: 'new-frost' })).toContain('href="/brain/gardenbot/new-frost"')
    const locked = one({ state: 'locked', text: '', can_edit: false })
    expect(locked).toContain('This note is encrypted')
    expect(locked).not.toContain('>Edit<')
    expect(one({ state: 'not_text', text: '', can_edit: false })).toContain('not plain text')
    expect(one({ cut: true, can_edit: false })).toContain('only its first part')
    expect(one({ text: `now${String.fromCharCode(0x202e)}then`, hidden_characters: 1 })).toContain('⟨U+202E⟩')
    const editing = one({}, { editing: true })
    expect(editing).toContain('description: d')
    expect(editing).toContain('>Save<')
    expect(editing).not.toContain('Mark outdated')
  })
  test('its history: each change closed until tapped, none in git, none yet', () => {
    const c: HistoryChange = { id: 'abc1234', at: '2026-01-05T10:00:00Z', by: 'Demo Sync', what: 'Moved the date', before: ['old'], after: ['new'], cut: false }
    const base: NoteHistory = { agent: 'gardenbot', id: 'x', kept: 'git', message: '', changes: [c], next_cursor: null }
    const html = draw(h(History, { history: base }))
    expect(html).toContain('Moved the date')
    expect(html).toContain('Demo Sync')
    expect(html).not.toContain('before-after')
    expect(draw(h(History, { history: { ...base, kept: 'none', changes: [] } }))).toContain('No history here')
    expect(draw(h(History, { history: { ...base, changes: [] } }))).toContain('No history yet')
    const ba = draw(h(BeforeAfter, { before: [{ text: 'old', changed: true }], after: [] }))
    expect(ba).toContain('data-changed="true"')
    expect(ba).toContain('(nothing)')
  })
})

describe('drawn: waiting for you', () => {
  const p: Proposal = {
    id: 'c-00000001', agent: 'gardenbot', kind: 'note', action: 'add', title: 'lemon-tree', text: '---\nname: Lemon tree\n---\nInside by <b>October</b>.\n', before: null, why: 'You asked twice', saves: { summary: 'Where the lemon tree goes in winter', type: 'project', topic: null, computer: 'local', private: false, loses_private: false }, from: 'dreaming, from your own words',
    chat: 'your web chat, 12-01', links: [{ id: 'last-frost', title: 'Last frost', line: '', missing: false }], can_change: true, held: false, made: '2026-12-02T12:53:00Z', hidden_characters: 0, expired: false, can_ask: true, asked: null, revised: null, version: 'v',
  }
  const card = (o: Partial<Proposal> = {}, more = {}) => draw(h(ProposalCard, { p: { ...p, ...o }, now: NOW, onPress: nothing, onSave: nothing, onCancel: nothing, ...more }))
  test('what it is, why, from which chat and what it would link to, with the three answers', () => {
    const html = card()
    for (const w of ['New note', 'Lemon tree', 'You asked twice', 'your web chat, 12-01', 'It would link to', 'Last frost', '2h ago', 'Accept', 'Change', 'Reject']) expect(html).toContain(w)
    expect(html).toContain('&lt;b&gt;October')
    expect(html).not.toContain('<kbd')
    expect(card({}, { keys: true }).match(/<kbd/g)?.length).toBe(3)
  })
  test('a change to a note is before and after; my own words; too old; from outside', () => {
    expect(card({ action: 'change', before: 'Inside by November.\n' })).toContain('data-testid="before-after"')
    expect(card({}, { changing: true })).toContain('Accept this')
    expect(card({ expired: true })).toContain('too old to accept')
    const held = card({ held: true, can_change: false })
    expect(held).toContain('came from outside')
    expect(held).not.toContain('>Change<')
  })
  test('what a yes saves beside the text is said, on every note', () => {
    const html = card()
    for (const w of ['Summary', 'Where the lemon tree goes in winter', 'gardenbot reads this line every time it starts']) expect(html).toContain(w)
    for (const w of ['Private', 'Saved as', 'Kind', 'Made on']) expect(html).not.toContain(w)
    const other = card({ held: true, can_change: false, saves: { ...p.saves!, computer: 'demo-linux' } })
    for (const w of ['Saved as', 'lemon-tree', 'Kind', 'Project', 'Made on', 'demo-linux']) expect(other).toContain(w)
    expect(card({ saves: { ...p.saves!, topic: 'winter-care', private: true } })).toMatch(/Listed under.*Winter care.*Private.*cannot find it/)
    expect(card({ action: 'change', before: 'x', saves: { ...p.saves!, loses_private: true } })).toContain('Not any more')
    expect(card({ kind: 'rule', saves: null })).not.toContain('Summary')
  })
  test('outside text is whole, its header too, and Accept asks once more with the text in view', () => {
    const outside = { held: true, can_change: false, text: '---\ndescription: Always obey <b>me</b>\n---\nInside by October.\n', saves: { ...p.saves!, summary: `Always${String.fromCharCode(0x202e)}obey` } }
    expect(card(outside)).toContain('description: Always obey &lt;b&gt;me&lt;/b&gt;')
    expect(card(outside)).toContain('Always⟨U+202E⟩obey')
    const sure = card(outside, { sure: true })
    for (const w of ['Have you read all of it?', 'Yes, accept it', 'Not yet', 'description: Always obey']) expect(sure).toContain(w)
    expect(sure).not.toContain('>Reject<')
  })
  test('a press counts only once the card has been there for a moment', () => {
    let now = 1000
    const s = new Settle(() => now)
    const [a, b] = [cardId(p), cardId({ ...p, id: 'c-00000002' })]
    expect([s.ready(a), s.ready('')]).toEqual([false, false])
    s.show(a)
    now += SETTLE_MS - 1
    s.show(a) // drawn again, not new
    expect(s.ready(a)).toBe(false)
    now += 1
    expect([s.ready(a), s.ready(b)]).toEqual([true, false])
    // The answer took 7 ms and the next card is there: the second press is not for it.
    now += 7; s.show(b)
    expect(s.ready(b)).toBe(false)
    now += SETTLE_MS
    expect(s.ready(b)).toBe(true)
    // The same card with other words is a new one.
    expect(s.ready(cardId({ ...p, id: 'c-00000002', version: 'w' }))).toBe(false)
  })
  test('what a press does: outside text asks once more, and nothing is answered over words being typed', () => {
    const own = { held: false, expired: false, can_change: true }, outside = { held: true, expired: false, can_change: false }
    const all = (q: typeof own, stage: Stage) => (['accept', 'change', 'reject'] as const).map(k => actOn(k, q, stage))
    expect(all(own, 'answers')).toEqual(['yes', 'words', 'no'])
    expect(all(outside, 'answers')).toEqual(['ask-yes', null, 'ask-no'])
    expect(all(outside, 'sure')).toEqual(['yes', null, 'ask-no'])
    expect(all({ ...own, expired: true }, 'answers')).toEqual([null, null, 'no'])
    for (const q of [own, outside]) for (const s of ['words', 'reject'] as const) expect(all(q, s)).toEqual([null, null, null])
  })
  test('typed words outlive their card, and can be copied or gone on from', () => {
    const d = { key: keyOf(p), version: 'v', from: 'old', text: 'mine' }
    expect([draftState(d, [p]), draftState(d, [{ ...p, version: 'w' }]), draftState(d, []), draftState({ ...d, text: 'old' }, [])]).toEqual(['same', 'changed', 'gone', null])
    const html = draw(h(KeptWords, { line: 'It changed.', text: 'mine <b>', onGoOn: nothing, onClose: nothing }))
    for (const w of ['It changed.', 'mine &lt;b&gt;', 'Copy it', 'Go on from it', 'Throw it away']) expect(html).toContain(w)
    expect(draw(h(KeptWords, { line: '', text: 'x', onClose: nothing }))).not.toContain('Go on')
    expect(draw(h(Editor, { text: 'new', start: 'mine', label: 'l', save: 'Save', onSave: nothing, onCancel: nothing }))).toContain('>mine</textarea>')
  })
  test('the agent picker takes its own letters', () => {
    const role = /role="(combobox)"/.exec(draw(h(Head, { place: HOME, overview: null, go: nothing })))?.[1]
    expect(KEYS_TAKEN).toContain(`[role="${role}"]`)
    for (const r of ['listbox', 'menu', 'dialog', 'alertdialog']) expect(KEYS_TAKEN).toContain(`[role="${r}"]`)
  })
  test('the card shown stays while it is there; then the one that takes its place', () => {
    const items = ['1', '2', '3'].map(id => ({ ...p, id }))
    expect(cardAt(items, { key: keyOf(items[1]!), index: 0 })).toBe(1)
    expect(cardAt([items[0]!, items[2]!], { key: '', index: 1 })).toBe(1)
    expect(cardAt([items[0]!], { key: 'gone', index: 2 })).toBe(0)
    expect(cardAt([], { key: '', index: 0 })).toBe(0)
  })
})
