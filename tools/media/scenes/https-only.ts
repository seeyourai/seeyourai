// Access page (/access) showing the "HTTPS-only for other devices" toggle.
//   - https-only-access-phone: phone (~390px) view of This computer card
//   - https-only-access-desktop: desktop view of This computer card

import { shot, type Scene } from '../scene-kit.ts'

const accessState = {
  profile: 'locked',
  signIn: 'on',
  terminal: false,
  configured: true,
  pin: true,
  password: false,
  passkeys: 1,
  remoteSignIn: { pin: false, password: false },
  httpsOnly: true,
  tlsServing: true,
  scope: 'full',
  owner: true,
  widened: [],
  ignored: [],
}

const devicesState = {
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [],
  recent: [],
  sessions: [],
  mine: null,
  signIn: { mode: 'on', pin: true, password: false, passkeys: 1, hosts: [] },
}

const drawn = `!!document.querySelector('[data-testid="https-only-switch"]')`

export const scenes: Scene[] = [
  shot('https-only-access-phone', 'Access page on a phone showing the HTTPS-only toggle in This computer', 'computers', {
    path: '/access',
    size: [390, 844],
    motion: 'reduce',
    answer: { '**/api/access': accessState, '**/api/devices': devicesState, '**/api/devices/names': { names: {} } },
    ready: drawn,
    clip: { js: `document.querySelector('[data-testid="access-profile"]')` },
    pad: [34, 0, 16],
  }),
  shot('https-only-access-desktop', 'Access page on desktop showing the HTTPS-only toggle in This computer', 'computers', {
    path: '/access',
    size: [1100, 700],
    motion: 'reduce',
    answer: { '**/api/access': accessState, '**/api/devices': devicesState, '**/api/devices/names': { names: {} } },
    ready: drawn,
    clip: { js: `document.querySelector('[data-testid="access-profile"]')` },
    pad: [34, 0, 16],
  }),
]
