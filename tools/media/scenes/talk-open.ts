// Talk opens at once, and Chat's "All channels" (stages/talk-open.ts). The first two hold the
// page's bot list, so it is pictured still coming, as on a cold dashboard.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/talk?bot=${BOT}`, storage: { 'sya:talk-mode': 'chat' } } as const
const HOLD = ['**/api/bots', '**/api/bots?*']
const all = { ...base.storage, 'sya:talk-all-channels': '1' }

export const scenes: Scene[] = [
  // Opened with ?bot= while the bot list is still coming: the card and the thread are there at
  // once; the picker's dot is hollow until the list comes.
  shot('talk-open', 'Talk opened on a bot while the bot list is still coming', 'talk-open', {
    ...base, size: [390, 760], hold: HOLD,
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-picker-btn .dot.unknown') && !!document.querySelector('.talk-mini canvas, .talk-mini .psdk-orb')`,
  }),
  // The same, with the picker opened: it says the list is loading.
  shot('talk-open-loading', 'The same, the picker opened: the list is loading', 'talk-open', {
    ...base, size: [390, 760], hold: HOLD,
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-picker-btn .dot.unknown')`,
    act: `document.querySelector('.talk-picker-btn').click()`,
    then: `/Loading bots/.test(document.querySelector('.talk-picker-note')?.textContent ?? '')`,
  }),
  // Once the list has come: every bot, the one on the other computer too.
  shot('talk-open-picker', 'The picker once the list has come: every bot, on every computer', 'talk-open', {
    ...base, size: [390, 760],
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-picker-btn .dot.ok')`,
    act: `document.querySelector('.talk-picker-btn').click()`,
    then: `/buildbot/.test(document.querySelector('.talk-picker-list')?.textContent ?? '')`,
  }),
  // Telegram, mail and schedules among the voice thread, read-only.
  shot('chat-all-channels', 'Chat with All channels: Telegram, mail and schedules among the thread', 'talk-open', {
    ...base, size: [390, 844], storage: all,
    ready: `document.body.innerText.includes('pick up the parcel') && document.querySelectorAll('.chat-other').length >= 6`,
  }),
  // The same, scrolled up: a schedule and the Telegram before the thread began.
  shot('chat-all-channels-top', 'The same, scrolled up', 'talk-open', {
    ...base, size: [390, 844], storage: all,
    ready: `document.body.innerText.includes('pick up the parcel') && document.querySelectorAll('.chat-other').length >= 6`,
    act: `document.querySelector('.chat-scroll').scrollTop = 0`,
    then: `document.querySelector('.chat-scroll').scrollTop === 0`,
  }),
]
