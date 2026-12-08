// Pairing-only remote sign-in and scoped device approvals:
//   - pairing-approve-scope-phone: /approve?id=... with the scope picker (default No Terminal)
//   - pairing-login-remote-phone: /login from another device saying to pair (no PIN/password form)
//   - pairing-access-scopes-phone: /access showing approved devices with their scope selectors

import { shot, type Scene } from '../scene-kit.ts'

const NOW = Date.UTC(2026, 11, 2, 14, 53)
const DAY = 24 * 60 * 60 * 1000
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

const device = (id: string, name: string, kind: string, scope: 'full' | 'no-terminal' | 'chat', approvedDaysAgo: number, seenMinutesAgo: number, handle: string) => ({
  id: handle, kind: 'device', label: `"${name}" — ${kind} (approved, code K7P2)`,
  createdAt: NOW - approvedDaysAgo * DAY, expiresAt: NOW + (90 - approvedDaysAgo) * DAY,
  ip: '192.0.2.44', hostname: 'demo-host.lan', device: kind, lastSeenAt: NOW - seenMinutesAgo * 60_000,
  capabilities: { terminal: scope === 'full' },
  scope,
  deviceId: id, name, approvedAt: NOW - approvedDaysAgo * DAY,
})

const devicesState = {
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [],
  recent: [],
  sessions: [
    device('dev_k3j7q2m4xw5zr6tb2nvy7hcpda', 'Demo phone', 'Chrome on Android', 'full', 12, 1, '1'.repeat(32)),
    device('dev_p6fw2ts4bk7mq3yzr5hn2xcjea', 'Demo laptop', 'Safari on macOS', 'no-terminal', 5, 14, '2'.repeat(32)),
    device('dev_a2zn5rq7wd3hk6tmy4bx2vcpsa', 'Kitchen tablet', 'Safari on iPadOS', 'chat', 2, 42, '3'.repeat(32)),
  ],
  mine: '1'.repeat(32),
  signIn: { mode: 'on', pin: true, password: false, passkeys: 1, hosts: [] },
}

const accessState = {
  profile: 'locked', signIn: 'on', terminal: true, configured: true, pin: true, password: false, passkeys: 1,
  remoteSignIn: { pin: false, password: false }, scope: 'full', owner: true, widened: [], ignored: [],
}

export const scenes: Scene[] = [
  shot('pairing-approve-scope-phone', 'Phone approve page with the scope choice (No Terminal selected by default, Chat only, Full)', 'computers', {
    path: '/approve?id=a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', size: [390, 844], motion: 'reduce',
    answer: {
      '**/api/devices/requests/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4': {
        request: {
          id: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', code: 'K7P2', ip: '192.0.2.44', hostname: 'demo-host.lan',
          device: 'Chrome on macOS', name: "Alex's laptop", shortSignIn: null,
          createdAt: NOW - 2 * 60_000, expiresAt: NOW + 13 * 60_000, status: 'pending', decidedAt: null, claimedAt: null,
        },
      },
    },
    ready: `${drawn} && /What this device can do/.test(document.body.innerText)`,
  }),
  shot('pairing-login-remote-phone', 'Sign-in page on another device when PIN/password remote sign-in is off: shows QR pairing instead of a PIN box', 'computers', {
    path: '/login', size: [390, 920], motion: 'reduce',
    answer: {
      '**/auth/state': {
        authenticated: false, configured: true, hasPin: true, hasPassword: false,
        passkeyCapable: false, passkeys: 1, local: false,
        remoteSignIn: { pin: false, password: false }, pinAllowed: false, passwordAllowed: false,
      },
      '**/api/devices/request': { id: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', code: 'K7P2', secret: 'example-secret-never-in-qr-0123456789abcdef', expiresAt: NOW + 15 * 60_000, notified: false },
      '**/api/devices/status': { status: 'pending', expiresAt: NOW + 15 * 60_000 },
    },
    ready: `!!document.querySelector('#waitQr svg path') && /Pair this device/.test(document.body.innerText)`,
  }),
  shot('pairing-access-scopes-phone', 'Access page on a phone showing approved devices with their scopes (Full, No Terminal, Chat only)', 'computers', {
    path: '/access', size: [390, 1200], motion: 'reduce',
    answer: { '**/api/access': accessState, '**/api/devices': devicesState, '**/api/devices/names': { names: {} } },
    ready: `${drawn} && document.querySelectorAll('[data-device-id]').length === 3`,
    clip: { js: `[...document.querySelectorAll('[data-device-id]')][0].closest('[data-slot=card]') ?? document.querySelector('[data-device-id]').parentElement` },
    pad: [34, 0, 16],
  }),
]
