// The sign-in sheet that opens where "only the owner can change this" would be a dead end, on a
// phone. The stage answers GET /api/access as a Home computer whose browser is not signed in, so
// Lock it down asks to sign in first; Sign in opens the sheet, which offers only what the computer
// has (a PIN here; a password there) and says what is missing.

import { shot, type Scene } from '../scene-kit.ts'
import { localLinkPage } from '../../../src/commands/local-link-page.ts'

const ACCESS = { profile: 'home', signIn: 'off', terminal: true, configured: true, pin: true, password: false, passkeys: 0, owner: false, widened: [], ignored: [] }
const drawn = `!!document.querySelector('[data-testid=access-banner]') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const open = async (page: import('playwright-core').Page) => {
  await page.click('[data-testid=lock-it-down]')
  await page.click('[data-testid=lock-sign-in]')
}
const base = { motion: 'reduce', size: [390, 844] as [number, number], storage: { 'sya:access-banner-dismissed': '0' }, path: '/', ready: drawn, act: open } as const

export const scenes: Scene[] = [
  shot('owner-signin-pin-phone', 'A phone, after tapping Lock it down when not signed in: a bottom sheet "Sign in to do this" that says no password or passkey is set and asks for the PIN', 'home-channels', {
    ...base, answer: { '**/api/access': ACCESS },
    then: `!!document.querySelector('[data-testid=owner-signin]')`,
  }),
  shot('owner-signin-password-phone', 'The same sheet on a computer with no PIN: it says no PIN is set on this computer and asks for the password', 'home-channels', {
    ...base, answer: { '**/api/access': { ...ACCESS, pin: false, password: true } },
    then: `!!document.querySelector('[data-testid=owner-signin]')`,
  }),
  // The Mac's own browser (lib/access/local-link): at localhost, with a Touch ID passkey set up, the sheet says so.
  shot('owner-signin-touch-id-local-phone', "The same sheet in the browser on the computer itself, once a Touch ID passkey is set up for localhost: the button reads Sign in here with Touch ID", 'home-channels', {
    ...base, answer: { '**/api/access': { ...ACCESS, pin: false, passkeys: 1 } },
    then: `!!document.querySelector('[data-testid=owner-signin]')`,
    final: `document.querySelector('[data-testid=owner-signin]').innerText.includes('Sign in here with Touch ID')`,
  }),
  // A browser on this computer itself, signed in more than 5 minutes ago: what it asked for is refused with "confirm it is you", and the page opens the sheet instead of a dead end.
  shot('owner-signin-confirm-local-phone', "A phone-size window on the computer itself, signed in earlier: Lock it down is answered 'confirm it is you' and the sheet opens, titled Confirm it's you, with the PIN to type", 'home-channels', {
    motion: 'reduce', size: [390, 844], storage: { 'sya:access-banner-dismissed': '0' }, path: '/', ready: drawn,
    answer: { '**/api/access': { ...ACCESS, owner: true, signIn: 'on' } },
    act: async page => {
      await page.route('**/api/access/profile', r => r.fulfill({ status: 403, json: { error: 'confirm it is you: this browser signed in on this computer more than 5 minutes ago.', reason: 'confirm-it-is-you', scope: 'chat', signIn: { methods: ['pin'], setUp: { pin: true, password: false, passkeys: 0 }, text: 'Use your PIN.' } } }))
      await page.click('[data-testid=lock-it-down]')
      await page.click('[data-testid=confirm-lock]')
    },
    then: `!!document.querySelector('[data-testid=owner-signin]')`,
    final: `document.body.innerText.includes('Confirm it')`,
  }),
  // PIN sign-in from other devices is off (the default): the PIN works only at the computer, and the sheet says so with a Close button.
  shot('owner-signin-pin-local-only-phone', 'A phone, confirming it is you while the PIN works only at the computer: the sheet says so, says where to change that, and has a Close button, no empty box', 'home-channels', {
    motion: 'reduce', size: [390, 844], storage: { 'sya:access-banner-dismissed': '0' }, path: '/', ready: drawn,
    answer: { '**/api/access': { ...ACCESS, owner: true, signIn: 'on' } },
    act: async page => {
      await page.route('**/api/access/profile', r => r.fulfill({ status: 403, json: { error: 'confirm it is you', reason: 'confirm-it-is-you', scope: 'chat', signIn: { methods: [], setUp: { pin: true, password: false, passkeys: 0 }, text: 'No password or passkey is set on this computer; sign in at this computer itself.' } } }))
      await page.click('[data-testid=lock-it-down]')
      await page.click('[data-testid=confirm-lock]')
    },
    then: `!!document.querySelector('[data-testid=owner-signin-close]')`,
  }),
  // Passkey is the only way in and this page is on plain http: the sheet says so, with where to open it instead.
  shot('owner-signin-passkey-http-phone', 'A phone on plain http, where only a passkey is set up: the sheet says a passkey cannot be used here and links to the https address and to this computer, no dead button', 'home-channels', {
    motion: 'reduce', size: [390, 844], storage: { 'sya:access-banner-dismissed': '0' }, path: '/', ready: drawn,
    answer: { '**/api/access': { ...ACCESS, owner: true, signIn: 'on' } },
    act: async page => {
      // A plain-http address has no WebAuthn: take it away from this page, as the browser does there.
      await page.evaluate(() => { Object.defineProperty(window, 'PublicKeyCredential', { value: undefined, configurable: true }) })
      await page.route('**/api/access/profile', r => r.fulfill({ status: 403, json: { error: 'confirm it is you', reason: 'confirm-it-is-you', scope: 'chat', signIn: { methods: ['passkey'], setUp: { pin: false, password: false, passkeys: 1 }, text: 'Use your passkey.' } } }))
      await page.click('[data-testid=lock-it-down]')
      await page.click('[data-testid=confirm-lock]')
    },
    then: `!!document.querySelector('[data-testid=owner-signin-secure-links]')`,
  }),
  // The quiet Account row in the Settings fold, opened: how this browser is signed in, Unlock owner actions and Sign out.
  shot('account-row-desktop', 'A wide screen: the sidebar Settings fold, open, with a quiet Account row under Sign-in & devices, opened to show "Signed in · PIN", Unlock owner actions and Sign out', 'home-channels', {
    motion: 'reduce', size: [1280, 800], path: '/', ready: `!!document.querySelector('[data-testid=account-toggle]') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`,
    answer: { '**/api/access': { ...ACCESS, owner: false, session: true, signedInWith: 'PIN', signIn: 'on' } },
    act: async page => { await page.evaluate(() => document.querySelectorAll('details[data-testid="settings-fold"]').forEach(d => { (d as HTMLDetailsElement).open = true })); const t = page.locator('[data-testid=account-toggle]:visible').first(); await t.click(); await t.scrollIntoViewIfNeeded(); await page.locator('[data-testid=account-menu]').scrollIntoViewIfNeeded() },
    then: `!!document.querySelector('[data-testid=account-menu]')`,
  }),
  // A fresh install, in the browser on the computer itself: nothing is set up, so the sheet offers to set a PIN right there.
  shot('owner-signin-set-pin-phone', "A phone-size window on the computer itself with nothing to sign in with yet: the sheet says to choose a PIN here, with two boxes and Set PIN and continue, and no terminal command", 'home-channels', {
    motion: 'reduce', size: [390, 844], storage: { 'sya:access-banner-dismissed': '0' }, path: '/', ready: drawn,
    answer: { '**/api/access': { ...ACCESS, pin: false, owner: true, atComputer: true } },
    act: async page => {
      await page.route('**/api/access/profile', r => r.fulfill({ status: 403, json: { error: 'only the owner can change this', reason: 'owner-only', signIn: { methods: [], setUp: { pin: false, password: false, passkeys: 0 }, text: 'Nothing to sign in with is set up on this computer yet.', canSetPin: true } } }))
      await page.click('[data-testid=lock-it-down]')
      await page.click('[data-testid=confirm-lock]')
    },
    then: `!!document.querySelector('[data-testid=set-pin-form]')`,
    final: `!document.body.innerText.includes('seeyourai auth pin')`,
  }),
  // The Access page's "This computer" card, with the Require sign-in switch and the PIN button in place.
  shot('access-set-pin-phone', "The Access page on a phone, at the computer itself with no PIN yet: the Require sign-in switch (off, asking for a PIN first) and a Set a PIN button, no terminal step", 'home-channels', {
    motion: 'reduce', size: [390, 844], path: '/access', ready: `!!document.querySelector('[data-testid=require-signin-switch]')`,
    answer: {
      '**/api/access': { ...ACCESS, pin: false, configured: false, owner: false, atComputer: true },
      '**/api/devices': { notifier: { kind: 'none', describe: 'none set up' }, pending: [], recent: [], sessions: [], mine: null, signIn: { mode: 'off', pin: false, password: false, passkeys: 0, hosts: [] } },
      '**/api/devices/names': { names: {} },
    },
    clip: { js: `document.querySelector('[data-testid="access-profile"]')` },
    pad: [34, 0, 16],
  }),
  // The page the one-time link opens: the code to match with the terminal's, then the passkey step.
  shot('local-link-page-phone', "A phone-size window on the page the one-time link opens in the Mac's own browser: the code to match with the terminal, and the button to sign in", 'home-channels', {
    motion: 'reduce', size: [390, 640], path: '/login', ready: 'true',
    act: async page => { await page.setContent(localLinkPage({ code: '482 913', token: 'a'.repeat(43) })) },
    then: `!!document.getElementById('go')`,
  }),
]
