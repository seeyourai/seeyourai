// Sign-in & devices (/access), the "This computer" card as the owner sees it: Change PIN, Sign out everyone and
// Recovery codes in one row, then a new code shown once with its warning. The owner is signed in.

import { shot, type Scene } from '../scene-kit.ts'

const devices = {
  notifier: { kind: 'none', describe: 'none set up' },
  pending: [],
  recent: [],
  sessions: [],
  mine: null,
  signIn: { mode: 'on', pin: true, password: false, passkeys: 1, localPasskeys: [], hosts: [] },
}
const ACCESS = { profile: 'home', signIn: 'on', terminal: false, configured: true, pin: true, password: false, passkeys: 1, owner: true, widened: [], ignored: [] }
const answer = {
  '**/api/devices': devices, '**/api/devices/names': { names: {} }, '**/api/access': ACCESS,
  '**/api/access/recovery-code': { ok: true, codes: ['DEMO1-ABCDE-FGHIJ-KLMNO'] },
}
const clip = { js: `document.querySelector('[data-testid="access-profile"]')` }

export const scenes: Scene[] = [
  shot('access-owner-actions-phone', 'The This computer card on a phone, signed in as owner: Change PIN, then buttons Sign out everyone and Recovery codes beside the other switches', 'computers', {
    path: '/access', size: [390, 1900], motion: 'reduce', answer,
    ready: `!!document.querySelector('[data-testid="logout-all"]')`,
    clip, pad: [16, 8, 0],
  }),
  shot('access-recovery-code-phone', 'A new recovery code on a phone, in a copyable box with the warning that it is shown once and the old code stops working, and Copy and I wrote it down buttons', 'computers', {
    path: '/access', size: [390, 1900], motion: 'reduce', answer,
    ready: `!!document.querySelector('[data-testid="recovery-codes"]')`,
    act: async page => { page.on('dialog', d => void d.accept()); await page.click('[data-testid=recovery-codes]') },
    then: `!!document.querySelector('[data-testid="recovery-codes-shown"]')`,
    clip, pad: [16, 8, 0],
  }),
]
