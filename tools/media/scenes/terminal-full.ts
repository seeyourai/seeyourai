// The Terminal page's full terminal (stages.ts `terminal-full`): helperbot stopped at a picker,
// answered with real keys; the key row a phone needs; the page when this device is not allowed;
// and the Terminal switch on the devices page.

import type { Page } from 'playwright-core'
import { shot, type Scene } from '../scene-kit.ts'

// A real click: Radix tabs switch on pointer-down, which an element's .click() does not send.
const openFull = async (page: Page) => { await page.getByRole('tab', { name: 'Full terminal' }).click() }
const listed = `[...document.querySelectorAll('[role="tab"]')].some(t => t.textContent === 'Full terminal')`
const attached = `!!document.querySelector('.xterm-rows') && document.querySelector('.xterm-rows').textContent.includes('Do you want to create plan.md?') && !!document.querySelector('.term-viewonly')`
const startTyping = async (page: Page) => { await openFull(page); await page.locator('.term-viewonly').waitFor(); await page.getByRole('button', { name: 'Start typing' }).click() }
const typingOn = `!!document.querySelector('.term-lock') && !document.querySelector('.term-viewonly') && document.querySelector('.xterm-rows').textContent.includes('Do you want to create plan.md?')`
const expandTyping = async (page: Page) => { await startTyping(page); await page.locator('.term-lock').waitFor(); await page.getByRole('button', { name: 'Full screen' }).click() }
const expanded = `!!document.querySelector('.term-full .term-keys') && !!document.querySelector('.term-close') && document.querySelector('.xterm-rows').textContent.includes('Do you want to create plan.md?')`
const refused = `!!document.querySelector('.term-refused')`

const DAY = Date.UTC(2026, 11, 2, 14, 53)
const H = 3_600_000
const session = (id: string, label: string, device: string, ip: string, terminal: boolean, ageH: number) => ({
  id, kind: 'device', label, createdAt: DAY - ageH * H, expiresAt: DAY + 90 * 24 * H, ip, hostname: null, device, lastSeenAt: DAY - 60_000, capabilities: { terminal },
})
const devices = {
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [], recent: [],
  sessions: [
    session('6f1c2a9e0b7d4c3f8a5e1d2b9c0f7a64', '"Alex phone" — Chrome on Android (approved, code K7QM)', 'Chrome on Android', '192.0.2.24', true, 30),
    session('0d9e8c7b6a5f4e3d2c1b0a9f8e7d6c5b', '"Kitchen tablet" — Safari on iPad (approved, code W3RP)', 'Safari on iPad', '192.0.2.31', false, 200),
  ],
  mine: '6f1c2a9e0b7d4c3f8a5e1d2b9c0f7a64',
  shortSignIn: { state: 'ok', devices: [] },
  signIn: { mode: 'on', pin: true, password: false, passkeys: 1, hosts: [] },
}
const deviceOff = { __status: 403, body: { reason: 'device-off', error: 'Terminal is off for this device. Turn it on in Sign-in & devices.' } }

const noSession = { __status: 403, body: { reason: 'no-session', error: 'Only a signed-in browser can use the terminal here. Sign in first.' } }

const term = { path: '/terminal?bot=helperbot', motion: 'reduce', clock: 'fixed', maxChanged: 1500, ready: listed, act: openFull, then: attached } as const
const typed = { ...term, act: startTyping, then: typingOn } as const
const off = { path: '/terminal?bot=helperbot', motion: 'reduce', clock: 'fixed', ready: listed, act: openFull, then: refused, answer: { '**/api/terminal-access': deviceOff } } as const
const unsigned = { ...off, answer: { '**/api/terminal-access': noSession } } as const
const access = { path: '/access', motion: 'reduce', clock: 'fixed', ready: `document.body.innerText.includes('Kitchen tablet')`, answer: { '**/api/devices': devices } } as const

export const scenes: Scene[] = [
  shot('terminal-full-phone', 'The full terminal on a phone, view only: helperbot asks "Do you want to create plan.md?" with a 1-2-3 picker; over it "Tap to type into helperbot\'s session" with a Start typing button, and the key row (Esc, Tab, Ctrl, arrows, Enter) greyed out', 'terminal-full', {
    ...term, size: [390, 844], scale: 2, final: `!!document.querySelector('.term-keys button[disabled]')`,
  }),
  shot('terminal-full-typing-phone', 'The full terminal on a phone after Start typing: the picker, a Stop typing button, and the key row ready', 'terminal-full', {
    ...typed, size: [390, 844], scale: 2, final: `!document.querySelector('.term-keys button[disabled]')`,
  }),
  shot('terminal-full-expanded-phone', 'The full terminal full screen on a phone: no app header or session list, the picker filling the screen, a close button top right and the key row at the bottom', 'terminal-full', {
    ...term, act: expandTyping, then: expanded, size: [390, 844], scale: 2,
  }),
  shot('terminal-full-desktop', 'The full terminal on a wide screen, view only: the session list, Watch & type or Full terminal, helperbot\'s picker, and Start typing', 'terminal-full', {
    ...term, size: [1280, 800],
  }),
  shot('terminal-full-typing-desktop', 'The full terminal on a wide screen while typing: Stop typing, the full screen button, helperbot\'s picker', 'terminal-full', {
    ...typed, size: [1280, 800],
  }),
  shot('terminal-full-refused-phone', 'The full terminal refused on a phone: "Terminal is off for this device. Turn it on in Sign-in & devices." with a link there', 'terminal-full', {
    ...off, size: [390, 844], scale: 2,
  }),
  shot('terminal-full-refused-desktop', 'The full terminal refused on a wide screen, with what to do about it', 'terminal-full', {
    ...off, size: [1280, 800],
  }),
  shot('terminal-full-sign-in-phone', 'The full terminal for a browser that is not signed in, on a phone: "Only a signed-in browser can use the terminal here. Sign in first." with a Sign in button, and the Open Sign-in & devices link below it', 'terminal-full', {
    ...unsigned, size: [390, 844], scale: 2,
  }),
  shot('terminal-full-sign-in-desktop', 'The full terminal for a browser that is not signed in, on a wide screen: a Sign in button under the refusal, and Open Sign-in & devices as the link', 'terminal-full', {
    ...unsigned, size: [1280, 800],
  }),
  shot('devices-terminal-switch-phone', 'Sign-in & devices on a phone: each approved device has a Terminal switch (on for the phone, off for the kitchen tablet) beside Revoke', 'terminal-full', {
    ...access, size: [390, 844], scale: 2,
    // The page scrolls in its own pane: bring the devices card to the top.
    act: `[...document.querySelectorAll('[data-slot=card]')].find(c => c.innerText.includes('Kitchen tablet')).scrollIntoView({ block: 'center' }) ?? true`,
  }),
  shot('devices-terminal-switch-desktop', 'Sign-in & devices on a wide screen: the Terminal switch per device', 'terminal-full', {
    ...access, size: [1280, 800],
  }),
]
