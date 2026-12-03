// The web channel's server goes when the session that started it does, in either mode: a
// stale one would go on reading the threads and lose what it "delivers" to nobody (as the
// orphaned mail servers did).
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SERVER = join(import.meta.dir, '..', 'channels', 'web', 'server.ts')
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

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function until(pred: () => boolean, ms: number): Promise<boolean> {
  const end = performance.now() + ms
  while (!pred() && performance.now() < end) await Bun.sleep(100)
  return pred()
}

/**
 * A stand-in for Claude Code: starts the server and prints its pid. `inherit`: the server
 * reads the stdin this test holds, so only the parent's death can tell it.
 */
async function session(stdin: 'pipe' | 'inherit', env: Record<string, string> = {}) {
  const parent = join(home, 'parent.ts')
  writeFileSync(parent, `
    const p = Bun.spawn(['bun', ${JSON.stringify(SERVER)}], { stdin: ${JSON.stringify(stdin)}, stdout: 'ignore', stderr: 'pipe', env: process.env })
    console.log(p.pid)
    for await (const chunk of p.stderr) if (new TextDecoder().decode(chunk).includes('web channel: up')) console.log('up')
  `)
  const proc = Bun.spawn(['bun', parent], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'inherit',
    env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: join(home, 'bh'), BOT_NAME: 'pip', ...env },
  })
  started.push(proc.pid)
  let out = ''
  const reader = (async () => {
    for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) out += new TextDecoder().decode(chunk)
  })()
  expect(await until(() => out.includes('up'), 15_000)).toBe(true)
  const server = Number(out.split('\n')[0])
  started.push(server)
  expect(alive(server)).toBe(true)
  return { proc, server, reader }
}

test.each([
  ['plain mode', {}],
  ['inject mode', { BOT_CHANNEL_DELIVERY: 'inject' }],
])('%s: it exits when its session is killed, though its stdin stays open', async (_n, env) => {
  const { proc, server } = await session('inherit', env)
  proc.kill('SIGKILL')
  expect(await until(() => !alive(server), 12_000)).toBe(true)
}, 30_000)

test('plain mode: it exits when its stdin closes', async () => {
  const { proc, server } = await session('pipe')
  proc.kill('SIGKILL') // its end of the pipe goes with it
  expect(await until(() => !alive(server), 3_000)).toBe(true)
}, 30_000)
