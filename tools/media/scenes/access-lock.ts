// The Home profile's banner on a phone ("this computer lets devices in without signing in, including
// Terminal", with Lock it down), and the confirm it opens for the signed-in owner. The stage is a Home
// install with no sign-in, so the scene answers GET /api/access as a Home computer whose owner has a
// PIN and is signed in on this browser: that is when the confirm asks the real question.

import { shot, type Scene } from '../scene-kit.ts'

const ACCESS = {
  profile: 'home', signIn: 'off', terminal: true, configured: true, pin: true, password: false, passkeys: 0,
  owner: true, widened: [], ignored: [],
}
const drawn = `!!document.querySelector('[data-testid=access-banner]') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const base = { motion: 'reduce', size: [390, 844] as [number, number], answer: { '**/api/access': ACCESS }, storage: { 'sya:access-banner-dismissed': '0' } } as const

export const scenes: Scene[] = [
  shot('access-banner-phone', 'Home on a phone, on a computer from before profiles: a banner saying devices get in without signing in, including Terminal, with a Lock it down button and a hide cross', 'home-channels', {
    ...base, path: '/', ready: drawn,
  }),
  shot('access-lock-confirm-phone', 'The Lock it down confirm on a phone: every browser signs in, Terminal turns off, agents keep working, with Not now and Lock it down', 'home-channels', {
    ...base, path: '/', ready: drawn,
    act: async page => { await page.click('[data-testid=lock-it-down]') },
    then: `!!document.querySelector('[data-testid=lock-confirm][data-step=confirm]')`,
  }),
]
