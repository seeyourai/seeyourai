// The dashboard's version: small and muted at the foot of the left menu (phone: the open menu, desktop:
// the column), and an About row on Appearance. The page's /healthz answer is set to an example version.

import type { Page } from 'playwright-core'
import { shot, type Scene } from '../scene-kit.ts'

const loaded = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const drawn = `${loaded} && document.querySelector('[data-testid=menu-version]')?.textContent === 'v2026.12.26'`

/** The page asks /healthz which version it runs: answer with an example one, then load again. */
const exampleVersion = async (page: Page) => {
  await page.route('**/healthz*', r => r.fulfill({ json: { ok: true, service: 'seeyourai', version: '2026.12.26' } }))
  await page.reload()
}

const base = { motion: 'reduce', clock: 'fixed', ready: loaded, act: exampleVersion, then: drawn } as const

export const scenes: Scene[] = [
  shot('version-desktop', 'Appearance on a desktop: the version in small muted text at the foot of the left column, and the About row below the settings', 'settings', {
    ...base, path: '/appearance', size: [1280, 800],
  }),
  shot('version-phone', 'The open menu on a phone: the version in small muted text at the very bottom', 'settings', {
    ...base, path: '/appearance', size: [390, 844],
    act: async page => { await exampleVersion(page); await page.getByRole('button', { name: 'Menu' }).click() },
    then: `${drawn} && !!document.querySelector('#sidebar-menu')`,
  }),
]
