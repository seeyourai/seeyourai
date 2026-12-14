// "Allowed hosts for jobs" on the Computers page (stages.ts `local-jobs`), the owner signed in: the list with
// Remove on each and the Add box, and a name the server refuses (a .local name) with the server's own reason.

import type { Page } from 'playwright-core'
import { pair, shot, type Scene } from '../scene-kit.ts'

const owner = "document.cookie = 'sya_session=example-media-owner; Path=/'"
const base = { path: '/machines/this-computer?section=jobs', scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, init: owner, clip: '[data-testid="allowed-hosts"]', pad: [8, 8, 8] as [number, number, number], act: async (page: Page) => { await page.evaluate(() => document.querySelector('[data-testid="allowed-hosts"]')!.scrollIntoView({ block: 'center' })) } } as const

export const scenes: Scene[] = [
  ...pair('allowed-hosts', 'The Computers page, Allowed hosts for jobs: the sentence about the risk, two hosts (registry.example.org, files.example.org) each with a Remove button, and a box to add a host with an Add button', 'local-jobs', {
    ...base,
    answer: { '**/api/jobs/allowed-hosts': { hosts: ['registry.example.org', 'files.example.org'] } },
    ready: `!!document.querySelector('[data-testid="allowed-host-registry.example.org"]') && !!document.querySelector('[data-testid="allowed-host-input"]')`,
  }),
  shot('allowed-hosts-refused-phone', 'Allowed hosts for jobs on a phone: the list is empty, printer.local was typed and Add pressed, and the server refuses it with its reason (.local names reach this computer or its private network)', 'local-jobs', {
    ...base, size: [390, 844],
    ready: `!!document.querySelector('[data-testid="allowed-host-input"]') && document.body.innerText.includes('No hosts are allowed')`,
    act: async page => { await page.fill('[data-testid=allowed-host-input]', 'printer.local'); await page.click('[data-testid=allowed-host-add]'); await page.evaluate(() => document.querySelector('[data-testid="allowed-hosts"]')!.scrollIntoView({ block: 'center' })) },
    then: `document.querySelector('[data-testid="allowed-hosts"]').innerText.includes('private network')`,
  }),
]
