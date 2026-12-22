// Home's search (components/HomeSearch.tsx): words typed in the field at the top, and the matches from every
// agent's chats under it. The matches are made up and answered in place of the search, so the picture does not
// depend on the example machine's own threads.

import { pair, until, type Scene, type Shot } from '../scene-kit.ts'

const hit = (agent: string, thread: string, title: string, id: string, direction: 'in' | 'out', ts: string, snippet: string) =>
  ({ agent, thread, title, id, direction, ts, snippet })

const found = {
  hits: [
    hit('helperbot', 'voice', 'What needs water today?', 'm1', 'out', '2026-12-02T14:41:00Z', 'The tomatoes need water this evening. The herbs can wait until Friday.'),
    hit('homebot', 'voice', 'Planting calendar', 'm2', 'in', '2026-12-02T09:12:00Z', 'Add the tomatoes to the planting calendar, after the last frost.'),
    hit('researchbot', 'seeds', 'Comparing seed suppliers', 'm3', 'out', '2026-12-01T16:05:00Z', 'Three suppliers sell the tomatoes we grew last year. The cheapest ships in a week.'),
    hit('helperbot', 'garden-notes', 'Garden notes', 'm4', 'out', '2026-11-18T08:30:00Z', 'Noted: the tomatoes by the fence did better than the ones in pots.'),
  ],
  more: true,
  cursor: 'example',
  searchedBack: '2026-11-18T08:30:00Z',
}

const type: Shot['act'] = async page => {
  await page.evaluate(`(() => {
    const el = document.querySelector('[data-testid="home-search"] input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'tomatoes')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await until(page, `!!document.querySelector('[data-testid="home-search-results"] mark')`, false, 'the matches')
  await page.evaluate(`document.querySelector('[data-testid="home-search-results"] a.botrow').click()`)
  await until(page, `!document.querySelector('[data-testid="home-search"]') && location.pathname.startsWith('/bot/')`, false, 'the chat')
  await page.evaluate('history.back()')
  await until(page, `document.querySelector('[data-testid="home-search"] input')?.value === 'tomatoes' && !!document.querySelector('[data-testid="home-search-results"] mark')`, false, 'the matches after Back')
}

export const scenes: Scene[] = pair('home-search', 'Home\'s search: one field over every agent\'s chats, the matches with their agent, thread and time, Search older, and the line about other computers', 'bots', {
  path: '/', motion: 'reduce', clock: 'fixed', storage: { 'sya:home-view': 'list' },
  answer: { '**/api/chat/search*': found },
  ready: `!!document.querySelector('[data-testid="home-search"] input') && !!document.querySelector('.botrow')`,
  act: type,
  then: `document.querySelectorAll('[data-testid="home-search-results"] a.botrow').length === 4 && !!document.querySelector('[data-testid="home-search-reach"]')`,
})
