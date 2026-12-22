// Sign-in & devices (/access#https) on a computer with no certificate: how HTTPS is turned on, or what is in the way.
// Home's "How to turn it on" opens the page here.

import { shot, type Scene } from '../scene-kit.ts'

const devices = (setup: string) => ({
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [],
  recent: [],
  sessions: [],
  mine: null,
  signIn: { mode: 'on', pin: true, password: false, passkeys: 0, hosts: [] },
  tls: { kind: 'none', setup },
})

const at = (setup: string, size: [number, number]) => ({
  path: '/access#https', size, motion: 'reduce' as const,
  answer: { '**/api/devices': devices(setup), '**/api/devices/names': { names: {} } },
  ready: `!!document.querySelector('[data-testid="https-setup"]')`,
  clip: { js: `document.querySelector('[data-testid="https-setup"]')` },
  pad: [16, 0, 16] as [number, number, number],
})

export const scenes: Scene[] = [
  shot('https-setup-phone', 'The HTTPS part of Sign-in & devices on a phone: HTTPS is off, what it gives, and the command that turns it on', 'computers', at('can', [390, 1600])),
  shot('https-setup-desktop', 'The HTTPS part of Sign-in & devices on desktop: HTTPS is off, what it gives, and the command that turns it on', 'computers', at('can', [1100, 1000])),
  shot('https-setup-no-tailscale-phone', 'The HTTPS part of Sign-in & devices on a phone without Tailscale: why it cannot be turned on yet, and what to install first', 'computers', at('no-tailscale', [390, 1600])),
]
