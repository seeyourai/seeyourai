// Back-online ping dedup: a start nobody planned (no marker) pings even
// inside the anti-spam cooldown (boot-online.test.ts has the planned ones), a genuine crash loop must still be throttled,
// and every suppression must leave a log line. Otherwise a deploy
// restart landing inside a self-restart's 15-min cooldown loses its ping —
// and "no ping" gets misread as "no restart".
import { test, expect, describe, beforeEach, afterEach } from 'bun:test'
import { rm, readFile, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decideOnlinePing } from '../src/session/back-online.ts'
import { launchFastExitsPath, readLaunchFastExits } from '../src/session/fast-exits.ts'
import type { BotContext } from '../src/agents/config.ts'
import { mkdtemp } from './tmp'

let dir: string
let ctx: BotContext
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'syai-ping-'))
  ctx = { stateDir: dir, logFile: join(dir, 'watchdog.log') } as BotContext
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const setFastExits = (n: number) => writeFile(launchFastExitsPath(dir), `${n}\n`)
const setRecentPing = () => writeFile(join(dir, 'last_online_ping'), `${new Date().toISOString()}\n`)

describe('readLaunchFastExits', () => {
  test('absent → 0 (fail toward pinging)', async () => {
    expect(await readLaunchFastExits(ctx)).toBe(0)
  })
  test('reads the watchdog-written count', async () => {
    await setFastExits(4)
    expect(await readLaunchFastExits(ctx)).toBe(4)
  })
})

describe('decideOnlinePing', () => {
  test('deliberate restart (fastExits=0) pings EVEN inside the cooldown window', async () => {
    await setRecentPing() // a ping went out moments ago (e.g. a self-restart)
    await setFastExits(0) // ...but this launch is a fresh watchdog / healthy run
    const d = await decideOnlinePing(ctx, { boot: null })
    expect(d.ping).toBe(true) // <- the fix: the deploy restart still pings
    expect(d.suppressed).toBe(false)
  })

  test('crash loop (fastExits>0) inside the cooldown is throttled AND logged', async () => {
    await setRecentPing()
    await setFastExits(3)
    const d = await decideOnlinePing(ctx, { boot: null })
    expect(d.ping).toBe(false)
    expect(d.suppressed).toBe(true)
    // never invisible: a suppression leaves a log line naming the reason + count
    const log = await readFile(ctx.logFile, 'utf8')
    expect(log).toContain('suppressed')
    expect(log).toContain('crash-loop throttle')
    expect(log).toContain('#3')
  })

  test('crash loop with no recent ping still fires once (start of the streak)', async () => {
    await setFastExits(2) // in a loop, but nothing pinged recently
    const d = await decideOnlinePing(ctx, { boot: null })
    expect(d.ping).toBe(true)
    expect(d.suppressed).toBe(false)
    // and it stamped the marker, so the NEXT loop relaunch is throttled
    await setFastExits(3)
    const d2 = await decideOnlinePing(ctx, { boot: null })
    expect(d2.ping).toBe(false)
    expect(d2.suppressed).toBe(true)
  })

  test('deliberate ping stamps the marker so an immediate following crash loop is deduped', async () => {
    await setFastExits(0)
    expect((await decideOnlinePing(ctx, { boot: null })).ping).toBe(true) // pings + stamps
    await stat(join(dir, 'last_online_ping')) // marker exists now
    await setFastExits(1) // a crash loop begins right after
    const d = await decideOnlinePing(ctx, { boot: null })
    expect(d.ping).toBe(false) // deduped against the deliberate ping
    expect(d.suppressed).toBe(true)
  })

  test('two deliberate restarts back-to-back both ping (no wall-clock suppression)', async () => {
    await setFastExits(0)
    expect((await decideOnlinePing(ctx, { boot: null })).ping).toBe(true)
    await setFastExits(0) // operator bounces it again immediately (fresh watchdog)
    expect((await decideOnlinePing(ctx, { boot: null })).ping).toBe(true) // still pings — this is what the operator needs
  })
})
