// The Machines page's "This harness" card: what it shows before, during and after an update.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { HarnessCard } = (await ui('components/HarnessPanel.tsx')) as { HarnessCard: (p: Record<string, unknown>) => ReactElement }
const { ThisComputerPanels } = (await ui('views/MachinesView.tsx')) as { ThisComputerPanels: (p: { isOwner: boolean; part: string }) => ReactElement }

const card = (p: Record<string, unknown>) => renderToStaticMarkup(createElement(HarnessCard, {
  info: null, error: null, waiting: false, down: false, finished: null, starting: false, onUpdate() {}, onCheck() {}, ...p,
}))
const base = { dir: '/h', version: '1.2.3', run: null, branch: 'main', sha: 'aaaaaaa', target: 'origin/main', checkedAt: '2026-12-01T00:00:00Z' }
const run = (over: Record<string, unknown>) => ({ id: 'r', state: 'done', startedAt: 'x', finishedAt: '2026-12-01T00:00:00Z', interrupted: false, log: [], ...over })

describe('This harness', () => {
  test('is on this computer\'s page', () => {
    expect(renderToStaticMarkup(createElement(ThisComputerPanels, { isOwner: false, part: 'settings' }))).toContain('This harness')
  })

  test('an update: how many commits, which, and the button', () => {
    const html = card({ info: { ...base, available: true, ahead: 17, newSha: 'bbbbbbb', commits: [{ sha: 'bbbbbbb', subject: 'Fix the thing' }], blocked: null } })
    expect(html).toContain('v1.2.3')
    expect(html).toContain('Update available: 17 commits')
    expect(html).toContain('Fix the thing')
    expect(html).toContain('… and 16 more')
    expect(html).toContain('>Update<')
  })

  test('up to date, or blocked: no button', () => {
    expect(card({ info: { ...base, available: false, blocked: null } })).toContain('Up to date with origin/main')
    const b = card({ info: { ...base, available: false, blocked: 'uncommitted changes to 2 tracked files' } })
    expect(b).toContain('uncommitted changes to 2 tracked files')
    for (const h of [b, card({ info: { ...base, available: false, blocked: null } })]) expect(h).not.toContain('>Update<')
  })

  test('while it runs, and while the dashboard restarts', () => {
    const going = card({ info: { ...base, available: true, ahead: 1, commits: [] }, waiting: true })
    expect(going).toContain('Updating…')
    expect(going).not.toContain('>Update<')
    expect(card({ info: base, waiting: true, down: true })).toContain('the dashboard is restarting')
  })

  test('after: updated, with a reload; rolled back, with the reason', () => {
    const ok = card({ info: { ...base, available: false, blocked: null }, finished: run({ outcome: 'updated', oldSha: 'a'.repeat(40), newSha: 'b'.repeat(40) }) })
    expect(ok).toContain('Updated')
    expect(ok).toContain('aaaaaaa → bbbbbbb')
    expect(ok).toContain('Reload the page')
    const back = card({ info: base, finished: run({ outcome: 'rolled-back', reason: 'the dashboard did not answer on /healthz within 30 seconds of the restart', log: ['ROLLING BACK'] }) })
    expect(back).toContain('Rolled back')
    expect(back).toContain('/healthz within 30 seconds')
    expect(back).toContain('ROLLING BACK')
    expect(back).not.toContain('Reload the page')
  })

  test('a rollback that did not fully recover says whether the checkout was restored', () => {
    const yes = card({ info: base, finished: run({ outcome: 'rollback-unhealthy', oldSha: 'a'.repeat(40), restored: true, reason: 'x' }) })
    expect(yes).toContain('Rollback did not fully recover')
    expect(yes).toContain('The checkout was restored to aaaaaaa.')
    const no = card({ info: base, finished: run({ outcome: 'rollback-unhealthy', oldSha: 'a'.repeat(40), restored: false, reason: 'x', todo: 'To put it back: git -C "/h" reset --keep aaaa' }) })
    expect(no).toContain('The checkout was NOT restored.')
    expect(no).toContain('reset --keep')
  })

  test('a run that ended part way', () => {
    expect(card({ info: { ...base, run: run({ state: 'running', interrupted: true, childLog: ['killed'] }) } })).toContain('Interrupted')
  })

  test('a run killed part way says how to put the old code back', () => {
    const html = card({ info: { ...base, run: run({ state: 'running', interrupted: true, restore: 'git -C "/h" reset --keep aaaa' }) } })
    expect(html).toContain('put the old code back with <code>git -C &quot;/h&quot; reset --keep aaaa</code>')
  })

  test('a binary install: the new release and its button; an older one is a downgrade', () => {
    const bin = { dir: '/b/seeyourai', version: '2026.12.1', run: null, binary: true, checkedAt: '2026-12-01T00:00:00Z', blocked: null }
    const up = card({ info: { ...bin, latest: '2026.12.2', target: 'v2026.12.2', available: true, downgrade: false } })
    expect(up).toContain('New release: v2026.12.2')
    expect(up).toContain('>Update<')
    expect(up).not.toContain('commits')
    const down = card({ info: { ...bin, version: '2026.12.3', latest: '2026.12.2', target: 'v2026.12.2', available: true, downgrade: true } })
    expect(down).toContain('installing it is a downgrade')
    expect(down).toContain('>Downgrade<')
    expect(card({ info: { ...bin, latest: '2026.12.1', target: 'v2026.12.1', available: false } })).toContain('Up to date with v2026.12.1')
    const done = card({ info: bin, finished: run({ outcome: 'updated', oldVersion: '2026.12.1', newVersion: '2026.12.2' }) })
    expect(done).toContain('2026.12.1 → 2026.12.2')
    expect(card({ info: bin, finished: run({ outcome: 'rollback-unhealthy', oldVersion: '2026.12.1', restored: false, reason: 'x' }) })).toContain('The binary was NOT put back.')
  })

  test('a run that did not update offers Retry update, the Update button\'s own path; one that did not', () => {
    const avail = { ...base, available: true, newSha: 'b'.repeat(40), ahead: 1, commits: [] }
    for (const outcome of ['failed', 'rolled-back', 'rollback-unhealthy']) expect(card({ info: avail, finished: run({ outcome }) })).toContain('Retry update')
    for (const outcome of ['updated', 'up-to-date', 'blocked']) expect(card({ info: avail, finished: run({ outcome }) })).not.toContain('Retry update')
    // Nothing to install (no commit to name): no button that could not do anything.
    expect(card({ info: { ...base, available: false }, finished: run({ outcome: 'failed' }) })).not.toContain('Retry update')
    expect(card({ info: { ...avail, run: run({ state: 'running', interrupted: true }) } })).toContain('Retry update')
  })
})
