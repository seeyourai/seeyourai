// A long chat (stages/chat-history.ts): the day lines and the jump button when the reader has
// scrolled up, the "New messages" line when the page opens with lines not seen yet, and the end of
// the conversation after the older pages are read.

import { COMPOSER_NOISE, pair, shot, until, type Scene, type Shot, tabOpen } from '../scene-kit.ts'
import { lines } from '../lib/chat-history-data.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot' } as const
/** The chat is drawn: the newest message is there, with a day line above the day's first. */
const drawn = `${tabOpen('Chat')} && document.body.innerText.includes('(74)') && !!document.querySelector('.chat-day')`
/** Scrolled up to where the last day starts, as a reader looking for something older: its day line a little below the top. */
const scrolledUp = `(() => { const s = document.querySelector('.chat-scroll'); const d = [...document.querySelectorAll('.chat-day')].pop(); s.scrollTop = d.offsetTop - 70; s.dispatchEvent(new Event('scroll')) })()`

/** The reader last saw the chat three messages ago: the stage's clock is 2 December 2026, 14:53 UTC. */
const all = lines(Date.UTC(2026, 11, 2, 14, 53))
const seenTs = (JSON.parse(all[all.length - 4]!) as { ts: string }).ts

/** Search is picked from the agent's menu, "ferry" typed, and the first hit reached: the count shows and the message is marked. */
const typeFerry: Shot['act'] = async page => {
  await page.locator('[data-testid="bot-menu-button"]:visible').first().click()
  await page.getByTestId('menu-search').click()
  await until(page, `!!document.querySelector('[data-testid="chat-search"] input')`, false, 'the search field')
  await page.evaluate(`(() => {
    const el = document.querySelector('[data-testid="chat-search"] input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'ferry')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await until(page, `document.querySelector('[data-testid="chat-search-count"]')?.textContent?.includes(' of ') && !!document.querySelector('.chat-hit')`, false, 'the hits')
  // Step to an older hit, so the picture shows a message that is not the newest.
  await page.evaluate(`document.querySelector('[aria-label="Older match"]').click()`)
  await until(page, `document.querySelector('[data-testid="chat-search-count"]')?.textContent?.startsWith('2 of')`, false, 'the second hit')
}
const searching = { ...base, ready: drawn, act: typeFerry, then: `!!document.querySelector('.chat-hit') && /^2 of/.test(document.querySelector('[data-testid="chat-search-count"]').textContent)` } as const

/** "All threads" chosen: the same words are searched in every thread, and the hit shows its thread's title. */
const allThreads: Shot['act'] = async page => {
  await page.locator('[data-testid="bot-menu-button"]:visible').first().click()
  await page.getByTestId('menu-search').click()
  await until(page, `!!document.querySelector('[data-testid="chat-search"] input')`, false, 'the search field')
  await page.getByTestId('chat-search-scope-all').click()
  await page.evaluate(`(() => {
    const el = document.querySelector('[data-testid="chat-search"] input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'which ferry')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await until(page, `document.querySelector('[data-testid="chat-search-count"]')?.textContent?.includes(' of ') && /weekend|Which ferry/i.test(document.querySelector('[data-testid="chat-search-snippet"]')?.textContent ?? '')`, false, 'the hit in the other thread')
}

export const scenes: Scene[] = [
  ...pair('chat-search-all', 'Search in all threads: the This thread / All threads choice, and a hit that is in another thread, shown read only', 'chat-history', {
    ...base, ready: drawn, act: allThreads,
    then: `!!document.querySelector('[data-testid="chat-search-scope-all"][aria-pressed="true"]') && /Which ferry/.test(document.querySelector('[data-testid="chat-search-snippet"]')?.textContent ?? '')`,
  }),
  shot('chat-search-closed-phone', 'A chat with search closed: the agent menu (⋯) open with Search in it, and no extra row above the chat (phone)', 'chat-history', {
    ...base, size: [390, 844], ready: drawn,
    act: async page => { await page.locator('[data-testid="bot-menu-button"]:visible').first().click() },
    then: `!!document.querySelector('[data-testid="menu-search"]') && !!document.querySelector('[data-testid="bot-menu"] a[href="/terminal?bot=helperbot"]') && !document.querySelector('[data-testid="chat-search"]')`,
  }),
  ...pair('chat-search', 'Search inside a chat: the field with its count and arrows, and the message found marked', 'chat-history', searching),
  ...pair('chat-history', 'A long chat scrolled up: the day lines, and the round button that jumps to the newest message', 'chat-history', {
    ...base, ready: drawn, act: scrolledUp,
    then: `!!document.querySelector('.chat-jump') && [...document.querySelectorAll('.chat-day')].some(d => d.textContent === 'Today')`,
  }),
  shot('chat-new-messages-phone', 'A chat opened with three messages not seen yet: the New messages line above the first (phone)', 'chat-history', {
    ...base, size: [390, 844], storage: { 'sya:chat-seen': JSON.stringify({ helperbot: seenTs }) }, ready: drawn,
    then: `!!document.querySelector('[data-testid="chat-new-line"]')`,
  }),
  shot('chat-start-phone', 'The start of a long chat: older messages are read as the top is reached, then "Start of the conversation" (phone)', 'chat-history', {
    ...base, size: [390, 844], ready: drawn,
    act: async page => {
      for (let i = 0; i < 6; i++) {
        await page.evaluate(`(() => { const s = document.querySelector('.chat-scroll'); s.scrollTop = 0; s.dispatchEvent(new Event('scroll')) })()`)
        if (await page.evaluate(`!!document.querySelector('[data-testid="chat-start"]')`)) break
        await until(page, `!document.body.innerText.includes('Loading earlier messages')`, false, 'the older page')
      }
      await page.evaluate(`(() => { const s = document.querySelector('.chat-scroll'); s.scrollTop = 0; s.dispatchEvent(new Event('scroll')) })()`)
    },
    then: `!!document.querySelector('[data-testid="chat-start"]') && document.querySelector('.chat-scroll').scrollTop < 5`,
  }),
]
