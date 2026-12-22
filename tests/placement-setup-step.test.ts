// A job with a setup step is placed only where the sandbox can run one (macOS and Linux workers); the computers left out are named.
import { describe, expect, test } from 'bun:test'
import { pickPlacement, sentLine, type PlacementCandidate } from '../src/workers/placement.ts'
import { setupRunsOn } from '../src/workers/setup-platform.ts'

const worker = (computer: string, platform: string, o: Partial<PlacementCandidate> = {}): PlacementCandidate =>
  ({ computer, available: true, harnesses: ['claude'], busy: 0, platform, ...o })
const linux = worker('demo-linux', 'linux')
const other = worker('demo-other', 'freebsd')
const mac = worker('demo-mac', 'darwin', { busy: 1 })

describe('placement of a job with a setup step', () => {
  test('a worker that cannot and a macOS worker: the macOS one, even though it is busier, and the other is named as skipped', () => {
    const p = pickPlacement({ setup: true }, [other, mac])
    expect(p.ok && p.computer).toBe('demo-mac')
    expect(p.ok && p.setupSkipped).toEqual(["skipped demo-other: its sandbox cannot run this repo's setup step yet"])
    expect(sentLine(p as never)).toContain('skipped demo-other')
  })
  test('a Linux worker takes one like a macOS worker: the less busy is picked, nothing is skipped', () => {
    const p = pickPlacement({ setup: true }, [linux, mac])
    expect(p.ok && p.computer).toBe('demo-linux')
    expect(p.ok && p.setupSkipped).toBeUndefined()
  })
  test('only one that cannot: it fails at once, saying why', () => {
    const p = pickPlacement({ setup: true }, [other])
    expect(p.ok).toBe(false)
    expect(!p.ok && p.error).toContain('skipped demo-other: its sandbox cannot run this repo\'s setup step yet')
    expect(!p.ok && p.error).toContain('not started')
  })
  test('no setup step: Linux is still eligible and nothing is skipped', () => {
    const p = pickPlacement({}, [linux, mac])
    expect(p.ok && p.computer).toBe('demo-linux')
    expect(p.ok && p.setupSkipped).toBeUndefined()
  })
  test('a worker whose platform is not known is not passed over', () => {
    const p = pickPlacement({ setup: true }, [{ ...linux, platform: undefined }])
    expect(p.ok && p.computer).toBe('demo-linux')
  })
})

describe('the one rule', () => {
  test('macOS and Linux run a setup step; nothing else does', () => {
    expect(setupRunsOn('darwin')).toBe(true)
    expect(setupRunsOn('linux')).toBe(true)
    expect(setupRunsOn('win32')).toBe(false)
  })
})

import { placementRequest } from '../src/workers/job-placement.ts'
describe('the request', () => {
  test('a job body with a setup command asks for setup placement; one without does not', () => {
    expect(placementRequest({ setup: 'bun install' }).setup).toBe(true)
    expect(placementRequest({}).setup).toBeUndefined()
  })
})
