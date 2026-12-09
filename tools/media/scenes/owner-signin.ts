// The sign-in sheet that opens where "only the owner can change this" would be a dead end, on a
// phone. The stage answers GET /api/access as a Home computer whose browser is not signed in, so
// Lock it down asks to sign in first; Sign in opens the sheet, which offers only what the computer
// has (a PIN here; a password there) and says what is missing.

import { shot, type Scene } from '../scene-kit.ts'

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
]
