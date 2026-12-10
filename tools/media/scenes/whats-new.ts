// "What's new" beside an update offer: Home's "Update available" line with its What's new button, and the
// sheet it opens (a bottom sheet on a phone, a side sheet on a desktop): every release the update brings,
// newest first, with invented notes. The page's update and releases answers are the scene's.

import type { Page } from 'playwright-core'
import { shot, type Scene } from '../scene-kit.ts'

const NOTES: Record<string, { date: string; notes: string }> = {
  '2026.12.21': { date: '2026-12-08', notes: '## Added\n- Calendar view for schedules\n- Agents can attach a picture to a reply\n\n**Full Changelog**: https://github.com/example/example/compare/v2026.12.20...v2026.12.21' },
  '2026.12.20': { date: '2026-12-05', notes: '## Fixed\n- The chat no longer jumps when a long reply arrives\n- An agent that stopped now says why on its page' },
  '2026.12.19': { date: '2026-12-02', notes: '## Changed\n- Faster start-up after an update\n- Clearer names on the Computers page' },
}
const order = Object.keys(NOTES).sort().reverse()

/** The page's update answers: this computer on 2026.12.18, the latest release 2026.12.21. */
const exampleOffer = async (page: Page) => {
  await page.route('**/api/harness/update', r => r.fulfill({ json: { dir: '/example/seeyourai', binary: true, version: '2026.12.18', latest: '2026.12.21', target: 'v2026.12.21', available: true, downgrade: false, blocked: null, run: null } }))
  await page.route('**/api/harness/releases*', r => {
    const from = new URL(r.request().url()).searchParams.get('from') ?? ''
    const releases = order.filter(v => v > from).map(v => ({ version: v, date: NOTES[v]!.date, notes: NOTES[v]!.notes, url: `https://github.com/example/example/releases/tag/v${v}` }))
    return r.fulfill({ json: { releases, notes: true } })
  })
  await page.reload()
}

const offer = `!!document.querySelector('[data-testid=host-self] [data-testid=whats-new]')?.textContent.includes('3 versions') && !!document.querySelector('[data-testid=peer-update] [data-testid=whats-new]')?.textContent.includes('2 versions')`
const sheet = `${offer} && !!document.querySelector('[data-testid=release-2026\\\\.12\\\\.19]')`
const open = async (page: Page) => { await exampleOffer(page); await page.waitForFunction(offer); await page.locator('[data-testid=host-self] [data-testid=whats-new]').click() }
const base = { motion: 'reduce', clock: 'fixed', path: '/', ready: `!!document.querySelector('.app')` } as const

// An enrolled worker on an older release: demo-mac, a worker of this computer (the stage's peer), so its line
// has an Update button that tells it to take the newest release, instead of a link to its own dashboard.
const workerOffer = async (page: Page) => {
  await exampleOffer(page)
  await page.route('**/api/workers', r => r.fulfill({ json: { isOwner: true, legacyWorkers: 0, invites: [], workers: [{ name: 'demo-mac', createdAt: 1, job: null, connected: true, lastSeen: 1, info: { version: '2026.12.19', os: { platform: 'darwin', release: '25.0', arch: 'arm64' }, cpuCores: 8, memory: { totalBytes: 17179869184, freeBytes: 8589934592 }, disk: null, harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [{ name: 'buildbot', status: 'RUNNING' }], uptimeSec: 86400, collectedAt: 1 } }] } }))
  await page.reload()
}
const workerLine = `!!document.querySelector('[data-testid=worker-update] [data-testid=whats-new]')?.textContent.includes('2 versions') && [...document.querySelectorAll('[data-testid=worker-update] button')].some(b => b.textContent === 'Update')`

export const scenes: Scene[] = [
  shot('worker-update-phone', 'Home on a phone: the Update for this computer, and an enrolled worker (demo-mac) on an older release with its own "Update available: 2026.12.19 → 2026.12.21" and Update button', 'whats-new', {
    ...base, size: [390, 844], act: workerOffer, then: workerLine,
  }),
  shot('whats-new-offer-phone', 'Home on a phone: "Update available: 2026.12.18 → 2026.12.21" with Update and What\'s new (3 versions), and another computer\'s line with What\'s new (2 versions)', 'whats-new', {
    ...base, size: [390, 844], act: exampleOffer, then: offer,
  }),
  shot('whats-new-sheet-phone', 'The What\'s new bottom sheet on a phone: three releases, newest first, each with its notes and a View on GitHub link', 'whats-new', {
    ...base, size: [390, 844], act: open, then: sheet,
  }),
  shot('whats-new-sheet-desktop', 'The What\'s new side sheet on a desktop, beside Home', 'whats-new', {
    ...base, size: [1280, 800], act: open, then: sheet,
  }),
]
