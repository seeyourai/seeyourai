// The New bot page, filled in, signed in to Claude and not (stages/new-bot.ts). No bot is made:
// the pictures are of the form before the button.

import { shot, type Scene } from '../scene-kit.ts'

const FILL = `(() => {
  const type = (id, v) => {
    const el = document.getElementById(id)
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  type('nb-display', "Helper's Bot") // the username fills itself in: helpers-bot
  type('nb-purpose', 'Keeps the notes in this folder tidy and answers questions about them.')
  const consent = document.querySelector('[data-testid=consent] [role=switch]')
  if (consent.getAttribute('aria-checked') !== 'true') consent.click()
})()`
const READY = `!!document.getElementById('nb-name') && document.querySelectorAll('input[name="nb-on"]').length >= 2 && !!document.querySelector('[data-testid=machine]') && document.querySelector('[data-testid=machine]').innerText.includes('Logged in to Claude')`
const DONE = `document.querySelector('[data-testid=will]').innerText.includes('helpers-bot') && /Create/.test([...document.querySelectorAll('[data-testid=create]')].map(b => b.innerText).join(' ')) && !document.querySelector('[data-testid=create]').disabled`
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

const SETUP_BRAIN_NOW = {
  host: 'demo-host', bots: [], needs: [],
  claude: { installed: true, loggedIn: false },
  login: { state: 'idle' },
  pull: { state: 'idle' },
  brain: { path: '~/.seeyourai/brain', source: 'default', exists: false, isGitRepo: false, remote: null, contents: { bots: 0, boards: 0, skills: 0 }, canChange: true },
}
const SETUP_BRAIN = { motion: 'reduce', answer: { '**/api/setup': SETUP_BRAIN_NOW }, ready: `!!document.querySelector('[data-testid=brain-step]')`, trim: true } as const

export const scenes: Scene[] = [
  // Not signed in: it is made but not started, and the page says why and how to sign in.
  shot('new-bot-not-signed-in', 'New bot, not signed in to Claude: what happens and how to sign in', 'new-bot-signed-out', { ...form, size: [900, 1500] }),
  shot('new-bot-signed-in', 'New bot, signed in to Claude', 'new-bot-signed-in', { ...form, size: [900, 1500] }),
  shot('new-bot-not-signed-in-phone', 'New bot on a phone, not signed in to Claude', 'new-bot-signed-out', { ...form, size: [390, 1900] }),
  shot('new-bot-signed-in-phone', 'New bot on a phone, signed in to Claude', 'new-bot-signed-in', { ...form, size: [390, 1900] }),
  shot('setup-brain-phone', 'Setup on a phone: where should your brain live', 'new-bot-signed-out', { ...SETUP_BRAIN, path: '/setup', size: [390, 720] }),
  shot('setup-brain-desktop', 'Setup on a computer: where should your brain live', 'new-bot-signed-out', { ...SETUP_BRAIN, path: '/setup', size: [900, 900] }),
  shot('setup-login-phone', 'Setup on a phone: the steps, and Log in with Claude', 'new-bot-signed-out', { ...SETUP, path: '/setup?on=claude', size: [390, 720] }),
  shot('setup-login-desktop', 'Setup on a computer: the steps, and Log in with Claude', 'new-bot-signed-out', { ...SETUP, path: '/setup?on=claude', size: [900, 900] }),
]
