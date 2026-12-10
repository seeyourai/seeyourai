// Sign-in & devices (/access): the "Add a passkey" button for the browser in front of you. Ready on
// the computer itself (Touch ID, at localhost), and the same place on a plain http address, where it
// says why a passkey cannot be made and what works instead.

import { shot, type Scene } from '../scene-kit.ts'

const devices = {
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [],
  recent: [],
  sessions: [],
  mine: null,
  signIn: { mode: 'on', pin: true, password: true, passkeys: 0, localPasskeys: [], hosts: [] },
}
const clip = { js: `document.querySelector('[data-testid="add-passkey"], [data-testid="add-passkey-blocked"]').closest('[data-slot=card]')` }

export const scenes: Scene[] = [
  shot('add-passkey-ready-phone', 'Sign-in & devices on a phone, in the browser on the computer itself: a name for the passkey, "Chrome on macOS" ready to edit, and an Add a passkey button that says it uses Touch ID', 'computers', {
    path: '/access', size: [390, 900], motion: 'reduce',
    answer: { '**/api/devices': devices, '**/api/devices/names': { names: {} }, '**/auth/state': { passkeyCapable: true, passkeyBlockedReason: null } },
    ready: `!!document.querySelector('[data-testid="add-passkey"]')`,
    clip, pad: [34, 0, 16],
  }),
  shot('add-passkey-blocked-phone', 'The same place on a plain http address: it says a passkey needs https and points to the https address or a PIN, with no button', 'computers', {
    path: '/access', size: [390, 900], motion: 'reduce',
    answer: { '**/api/devices': devices, '**/api/devices/names': { names: {} }, '**/auth/state': { passkeyCapable: false, passkeyBlockedReason: 'A passkey needs an https address (or localhost): this plain http address cannot make one.' } },
    ready: `!!document.querySelector('[data-testid="add-passkey-blocked"]')`,
    clip, pad: [34, 0, 16],
  }),
]
