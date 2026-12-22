// Finding Tailscale's command (lib/system/tailscale.ts): PATH first, then the Mac app's own program.

import { expect, test } from 'bun:test'
import { chmodSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tailscaleCommand } from '../src/lib/system/tailscale.ts'
import { mkdtempSync } from './tmp'

const APP = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
// Without it, the app's program started by a background service opens its window instead of answering.
const AS_COMMAND = ['/usr/bin/env', 'TAILSCALE_BE_CLI=1']
const mac = { platform: 'darwin' as const, path: '/nowhere', home: '/home-of-demo', app: true }

test('on PATH: that one, also when the app is there', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ts-cmd-'))
  writeFileSync(join(dir, 'tailscale'), '#!/bin/sh\n')
  chmodSync(join(dir, 'tailscale'), 0o755)
  expect(tailscaleCommand({ ...mac, path: dir, exists: () => true })).toEqual([join(dir, 'tailscale')])
})

test('a Mac with only the app: the app\'s own program, in either Applications folder', () => {
  expect(tailscaleCommand({ ...mac, exists: f => f === APP })).toEqual([...AS_COMMAND, APP])
  expect(tailscaleCommand({ ...mac, exists: f => f === `/home-of-demo${APP}` })).toEqual([...AS_COMMAND, `/home-of-demo${APP}`])
})

test('neither, or not a Mac: none', () => {
  expect(tailscaleCommand({ ...mac, exists: () => false })).toBeNull()
  expect(tailscaleCommand({ ...mac, platform: 'linux', exists: () => true })).toBeNull()
})

test('the test suite never finds the real app', () => {
  expect(tailscaleCommand({ platform: 'darwin', path: '/nowhere', exists: () => true })).toBeNull()
})
