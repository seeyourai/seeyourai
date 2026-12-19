import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  browserProfileDir,
  createAgentBrowserManager,
  findHeadlessShell,
  launchHeadlessShell,
  type SpawnedBrowser,
} from '../src/lib/browser/agent-browser.ts'
import type { CdpTransport } from '../src/lib/browser/cdp-screencast.ts'
import { OWNER_USING_BROWSER } from '../src/lib/browser/controls.ts'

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

needs('listen').describe('launchHeadlessShell', () => {
  test('passes --mute-audio and serves CDP on the pipe, with no debugging port', async () => {
    const dir = makeTemp()
    const argsFile = join(dir, 'args')
    const bin = join(dir, 'chrome-headless-shell')
    // A stand-in for chrome-headless-shell: record argv, answer CDP on fds 3 and 4.
    writeFileSync(bin, `#!/usr/bin/env bun
import { readSync, writeFileSync, writeSync } from 'node:fs'
writeFileSync(${JSON.stringify(argsFile)}, process.argv.slice(2).join('\\n'))
const scratch = Buffer.alloc(65536)
let got = Buffer.alloc(0)
while (true) {
  const n = readSync(3, scratch, 0, scratch.length, null)
  if (n <= 0) break
  got = Buffer.concat([got, scratch.subarray(0, n)])
  let cut = got.indexOf(0)
  while (cut >= 0) {
    const msg = JSON.parse(got.subarray(0, cut).toString())
    got = got.subarray(cut + 1)
    writeSync(4, Buffer.from(JSON.stringify({ id: msg.id, result: { ok: true } }) + '\\0'))
    cut = got.indexOf(0)
  }
}
`)
    chmodSync(bin, 0o755)
    const browser = await launchHeadlessShell({ binary: bin, profileDir: join(dir, 'profile'), timeoutMs: 20_000 })
    let agent: WebSocket | undefined
    try {
      const args = readFileSync(argsFile, 'utf8').split('\n').filter(Boolean)
      expect(args).toContain('--mute-audio')
      expect(args).toContain('--headless')
      expect(args).toContain('--remote-debugging-pipe')
      expect(args.some(a => a.startsWith('--force-device-scale-factor'))).toBe(false)
      expect(args.some(a => a.startsWith('--remote-debugging-port'))).toBe(false)
      expect(browser.wsEndpoint).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[0-9a-f-]{36}$/)

      const bare = browser.wsEndpoint.replace(/\/devtools\/browser\/[^/]+$/, '/devtools/browser')
      const refused = new WebSocket(bare)
      const refusal = await new Promise<'open' | 'fail'>(resolve => {
        refused.addEventListener('open', () => resolve('open'), { once: true })
        refused.addEventListener('error', () => resolve('fail'), { once: true })
      })
      refused.close()
      expect(refusal).toBe('fail')

      agent = new WebSocket(browser.wsEndpoint)
      await new Promise<void>((resolve, reject) => {
        agent!.addEventListener('open', () => resolve(), { once: true })
        agent!.addEventListener('error', () => reject(new Error('pipe socket failed')), { once: true })
      })
      const reply = new Promise<unknown>(resolve => {
        agent!.addEventListener('message', ev => resolve(JSON.parse(String(ev.data))), { once: true })
      })
      agent.send(JSON.stringify({ id: 7, method: 'Runtime.evaluate', params: { expression: '1' } }))
      expect(await reply).toEqual({ id: 7, result: { ok: true } })
    } finally {
      agent?.close()
      browser.kill()
      await browser.exited
    }
  })
})

needs('listen').describe('createAgentBrowserManager', () => {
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

  test('a new manager takes the real profile back once the crashed browser is gone, and refuses while it runs', async () => {
    const home = makeTemp()
    const { spawn, spawned } = fakeSpawn()
    const beforeCrash = createAgentBrowserManager({ seeyouraiHome: home, spawn, log: () => {} })
    await beforeCrash.ensure('helperbot')
    const orphanPid = 1000 + spawned.length

    // The orphan still runs: say so, start nothing, keep the profile.
    const whileAlive = createAgentBrowserManager({ seeyouraiHome: home, spawn, log: () => {}, isAlive: pid => pid === orphanPid })
    await expect(whileAlive.ensure('helperbot')).rejects.toThrow(/still held by an earlier browser/)
    expect(spawned).toHaveLength(1)

    // Once it is gone, the same profile (and its sign-ins) is used again.
    const afterCrash = createAgentBrowserManager({ seeyouraiHome: home, spawn, log: () => {}, isAlive: () => false })
    await afterCrash.ensure('helperbot')
    expect(spawned).toHaveLength(2)
    const [orphan, replacement] = spawned
    expect(replacement!.profileDir).toBe(orphan!.profileDir)
    expect(replacement!.profileDir).toBe(join(browserProfileDir(home, 'helperbot'), 'profile'))
    expect(orphan!.killed).toBe(false)

    await afterCrash.stopAll()
    expect(existsSync(join(browserProfileDir(home, 'helperbot'), 'active'))).toBe(false)
  })

  test('a takeover closes the open agent connection, and a new one is refused until hand back', async () => {
    const seen: string[] = []
    const chrome = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      idleTimeout: 0,
      fetch(req, server) {
        if (server.upgrade(req)) return
        return new Response('', { status: 426 })
      },
      websocket: {
        message(ws, msg) {
          const text = typeof msg === 'string' ? msg : Buffer.from(msg).toString('utf8')
          seen.push(text)
          const id = (JSON.parse(text) as { id: number }).id
          ws.send(JSON.stringify({ id, result: { forwarded: true } }))
        },
      },
    })
    chrome.unref?.()
    let resolveExit!: (code: number) => void
    const mgr = createAgentBrowserManager({
      seeyouraiHome: makeTemp(),
      spawn: async () => ({
        wsEndpoint: `ws://127.0.0.1:${chrome.port}/devtools/browser/helperbot`,
        exited: new Promise<number>(r => { resolveExit = r }),
        kill: () => resolveExit(0),
      }),
      log: () => {},
    })
    let agent: WebSocket | undefined
    try {
      const started = await mgr.ensure('helperbot')
      expect(started.wsEndpoint).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[0-9a-f-]{36}$/)
      expect(started.wsEndpoint).not.toContain(String(chrome.port))

      agent = new WebSocket(started.wsEndpoint)
      await new Promise<void>((resolve, reject) => {
        agent!.addEventListener('open', () => resolve(), { once: true })
        agent!.addEventListener('error', () => reject(new Error('agent socket failed')), { once: true })
      })
      const next = () => new Promise<unknown>(resolve => {
        agent!.addEventListener('message', ev => resolve(JSON.parse(String(ev.data))), { once: true })
      })

      agent.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: '1' } }))
      expect(await next()).toEqual({ id: 1, result: { forwarded: true } })
      expect(seen).toHaveLength(1)

      const closed = new Promise<void>(resolve => agent!.addEventListener('close', () => resolve(), { once: true }))
      mgr.setOwnerControlled('helperbot', true)
      await closed

      agent = new WebSocket(started.wsEndpoint)
      await new Promise<void>((resolve, reject) => {
        agent!.addEventListener('open', () => resolve(), { once: true })
        agent!.addEventListener('error', () => reject(new Error('agent socket failed')), { once: true })
      })
      agent.send(JSON.stringify({ id: 2, method: 'Input.dispatchMouseEvent', params: { type: 'mousePressed', x: 1, y: 1 } }))
      expect(await next()).toEqual({ id: 2, error: { code: -32000, message: OWNER_USING_BROWSER } })
      expect(seen).toHaveLength(1)

      mgr.setOwnerControlled('helperbot', false)
      agent.send(JSON.stringify({ id: 3, method: 'Runtime.evaluate', params: { expression: '2' } }))
      expect(await next()).toEqual({ id: 3, result: { forwarded: true } })
      expect(seen).toHaveLength(2)
    } finally {
      agent?.close()
      await mgr.stopAll()
      chrome.stop(true)
    }
  })
})
