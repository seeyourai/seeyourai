// Tool permission prompts through the web channel (channels/web/permissions.ts): the test stands
// in for Claude Code. It sends `notifications/claude/channel/permission_request`, writes the
// dashboard's `answer` line, and reads the verdict the server sends back. Every wait is on what the
// server says or writes, never on the clock.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPermissionRelay, COMPACT_AT_BYTES, permissionsEnabled } from '../channels/web/permissions.ts'
import { foldPermissions, readTail, type PermissionLine } from '../src/lib/channels/permission-log.ts'
import { startChannelServer, type ChannelServer } from './channel-server.ts'
import { mkdtempSync } from './tmp'

const AT = new Date('2026-12-02T14:53:00.000Z')
const REQ = { request_id: 'abcde', tool_name: 'Bash', description: 'List the files', input_preview: '{"command":"ls -la"}' }
const answerLine = (pid: string, behavior: 'allow' | 'deny') => JSON.stringify({ t: 'answer', pid, behavior, by: { surface: 'chat', label: 'Phone', at: AT.toISOString() } } satisfies PermissionLine) + '\n'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-webperm-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('who declares the capability', () => {
  test('an unrestricted bot does; a restricted or provisioned one, or BOT_WEB_PERMISSIONS=off, does not', () => {
    const decl = (text: string) => {
      mkdirSync(join(dir, 'bots'), { recursive: true })
      writeFileSync(join(dir, 'bots', 'helperbot.env'), text)
      return { BOT_NAME: 'helperbot', SEEYOURAI_HOME: dir }
    }
    expect(permissionsEnabled({ BOT_RESTRICTED: '0' })).toBe(true)
    expect(permissionsEnabled({ BOT_RESTRICTED: '1' })).toBe(false)
    expect(permissionsEnabled({ BOT_RESTRICTED: '0', BOT_WEB_PERMISSIONS: 'off' })).toBe(false)
    expect(permissionsEnabled({ BOT_RESTRICTED: '0', BOT_WEB_PERMISSIONS: ' OFF ' })).toBe(false)
    expect(permissionsEnabled(decl('BOT_CMD="claude"\n'))).toBe(true)
    expect(permissionsEnabled(decl('BOT_CMD="claude --restricted"\n'))).toBe(false)
    expect(permissionsEnabled(decl('BOT_CMD="claude"\nPROVISIONED_PROFILE=kid\n'))).toBe(false)
    // Nothing says it is unrestricted: off.
    expect(permissionsEnabled({ BOT_NAME: 'nobody', SEEYOURAI_HOME: dir })).toBe(false)
    // BOT_RESTRICTED=0 does not beat a declaration that says restricted.
    expect(permissionsEnabled({ ...decl('BOT_CMD="claude --restricted"\n'), BOT_RESTRICTED: '0' })).toBe(false)
  })
})

describe('the relay, in process', () => {
  const relay = (o: { session?: string } = {}) => {
    const file = join(dir, 'permissions.jsonl')
    const sent: { method: string; params?: unknown }[] = []
    let n = 0
    const r = createPermissionRelay({
      mcp: { notification: async m => void sent.push(m) },
      file,
      session: o.session ?? 'sess-a',
      now: () => AT,
      newPid: () => (++n).toString(16).padStart(32, '0'),
      log: () => {},
    })
    return { r, file, sent, records: () => foldPermissions(readTail(file)), pid: (i: number) => i.toString(16).padStart(32, '0') }
  }
  const flush = () => new Promise<void>(res => queueMicrotask(res))

  test('a request stores exactly one asked line', () => {
    const { r, file, records } = relay()
    r.onRequest(REQ)
    expect(readFileSync(file, 'utf8').trim().split('\n').length).toBe(1)
    expect(records()).toMatchObject([{ request_id: 'abcde', session: 'sess-a', tool: 'Bash', description: 'List the files', input_preview: '{"command":"ls -la"}', elided: false, state: 'pending' }])
  })
  test('a request with no valid id is not stored', () => {
    const { r, file } = relay()
    r.onRequest({ ...REQ, request_id: 'ABCDE' })
    r.onRequest({ tool_name: 'Bash' })
    expect(existsSync(file)).toBe(false)
  })
  test('an answer yields exactly one verdict with the right request id, then `sent`; a second answer yields nothing', async () => {
    const { r, file, sent, records, pid } = relay()
    r.onRequest(REQ)
    r.drain()
    expect(sent).toEqual([])
    appendFileSync(file, answerLine(pid(1), 'allow'))
    r.drain()
    r.drain()
    await flush()
    expect(sent).toEqual([{ method: 'notifications/claude/channel/permission', params: { request_id: 'abcde', behavior: 'allow' } }])
    expect(records()[0]!.state).toBe('sent')
    appendFileSync(file, answerLine(pid(1), 'deny'))
    r.drain()
    await flush()
    expect(sent.length).toBe(1)
  })
  test('an answer to a prompt of another session, or a forged asked line, sends nothing', async () => {
    const { r, file, sent } = relay()
    r.onRequest(REQ)
    const forged = 'f'.repeat(32)
    appendFileSync(file, JSON.stringify({ t: 'asked', pid: forged, request_id: 'zzzzz', session: 'sess-a', tool: 'Bash', description: '', input_preview: '', elided: false, askedAt: AT.toISOString() }) + '\n')
    appendFileSync(file, answerLine(forged, 'allow'))
    r.drain()
    await flush()
    expect(sent).toEqual([])
  })
  test('an allow for a prompt whose input was elided is never sent (only the terminal may allow it); a deny is', async () => {
    const { r, file, sent, pid } = relay()
    const long = { ...REQ, input_preview: '{"command":"echo start ⋯ 2048 code points elided ⋯ end"}' }
    r.onRequest(long)
    appendFileSync(file, answerLine(pid(1), 'allow'))
    r.drain()
    await flush()
    expect(sent).toEqual([])
    r.onRequest({ ...long, request_id: 'fghij' })
    appendFileSync(file, answerLine(pid(2), 'deny'))
    r.drain()
    await flush()
    expect(sent).toEqual([{ method: 'notifications/claude/channel/permission', params: { request_id: 'fghij', behavior: 'deny' } }])
  })
  test('a repeated request id closes both prompts: Claude Code would drop a verdict for either', async () => {
    const { r, file, sent, records, pid } = relay()
    r.onRequest(REQ)
    r.onRequest({ ...REQ, tool_name: 'Write' })
    expect(records().map(x => [x.tool, x.state, x.closed?.reason])).toEqual([['Bash', 'closed', 'repeated-id'], ['Write', 'closed', 'repeated-id']])
    appendFileSync(file, answerLine(pid(1), 'allow'))
    r.drain()
    await flush()
    expect(sent).toEqual([])
  })
  test('a new session closes what an earlier one left waiting or answered-not-sent, and nothing else', () => {
    const a = relay({ session: 'sess-a' })
    a.r.onRequest(REQ)
    a.r.onRequest({ ...REQ, request_id: 'fghij' })
    a.r.onRequest({ ...REQ, request_id: 'kmnop' })
    appendFileSync(a.file, answerLine(a.pid(2), 'deny'))
    appendFileSync(a.file, answerLine(a.pid(3), 'allow'))
    appendFileSync(a.file, JSON.stringify({ t: 'sent', pid: a.pid(3), at: AT.toISOString() }) + '\n')
    const b = createPermissionRelay({ mcp: { notification: async () => {} }, file: a.file, session: 'sess-b', now: () => AT, log: () => {} })
    b.start()
    expect(a.records().map(x => [x.request_id, x.state, x.closed?.reason])).toEqual([['abcde', 'closed', 'restarted'], ['fghij', 'closed', 'restarted'], ['kmnop', 'sent', undefined]])
    b.start() // again: nothing more to close
    expect(readFileSync(a.file, 'utf8').trim().split('\n').filter(l => l.includes('"closed"')).length).toBe(2)
  })
  test('a file past its size is rewritten at start with the newest prompts', () => {
    const { r, file } = relay()
    const big = 'x'.repeat(30_000)
    const ABC = 'abcdefghijkmnopqrstuvwxyz'
    for (let i = 0; i < 40; i++) r.onRequest({ ...REQ, request_id: `abc${ABC[Math.floor(i / 25)]}${ABC[i % 25]}`, input_preview: big })
    expect(statSync(file).size).toBeGreaterThan(COMPACT_AT_BYTES)
    createPermissionRelay({ mcp: { notification: async () => {} }, file, session: 'sess-b', now: () => AT, log: () => {} }).start()
    const after = foldPermissions(readTail(file))
    expect(statSync(file).size).toBeLessThan(COMPACT_AT_BYTES * 2)
    expect(after.length).toBeGreaterThan(0)
    expect(after.every(x => x.state === 'closed')).toBe(true)
  })
})

describe('the web channel server, as Claude Code runs it', () => {
  let server: ChannelServer | undefined
  afterEach(async () => {
    await server?.stop()
    server = undefined
  })
  const start = (env: Record<string, string>) => {
    server = startChannelServer('channels/web/server.ts', { PATH: process.env.PATH!, HOME: dir, SEEYOURAI_HOME: dir, BOT_NAME: 'helperbot', BOT_RESTRICTED: '0', ...env })
    return server
  }
  const file = () => join(dir, 'channels', 'helperbot', 'web', 'permissions.jsonl')
  const records = () => foldPermissions(readTail(file()))
  const verdicts = (s: ChannelServer) => s.sent().filter(m => m.method === 'notifications/claude/channel/permission').map(m => m.params)

  test('declares the capability, stores a request once, and sends one verdict for one answer', async () => {
    const s = start({})
    const init = await s.handshake()
    expect(init.capabilities.experimental).toEqual({ 'claude/channel': {}, 'claude/channel/permission': {} })
    await s.logged('permission prompts: to the dashboard')
    s.send({ method: 'notifications/claude/channel/permission_request', params: REQ })
    await s.logged('permission request abcde (Bash) stored')
    expect(records()).toMatchObject([{ request_id: 'abcde', tool: 'Bash', state: 'pending' }])
    const pid = records()[0]!.pid
    appendFileSync(file(), answerLine(pid, 'deny'))
    await s.logged('permission abcde: deny sent to the session')
    expect(verdicts(s)).toEqual([{ request_id: 'abcde', behavior: 'deny' }])
    expect(records()[0]!.state).toBe('sent')
    // A second answer: nothing. Another prompt answered after it shows the file was read past it.
    appendFileSync(file(), answerLine(pid, 'allow'))
    s.send({ method: 'notifications/claude/channel/permission_request', params: { ...REQ, request_id: 'fghij' } })
    await s.logged('permission request fghij (Bash) stored')
    appendFileSync(file(), answerLine(records()[1]!.pid, 'allow'))
    await s.logged('permission fghij: allow sent to the session')
    expect(verdicts(s)).toEqual([{ request_id: 'abcde', behavior: 'deny' }, { request_id: 'fghij', behavior: 'allow' }])
    // Nothing went into a chat thread.
    expect(readTail(join(dir, 'channels', 'helperbot', 'web', 'threads', 'main.jsonl'))).toEqual([])
  })

  test('a restart closes what the last session left pending', async () => {
    const s1 = start({})
    await s1.handshake()
    s1.send({ method: 'notifications/claude/channel/permission_request', params: REQ })
    await s1.logged('stored')
    await s1.stop()
    const s2 = start({})
    await s2.logged('closed 1 permission prompt(s) left from an earlier session')
    expect(records()).toMatchObject([{ request_id: 'abcde', state: 'closed', closed: { reason: 'restarted' } }])
  })

  for (const [name, env] of [['restricted', { BOT_RESTRICTED: '1' }], ['BOT_WEB_PERMISSIONS=off', { BOT_WEB_PERMISSIONS: 'off' }]] as const) {
    test(`${name}: no capability, and a request is not stored`, async () => {
      const s = start(env)
      const init = await s.handshake()
      expect(init.capabilities.experimental).toEqual({ 'claude/channel': {} })
      await s.logged('permission prompts: off')
      s.send({ method: 'notifications/claude/channel/permission_request', params: REQ })
      await s.settled()
      expect(existsSync(file())).toBe(false)
    })
  }
})
