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
  type('nb-name', 'helperbot')
  type('nb-purpose', 'Keeps the notes in this folder tidy and answers questions about them.')
  const consent = document.querySelector('[data-testid=consent] input')
  if (!consent.checked) consent.click()
})()`
const READY = `!!document.getElementById('nb-name') && !!document.querySelector('[data-testid=machine]') && document.querySelector('[data-testid=machine]').innerText.includes('Logged in to Claude')`
const DONE = `document.querySelector('[data-testid=will]').innerText.includes('helperbot') && /Create/.test([...document.querySelectorAll('button.btn.big')].map(b => b.innerText).join(' ')) && !document.querySelector('button.btn.big').disabled`
const form = { motion: 'reduce', path: '/new', size: [900, 1500], ready: READY, act: FILL, then: DONE, trim: true } as const

export const scenes: Scene[] = [
  // Not signed in: it is made but not started, and the page says why and how to sign in.
  shot('new-bot-not-signed-in', 'New bot, not signed in to Claude: what happens and how to sign in', 'new-bot-signed-out', { ...form, size: [900, 1500] }),
  shot('new-bot-signed-in', 'New bot, signed in to Claude', 'new-bot-signed-in', { ...form, size: [900, 1500] }),
]
