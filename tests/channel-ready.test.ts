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

const ROOT = join(import.meta.dir, '..')
let home: string
let proc: ReturnType<typeof Bun.spawn> | undefined

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-ready-'))
})
afterEach(async () => {
  proc?.kill('SIGKILL')
  await proc?.exited
  proc = undefined
  rmSync(home, { recursive: true, force: true })
})

/** Starts a channel server as Claude Code would, but leaves the handshake to the test. */
function start(server: string, env: Record<string, string>) {
  const p = Bun.spawn(['bun', join(ROOT, server)], {
    env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, BOT_NAME: 'pip', CHANNEL_READY_SETTLE_MS: '1', ...env },
    stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
  })
  proc = p
  const sent: any[] = []
  let err = ''
  void (async () => {
    let buf = ''
    for await (const chunk of p.stdout) {
      buf += new TextDecoder().decode(chunk)
      const lines = buf.split('\n')
      buf = lines.pop()!
      for (const l of lines) if (l.trim()) sent.push(JSON.parse(l))
    }
  })()
  void (async () => {
    for await (const chunk of p.stderr) err += new TextDecoder().decode(chunk)
  })()
  const send = (o: object) => {
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
    p.stdin.flush()
  }
  const until = async (f: () => unknown) => {
    for (let i = 0; i < 200 && !f(); i++) await Bun.sleep(25)
    return Boolean(f())
  }
  return {
    until,
    stderr: () => err,
    delivered: () => sent.filter(m => m.method === 'notifications/claude/channel').map(m => m.params),
    handshake: () => {
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
      send({ method: 'notifications/initialized' })
    },
  }
}

describe('a message that queued while the bot was down', () => {
  test('web: held until the client is ready, then delivered', async () => {
    const threads = join(home, 'channels', 'pip', 'web', 'threads')
    mkdirSync(threads, { recursive: true })
    writeFileSync(join(threads, 'main.jsonl'), JSON.stringify({ direction: 'in', text: 'sent while you were down', id: 'aaaa1111', ts: '2026-01-01T00:00:00.000Z' }) + '\n')

    const s = start('channels/web/server.ts', {})
    // Up and watching: before this fix the backlog had already gone out (and been marked read) by now.
    expect(await s.until(() => s.stderr().includes('web channel: up as'))).toBe(true)
    expect(s.delivered()).toEqual([])
    expect(existsSync(join(home, 'channels', 'pip', 'web', '.server-state.json'))).toBe(false)

    s.handshake()
    expect(await s.until(() => s.delivered().length)).toBe(true)
    expect(s.delivered()[0].content).toContain('sent while you were down')
  }, 20_000)

  test('mail: stays in the inbox until the client is ready, then delivered', async () => {
    const mailRoot = join(home, 'mail')
    const inbox = join(mailRoot, 'pip', 'inbox')
    mkdirSync(inbox, { recursive: true })
    const rec = buildMail({ from: 'fixture-peer', to: 'pip', subject: 'TEST-FIXTURE', body: 'TEST-FIXTURE-DO-NOT-ACT', conversationId: 'conv-ready' })
    writeFileSync(join(inbox, `1-${rec.id}.json`), JSON.stringify(rec))

    const s = start('channels/mail/server.ts', { BOT_MAIL_DIR: mailRoot, BOT_MAIL_SWEEP_MS: '200' })
    expect(await s.until(() => s.stderr().includes('mail: up as'))).toBe(true)
    expect(s.delivered()).toEqual([])
    expect(readdirSync(inbox).filter(f => f.endsWith('.json'))).toHaveLength(1)

    s.handshake()
    expect(await s.until(() => s.delivered().length)).toBe(true)
    expect(s.delivered()[0].meta.subject).toBe('TEST-FIXTURE')
    expect(readdirSync(inbox).filter(f => f.endsWith('.json'))).toHaveLength(0)
  }, 20_000)
})
