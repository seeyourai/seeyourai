import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  browserProfileDir,
  createAgentBrowserManager,
  findHeadlessShell,
  type SpawnedBrowser,
} from '../src/lib/browser/agent-browser.ts'
import type { CdpTransport } from '../src/lib/browser/cdp-screencast.ts'

const temps: string[] = []
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seeyourai-browser-test-'))
  temps.push(dir)
  return dir
}

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
})

describe('findHeadlessShell', () => {
  test('uses SEEYOURAI_BROWSER_BIN when set and throws if missing', () => {
    const dir = makeTemp()
    const bin = join(dir, 'chrome-headless-shell')
    writeFileSync(bin, '#!/bin/sh\n')
    expect(findHeadlessShell({ SEEYOURAI_BROWSER_BIN: bin })).toBe(bin)
    expect(() => findHeadlessShell({ SEEYOURAI_BROWSER_BIN: join(dir, 'missing') })).toThrow(/no such file/)
  })

  test('picks highest chromium_headless_shell revision from PLAYWRIGHT_BROWSERS_PATH', () => {
    const cache = makeTemp()
    const oldBin = join(cache, 'chromium_headless_shell-1200', 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell')
    const newBin = join(cache, 'chromium_headless_shell-1243', 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell')
    mkdirSync(join(cache, 'chromium_headless_shell-1200', 'chrome-headless-shell-mac-arm64'), { recursive: true })
    mkdirSync(join(cache, 'chromium_headless_shell-1243', 'chrome-headless-shell-mac-arm64'), { recursive: true })
    writeFileSync(oldBin, '')
    writeFileSync(newBin, '')

    expect(findHeadlessShell({ PLAYWRIGHT_BROWSERS_PATH: cache, PATH: '' })).toBe(newBin)
  })
})

describe('createAgentBrowserManager', () => {
  const fakeSpawn = () => {
    const spawned: { bot: string; profileDir: string; killed: boolean; resolveExit: (c: number) => void }[] = []
    const spawn = async ({ bot, profileDir }: { bot: string; profileDir: string }): Promise<SpawnedBrowser> => {
      let resolveExit!: (c: number) => void
      const exited = new Promise<number>(r => { resolveExit = r })
      const rec = { bot, profileDir, killed: false, resolveExit }
      spawned.push(rec)
      return {
        wsEndpoint: `ws://127.0.0.1:${40000 + spawned.length}/devtools/browser/${bot}`,
        pid: 1000 + spawned.length,
        exited,
        kill: () => { rec.killed = true; resolveExit(0) },
      }
    }
    return { spawn, spawned }
  }

  test('spawns per-agent on demand, deduplicates concurrent ensure, isolates profiles', async () => {
    const home = makeTemp()
    let clock = 1_000
    const { spawn, spawned } = fakeSpawn()
    const mgr = createAgentBrowserManager({ seeyouraiHome: home, now: () => clock, spawn, log: () => {} })

    const [a1, a2, b1] = await Promise.all([mgr.ensure('helperbot'), mgr.ensure('helperbot'), mgr.ensure('gardenbot')])
    expect(a1.wsEndpoint).toBe(a2.wsEndpoint)
    expect(a1.wsEndpoint).not.toBe(b1.wsEndpoint)
    expect(spawned).toHaveLength(2)
    expect(spawned[0]!.profileDir).toBe(join(browserProfileDir(home, 'helperbot'), 'profile'))
    expect(spawned[1]!.profileDir).toBe(join(browserProfileDir(home, 'gardenbot'), 'profile'))
    expect(mgr.list().sort()).toEqual(['gardenbot', 'helperbot'])
  })

  test('stops idle browsers with injected clock, unless viewers are attached', async () => {
    const home = makeTemp()
    let clock = 10_000
    const { spawn, spawned } = fakeSpawn()
    const stoppedEvents: string[] = []
    const mgr = createAgentBrowserManager({
      seeyouraiHome: home,
      idleMs: 60_000,
      now: () => clock,
      spawn,
      connectCdp: async () => { throw new Error('CDP unavailable') },
      onStop: bot => stoppedEvents.push(bot),
      log: () => {},
    })

    await mgr.ensure('helperbot')
    await mgr.ensure('gardenbot')
    mgr.setViewerCount('helperbot', 1)

    clock += 59_999
    expect(await mgr.sweepIdle()).toEqual([])

    clock += 1 // +60_000ms: gardenbot is idle with 0 viewers, helperbot has 1 viewer
    expect(await mgr.sweepIdle()).toEqual(['gardenbot'])
    expect(spawned[1]!.killed).toBe(true)
    expect(mgr.get('gardenbot')).toBeNull()
    expect(mgr.get('helperbot')).not.toBeNull()
    expect(stoppedEvents).toEqual(['gardenbot'])

    // Viewer disconnects; after another 60_000ms helperbot is stopped too.
    mgr.setViewerCount('helperbot', 0)
    clock += 60_000
    expect(await mgr.sweepIdle()).toEqual(['helperbot'])
    expect(mgr.list()).toEqual([])
  })

  test('sweepIdle keeps browser alive when fake CDP reports an attached client, and ensure acts as keepalive', async () => {
    const home = makeTemp()
    let clock = 10_000
    let attached = true
    const { spawn } = fakeSpawn()
    const connectCdp = async (): Promise<CdpTransport> => {
      let onMsg: ((d: string) => void) | null = null
      let onClose: (() => void) | null = null
      return {
        send(raw) {
          const msg = JSON.parse(raw) as { id: number; method: string }
          if (msg.method === 'Target.getTargets') {
            onMsg?.(JSON.stringify({
              id: msg.id,
              result: {
                targetInfos: [
                  { targetId: 'page-1', type: 'page', title: 'Test', url: 'http://127.0.0.1:9999/', attached },
                ],
              },
            }))
          }
        },
        onMessage(cb) { onMsg = cb },
        onClose(cb) { onClose = cb },
        close() { onClose?.() },
      }
    }
    const mgr = createAgentBrowserManager({
      seeyouraiHome: home,
      idleMs: 60_000,
      now: () => clock,
      spawn,
      connectCdp,
      log: () => {},
    })

    await mgr.ensure('helperbot')
    clock += 60_000
    // Attached CDP client keeps it alive and refreshes activity.
    expect(await mgr.sweepIdle()).toEqual([])
    expect(mgr.get('helperbot')).not.toBeNull()

    // The probe refreshed the idle timer. An endpoint request then refreshes it again.
    attached = false
    clock += 50_000
    expect(await mgr.sweepIdle()).toEqual([])
    await mgr.ensure('helperbot')
    clock += 50_000
    expect(await mgr.sweepIdle()).toEqual([])

    // After full idleMs with no attached client or keepalive, it stops.
    clock += 10_000
    expect(await mgr.sweepIdle()).toEqual(['helperbot'])
    expect(mgr.get('helperbot')).toBeNull()
  })

  test('stop escalates after grace and waits for exit before ensure can reuse the profile', async () => {
    const home = makeTemp()
    const signals: NodeJS.Signals[] = []
    const stopped = Promise.withResolvers<number>()
    const escalated = Promise.withResolvers<void>()
    const grace = Promise.withResolvers<() => void>()
    const { spawn, spawned } = fakeSpawn()
    const mgr = createAgentBrowserManager({
      seeyouraiHome: home,
      scheduleStopGrace(expire) {
        grace.resolve(expire)
        return () => {}
      },
      spawn: async opts => {
        const browser = await spawn(opts)
        if (spawned.length > 1) return browser
        return {
          ...browser,
          exited: stopped.promise,
          kill: (signal = 'SIGTERM') => {
            signals.push(signal)
            if (signal === 'SIGKILL') escalated.resolve()
          },
        }
      },
      log: () => {},
    })

    await mgr.ensure('helperbot')
    const stopping = mgr.stop('helperbot')
    const restarted = mgr.ensure('helperbot')
    expect(signals).toEqual(['SIGTERM'])

    const expire = await grace.promise
    expire()
    await escalated.promise
    expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(spawned).toHaveLength(1)
    expect(existsSync(join(browserProfileDir(home, 'helperbot'), 'active'))).toBe(true)

    stopped.resolve(137)
    expect(await stopping).toBe(true)
    await restarted
    expect(spawned).toHaveLength(2)
    expect(spawned[1]!.profileDir).toBe(spawned[0]!.profileDir)
    await mgr.stopAll()
  })

  test('a new manager uses a fresh profile when the previous browser still holds its reservation', async () => {
    const home = makeTemp()
    const { spawn, spawned } = fakeSpawn()
    const opts = { seeyouraiHome: home, spawn, log: () => {} }
    const beforeCrash = createAgentBrowserManager(opts)
    await beforeCrash.ensure('helperbot')

    const afterCrash = createAgentBrowserManager(opts)
    await afterCrash.ensure('helperbot')
    expect(spawned).toHaveLength(2)
    const [orphan, replacement] = spawned
    expect(replacement!.profileDir).toStartWith(join(browserProfileDir(home, 'helperbot'), 'recovery-'))
    expect(replacement!.profileDir).not.toBe(orphan!.profileDir)
    expect(orphan!.killed).toBe(false)

    await afterCrash.stopAll()
    expect(existsSync(replacement!.profileDir)).toBe(false)
    expect(existsSync(join(browserProfileDir(home, 'helperbot'), 'active'))).toBe(true)
    await beforeCrash.stopAll()
  })
})
