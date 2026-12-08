// Sign-in & devices (/access) with a self-signed LAN certificate, showing the expiry note,
// passkey caveat, and LAN IP change warning.

import { shot, type Scene } from '../scene-kit.ts'

const devices = {
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [],
  recent: [],
  sessions: [],
  mine: null,
  signIn: { mode: 'on', pin: true, password: false, passkeys: 0, hosts: [] },
  tls: {
    kind: 'self-signed',
    expiresAt: '2027-01-01',
    daysLeft: 18,
    nearExpiry: true,
    expired: false,
    missingIps: ['192.0.2.42'],
  },
}

const drawn = `!!document.querySelector('[data-testid="tls-self-signed-status"]')`

export const scenes: Scene[] = [
  shot('tls-self-signed-phone', 'Sign-in panel on a phone with a self-signed LAN certificate near expiry and a LAN IP mismatch warning', 'computers', {
    path: '/access', size: [390, 900], motion: 'reduce',
    answer: { '**/api/devices': devices, '**/api/devices/names': { names: {} } },
    ready: drawn,
    clip: { js: `document.querySelector('[data-testid="tls-self-signed-status"]').closest('[data-slot=card]')` },
    pad: [34, 0, 16],
  }),
  shot('tls-self-signed-desktop', 'Sign-in panel on desktop with a self-signed LAN certificate near expiry and a LAN IP mismatch warning', 'computers', {
    path: '/access', size: [1100, 700], motion: 'reduce',
    answer: { '**/api/devices': devices, '**/api/devices/names': { names: {} } },
    ready: drawn,
    clip: { js: `document.querySelector('[data-testid="tls-self-signed-status"]').closest('[data-slot=card]')` },
    pad: [34, 0, 16],
  }),
]
