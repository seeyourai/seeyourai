// Approved devices on Sign-in & devices, on a phone: each by its display name with Edit (the
// owner renames it; its id never changes), its short id, when it was approved and when it was
// last seen. The list is answered here (invented devices, ids and times), because the stage has
// no sign-in and so no approved devices of its own.

import { shot, type Scene } from '../scene-kit.ts'

/** The stage's clock: 2 December 2026, 14:53 UTC. */
const NOW = Date.UTC(2026, 11, 2, 14, 53)
const DAY = 24 * 60 * 60 * 1000

const device = (id: string, name: string, kind: string, approvedDaysAgo: number, seenMinutesAgo: number, handle: string, app?: { appVersion: string; appKind: string }) => ({
  id: handle, kind: 'device', label: `"${name}" — ${kind} (approved, code ABCD2345)`, createdAt: NOW - approvedDaysAgo * DAY, expiresAt: NOW + (90 - approvedDaysAgo) * DAY,
  ip: null, hostname: null, device: kind, lastSeenAt: NOW - seenMinutesAgo * 60_000,
  deviceId: id, name, approvedAt: NOW - approvedDaysAgo * DAY, ...app,
})

const devices = {
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [],
  recent: [],
  sessions: [
    device('dev_k3j7q2m4xw5zr6tb2nvy7hcpda', 'Pixel phone', 'Chrome on Android', 12, 1, '1'.repeat(32), { appVersion: '2026.12.58', appKind: 'android-app' }),
    device('dev_p6fw2ts4bk7mq3yzr5hn2xcjea', 'demo-mac', 'Safari on macOS', 30, 180, '2'.repeat(32), { appVersion: '2026.12.58', appKind: 'web' }),
    device('dev_a2zn5rq7wd3hk6tmy4bx2vcpsa', 'Chrome on Android', 'Chrome on Android', 2, 2880, '3'.repeat(32)),
  ],
  mine: '1'.repeat(32),
  signIn: { mode: 'on', pin: false, password: true, passkeys: 1, hosts: [] },
}

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

export const scenes: Scene[] = [
  shot('access-devices-phone', 'Sign-in & devices on a phone: approved devices by display name with Edit, their short ids, when approved and last seen', 'computers', {
    path: '/access', size: [390, 2400], motion: 'reduce',
    answer: { '**/api/devices': devices, '**/api/devices/names': { names: {} } },
    ready: `${drawn} && document.querySelectorAll('[data-device-id]').length === 3`,
    clip: { js: `[...document.querySelectorAll('[data-device-id]')][0].closest('[data-slot=card]') ?? document.querySelector('[data-device-id]').parentElement` },
    pad: [34, 0, 16],
  }),
  shot('login-qr-desktop', 'Locked sign-in page on a laptop with the Approve from your phone QR code and short code', 'signin-main', {
    path: '/login', size: [1280, 800], motion: 'reduce',
    answer: {
      '**/auth/state': { authenticated: false, configured: true, hasPin: true, hasPassword: true, passkeyCapable: false, passkeys: 0 },
      '**/api/devices/request': { id: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', code: 'K7P2', secret: 'example-secret-never-in-qr-0123456789abcdef', expiresAt: NOW + 15 * 60_000, notified: false },
      '**/api/devices/status': { status: 'pending', expiresAt: NOW + 15 * 60_000 },
    },
    ready: `!!document.querySelector('#waitQr svg path') && document.querySelector('#waitCode')?.textContent === 'K7P2'`,
  }),
  shot('approve-phone', 'Phone approve page for QR pairing showing requesting browser details and Approve / Deny buttons', 'computers', {
    path: '/approve?id=a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', size: [390, 844], motion: 'reduce',
    answer: {
      '**/api/devices/requests/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4': {
        request: {
          id: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', code: 'K7P2', ip: '192.0.2.44', hostname: 'demo-laptop.lan',
          device: 'Chrome on macOS', name: "Alex's laptop", shortSignIn: null,
          createdAt: NOW - 2 * 60_000, expiresAt: NOW + 13 * 60_000, status: 'pending', decidedAt: null, claimedAt: null,
        },
      },
    },
    ready: `${drawn} && /Approve sign-in\\?/.test(document.body.innerText)`,
  }),
  shot('approve-expired-phone', 'Phone approve page when the QR pairing code has expired', 'computers', {
    path: '/approve?id=b1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', size: [390, 844], motion: 'reduce',
    answer: {
      '**/api/devices/requests/b1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4': {
        request: {
          id: 'b1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', code: 'W9M4', ip: '192.0.2.44', hostname: 'demo-laptop.lan',
          device: 'Chrome on macOS', name: "Alex's laptop", shortSignIn: null,
          createdAt: NOW - 20 * 60_000, expiresAt: NOW - 5 * 60_000, status: 'expired', decidedAt: null, claimedAt: null,
        },
      },
    },
    ready: `${drawn} && /Code expired/.test(document.body.innerText)`,
  }),
]
