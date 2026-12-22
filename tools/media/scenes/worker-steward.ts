// The Stewards of two workers on the primary (stages.ts `maintainer`, the workers' answers made up here): each under its
// computer's name in the list, the chat with one that is online, the chat with one that is offline, and the switch in the
// settings of a computer that is a worker. All names and messages are invented.

import { shot, until, type Scene } from '../scene-kit.ts'

const NOW = Date.UTC(2026, 11, 2, 14, 53)
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()
const msg = (id: string, direction: 'in' | 'out', text: string, min: number, more: object = {}) => ({ id, direction, text, ts: ago(min), ...more })

const LINUX = [
  msg('w1', 'in', 'How is the disk on this computer?', 26),
  msg('w2', 'out', '64 GB free of 500 GB. The biggest folder is `builds`, with 210 GB: 14 old builds nobody has opened for a month.', 25),
  msg('w3', 'in', 'And did the backup run last night?', 9),
  msg('w4', 'out', 'Yes, at 02:10. It took four minutes and nothing was skipped.', 8),
]
const MAC = [msg('k1', 'in', 'Is everything up to date?', 190), msg('k2', 'out', 'Yes. Both agents here run the newest version since this morning.', 189)]
const row = (host: string, workerSteward: string, last: { direction: string; text: string; ts: string }) => ({
  bot: `steward@${host}`, running: workerSteward === 'ready', channels: [], maintainer: true, workerSteward,
  remote: { host, bot: 'steward', reachable: workerSteward !== 'offline', source: 'fleet', seenAt: last.ts }, lastChat: { direction: last.direction, text: last.text, ts: last.ts },
})
const answer = {
  '**/api/bots': (real: unknown) => {
    const list = real as { bots: object[] }
    return { ...list, bots: [...list.bots, row('demo-linux', 'ready', LINUX[3]!), row('demo-mac', 'offline', MAC[1]!)] }
  },
  '**/api/chat/steward%40demo-linux/threads': { id: 'main' },
  '**/api/chat/steward%40demo-linux/threads/voice*': { messages: LINUX, hasMore: false },
  '**/api/chat/steward%40demo-mac/threads': { id: 'main' },
  '**/api/chat/steward%40demo-mac/threads/voice*': { messages: MAC, hasMore: false },
}
/** The chat's live connection, open and quiet: nothing on the example computer answers for a worker. */
const init = `(() => {
  const Real = window.WebSocket
  window.WebSocket = new Proxy(Real, { construct(T, a) {
    if (!/steward(@|%40)demo-/.test(String(a[0]))) return new T(...a)
    const s = { readyState: 1, send() {}, close() {}, addEventListener() {}, removeEventListener() {} }
    setTimeout(() => s.onopen?.(), 0)
    return s
  } })
})()`
const common = { motion: 'reduce' as const, clock: 'paused' as const, maxChanged: 1000, answer, init }
const says = (words: string) => `document.body.innerText.includes(${JSON.stringify(words)})`
const groups = `document.querySelectorAll('[data-testid="sidebar-steward"]').length === 2`

export const scenes: Scene[] = [
  shot('worker-steward-list-desktop', "The Stewards of two workers in the agent list, each under its computer's name: demo-linux online, demo-mac offline (desktop)", 'maintainer', {
    ...common, path: '/', size: [1280, 800], ready: `${groups} && ${says('demo-linux')}`,
  }),
  shot('worker-steward-list-phone', "The phone's Menu with the Stewards of two workers, each under its computer's name", 'maintainer', {
    ...common, path: '/', size: [390, 844], ready: `!!document.querySelector('.menu-btn') && ${says('steward@demo-linux')}`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `${groups} && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); document.querySelector('[data-testid="sidebar-steward"]:last-of-type')?.scrollIntoView({ block: 'end' }) })
    },
  }),
  shot('worker-steward-chat-desktop', "The chat with demo-linux's Steward on the primary's dashboard (desktop)", 'maintainer', {
    ...common, path: '/bot/steward%40demo-linux', size: [1280, 800], ready: `${says('nothing was skipped')} && ${groups}`,
  }),
  shot('worker-steward-chat-phone', "The chat with demo-linux's Steward on the primary's dashboard (phone)", 'maintainer', {
    ...common, path: '/bot/steward%40demo-linux', size: [390, 844], ready: says('nothing was skipped'),
  }),
  shot('worker-steward-offline-phone', "demo-mac is offline: what its Steward said last, and \"offline\" where the box to write in was (phone)", 'maintainer', {
    ...common, path: '/bot/steward%40demo-mac', size: [390, 844], ready: `${says('newest version')} && !!document.querySelector('[data-testid="steward-offline"]')`,
  }),
  shot('worker-steward-switch-phone', "On a computer that is a worker: Agent settings, Steward, with the switch that lets its primary talk to it (phone)", 'maintainer', {
    ...common, answer: { '**/api/maintainer/primary': { joined: true, primary: 'demo-mac', trusted: true, on: true, isOwner: true } }, path: '/agent-settings', size: [390, 844],
    ready: `!!document.querySelector('[data-testid="from-primary-switch"]')`,
    act: `document.querySelector('[data-testid="from-primary-switch"]').scrollIntoView({ block: 'center' })`,
  }),
]
