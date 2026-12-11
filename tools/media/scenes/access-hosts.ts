// Sign-in & devices (/access): the other computers let in, with Remove on each and the Add computer
// form (name with suggestions, "Also allow chat" off, and what the line grants). The owner is signed in.

import { shot, type Scene } from '../scene-kit.ts'

const devices = {
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [],
  recent: [],
  sessions: [],
  mine: null,
  signIn: { mode: 'on', pin: true, password: false, passkeys: 1, localPasskeys: [], hosts: [{ name: 'demo-linux', chat: false }] },
}
const ACCESS = { profile: 'home', signIn: 'on', terminal: false, configured: true, pin: true, password: false, passkeys: 1, owner: true, widened: [], ignored: [] }
const answer = { '**/api/devices': devices, '**/api/devices/names': { names: {} }, '**/api/access': ACCESS, '**/api/access/hosts/candidates': { hosts: ['demo-host', 'demo-mac'] } }
const clip = { js: `document.querySelector('[data-testid="hosts-control"]')` }

export const scenes: Scene[] = [
  shot('access-hosts-phone', 'Sign-in & devices on a phone: the other computers let in (demo-linux, mail only) with a Remove button, and an Add computer button', 'computers', {
    path: '/access', size: [390, 1900], motion: 'reduce', answer,
    ready: `!!document.querySelector('[data-testid="host-add-open"]')`,
    clip, pad: [16, 8, 0],
  }),
  shot('access-hosts-add-phone', 'The Add computer form on a phone: a name box suggesting demo-host and demo-mac, an Also allow chat switch that is off, and a line saying the computer gets mail to the agents here plus read-only summaries', 'computers', {
    path: '/access', size: [390, 1900], motion: 'reduce', answer,
    ready: `!!document.querySelector('[data-testid="host-add-open"]')`,
    act: async page => { await page.click('[data-testid=host-add-open]'); await page.fill('#host-add-name', 'demo-host') },
    then: `!!document.querySelector('[data-testid="host-add-form"]')`,
    clip, pad: [16, 8, 0],
  }),
]
