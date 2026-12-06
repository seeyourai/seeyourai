// Home's update line (ui/update-home.ts): what it says and which button it shows for this
// computer in each state, and for another computer that is "older": its Update button (which
// asks it to update itself), the wait for its version to change, and the link to its own
// dashboard as the fallback.
// Pure: no network, no clock, no update is ever run here (the route is tested in update-routes.test.ts).

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compareVersions } from '../src/lib/core/release-version.ts'
import { newestKnown, PEER_UPDATE_TIMEOUT_MS, peerUpdateLine, selfUpdateLine, type PeerUpdatePhase, type UpdateFacts, type UpdatePhase } from '../src/ui/update-home.ts'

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
    expect(c.text).toContain('bots keep running')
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

  test('older, on a device that may update computers: Update, then "Update now?" in place, with the link kept beside it', () => {
    const studio = { ...peers[1]!, reachable: true }
    expect(peerUpdateLine(studio, '2026.12.15', peers, { canUpdate: true })).toEqual({
      text: 'Update available: 2026.12.14 → 2026.12.15', tone: 'info', button: { kind: 'update', label: 'Update' }, href: 'http://100.64.0.3:4300/',
    })
    const c = peerUpdateLine(studio, '2026.12.15', peers, { canUpdate: true, phase: { kind: 'confirming' } })!
    expect(c.button).toEqual({ kind: 'confirm', label: 'Update now?' })
    expect(c.text).toContain('updates itself to the latest release')
    expect(c.href).toBe('http://100.64.0.3:4300/')
    // Without full access: the link alone.
    expect(peerUpdateLine(studio, '2026.12.15', peers)!.button).toBeNull()
    // Up to date: still nothing, button or not.
    expect(peerUpdateLine(studio, '2026.12.14', peers, { canUpdate: true })).toBeNull()
  })

  test('after it said yes: Updating…, then Updated to X when its version changes in the peers poll', () => {
    const t0 = 1_000_000
    const waiting: PeerUpdatePhase = { kind: 'waiting', from: '2026.12.14', since: t0 }
    const studio = { name: 'studio', version: '2026.12.14', reachable: true }
    expect(peerUpdateLine({ ...studio, version: undefined }, '2026.12.15', peers, { phase: { kind: 'asking' } })).toMatchObject({ text: 'Asking it to update…', button: null })
    expect(peerUpdateLine(studio, '2026.12.15', peers, { phase: waiting, now: t0 + 30_000 })).toMatchObject({ text: 'Updating… this takes a minute.', tone: 'info', button: null })
    expect(peerUpdateLine(studio, '2026.12.15', peers, { phase: waiting, now: t0 + 30_000 })!.href).toBeUndefined()
    // Its dashboard restarting: not answering is expected, and the line stays.
    expect(peerUpdateLine({ ...studio, reachable: false }, '2026.12.15', peers, { phase: waiting, now: t0 + 40_000 })!.text).toContain('restarting')
    // Back, on the new version (no longer "older", so only the phase keeps a line).
    expect(peerUpdateLine({ ...studio, version: '2026.12.15+pr2' }, '2026.12.15', peers, { phase: waiting, now: t0 + 60_000 })).toEqual({ text: 'Updated to 2026.12.15', tone: 'ok', button: null })
  })

  test('no change in a few minutes: Still on A, with the link to its dashboard', () => {
    const waiting: PeerUpdatePhase = { kind: 'waiting', from: '2026.12.14', since: 0 }
    const studio = { name: 'studio', version: '2026.12.14', reachable: true }
    expect(peerUpdateLine(studio, '2026.12.15', peers, { phase: waiting, now: PEER_UPDATE_TIMEOUT_MS })!.text).toStartWith('Updating…')
    expect(peerUpdateLine(studio, '2026.12.15', peers, { phase: waiting, now: PEER_UPDATE_TIMEOUT_MS + 1 })).toEqual({
      text: 'Still on 2026.12.14: open its dashboard', tone: 'warn', button: null, href: 'http://100.64.0.3:4300/',
    })
  })

  test('it said no: its reason and the link; too old to be asked: say so, and the link is the way', () => {
    const studio = { name: 'studio', version: '2026.12.14', reachable: true }
    expect(peerUpdateLine(studio, '2026.12.15', peers, { phase: { kind: 'refused', text: 'an update is already running on this computer' } })).toEqual({
      text: 'Not updated: an update is already running on this computer', tone: 'err', button: null, href: 'http://100.64.0.3:4300/',
    })
    expect(peerUpdateLine(studio, '2026.12.15', peers, { phase: { kind: 'refused', text: 'x', tooOld: true } })).toEqual({
      text: 'This computer is too old to be updated from here; open its dashboard.', tone: 'warn', button: null, href: 'http://100.64.0.3:4300/',
    })
    // This computer never gets a peer line, whatever the phase.
    expect(peerUpdateLine({ name: 'laptop', version: '2026.12.1', self: true }, '2026.12.15', peers, { phase: { kind: 'refused', text: 'x' } })).toBeNull()
  })

  test('the page: the Update button for a device that may, and always the link that opens the other dashboard', async () => {
    const { PeerUpdate } = (await ui('components/HomeUpdate.tsx')) as { PeerUpdate: (p: { peer: object; newest: string | null; peers: object[]; canUpdate?: boolean }) => ReturnType<typeof createElement> }
    const render = (canUpdate: boolean) => renderToStaticMarkup(createElement(PeerUpdate as never, { peer: { ...peers[1]!, reachable: true }, newest: '2026.12.15', peers, canUpdate }))
    const html = render(true)
    expect(html).toContain('href="http://100.64.0.3:4300/"')
    expect(html).toContain('Update available: 2026.12.14 → 2026.12.15')
    expect(html).toMatch(/<button[^>]*>Update<\/button>/)
    const plain = render(false)
    expect(plain).toContain('href="http://100.64.0.3:4300/"')
    expect(plain).not.toContain('<button')
  })
})
