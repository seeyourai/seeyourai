// "Updated to vX · Reload": the slim banner when the daemon the page loaded from reports a newer version.
// The stage's daemon never changes version, so the scene answers /healthz itself: one version when the
// page loads, another once the scene has said the network is back (the page checks again then).

import { shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

export const scenes: Scene[] = [
  shot('update-banner-phone', 'Home on a phone with a slim "Updated to v2026.12.23" banner and a Reload button under the header', 'home-channels', {
    motion: 'reduce', size: [390, 844], path: '/', ready: drawn,
    answer: { '**/healthz': { ok: true, service: 'seeyourai', version: '2026.12.22' } },
    act: async page => {
      await page.waitForTimeout(500)
      await page.unroute('**/healthz')
      await page.route('**/healthz', r => r.fulfill({ json: { ok: true, service: 'seeyourai', version: '2026.12.23' } }))
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
    },
    then: `${drawn} && !!document.querySelector('[data-testid=update-banner]')`,
  }),
]
