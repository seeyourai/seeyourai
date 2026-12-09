// A computer that has gone offline (stages/computers.ts): Home with the offline computer's group,
// "Offline · last seen 3h 5m ago", its last-known bots greyed; the Computers list on the Machines
// page (2 / 3 online) with Forget this computer and Hide, and with its Hidden list open.

import { shot, text, type Scene, type Shot } from '../scene-kit.ts'
import { WORKER_BUSY } from '../../../src/lib/jobs/worker-commands.ts'

// innerText follows CSS text-transform, so tags read in capitals.
const OFFLINE = `document.body.innerText.toLowerCase().includes('offline · last seen') && !!document.querySelector('[data-testid="host-demo-linux"]')`
const MACHINES = `document.body.innerText.includes('Forget this computer') && document.body.innerText.toLowerCase().includes('2 / 3 online') && !!document.querySelector('[data-testid="hidden-computers"]')`
const still = { motion: 'reduce' } as const

const workers = {
  ...still,
  path: '/machines',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  ready: `['Stop gardenbot', 'Start helperbot'].every(label => !!document.querySelector('[data-testid="worker-card-demo-linux"] button[aria-label="' + label + '"]'))`,
  clip: '[data-testid="worker-instances"]',
}

const busy: Omit<Shot, 'size'> = {
  ...workers,
  act: async page => {
    const update = { name: 'Update', exact: true } as const
    await page.getByTestId('worker-card-demo-linux').getByRole('button', update).click()
    await page.getByRole('dialog').getByRole('button', update).click()
  },
  then: text(WORKER_BUSY),
  final: text(WORKER_BUSY),
}

export const scenes: Scene[] = [
  shot('machines-worker-phone', 'Computers with an enrolled worker instance on a phone', 'worker-management', { ...workers, size: [390, 844] }),
  shot('machines-worker-desktop', 'Computers with an enrolled worker instance on desktop', 'worker-management', { ...workers, size: [1280, 880] }),
  shot('machines-worker-busy-phone', 'A worker refuses maintenance while running a job on a phone', 'worker-busy', { ...busy, size: [390, 844] }),
  shot('machines-worker-busy-desktop', 'A worker refuses maintenance while running a job on desktop', 'worker-busy', { ...busy, size: [1280, 880] }),
  shot('fleet-computer-offline', 'Home with one computer offline', 'computers', { ...still, path: '/', size: [1100, 980], ready: OFFLINE }),
  // The whole page, as it scrolls on a phone: the offline computer comes last.
  shot('fleet-computer-offline-phone', 'Home with one computer offline, on a phone', 'computers', { ...still, path: '/', size: [390, 1100], ready: OFFLINE, clip: '#root' }),
  shot('machines-computers', 'Machines: the computers on the tailnet, one offline', 'computers', { ...still, path: '/machines', size: [1340, 900], ready: MACHINES, clip: '[data-testid="computers"]' }),
  shot('machines-computers-hidden', 'Machines: the computers, with the hidden one shown', 'computers', {
    ...still, path: '/machines', size: [1340, 900], ready: MACHINES,
    act: `document.querySelector('[data-testid="hidden-computers"]').open = true`,
    clip: '[data-testid="computers"]',
  }),
]
