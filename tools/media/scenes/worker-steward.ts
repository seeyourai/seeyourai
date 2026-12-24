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

// Its Terminal: the worker's answer to "open", and the relay's socket, which draws a session as tmux would once the page has shown its key.
const E = '\x1b'
const SESSION = [
  `${E}[2J${E}[H${E}[38;5;245m> And did the backup run last night?${E}[0m`, '',
  `${E}[38;5;214m⏺${E}[0m Yes, at 02:10. It took four minutes and`, '  nothing was skipped.', '',
  `${E}[38;5;245m> Clear the old builds, please${E}[0m`, '',
  `${E}[38;5;214m⏺${E}[0m 14 old builds hold 210 GB. Shall I move`, '  them to the trash?', '',
  `${E}[38;5;39m❯ 1. Yes${E}[0m`, '  2. Yes, and keep the newest two', '  3. No', '',
  `${E}[38;5;245m  ↑↓ choose · Enter confirm · Esc cancel${E}[0m`,
].join('\r\n')
const relay = `(() => {
  const Real = window.WebSocket
  window.WebSocket = new Proxy(Real, { construct(T, a) {
    if (!/worker-terminal/.test(String(a[0]))) return new T(...a)
    const s = { readyState: 1, close() {}, addEventListener() {}, removeEventListener() {},
      send(m) { if (JSON.parse(m).t === 'key') s.onmessage?.({ data: new TextEncoder().encode(${JSON.stringify(SESSION)}).buffer }) } }
    setTimeout(() => s.onopen?.(), 0)
    return s
  } })
})()`
const worker = (steward: string) => ({ workers: [{ name: 'demo-linux', createdAt: 0, job: null, busy: 0, connected: true, lastSeen: NOW, info: null, terminal: { since: null, state: 'ok', steward, user: 'demo' } }], invites: [], isOwner: true })
const terminal = (opened: object, steward = 'ok') => ({
  ...common, path: '/bot/steward%40demo-linux?view=terminal', init: `${init};${relay}`,
  answer: { ...answer, '**/api/terminal-access': { allowed: true }, '**/api/workers': worker(steward), '**/api/workers/demo-linux/terminal': opened },
})
const OPENED = { session: 't-0123456789abcdef', key: 'demo' }
const shown = `!!document.querySelector('.xterm-rows') && document.querySelector('.xterm-rows').textContent.includes('Shall I move') && !!document.querySelector('.term-viewonly')`
const WIDE: [number, number] = [1554, 987]
const PHONE: [number, number] = [390, 844]
const says = (words: string) => `document.body.innerText.includes(${JSON.stringify(words)})`
const groups = `document.querySelectorAll('[data-testid="sidebar-computer"]').length === 2`

export const scenes: Scene[] = [
  shot('worker-steward-list-desktop', "The Stewards of two workers in the agent list, each under its computer's name: demo-mac offline (desktop)", 'maintainer', {
    ...common, path: '/', size: [1280, 800], ready: `${groups} && ${says('demo-linux')}`,
  }),
  shot('worker-steward-list-phone', "The phone's Menu with the Stewards of two workers, each under its computer's name", 'maintainer', {
    ...common, path: '/', size: [390, 844], ready: `!!document.querySelector('.menu-btn') && ${says('steward@demo-linux')}`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `${groups} && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); document.querySelector('[data-testid="sidebar-computer"]:last-of-type')?.scrollIntoView({ block: 'end' }) })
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
  shot('worker-steward-terminal-desktop', "The Terminal view of demo-linux's Steward on the primary's dashboard (desktop): its live session there, view only until Start typing", 'maintainer', {
    ...terminal(OPENED), size: WIDE, ready: shown,
  }),
  shot('worker-steward-terminal-phone', 'The same on a phone, with the key row', 'maintainer', { ...terminal(OPENED), size: PHONE, ready: `${shown} && !!document.querySelector('.term-keys')` }),
  shot('worker-steward-terminal-typing-phone', 'The same on a phone after Start typing: the question, Stop typing, and the key row ready', 'maintainer', {
    ...terminal(OPENED), size: PHONE, ready: shown, act: async page => { await page.getByRole('button', { name: 'Start typing' }).click() }, then: `!!document.querySelector('.term-lock') && !document.querySelector('.term-viewonly')`,
  }),
  shot('worker-steward-terminal-update-phone', '"Update this worker": demo-linux is on a release that cannot open its Steward\'s terminal (phone)', 'maintainer', {
    ...terminal(OPENED, 'old'), size: PHONE, ready: says('Update this worker to open'),
  }),
  shot('worker-steward-terminal-stopped-desktop', "demo-linux's Steward is stopped: one line, and the way to the page it is started on (desktop)", 'maintainer', {
    ...terminal({ __status: 502, body: { reason: 'steward-stopped', error: "The Steward on demo-linux is stopped. Start it on that computer's page, then open this again." } }), size: WIDE, ready: says('is stopped. Start it'),
  }),
  shot('worker-steward-terminal-stopped-phone', 'The same on a phone', 'maintainer', {
    ...terminal({ __status: 502, body: { reason: 'steward-stopped', error: "The Steward on demo-linux is stopped. Start it on that computer's page, then open this again." } }), size: PHONE, ready: says('is stopped. Start it'),
  }),
]
