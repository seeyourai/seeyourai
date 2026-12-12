// Home's update line (ui/update-home.ts): what it says and which button it shows for this
// computer in each state, and when another computer is "older" and links to its own dashboard.
// Pure: no network, no clock, no update is ever run here (the route is tested in update-routes.test.ts).

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compareVersions } from '../src/lib/core/release-version.ts'
import { newestKnown, peerUpdateLine, selfUpdateLine, WORKER_UPDATE_NEEDS_OWNER, workerUpdateHiddenReason, workerUpdateLine, workerUpdateResult, workersToUpdateAll, type UpdateFacts, type UpdatePhase } from '../src/ui/update-home.ts'

// Imported by a computed name: browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)

const idle: UpdatePhase = { kind: 'idle' }
const release: UpdateFacts = { version: '2026.12.14', binary: true, available: true, latest: '2026.12.15', target: 'v2026.12.15', blocked: null }
const checkout: UpdateFacts = { version: '2026.12.14-dev+abc', available: true, ahead: 3, newSha: 'b'.repeat(40), blocked: null }

describe('this computer', () => {
  test('a newer release: the line and an Update button; the second tap asks "Update now?" in place', () => {
    expect(selfUpdateLine(release, idle)).toEqual({ text: 'Update available: 2026.12.14 → 2026.12.15', tone: 'info', button: { kind: 'update', label: 'Update' } })
    const c = selfUpdateLine(release, { kind: 'confirming' })!
    expect(c.button).toEqual({ kind: 'confirm', label: 'Update now?' })
    expect(c.text).toContain('agents keep running')
  })

  test('a checkout behind its remote: commits, with the button', () => {
    expect(selfUpdateLine(checkout, idle)).toMatchObject({ text: 'Update available: 3 commits', button: { kind: 'update' } })
    expect(selfUpdateLine({ ...checkout, ahead: 1 }, idle)!.text).toBe('Update available: 1 commit')
  })

  test('nothing to say: up to date, no answer, a downgrade, nothing loaded yet', () => {
    expect(selfUpdateLine(null, idle)).toBeNull()
    expect(selfUpdateLine({ ...release, available: false }, idle)).toBeNull()
    // The release lookup failed: the route says blocked and not available. No error on the page.
    expect(selfUpdateLine({ version: '2026.12.14', binary: true, available: false, blocked: 'could not reach GitHub' }, idle)).toBeNull()
    expect(selfUpdateLine({ ...release, downgrade: true }, idle)).toBeNull()
  })

  test('cannot update: the reason in plain words, and no button', () => {
    const l = selfUpdateLine({ ...release, blocked: 'this checkout has uncommitted changes' }, idle)!
    expect(l.button).toBeNull()
    expect(l.text).toContain('Cannot update from here: this checkout has uncommitted changes')
    // Without the release's tag (or the commit) there is nothing the button could ask for.
    expect(selfUpdateLine({ ...release, target: undefined }, idle)!.button).toBeNull()
    expect(selfUpdateLine({ ...checkout, newSha: undefined }, idle)!.button).toBeNull()
  })

  test('while it runs: Updating…, no button; the dashboard being away is said', () => {
    for (const phase of [{ kind: 'starting' }, { kind: 'waiting', down: false }] as UpdatePhase[]) {
      const l = selfUpdateLine(release, phase)!
      expect(l.text).toStartWith('Updating…')
      expect(l.button).toBeNull()
    }
    expect(selfUpdateLine(release, { kind: 'waiting', down: true })!.text).toContain('restarting')
    // Found going on arrival (another tab, the command line).
    expect(selfUpdateLine({ ...release, updating: true }, idle)).toMatchObject({ text: 'Updating…', button: null })
  })

  test('when done: Updated to X, or why not', () => {
    expect(selfUpdateLine(release, { kind: 'finished', run: { state: 'done', outcome: 'updated', newVersion: '2026.12.15' } })).toMatchObject({ text: 'Updated to 2026.12.15. Reloading…', tone: 'ok', button: null })
    expect(selfUpdateLine(release, { kind: 'finished', run: { state: 'done', outcome: 'rolled-back', reason: 'the new one did not start' } })).toMatchObject({ text: 'Not updated: the new one did not start', tone: 'err' })
    expect(selfUpdateLine(release, { kind: 'error', text: 'an update is already running' })).toMatchObject({ tone: 'err', text: 'an update is already running', button: null })
  })
})

describe('other computers', () => {
  const peers = [
    { name: 'laptop', ip: '100.64.0.2', port: 4300, self: true, version: '2026.12.15' },
    { name: 'studio', ip: '100.64.0.3', port: 4300, version: '2026.12.14' },
  ]

  test('the newest release known: this computer\'s latest, or the newest a peer runs; betas and dev builds never count', () => {
    expect(newestKnown(peers)).toBe('2026.12.15')
    expect(newestKnown([{ version: '2026.12.14' }], '2026.12.16')).toBe('2026.12.16')
    expect(newestKnown([{ version: '2026.12.16-beta.1' }, { version: '2026.12.15-dev+abc' }, { version: 'x' }, {}], null)).toBeNull()
    expect(newestKnown(undefined)).toBeNull()
  })

  test('older: Update available with a link to THAT computer\'s own dashboard; equal and newer: nothing', () => {
    const l = peerUpdateLine({ ...peers[1]!, reachable: true }, '2026.12.15', peers)!
    expect(l.text).toBe('Update available: 2026.12.14 → 2026.12.15')
    expect(l.href).toBe('http://100.64.0.3:4300/')
    expect(peerUpdateLine(peers[1]!, '2026.12.14', peers)).toBeNull()
    expect(peerUpdateLine(peers[1]!, '2026.12.10', peers)).toBeNull()
  })

  test('a test build is equal to its release; numbers compare as numbers (12.9 < 12.10)', () => {
    expect(compareVersions('2026.12.14+pr5', '2026.12.14')).toBe(0)
    expect(peerUpdateLine({ name: 'studio', version: '2026.12.14+pr5' }, '2026.12.14', peers)).toBeNull()
    expect(peerUpdateLine({ name: 'studio', version: '2026.12.9' }, '2026.12.10', peers)!.text).toBe('Update available: 2026.12.9 → 2026.12.10')
    // The +build part is not shown.
    expect(peerUpdateLine({ name: 'studio', version: '2026.12.9+pr5' }, '2026.12.10', peers)!.text).toBe('Update available: 2026.12.9 → 2026.12.10')
  })

  test('not this computer, not one that is not answering, not one on a dev build or with no version; no address = no link, never a made-up one', () => {
    expect(peerUpdateLine({ name: 'laptop', version: '2026.12.1', self: true }, '2026.12.15', peers)).toBeNull()
    expect(peerUpdateLine({ name: 'studio', version: '2026.12.1', reachable: false }, '2026.12.15', peers)).toBeNull()
    expect(peerUpdateLine({ name: 'studio', version: '2026.12.1-dev+abc' }, '2026.12.15', peers)).toBeNull()
    expect(peerUpdateLine({ name: 'studio' }, '2026.12.15', peers)).toBeNull()
    expect(peerUpdateLine({ name: 'studio', version: '2026.12.1' }, null, peers)).toBeNull()
    const noAddr = peerUpdateLine({ name: 'attic', version: '2026.12.1' }, '2026.12.15', peers)!
    expect(noAddr.href).toBeUndefined()
  })

  test('the page: a link that opens the other dashboard, never a button that updates it', async () => {
    const { PeerUpdate } = (await ui('components/HomeUpdate.tsx')) as { PeerUpdate: (p: { peer: object; newest: string | null; peers: object[] }) => ReturnType<typeof createElement> }
    const html = renderToStaticMarkup(createElement(PeerUpdate as never, { peer: { ...peers[1]!, reachable: true }, newest: '2026.12.15', peers }))
    expect(html).toContain('href="http://100.64.0.3:4300/"')
    expect(html).toContain('Update available: 2026.12.14 → 2026.12.15')
    // The one button reads the notes; nothing here updates the other computer.
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('data-testid="whats-new"')
    expect(html).not.toMatch(/>Update(<| now)/)
  })
})

describe('an enrolled worker', () => {
  const w = (version: string | null, connected = true) => ({ name: 'demo-linux', connected, info: version ? { version } : null })

  test('behind the newest release: "from → newest", and the Update button for the owner while it is connected', () => {
    expect(workerUpdateLine(w('2026.12.10'), '2026.12.15', true)).toEqual({ text: 'Update available: 2026.12.10 → 2026.12.15', canUpdate: true, from: '2026.12.10', to: '2026.12.15' })
    expect(workerUpdateLine(w('2026.12.10'), '2026.12.15', false)!.canUpdate).toBe(false)
    expect(workerUpdateLine(w('2026.12.10', false), '2026.12.15', true)!.canUpdate).toBe(false)
  })

  test('no Update button says why: below Owner it needs an owner sign-in; the owner sees the button', () => {
    expect(workerUpdateHiddenReason(false)).toBe('Updating a worker needs an owner sign-in.')
    expect(workerUpdateHiddenReason(false, false)).toBe(WORKER_UPDATE_NEEDS_OWNER)
    expect(workerUpdateHiddenReason(true, false)).toBe('not connected')
    expect(workerUpdateHiddenReason(true)).toBeNull()
    // Agrees with the offer: whenever the button is withheld there is a reason, and never when it is shown.
    for (const isOwner of [true, false]) for (const connected of [true, false]) {
      const offer = workerUpdateLine(w('2026.12.10', connected), '2026.12.15', isOwner)!
      expect([isOwner, connected, workerUpdateHiddenReason(isOwner, connected) === null]).toEqual([isOwner, connected, offer.canUpdate])
    }
  })

  test('up to date, ahead, unknown or a dev build: nothing to say', () => {
    expect(workerUpdateLine(w('2026.12.15'), '2026.12.15', true)).toBeNull()
    expect(workerUpdateLine(w('2026.12.16'), '2026.12.15', true)).toBeNull()
    expect(workerUpdateLine(w(null), '2026.12.15', true)).toBeNull()
    expect(workerUpdateLine(w('2026.12.10-dev+abc'), '2026.12.15', true)).toBeNull()
    expect(workerUpdateLine(w('2026.12.10'), null, true)).toBeNull()
  })

  test('what the worker reports back', () => {
    expect(workerUpdateResult({ status: 'done', result: { oldVersion: '2026.12.10', newVersion: '2026.12.15', updated: true } })).toEqual({ tone: 'ok', text: 'Updated v2026.12.10 → v2026.12.15' })
    expect(workerUpdateResult({ status: 'done', result: { oldVersion: '2026.12.15', newVersion: '2026.12.15', updated: false } }).text).toBe('Already up to date (v2026.12.15)')
    expect(workerUpdateResult({ status: 'failed', error: 'busy, a job is running' })).toEqual({ tone: 'err', text: 'busy, a job is running' })
    expect(workerUpdateResult({ status: 'running' }).tone).toBe('err')
  })

  test('update all workers: the connected ones behind the newest release, owner only', () => {
    const fleet = [
      { name: 'demo-mac', connected: true, info: { version: '2026.12.10' } },
      { name: 'demo-linux', connected: true, info: { version: '2026.12.12' } },
      { name: 'demo-offline', connected: false, info: { version: '2026.12.10' } },
      { name: 'demo-current', connected: true, info: { version: '2026.12.15' } },
      { name: 'demo-ahead', connected: true, info: { version: '2026.12.16' } },
      { name: 'demo-dev', connected: true, info: { version: '2026.12.10-dev+abc' } },
      { name: 'demo-new', connected: true, info: null },
    ]
    expect(workersToUpdateAll(fleet, '2026.12.15', true)).toEqual(['demo-linux', 'demo-mac'])
    // Not the owner: nobody, so no button.
    expect(workersToUpdateAll(fleet, '2026.12.15', false)).toEqual([])
    // No newest release known: nothing to update to.
    expect(workersToUpdateAll(fleet, null, true)).toEqual([])
    expect(workersToUpdateAll([], '2026.12.15', true)).toEqual([])
    // The same workers whose own Update button shows.
    for (const w of fleet) expect(workersToUpdateAll([w], '2026.12.15', true).length === 1).toBe(workerUpdateLine(w, '2026.12.15', true)?.canUpdate === true)
  })

  test('the page: an Update button and the notes, no address or version to choose', async () => {
    const { WorkerUpdate } = (await ui('components/HomeUpdate.tsx')) as { WorkerUpdate: (p: object) => ReturnType<typeof createElement> }
    const html = renderToStaticMarkup(createElement(WorkerUpdate as never, { worker: w('2026.12.10'), newest: '2026.12.15', isOwner: true, onChanged: () => {} }))
    expect(html).toContain('Update available: 2026.12.10 → 2026.12.15')
    expect(html).toMatch(/>Update</)
    expect(html).not.toContain('<input')
    // Not the owner: no button, and it says who can.
    const other = renderToStaticMarkup(createElement(WorkerUpdate as never, { worker: w('2026.12.10'), newest: '2026.12.15', isOwner: false, onChanged: () => {} }))
    expect(other).not.toMatch(/>Update</)
  })
})
