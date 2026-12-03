// The mail channel's server goes when the session that started it does. When a bot session
// dies, its mail server can survive, be reparented to launchd/init, and keep draining that
// bot's inbox: it moves each record into seen/ (the delivered receipt) and notifies a
// session that no longer exists, so the mail is silently lost. The server checks its parent
// every 5 s and exits once it has been reparented (channels/mail/server.ts).
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SERVER = join(import.meta.dir, '..', 'channels', 'mail', 'server.ts')
let home: string
const started: number[] = []

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-mail-orphan-'))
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

test('it exits when its session is killed, though its stdin stays open', async () => {
  const mail = join(home, 'mail')
  for (const d of ['inbox', 'seen', 'failed']) mkdirSync(join(mail, 'pip', d), { recursive: true })
  // A stand-in for Claude Code: starts the server on the stdin this test holds open, so only
  // the parent's death can tell it the session is gone, and prints its pid.
  const parent = join(home, 'parent.ts')
  writeFileSync(parent, `
    const p = Bun.spawn(['bun', ${JSON.stringify(SERVER)}], { stdin: 'inherit', stdout: 'ignore', stderr: 'ignore', env: process.env })
    console.log(p.pid)
    await p.exited
  `)
  const proc = Bun.spawn(['bun', parent], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'inherit',
    env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: join(home, 'syai'), BOT_NAME: 'pip', BOT_MAIL_DIR: mail },
  })
  started.push(proc.pid)
  let out = ''
  void (async () => {
    for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) out += new TextDecoder().decode(chunk)
  })()
  expect(await until(() => /^\d+\n/.test(out), 15_000)).toBe(true)
  const server = Number(out.split('\n')[0])
  started.push(server)
  // Up: it has written its presence heartbeat.
  expect(await until(() => existsSync(join(mail, 'pip', 'presence.json')), 15_000)).toBe(true)
  expect(alive(server)).toBe(true)

  proc.kill('SIGKILL')
  // One 5 s check interval, plus slack for a busy machine.
  expect(await until(() => !alive(server), 15_000)).toBe(true)
}, 45_000)
