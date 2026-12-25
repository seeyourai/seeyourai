// "Keep Tailscale connected" (src/keep-tailscale): the choice on this computer's page, in Settings, and on a worker's page.
// What Tailscale says and what the worker reported are answered here: the example machine has no Tailscale to keep.

import { pair, type Scene, type Shot } from '../scene-kit.ts'

const row = '[data-testid="keep-tailscale"]'
const chosen = (value: string) => `!!document.querySelector('${row}[data-value="${value}"]')`
const still = {
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'", motion: 'reduce', scale: 2, clip: row,
  act: `document.querySelector('${row}').scrollIntoView({ block: 'center' })`,
} satisfies Partial<Shot>

const here = {
  ...still, path: '/machines/this-computer?section=settings', ready: chosen('after-restart'),
  answer: { '**/api/keep-tailscale': { here: true, setting: 'after-restart', connected: true, last: null, isOwner: true } },
} satisfies Partial<Shot>

type Workers = { workers: { info: object | null }[] }
const worker = {
  ...still, path: '/machines/demo-linux', ready: chosen('always'),
  answer: { '**/api/workers': (real: Workers) => ({ ...real, workers: real.workers.map(w => w.info ? { ...w, info: { ...w.info, keepTailscale: { setting: 'always' } } } : w) }) },
} satisfies Partial<Shot>

export const scenes: Scene[] = [
  ...pair('keep-tailscale', 'Keep Tailscale connected on this computer\'s page: set to After a restart, with one line saying it reconnects if it comes back switched off and stays off if you switch it off later', 'worker-management', here),
  ...pair('keep-tailscale-worker', 'Keep Tailscale connected on a worker\'s page: set to Always, with one line saying it reconnects within about a minute and that to keep Tailscale off you choose Off here', 'worker-management', worker),
]
