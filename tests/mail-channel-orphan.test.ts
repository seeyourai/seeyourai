// The mail channel's server goes when the session that started it does. When a bot session
// dies, its mail server can survive, be reparented to launchd/init, and keep draining that
// bot's inbox: it moves each record into seen/ (the delivered receipt) and notifies a
// session that no longer exists, so the mail is silently lost. The server checks its parent
// every 5 s and exits once it has been reparented (channels/mail/server.ts).
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gone, goneSoon, startOrphanable } from './channel-server.ts'
import { mkdtempSync } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, afterEach, beforeEach } = needs('ps')

const SERVER = 'channels/mail/server.ts'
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

test('it exits when its session is killed, though its stdin stays open', async () => {
  const mail = join(home, 'mail')
  for (const d of ['inbox', 'seen', 'failed']) mkdirSync(join(mail, 'pip', d), { recursive: true })
  const s = await startOrphanable(SERVER, 'held', { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: join(home, 'syai'), BOT_NAME: 'pip', BOT_MAIL_DIR: mail }, home)
  started.push(s.proc.pid, s.pid)
  // Up: it has written its presence heartbeat.
  await s.logged('mail: up as')
  expect(existsSync(join(mail, 'pip', 'presence.json'))).toBe(true)
  expect(gone(s.pid)).toBe(false)

  s.proc.kill('SIGKILL')
  await s.ended()
  expect(s.stderr()).toContain('is gone (reparented to')
  expect(await goneSoon(s.pid)).toBe(true)
})
