// The New bot page, filled in, signed in to Claude and not (stages/new-bot.ts). No bot is made:
// the pictures are of the form before the button.

import { shot, type Scene } from '../scene-kit.ts'
import { EXAMPLE_LINK } from './computers.ts'

const FILL = `(() => {
  const type = (id, v) => {
    const el = document.getElementById(id)
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  // Nothing typed: the first agent's form comes filled in (Name "Assistant", the purpose, username assistant).
  const consent = document.querySelector('[data-testid=consent] [role=switch]')
  if (consent.getAttribute('aria-checked') !== 'true') consent.click()
})()`
const READY = `!!document.getElementById('nb-name') && document.getElementById('nb-name').value === 'assistant' && document.getElementById('nb-purpose').value.length > 20 && document.querySelectorAll('input[name="nb-on"]').length >= 2 && !!document.querySelector('[data-testid=machine]') && document.querySelector('[data-testid=machine]').innerText.includes('Logged in to Claude')`
const DONE = `document.querySelector('[data-testid=will]').innerText.includes('assistant') && /Create/.test([...document.querySelectorAll('[data-testid=create]')].map(b => b.innerText).join(' ')) && !document.querySelector('[data-testid=create]').disabled`
const form = { motion: 'reduce', path: '/new', size: [900, 1500], ready: READY, act: FILL, then: DONE, trim: true } as const

// Setup, with what the machine says made up (it is a page of a live check): every check passes, nobody is
// signed in to Claude yet, and the sign-in is waiting for its code.
const SETUP_NOW = {
  host: 'demo-host', bots: [], needs: [],
  claude: { installed: true, loggedIn: false },
  login: { state: 'waiting', url: 'https://claude.ai/oauth/authorize?example=1' },
  pull: { state: 'idle' },
}
const SETUP = { motion: 'reduce', answer: { '**/api/setup': SETUP_NOW }, ready: `!!document.querySelector('[data-testid=login][data-state=waiting]')`, trim: true } as const

// The first agent, made and answering: what the page shows after Create (stand-in state; nothing is made).
const FIRST_READY = {
  bot: 'assistant', state: 'ready', detail: 'Running and answering.', channels: [], dir: '~/.seeyourai/brain/agents/assistant',
  job: { what: 'create', running: false, result: { ok: true } },
}
const FIRST_READY_SCENE = {
  motion: 'reduce', path: '/new?made=assistant', size: [390, 900] as [number, number],
  // The new agent in the list, with the name a person gave it: the heading says that, not its id.
  answer: {
    '**/api/bot/assistant/state': FIRST_READY,
    '**/api/bots?local=1': (l: { bots: object[] }) => ({ ...l, bots: [{ ...l.bots[0], bot: 'assistant', displayName: 'Assistant' }] }),
  },
  ready: `document.querySelector('[data-testid=progress]')?.getAttribute('data-state') === 'ready' && !!document.querySelector('[data-testid=things-to-try]')`,
  trim: true,
} as const

const SETUP_BRAIN_NOW = {
  host: 'demo-host', bots: [], needs: [],
  claude: { installed: true, loggedIn: false },
  login: { state: 'idle' },
  pull: { state: 'idle' },
  brain: { path: '~/.seeyourai/brain', source: 'default', exists: false, isGitRepo: false, remote: null, contents: { bots: 0, boards: 0, skills: 0 }, canChange: true },
}
const SETUP_BRAIN = { motion: 'reduce', answer: { '**/api/setup': SETUP_BRAIN_NOW }, ready: `!!document.querySelector('[data-testid=brain-step]')`, trim: true } as const

// The setup page of a computer that is to be a worker: the join link from the main computer's
// Add worker, pasted (example values only).
const SETUP_JOIN = {
  ...SETUP_BRAIN,
  // The page's visitor is the owner (on that computer itself), so Join is not held back by a sign-in notice.
  answer: { ...SETUP_BRAIN.answer, '**/api/worker-service': { joined: null, paused: false, running: false, currentJob: null, lastError: null, isOwner: true } },
  ready: `${SETUP_BRAIN.ready} && !!document.getElementById('su-join-link')`,
  act: `(() => {
    const el = document.getElementById('su-join-link')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(EXAMPLE_LINK)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`,
  then: `!document.querySelector('[data-testid=join-as-worker] button[type=submit]').disabled`,
  clip: '[data-testid="join-as-worker"]',
  trim: false,
} as const

export const scenes: Scene[] = [
  shot('setup-join-worker-phone', 'Setup on a phone: make this computer a worker by pasting a join link', 'new-agent-signed-out', { ...SETUP_JOIN, path: '/setup', size: [390, 720] }),
  shot('setup-join-worker-desktop', 'Setup on a computer: make this computer a worker by pasting a join link', 'new-agent-signed-out', { ...SETUP_JOIN, path: '/setup', size: [900, 900] }),
  // Not signed in: it is made but not started, and the page says why and how to sign in.
  shot('new-bot-not-signed-in', 'New agent, not signed in to Claude: what happens and how to sign in', 'new-agent-signed-out', { ...form, size: [900, 1500] }),
  shot('new-bot-signed-in', 'New agent, signed in to Claude', 'new-agent-signed-in', { ...form, size: [900, 1500] }),
  shot('new-bot-not-signed-in-phone', 'New agent on a phone, not signed in to Claude', 'new-agent-signed-out', { ...form, size: [390, 1900] }),
  shot('new-bot-signed-in-phone', 'New agent on a phone, signed in to Claude', 'new-agent-signed-in', { ...form, size: [390, 1900] }),
  shot('new-agent-first-ready-phone', 'The first agent is ready: Talk to it, and Things to try as tappable ideas that open the chat', 'new-agent-signed-in', FIRST_READY_SCENE),
  shot('new-agent-first-idea-phone', 'A tap on an idea opens the chat with the words in the message box, not sent', 'new-agent-signed-in', {
    ...FIRST_READY_SCENE, trim: false, path: '/new?made=helperbot', size: [390, 780],
    answer: { '**/api/bot/helperbot/state': { ...FIRST_READY, bot: 'helperbot' } },
    act: `[...document.querySelectorAll('[data-testid=things-to-try] button')][1].click()`,
    then: `location.pathname === '/talk' && !location.href.includes('dinner') && [...document.querySelectorAll('textarea')].some(t => t.value === 'Find a good place for dinner near me')`,
  }),
  shot('setup-brain-phone', 'Setup on a phone: where should your brain live', 'new-agent-signed-out', { ...SETUP_BRAIN, path: '/setup', size: [390, 720] }),
  shot('setup-brain-desktop', 'Setup on a computer: where should your brain live', 'new-agent-signed-out', { ...SETUP_BRAIN, path: '/setup', size: [900, 900] }),
  shot('setup-login-phone', 'Setup on a phone: the steps, and Log in with Claude', 'new-agent-signed-out', { ...SETUP, path: '/setup?on=claude', size: [390, 720] }),
  shot('setup-login-desktop', 'Setup on a computer: the steps, and Log in with Claude', 'new-agent-signed-out', { ...SETUP, path: '/setup?on=claude', size: [900, 900] }),
]
