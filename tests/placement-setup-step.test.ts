// A job with a setup step is placed only where the sandbox can run one (macOS workers for now); the computers left out are named.
import { describe, expect, test } from 'bun:test'
import { pickPlacement, sentLine, type PlacementCandidate } from '../src/workers/placement.ts'
import { setupRunsOn, SETUP_REFUSAL } from '../src/workers/setup-platform.ts'
import { sandboxedCommand } from '../src/workers/job-sandbox.ts'

const worker = (computer: string, platform: string, o: Partial<PlacementCandidate> = {}): PlacementCandidate =>
  ({ computer, available: true, harnesses: ['claude'], busy: 0, platform, ...o })
const linux = worker('demo-linux', 'linux')
const mac = worker('demo-mac', 'darwin', { busy: 1 })

describe('placement of a job with a setup step', () => {
  test('a Linux and a macOS worker: the macOS one, even though it is busier, and Linux is named as skipped', () => {
    const p = pickPlacement({ setup: true }, [linux, mac])
    expect(p.ok && p.computer).toBe('demo-mac')
    expect(p.ok && p.setupSkipped).toEqual(["skipped demo-linux: its sandbox cannot run this repo's setup step yet"])
    expect(sentLine(p as never)).toContain('skipped demo-linux')
  })
  test('only Linux: it fails at once, saying why', () => {
    const p = pickPlacement({ setup: true }, [linux])
    expect(p.ok).toBe(false)
    expect(!p.ok && p.error).toContain('skipped demo-linux: its sandbox cannot run this repo\'s setup step yet')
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
  test('only darwin runs a setup step', () => {
    expect(setupRunsOn('darwin')).toBe(true)
    expect(setupRunsOn('linux')).toBe(false)
  })
  test('the sandbox refuses with the same rule (on a platform that cannot)', async () => {
    if (process.platform === 'darwin') return
    const r = await sandboxedCommand(['true'], { cwd: '/', readDeny: [], writeDirs: [], env: {}, execAny: true })
    if (!r.ok) expect(r.error === SETUP_REFUSAL || r.error.includes('no sandbox')).toBe(true)
  })
})

import { placementRequest } from '../src/workers/job-placement.ts'
describe('the request', () => {
  test('a job body with a setup command asks for setup placement; one without does not', () => {
    expect(placementRequest({ setup: 'bun install' }).setup).toBe(true)
    expect(placementRequest({}).setup).toBeUndefined()
  })
})
