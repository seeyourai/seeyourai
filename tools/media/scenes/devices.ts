// Approved devices on Sign-in & devices, on a phone: each by its display name with Edit (the
// owner renames it; its id never changes), its short id, when it was approved and when it was
// last seen. The list is answered here (invented devices, ids and times), because the stage has
// no sign-in and so no approved devices of its own.

import { shot, type Scene } from '../scene-kit.ts'

/** The stage's clock: 2 December 2026, 14:53 UTC. */
const NOW = Date.UTC(2026, 11, 2, 14, 53)
const DAY = 24 * 60 * 60 * 1000

const device = (id: string, name: string, kind: string, approvedDaysAgo: number, seenMinutesAgo: number, handle: string) => ({
  id: handle, kind: 'device', label: `"${name}" — ${kind} (approved, code ABCD2345)`, createdAt: NOW - approvedDaysAgo * DAY, expiresAt: NOW + (90 - approvedDaysAgo) * DAY,
  ip: null, hostname: null, device: kind, lastSeenAt: NOW - seenMinutesAgo * 60_000,
  deviceId: id, name, approvedAt: NOW - approvedDaysAgo * DAY,
})

const devices = {
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [],
  recent: [],
  sessions: [
    device('dev_k3j7q2m4xw5zr6tb2nvy7hcpda', 'Demo phone', 'Chrome on Android', 12, 1, '1'.repeat(32)),
    device('dev_p6fw2ts4bk7mq3yzr5hn2xcjea', 'Demo laptop', 'Safari on macOS', 30, 180, '2'.repeat(32)),
    device('dev_a2zn5rq7wd3hk6tmy4bx2vcpsa', 'Chrome on Android', 'Chrome on Android', 2, 2880, '3'.repeat(32)),
  ],
  mine: '1'.repeat(32),
  signIn: { mode: 'on', pin: false, password: true, passkeys: 1, hosts: [] },
}

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

export const scenes: Scene[] = [
  shot('access-devices-phone', 'Sign-in & devices on a phone: approved devices by display name with Edit, their short ids, when approved and last seen', 'computers', {
    path: '/access', size: [390, 1200], motion: 'reduce',
    answer: { '**/api/devices': devices, '**/api/devices/names': { names: {} } },
    ready: `${drawn} && document.querySelectorAll('[data-device-id]').length === 3`,
    clip: { js: `[...document.querySelectorAll('[data-device-id]')][0].closest('[data-slot=card]') ?? document.querySelector('[data-device-id]').parentElement` },
    pad: [34, 0, 16],
  }),
]
