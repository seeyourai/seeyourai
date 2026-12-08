// The dashboard's version: small and muted at the foot of the left menu (phone: the open menu, desktop:
// the column), and an About row on Appearance. The page's /healthz answer is set to an example version.

import type { Page } from 'playwright-core'
import { shot, type Scene } from '../scene-kit.ts'

const loaded = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const drawn = `${loaded} && document.querySelector('[data-testid=menu-version]')?.textContent === 'seeyourai v2026.12.26'`

/** The page asks /healthz which version it runs: answer with an example one, then load again. */
const exampleVersion = async (page: Page) => {
  await page.route('**/healthz*', r => r.fulfill({ json: { ok: true, service: 'seeyourai', version: '2026.12.26' } }))
  await page.reload()
}

const toEnd = (page: Page) => page.evaluate(`document.querySelector('[data-testid=menu-version]')?.scrollIntoView({ block: 'end' })`)
const base = { motion: 'reduce', clock: 'fixed', ready: loaded, act: async (p: Page) => { await exampleVersion(p); await p.waitForSelector('[data-testid=menu-version]'); await toEnd(p) }, then: drawn } as const

export const scenes: Scene[] = [
  shot('version-desktop', 'Appearance on a desktop: the version link at the end of the left list, lined up with the menu items, and the About row below the settings', 'settings', {
    ...base, path: '/appearance', size: [1280, 800],
  }),
  shot('version-phone', 'The open menu on a phone: the version link at the end of the list, lined up with the menu items', 'settings', {
    ...base, path: '/appearance', size: [390, 844],
    act: async page => { await exampleVersion(page); await page.getByRole('button', { name: 'Menu' }).click(); await page.waitForSelector('[data-testid=menu-version]'); await toEnd(page) },
    then: `${drawn} && !!document.querySelector('#sidebar-menu')`,
  }),
]
