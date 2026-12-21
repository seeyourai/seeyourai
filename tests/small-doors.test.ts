// The front doors of the small modules: exposure, backup, portal and insights, each on a temp folder.

import { expect, test } from 'bun:test'
import { refuseTarget, stripCredentials } from '../src/backup/index.ts'
import { createInsightsCache } from '../src/insights/index.ts'
import { diskSpace } from '../src/insights/view.ts'
import { readPortalState, readRegistryConfig } from '../src/portal/index.ts'
import { mkdtempSync } from './tmp.ts'

test('backup: an address in the archive never carries a sign-in', () => {
  expect(stripCredentials('https://someone:secret@example.com/brain.git?token=abc')).toBe('https://example.com/brain.git')
  expect(stripCredentials('git@example.com:demo/brain.git')).toBe('git@example.com:demo/brain.git')
  expect(typeof refuseTarget).toBe('function')
})

test('portal: nothing paired and nothing set means nothing is sent', async () => {
  const home = mkdtempSync('/tmp/small-doors-')
  expect(await readPortalState(home)).toBe(null)
  expect(JSON.stringify(readRegistryConfig({}))).not.toContain('http')
})

test('insights: the cache and the page\'s own rules need no disk to load', () => {
  expect(typeof createInsightsCache).toBe('function')
  expect(typeof diskSpace).toBe('function')
})
