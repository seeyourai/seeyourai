// New agent with Codex in "Runs on" (stages/new-bot.ts, arg: 'codex').

import { shot, type Scene } from '../scene-kit.ts'

const ACT = `(() => {
  const type = (id, v) => {
    const el = document.getElementById(id)
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  type('nb-display', 'Helper Agent')
  type('nb-purpose', 'Keeps the notes in this folder tidy and answers questions about them.')
  const codex = [...document.querySelectorAll('label')].find(l => l.innerText.includes('Codex'))
  codex?.click()
  const consent = document.querySelector('[data-testid=consent] [role=switch]')
  if (consent && consent.getAttribute('aria-checked') !== 'true') consent.click()
})()`

const READY = `!!document.getElementById('nb-name') && document.body.innerText.includes('Codex')`
const DONE = `document.querySelector('[data-testid=will]')?.innerText.includes('Run it on Codex')`

export const scenes: Scene[] = [
  shot('new-bot-codex-phone', 'New agent on a phone with Codex selected in Runs on', 'new-agent-codex', {
    motion: 'reduce', path: '/new', size: [390, 1900], ready: READY, act: ACT, then: DONE, trim: true,
  }),
  shot('new-bot-codex-desktop', 'New agent on a desktop with Codex selected in Runs on', 'new-agent-codex', {
    motion: 'reduce', path: '/new', size: [900, 1500], ready: READY, act: ACT, then: DONE, trim: true,
  }),
]
