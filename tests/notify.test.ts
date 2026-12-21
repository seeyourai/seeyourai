// The port in the restart ping's dashboard URL.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { dashboardPort } from '../src/session/back-online.ts'

describe('dashboardPort', () => {
  const orig = process.env.SEEYOURAI_PORT
  beforeEach(() => {
    delete process.env.SEEYOURAI_PORT
  })
  afterEach(() => {
    if (orig === undefined) delete process.env.SEEYOURAI_PORT
    else process.env.SEEYOURAI_PORT = orig
  })

  test('defaults to 4300', () => {
    expect(dashboardPort()).toBe(4300)
  })

  test('honors SEEYOURAI_PORT', () => {
    process.env.SEEYOURAI_PORT = '9191'
    expect(dashboardPort()).toBe(9191)
  })
})

import { onlinePingThrottled } from '../src/session/back-online.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdir, utimes, rm } from 'node:fs/promises'
import { join } from 'node:path'

describe('onlinePingThrottled (back-online ping dedup)', () => {
  test('first call pings (false) and stamps a marker; an immediate second call is throttled (true)', async () => {
    const ctx = makeTestCtx('ping-dedup')
    await mkdir(ctx.stateDir, { recursive: true })
    try {
      expect(await onlinePingThrottled(ctx)).toBe(false) // no marker yet -> ping
      expect(await onlinePingThrottled(ctx)).toBe(true) // within cooldown -> suppressed
    } finally {
      await rm(ctx.stateDir, { recursive: true, force: true })
    }
  })

  test('a marker older than the cooldown pings again (real restart after long uptime)', async () => {
    const ctx = makeTestCtx('ping-cooldown')
    await mkdir(ctx.stateDir, { recursive: true })
    try {
      expect(await onlinePingThrottled(ctx)).toBe(false)
      // Backdate the marker an hour into the past — well beyond the 15m window.
      const marker = join(ctx.stateDir, 'last_online_ping')
      const hourAgo = new Date(Date.now() - 60 * 60_000)
      await utimes(marker, hourAgo, hourAgo)
      expect(await onlinePingThrottled(ctx)).toBe(false) // stale -> ping again
    } finally {
      await rm(ctx.stateDir, { recursive: true, force: true })
    }
  })
})
