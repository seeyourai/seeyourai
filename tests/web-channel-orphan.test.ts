// The web channel's server goes when the session that started it does, in either mode: a
// stale one would go on reading the threads and lose what it "delivers" to nobody (as the
// orphaned mail servers did).
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gone, goneSoon, startOrphanable } from './channel-server.ts'
import { mkdtempSync } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, afterEach, beforeEach } = needs('ps')

const SERVER = 'channels/web/server.ts'
let home: string
const started: number[] = []

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-web-orphan-'))
})
afterEach(() => {
  for (const pid of started.splice(0)) {
    // Only what is still ours: a pid that went may have been given to another process.
    const cmd = Bun.spawnSync(['ps', '-o', 'command=', '-p', String(pid)]).stdout.toString()
    if (!cmd.includes(SERVER) && !cmd.includes(home)) continue
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // gone meanwhile
    }
  }
  rmSync(home, { recursive: true, force: true })
})

/** A stand-in for Claude Code with the server as its child, up. */
async function session(stdin: 'pipe' | 'held', env: Record<string, string> = {}) {
  const s = await startOrphanable(SERVER, stdin, { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: join(home, 'bh'), BOT_NAME: 'pip', ...env }, home)
  started.push(s.proc.pid, s.pid)
  await s.logged('web channel: up')
  expect(gone(s.pid)).toBe(false)
  return s
}

test.each([
  ['plain mode', {}],
  ['inject mode', { BOT_CHANNEL_DELIVERY: 'inject' }],
])('%s: it exits when its session is killed, though its stdin stays open', async (_n, env) => {
  const s = await session('held', env)
  s.proc.kill('SIGKILL')
  await s.ended()
  expect(s.stderr()).toContain('is gone (reparented to')
  expect(await goneSoon(s.pid)).toBe(true)
})

test('plain mode: it exits when its stdin closes', async () => {
  // The parent check is set to an hour: both ways out are real, and with the 20ms default the
  // check can win the race against the end of stdin (seen on Linux CI), which would pass or fail
  // this test by luck. Here only the end of its input can end it.
  const s = await session('pipe', { CHANNEL_ORPHAN_CHECK_MS: '3600000' })
  s.proc.kill('SIGKILL') // its end of the pipe goes with it
  await s.ended()
  expect(s.stderr()).not.toContain('is gone') // the end of its input told it, not the check
  expect(await goneSoon(s.pid)).toBe(true)
})
