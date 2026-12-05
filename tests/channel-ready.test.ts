// What queued while a bot was down reaches it only after Claude Code has finished connecting.
// Claude Code drops a channel notification that arrives before its `initialized` (checked
// 2026-12-04 on Claude Code 2.1.337: no error on the server's side, nothing in the session),
// and by then the web line was marked read and the mail record was moved to seen/. So both
// servers hold their backlog until the client is ready (channels/delivery-gate.ts).
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildMail } from '../channels/mail/mail.ts'
import { startChannelServer, type ChannelServer } from './channel-server.ts'

let home: string
let server: ChannelServer | undefined

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-ready-'))
})
afterEach(async () => {
  await server?.stop()
  server = undefined
  rmSync(home, { recursive: true, force: true })
})

/** Starts a channel server as Claude Code would, but leaves the handshake to the test. */
function start(path: string, env: Record<string, string>) {
  server = startChannelServer(path, { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, BOT_NAME: 'pip', ...env })
  return server
}

describe('a message that queued while the bot was down', () => {
  test('web: held until the client is ready, then delivered', async () => {
    const threads = join(home, 'channels', 'pip', 'web', 'threads')
    mkdirSync(threads, { recursive: true })
    writeFileSync(join(threads, 'main.jsonl'), JSON.stringify({ direction: 'in', text: 'sent while you were down', id: 'aaaa1111', ts: '2026-01-01T00:00:00.000Z' }) + '\n')

    const s = start('channels/web/server.ts', {})
    // Up and watching, and answering: before this fix the backlog had already gone out (and been marked read) by now.
    await s.logged('web channel: up as')
    await s.initialize()
    expect(s.delivered()).toEqual([])
    expect(existsSync(join(home, 'channels', 'pip', 'web', '.server-state.json'))).toBe(false)

    s.initialized()
    await s.until(() => s.delivered().length, 'the backlog')
    expect(s.delivered()[0].content).toContain('sent while you were down')
  })

  test('mail: stays in the inbox until the client is ready, then delivered', async () => {
    const mailRoot = join(home, 'mail')
    const inbox = join(mailRoot, 'pip', 'inbox')
    mkdirSync(inbox, { recursive: true })
    const rec = buildMail({ from: 'fixture-peer', to: 'pip', subject: 'TEST-FIXTURE', body: 'TEST-FIXTURE-DO-NOT-ACT', conversationId: 'conv-ready' })
    writeFileSync(join(inbox, `1-${rec.id}.json`), JSON.stringify(rec))

    // A sweep every 5ms: by the time it has answered twice, one that ignored the gate would have taken it.
    const s = start('channels/mail/server.ts', { BOT_MAIL_DIR: mailRoot, CHANNEL_SWEEP_MS: '5' })
    await s.logged('mail: up as')
    await s.initialize()
    await s.settled()
    expect(s.delivered()).toEqual([])
    expect(readdirSync(inbox).filter(f => f.endsWith('.json'))).toHaveLength(1)

    s.initialized()
    await s.until(() => s.delivered().length, 'the backlog')
    expect(s.delivered()[0].meta.subject).toBe('TEST-FIXTURE')
    expect(readdirSync(inbox).filter(f => f.endsWith('.json'))).toHaveLength(0)
  })
})
