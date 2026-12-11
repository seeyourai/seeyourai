// Sign-in & devices when the computer-wide Terminal is off: one notice with Turn on, and every device's Terminal switch off.

import { shot, type Scene } from '../scene-kit.ts'

const NOW = Date.now()
const DAY = 86_400_000
const device = (deviceId: string, name: string, ua: string, id: string) => ({
  id, kind: 'device', label: name, name, device: ua, deviceId, scope: 'full', capabilities: { terminal: true },
  createdAt: NOW - 3 * DAY, approvedAt: NOW - 3 * DAY, lastSeenAt: NOW - 60_000, expiresAt: NOW + 80 * DAY, secure: true,
})
const devices = {
  notifier: { kind: 'none', describe: 'none set up' }, pending: [], recent: [],
  sessions: [
    device('dev_k3j7q2m4xw5zr6tb2nvy7hcpda', 'Pixel phone', 'Chrome on Android', '1'.repeat(32)),
    device('dev_p6fw2ts4bk7mq3yzr5hn2xcjea', 'demo-mac', 'Safari on macOS', '2'.repeat(32)),
  ],
  mine: '1'.repeat(32),
  signIn: { mode: 'on', pin: true, password: false, passkeys: 1, localPasskeys: [], hosts: [] },
}
const ACCESS = { profile: 'locked', signIn: 'on', terminal: false, configured: true, pin: true, password: false, passkeys: 1, owner: true, widened: [], ignored: [] }

export const scenes: Scene[] = [
  shot('access-terminal-off-phone', 'Sign-in & devices on a phone with Terminal off for the whole computer: a notice with a Turn on button above the devices, each device\'s Terminal switch off with "Off for this whole computer"', 'computers', {
    path: '/access', size: [390, 2400], motion: 'reduce',
    answer: { '**/api/devices': devices, '**/api/devices/names': { names: {} }, '**/api/access': ACCESS },
    ready: `!!document.querySelector('[data-testid="terminal-off-notice"]') && document.querySelectorAll('[data-device-id]').length === 2`,
    clip: { js: `document.querySelector('[data-testid="terminal-off-notice"]').closest('[data-slot=card]')` },
    pad: [16, 8, 16],
  }),
]
