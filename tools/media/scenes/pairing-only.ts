// Pairing-only remote sign-in and scoped device approvals:
//   - pairing-approve-scope-phone: /approve?id=... with the scope picker (default No Terminal)
//   - pairing-login-ask-phone: /login from another device as it opens (nothing asked for yet)
//   - pairing-login-remote-phone: the same after pressing the ask button (QR and code, no PIN/password form)
//   - pairing-access-scopes-phone: /access showing approved devices with their scope selectors

import { shot, type Scene } from '../scene-kit.ts'

const NOW = Date.UTC(2026, 11, 2, 14, 53)
const DAY = 24 * 60 * 60 * 1000
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

const device = (id: string, name: string, kind: string, scope: 'owner' | 'full' | 'no-terminal' | 'chat', approvedDaysAgo: number, seenMinutesAgo: number, handle: string) => ({
  id: handle, kind: 'device', label: `"${name}" — ${kind} (approved, code K7P2)`,
  createdAt: NOW - approvedDaysAgo * DAY, expiresAt: NOW + (90 - approvedDaysAgo) * DAY,
  ip: '192.0.2.44', hostname: 'demo-host.lan', device: kind, lastSeenAt: NOW - seenMinutesAgo * 60_000,
  capabilities: { terminal: scope === 'full' || scope === 'owner' },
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

// A PIN sign-in is Owner. Shown beside an approved device at Full, which is not.
const loginOwner = {
  id: 's-4f2a9c71b3d80e65', kind: 'login', label: 'PIN · Chrome on macOS',
  createdAt: NOW - 3 * DAY, expiresAt: NOW + 27 * DAY, ip: '192.0.2.10', hostname: 'demo-host.lan', device: 'Chrome on macOS',
  lastSeenAt: NOW - 2 * 60_000, capabilities: { terminal: true }, scope: 'owner', deviceId: null, name: null, approvedAt: null,
}
const levelsState = { ...devicesState, sessions: [loginOwner, ...devicesState.sessions], mine: loginOwner.id }

// An approved device on https (can be made Owner), and one already Owner with its 30 days.
const ownerPhone = { ...device('dev_k3j7q2m4xw5zr6tb2nvy7hcpda', 'Demo phone', 'Chrome on Android', 'owner', 12, 1, '1'.repeat(32)), secure: true, ownerUntil: NOW + 28 * DAY }
const grantState = { ...devicesState, mine: loginOwner.id, sessions: [loginOwner, { ...devicesState.sessions[0]!, secure: true }, ...devicesState.sessions.slice(1)] }
const ownersState = { ...devicesState, mine: loginOwner.id, sessions: [loginOwner, ownerPhone, ...devicesState.sessions.slice(1)] }

const accessState = {
  profile: 'locked', signIn: 'on', terminal: true, configured: true, pin: true, password: false, passkeys: 1,
  remoteSignIn: { pin: false, password: false }, scope: 'full', owner: true, widened: [], ignored: [],
}

// /auth/state as another device sees it when PIN/password remote sign-in is off.
const pairOnlyState = {
  authenticated: false, configured: true, hasPin: true, hasPassword: false,
  passkeyCapable: false, passkeys: 1, local: false,
  remoteSignIn: { pin: false, password: false }, pinAllowed: false, passwordAllowed: false,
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
  shot('pairing-login-ask-phone', 'Sign-in page as it opens on another device when PIN/password remote sign-in is off: nothing is asked for yet, only the Approve from your phone button', 'signin-main', {
    path: '/login', size: [390, 920], motion: 'reduce',
    answer: { '**/auth/state': pairOnlyState },
    ready: `!!document.querySelector('#askbox:not(.hide) #askBtn') && /Pair this device/.test(document.body.innerText)`,
    final: `!document.querySelector('#waitQr svg')`,
  }),
  shot('pairing-login-remote-phone', 'The same sign-in page after pressing the ask button: the QR code and code to pair with, no PIN/password box', 'signin-main', {
    path: '/login', size: [390, 920], motion: 'reduce',
    answer: {
      '**/auth/state': pairOnlyState,
      '**/api/devices/request': { id: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', code: 'K7P2', secret: 'example-secret-never-in-qr-0123456789abcdef', expiresAt: NOW + 15 * 60_000, notified: false },
      '**/api/devices/status': { status: 'pending', expiresAt: NOW + 15 * 60_000 },
    },
    ready: `!!document.querySelector('#askbox:not(.hide) #askBtn')`,
    act: async page => { await page.click('#askBtn') },
    then: `!!document.querySelector('#waitQr svg path') && /Pair this device/.test(document.body.innerText)`,
  }),
  shot('access-levels-phone', 'Access page on a phone: the four access levels (Chat only, No Terminal, Full, Owner) with GitHub\'s name in grey, and who has which', 'computers', {
    path: '/access', size: [390, 1800], motion: 'reduce',
    answer: { '**/api/access': { ...accessState, scope: 'owner' }, '**/api/devices': levelsState, '**/api/devices/names': { names: {} } },
    ready: `${drawn} && document.querySelectorAll('[data-device-id]').length === 3 && !!document.querySelector('[data-level=owner]')`,
    clip: { js: `document.querySelector('section[aria-label="Access levels"]')` },
    pad: [20, 0, 16],
  }),
  shot('access-owner-row-phone', 'Access page on a phone: a PIN sign-in is Owner, and an Owner can lower its level (the picker offers lower levels only)', 'computers', {
    path: '/access', size: [390, 2800], motion: 'reduce',
    answer: { '**/api/access': { ...accessState, scope: 'owner' }, '**/api/devices': { ...levelsState, mine: '' }, '**/api/devices/names': { names: {} } },
    ready: `${drawn} && document.querySelectorAll('[data-device-id]').length === 3 && !!document.querySelector('select[aria-label^="Scope for PIN"]')`,
    clip: { js: `document.querySelector('select[aria-label^="Scope for PIN"]').closest('[data-slot=card]')` },
    pad: [16, 0, 16],
  }),
  shot('pairing-access-scopes-phone', 'Access page on a phone showing approved devices with their scopes (Full, No Terminal, Chat only)', 'computers', {
    path: '/access', size: [390, 3000], motion: 'reduce',
    answer: { '**/api/access': accessState, '**/api/devices': devicesState, '**/api/devices/names': { names: {} } },
    ready: `${drawn} && document.querySelectorAll('[data-device-id]').length === 3`,
    clip: { js: `[...document.querySelectorAll('[data-device-id]')][0].closest('[data-slot=card]') ?? document.querySelector('[data-device-id]').parentElement` },
    pad: [34, 0, 16],
  }),
  shot('owner-grant-phone', 'Access page on a phone: an approved device on https with Make Owner beside Revoke (not offered to a device on plain http)', 'computers', {
    path: '/access', size: [390, 3000], motion: 'reduce',
    answer: { '**/api/access': { ...accessState, scope: 'owner' }, '**/api/devices': grantState, '**/api/devices/names': { names: {} } },
    ready: `${drawn} && [...document.querySelectorAll('button')].some(b => b.textContent === 'Make Owner')`,
    clip: { js: `document.querySelector('[data-device-id]').closest('[data-slot=card]')` },
    pad: [34, 0, 16],
  }),
  shot('owner-list-phone', 'Access page on a phone: Owner devices with the day each Owner ends, and Sign out all Owner devices', 'computers', {
    path: '/access', size: [390, 3000], motion: 'reduce',
    answer: { '**/api/access': { ...accessState, scope: 'owner' }, '**/api/devices': ownersState, '**/api/devices/names': { names: {} } },
    ready: `${drawn} && !!document.querySelector('[data-testid=owner-list]')`,
    clip: { js: `document.querySelector('[data-testid=owner-list]')` },
    pad: [16, 8, 16],
  }),
]
