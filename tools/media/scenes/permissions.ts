// A tool permission prompt in a bot's Chat (stage `talk-open`): helperbot asks to run a command, and the
// card above the composer shows what it wants, its own words for why, and Deny then Allow. The
// prompt comes from the media tool, not a session: the stage has no sign-in, and the card's API
// answers only a signed-in owner, so its JSON is given here (invented, like the rest of the stage).

import type { Page } from 'playwright-core'
import { COMPOSER_NOISE, MIC_STANDIN, pair, shot, tapCall, until, type Scene } from '../scene-kit.ts'

const prompts = {
  available: true,
  bot: 'helperbot',
  pending: [{
    pid: '5f0c2a9e7b1d4c38a6e2f91b0d7c3a45',
    request_id: 'kqvzt',
    session: 'demo-session',
    tool: 'Bash',
    description: 'Check the soil sensor log for the last day',
    input_preview: JSON.stringify({ command: 'tail -n 50 garden/sensor-log.csv' }),
    elided: false,
    askedAt: '2026-12-02T14:52:10.000Z',
    state: 'pending',
  }],
  recent: [],
}

/** The same prompt after it was answered in the terminal: the session's transcript showed the answer, so the card is one line. */
const answeredElsewhere = {
  available: true,
  bot: 'helperbot',
  pending: [],
  recent: [{ ...prompts.pending[0]!, state: 'closed', closed: { reason: 'elsewhere', behavior: 'allow', at: '2026-12-02T14:52:40.000Z' } }],
}

/** An agent whose harness cannot relay prompts, sitting on a question in its terminal: no card to answer, a read-only one with a link. */
const inTerminal = {
  available: true,
  bot: 'helperbot',
  pending: [],
  recent: [],
  terminal: { summary: 'It is waiting for your Allow or Deny on its screen.', href: '/terminal?bot=helperbot' },
}

/** Home's list read with helperbot asking: the real fleet answer, plus the count it sends when a prompt waits. */
const ASKING = `(() => { const f = window.fetch; window.fetch = async (u, o) => { const r = await f(u, o); if (String(u).split('?')[0] !== '/api/bots') return r; const j = await r.json(); for (const b of j.bots || []) if (b.bot === 'helperbot') b.permissionsWaiting = 1; return new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } }) } })()`

/** The chat is drawn and the card is above its composer. */
const ready = `!!document.querySelector('[data-testid="permission-card"]') && !!document.querySelector('.chat-composer')`

export const scenes: Scene[] = [
  ...pair('chat-permission-prompt', "An agent's Chat with a permission prompt above the composer: the tool, the agent's own words, the command, Deny then Allow", 'talk-open', {
    path: '/bot/helperbot', motion: 'reduce', maxChanged: COMPOSER_NOISE,
    answer: { '**/api/bot/helperbot/permissions': prompts },
    ready,
    // Deny then Allow, and the whole card on screen, not under the composer.
    final: `[...document.querySelectorAll('[data-testid="permission-card"] button')].map(b => b.textContent).join(',') === 'Deny,Allow'
      && (() => { const c = document.querySelector('[data-testid="permission-card"]').getBoundingClientRect(); const k = document.querySelector('.chat-composer').getBoundingClientRect(); return c.top >= 0 && c.bottom <= k.top + 1 })()`,
  }),
  // Answered in the terminal: the card has no buttons any more, one line says what happened.
  ...pair('chat-permission-answered-elsewhere', 'A permission prompt that was answered in the terminal: the card is gone and one line in the chat says it was allowed there', 'talk-open', {
    path: '/bot/helperbot', motion: 'reduce', maxChanged: COMPOSER_NOISE,
    answer: { '**/api/bot/helperbot/permissions': answeredElsewhere },
    ready: `!!document.querySelector('[data-testid="permission-outcome"]') && !!document.querySelector('.chat-composer')`,
    final: `!document.querySelector('[data-testid="permission-card"]') && document.querySelector('[data-testid="permission-outcome"]').textContent.includes('Allowed in the terminal or another app')`,
  }),
  // Its harness does not relay prompts: the chat says it needs input in the terminal and links there; nothing to answer here.
  ...pair('chat-permission-terminal', 'An agent that waits on a question in its terminal: a read-only card with a link to its terminal and no Allow or Deny', 'talk-open', {
    path: '/bot/helperbot', motion: 'reduce', maxChanged: COMPOSER_NOISE,
    answer: { '**/api/bot/helperbot/permissions': inTerminal },
    ready: `!!document.querySelector('[data-testid="terminal-needs"]') && !!document.querySelector('.chat-composer')`,
    final: `!document.querySelector('[data-testid="permission-card"]') && [...document.querySelectorAll('[data-testid="terminal-needs"] a')].map(a => a.textContent).join() === 'Open its terminal'
      && !document.querySelector('[data-testid="terminal-needs"] button')`,
  }),
  // Home: the agent that waits on an Allow or Deny is marked "needs you" in the strip and in the list.
  ...pair('home-permission-asking', 'Home with an agent asking to use a tool: a needs-you line that opens its chat, and the same mark on its row', 'bots', {
    path: '/', motion: 'reduce', init: ASKING,
    ready: `!!document.querySelector('[data-testid="needs-you"]') && document.body.innerText.includes('helperbot is asking to use a tool') && !!document.querySelector('[data-testid="needs-you-badge"]')`,
  }),
]

const callReady = `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-composer .chat-mic:not([disabled])') && !!document.querySelector('[data-testid="permission-card"]')`
// On a phone the call's row is in the top bar (call-topbar), not in the chat body.
const LISTENING = `((document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '') + (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? '')).includes('Listening')`
scenes.push(
  shot('talk-call-permission-phone', 'A permission prompt during a call (phone): the same card with bigger buttons, and a line that says saying yes aloud does not allow it', 'bots', {
    motion: 'reduce', clock: 'paused', path: '/talk?bot=helperbot', size: [390, 844], ready: callReady, init: MIC_STANDIN,
    answer: { '**/api/bot/helperbot/permissions': prompts },
    act: async (page: Page) => {
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + 15_000)
      await tapCall(page)
      await until(page, LISTENING, true, 'the call listening')
    },
    then: `${LISTENING} && !!document.querySelector('[data-testid="permission-no-voice"]')`,
    maxChanged: 25_000, shootAt: 40_000,
    final: `[...document.querySelectorAll('[data-testid="permission-card"] button')].map(b => b.textContent).join(',') === 'Deny,Allow' && !!document.querySelector('[data-testid="call-hangup"]')`,
  }),
  // The full-screen call (On the go): the same card, in the same place under the call's notes.
  shot('talk-call-permission-go-phone', 'A permission prompt on the full-screen call (phone): the card with big buttons above the big mic', 'bots', {
    motion: 'reduce', clock: 'paused', path: '/talk?bot=helperbot', size: [390, 844], ready: callReady, init: MIC_STANDIN,
    answer: { '**/api/bot/helperbot/permissions': prompts },
    act: async (page: Page) => {
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + 15_000)
      await tapCall(page)
      await until(page, LISTENING, true, 'the call listening')
      await page.evaluate(() => (document.querySelectorAll('[data-testid="call-mic-switch"] button')[1] as HTMLElement).click())
    },
    then: `!document.querySelector('[data-testid="call-in-chat"]') && !!document.querySelector('[data-testid="permission-card"]')`,
    maxChanged: 25_000, shootAt: 40_000,
    final: `[...document.querySelectorAll('[data-testid="permission-card"] button')].map(b => b.textContent).join(',') === 'Deny,Allow' && !document.querySelector('[data-testid="call-in-chat"]')`,
  }),
)

/** A device asking to sign in, helperbot being the approver agent (invented: demo-host, a Pixel phone). */
const pixel = {
  id: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', code: 'K7P2', ip: '192.0.2.44', hostname: 'demo-host.example.com',
  device: 'Pixel phone · Chrome on Android', name: 'Pixel phone', shortSignIn: null,
  createdAt: Date.UTC(2026, 11, 2, 14, 51), expiresAt: Date.UTC(2026, 11, 2, 15, 6), status: 'pending', decidedAt: null, claimedAt: null,
}
const devicesWith = (pending: unknown[], recent: unknown[]) => ({
  notifier: { kind: 'bot', describe: 'bot:helperbot (mail)', bot: 'helperbot' }, pending, recent, sessions: [], mine: null,
  signIn: { mode: 'on', pin: false, password: true, passkeys: 1, hosts: [] },
})
const deviceReady = `!!document.querySelector('[data-testid="device-approval-card"]') && !!document.querySelector('.chat-composer')`

scenes.push(
  ...pair('chat-device-approval', "The approver agent's Chat with a device sign-in request above the composer: device, browser, network, time, an optional reason, Deny then Allow", 'talk-open', {
    path: '/bot/helperbot', motion: 'reduce', maxChanged: COMPOSER_NOISE,
    answer: { '**/api/devices**': devicesWith([pixel], []), '**/api/bot/helperbot/permissions': { available: true, bot: 'helperbot', pending: [], recent: [] } },
    ready: deviceReady,
    final: `[...document.querySelectorAll('[data-testid="device-approval-card"] button')].map(b => b.textContent).join(',') === 'Deny,Allow (no terminal)'
      && !!document.querySelector('[data-testid="device-approval-card"] input[placeholder="Reason (optional)"]')
      && (() => { const c = document.querySelector('[data-testid="device-approval-card"]').getBoundingClientRect(); const k = document.querySelector('.chat-composer').getBoundingClientRect(); return c.top >= 0 && c.bottom <= k.top + 1 })()`,
  }),
  // Answered on the Sign-in & devices page: the card is gone and one line in the chat says so.
  ...pair('chat-device-approval-answered', 'A device sign-in request that was allowed on the devices page: the card is gone and one line in the chat says it was allowed', 'talk-open', {
    path: '/bot/helperbot', motion: 'reduce', maxChanged: COMPOSER_NOISE,
    init: `(() => { let n = 0; const f = window.fetch; const body = (p, r) => new Response(JSON.stringify({ notifier: { kind: 'bot', describe: 'bot:helperbot (mail)', bot: 'helperbot' }, pending: p, recent: r, sessions: [], mine: null, signIn: { mode: 'on', pin: false, password: true, passkeys: 1, hosts: [] } }), { status: 200, headers: { 'Content-Type': 'application/json' } }); window.fetch = async (u, o) => { if (String(u).split('?')[0] !== '/api/devices') return f(u, o); n++; const P = ${JSON.stringify(pixel)}; return n < 2 ? body([P], []) : body([], [{ ...P, status: 'approved', decidedAt: P.createdAt + 90000 }]) } })()`,
    answer: { '**/api/bot/helperbot/permissions': { available: true, bot: 'helperbot', pending: [], recent: [] } },
    ready: `!!document.querySelector('[data-testid="permission-outcome"]') && !!document.querySelector('.chat-composer')`,
    final: `!document.querySelector('[data-testid="device-approval-card"]') && document.querySelector('[data-testid="permission-outcome"]').textContent.includes('Allowed Pixel phone')`,
  }),
)
