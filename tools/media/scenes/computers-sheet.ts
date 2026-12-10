// The Android app's Computers sheet: the dashboard's own sheet (ComputersSheet.tsx) over the page, opened from the
// menu's "Switch computer" row. The scene stands in for the app (window.seeyourai, capability computers 2) with three
// made-up computers; in the app the list lives on the phone and the app makes every change.

import type { Page } from 'playwright-core'
import { shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

const LIST = {
  current: 'a', max: 12,
  computers: [
    { id: 'a', name: 'demo-mac', url: 'https://demo-mac.example.ts.net:4301', current: true, encrypted: true },
    { id: 'b', name: 'demo-linux', url: 'https://demo-linux.example.ts.net:4301', current: false, encrypted: true },
    { id: 'c', name: 'Office desk', url: 'http://demo-desk.example.ts.net:4301', current: false, encrypted: false },
  ],
}
const APP = `window.seeyourai = { shellVersion: '0.6.0', bridgeVersion: 1, platform: 'android', capabilities: { call: 4, update: 2, notify: 1, computers: 2 },
  call: async (n) => (n === 'computers.list' ? ${JSON.stringify(LIST)} : ${JSON.stringify(LIST)}), on: () => () => {} }`

const openMenu = async (page: Page) => { await page.click('.menu-btn') }
const openSheet = async (page: Page) => { await openMenu(page); await page.click('.ctl.computers') }
const base = { motion: 'reduce', size: [390, 844] as [number, number], path: '/', init: APP, ready: drawn } as const
const menuBottom = async (page: Page) => { await openMenu(page); await page.locator('.ctl.reload').scrollIntoViewIfNeeded() }

export const scenes: Scene[] = [
  shot('computers-menu-row-phone', 'The menu on a phone in the Android app: the Switch computer row is a plain row like Back, Forward and Reload', 'home-channels', {
    ...base, act: menuBottom, then: `!!document.querySelector('.ctl.computers')`,
  }),
  shot('computers-sheet-phone', 'The Computers sheet on a phone in the app: name first, address small and grey, the current computer badged, a ⋯ menu on each row, Add a computer', 'home-channels', {
    ...base, act: openSheet, then: `!!document.querySelector('[data-testid=computer-row]') && document.querySelectorAll('[data-testid=computer-row]').length === 3`,
  }),
  shot('computers-sheet-menu-phone', 'The same sheet with a row\'s ⋯ menu open: Rename, Move up, Move down, and Remove in red', 'home-channels', {
    ...base,
    act: async page => { await openSheet(page); await page.click('[aria-label="More for demo-linux"]') },
    then: `!!document.querySelector('[data-testid=computer-menu]')`,
  }),
  shot('computers-sheet-light-phone', 'The Computers sheet with the dashboard set to Light', 'home-channels', {
    ...base, storage: { 'sya:theme': 'light' }, act: openSheet,
    then: `document.querySelectorAll('[data-testid=computer-row]').length === 3 && document.documentElement.classList.contains('light')`,
  }),
]
