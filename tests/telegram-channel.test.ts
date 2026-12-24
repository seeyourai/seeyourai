// seeyourai's own Telegram channel (channels/telegram), run in-process against a FAKE Bot API:
// fetch, clock, stdio and the process table are all handed in. Nothing here talks to Telegram,
// and no real token is ever used (a second poller on a live token would take over that bot).
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startTelegramChannel, chunk, CONFLICT_ALERT_AFTER, SERVICE_WATCH_WAIT_MS, type TelegramChannel } from '../channels/telegram/telegram.ts'
import { tokenLockPath, tryTokenLock, releaseTokenLock, isTelegramServerCommand, isTelegramPluginCommand, isServiceWatchCommand, type ProcessProbe } from '../channels/telegram/poller-lock.ts'
import { formatPermissionPrompt, permissionChats } from '../channels/telegram/permissions.ts'
import type { Update } from '../channels/telegram/bot-api.ts'
import { mkdtempSync } from './tmp'

const TOKEN = '123456:TEST-not-a-real-token'
const ADMIN = '1001'
const FRIEND = '1002'
const STRANGER = '1003'
const GROUP = '-2001'
const ROOT = 'http://fake-bot-api.invalid'

/** Resolves on the next macrotask: lets queued promise work run. Not a timed wait. */
const tick = () => new Promise<void>(r => setImmediate(r))

interface Call { method: string; params: Record<string, any> }

/** A fake Bot API: records every call, long-polls getUpdates until an update is pushed, and
 *  answers getUpdates from `scripted` first (e.g. 409s). */
function fakeBotApi() {
  const calls: Call[] = []
  const watchers: (() => void)[] = []
  let queue: Update[] = []
  let wakePoll: (() => void) | null = null
  const scripted: Array<{ error_code: number; description: string }> = []
  const files = new Map<string, Uint8Array>()
  let fileInfo: Record<string, { file_path?: string; file_unique_id?: string }> = {}
  let nextId = 500

  const changed = () => watchers.splice(0).forEach(w => w())
  const ok = (result: unknown) => Response.json({ ok: true, result })

  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(url).pathname
    const file = /^\/file\/bot[^/]+\/(.+)$/.exec(path)
    if (file) {
      const bytes = files.get(file[1]!)
      return bytes ? new Response(bytes) : new Response('not found', { status: 404 })
    }
    expect(path.startsWith(`/bot${TOKEN}/`)).toBe(true)
    const method = path.split('/').pop()!
    let params: Record<string, any> = {}
    if (typeof init?.body === 'string') params = JSON.parse(init.body)
    else if (init?.body instanceof FormData) {
      for (const [k, v] of init.body.entries()) params[k] = typeof v === 'string' ? v : { upload: (v as File).name, size: (v as File).size }
    }
    calls.push({ method, params })
    changed()
    switch (method) {
      case 'getMe':
        return ok({ id: 1, is_bot: true, username: 'helper_bot' })
      case 'getUpdates': {
        const err = scripted.shift()
        if (err) return Response.json({ ok: false, ...err }, { status: err.error_code })
        while (!queue.length) {
          await new Promise<void>((resolve, reject) => {
            wakePoll = resolve
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          })
        }
        const out = queue
        queue = []
        return ok(out)
      }
      case 'sendMessage':
      case 'sendPhoto':
      case 'sendDocument':
        return ok({ message_id: nextId++, date: 0, chat: { id: Number(params.chat_id), type: 'private' } })
      case 'getFile':
        return ok({ file_id: params.file_id, ...fileInfo[params.file_id] })
      case 'editMessageText':
        return ok({ message_id: Number(params.message_id), date: 0, chat: { id: Number(params.chat_id), type: 'private' } })
      default:
        return ok(true)
    }
  }

  let updateId = 1
  return {
    calls,
    scripted,
    files,
    setFile(id: string, info: { file_path?: string; file_unique_id?: string }) {
      fileInfo = { ...fileInfo, [id]: info }
    },
    fetch,
    push(u: Omit<Update, 'update_id'>) {
      queue.push({ update_id: updateId++, ...u })
      wakePoll?.()
    },
    named: (m: string) => calls.filter(c => c.method === m),
    /** Resolves with the first call (already made or future) that matches. */
    async waitFor(pred: (c: Call) => boolean, from = 0): Promise<Call> {
      for (;;) {
        const hit = calls.slice(from).find(pred)
        if (hit) return hit
        await new Promise<void>(r => watchers.push(r))
      }
    },
  }
}

/** The session's side of MCP: feed it lines, read what the server wrote. */
function fakeSession() {
  let onData: (chunk: string) => void = () => {}
  const sent: any[] = []
  const watchers: (() => void)[] = []
  return {
    sent,
    stdin: { on: (_e: 'data', fn: (c: Buffer | string) => void) => { onData = fn as (c: string) => void } },
    stdout: { write: (s: string) => { sent.push(JSON.parse(s)); watchers.splice(0).forEach(w => w()); return true }, once: () => {} },
    feed: (msg: object) => onData(JSON.stringify(msg) + '\n'),
    async waitFor(pred: (m: any) => boolean, from = 0): Promise<any> {
      for (;;) {
        const hit = sent.slice(from).find(pred)
        if (hit) return hit
        await new Promise<void>(r => watchers.push(r))
      }
    },
  }
}

/** An injected clock: now() is set by the test, and every sleep() waits until advance(). */
function fakeClock(start = 1_700_000_000_000) {
  let t = start
  const sleeping: { ms: number; wake: () => void }[] = []
  const watchers: (() => void)[] = []
  return {
    now: () => t,
    set: (ms: number) => { t = ms },
    slept: [] as number[],
    sleep(ms: number) {
      this.slept.push(ms)
      return new Promise<void>(wake => {
        sleeping.push({ ms, wake })
        watchers.splice(0).forEach(w => w())
      })
    },
    /** Waits for the next sleep() to start and returns its length. */
    async nextSleep(): Promise<number> {
      while (!sleeping.length) await new Promise<void>(r => watchers.push(r))
      return sleeping[0]!.ms
    },
    advance() {
      const s = sleeping.shift()
      if (s) { t += s.ms; s.wake() }
    },
  }
}

const dirs: string[] = []
const running: TelegramChannel[] = []
afterEach(async () => {
  for (const ch of running.splice(0)) await ch.stop()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

interface StartOpts {
  access?: Record<string, unknown>
  env?: Record<string, string | undefined>
  probe?: ProcessProbe
  pid?: number
  initialize?: boolean
  dir?: string
  api?: ReturnType<typeof fakeBotApi>
}

const nobodyElse: ProcessProbe = { alive: () => false, command: () => '', kill: () => {} }

async function start(o: StartOpts = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), 'syai-tg-'))
  if (!o.dir) dirs.push(dir)
  const stateDir = join(dir, 'state')
  mkdirSync(stateDir, { recursive: true })
  if (o.access) writeFileSync(join(stateDir, 'access.json'), JSON.stringify(o.access))
  const api = o.api ?? fakeBotApi()
  const session = fakeSession()
  const clock = fakeClock()
  const logs: string[] = []
  const ch = await startTelegramChannel({
    env: {
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_STATE_DIR: stateDir,
      TELEGRAM_LOCK_DIR: join(dir, 'locks'),
      TELEGRAM_CHAT_ID: ADMIN,
      BOT_NAME: 'helperbot',
      ...o.env,
    },
    fetch: api.fetch,
    apiRoot: ROOT,
    now: clock.now,
    sleep: ms => clock.sleep(ms),
    log: l => logs.push(l),
    stdin: session.stdin,
    stdout: session.stdout,
    pid: o.pid ?? 4242,
    probe: o.probe ?? nobodyElse,
    readySettleMs: 0,
    readyFallbackMs: 1_000_000_000,
  })
  running.push(ch)
  if (o.initialize !== false) {
    session.feed({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
    session.feed({ jsonrpc: '2.0', method: 'notifications/initialized' })
  }
  return { ch, api, session, clock, logs, dir, stateDir }
}

const dm = (from: string, text: string, extra: Record<string, unknown> = {}): Omit<Update, 'update_id'> => ({
  message: { message_id: 77, date: 1_700_000_000, chat: { id: Number(from), type: 'private' }, from: { id: Number(from), username: `user${from}` }, text, ...extra },
})
const inGroup = (from: string, text: string, extra: Record<string, unknown> = {}): Omit<Update, 'update_id'> => ({
  message: { message_id: 88, date: 1_700_000_000, chat: { id: Number(GROUP), type: 'supergroup' }, from: { id: Number(from), username: `user${from}` }, text, ...extra },
})
const isInbound = (m: any) => m.method === 'notifications/claude/channel'
const inbound = (session: ReturnType<typeof fakeSession>) => session.sent.filter(isInbound)
let callId = 100
async function callTool(session: ReturnType<typeof fakeSession>, name: string, args: Record<string, unknown>) {
  const id = callId++
  session.feed({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
  return (await session.waitFor(m => m.id === id)).result
}

const allowed = { dmPolicy: 'pairing', allowFrom: [ADMIN, FRIEND], groups: {}, pending: {} }

describe('delivery gate', () => {
  test('nothing is fetched from Telegram until Claude Code has finished connecting', async () => {
    const { api, session } = await start({ access: allowed, initialize: false })
    for (let i = 0; i < 5; i++) await tick()
    expect(api.calls).toEqual([])
    session.feed({ jsonrpc: '2.0', method: 'notifications/initialized' })
    await api.waitFor(c => c.method === 'getUpdates')
    expect(api.calls.slice(0, 2).map(c => c.method)).toEqual(['getMe', 'deleteWebhook'])
    api.push(dm(ADMIN, 'queued while it was starting'))
    expect((await session.waitFor(isInbound)).params.content).toBe('queued while it was starting')
  })
})

describe('inbound access', () => {
  test('an allowlisted DM is delivered with the plugin tag attributes, typing and the ack reaction', async () => {
    const { api, session } = await start({ access: { ...allowed, ackReaction: '👀' } })
    api.push(dm(ADMIN, 'hello'))
    const n = await session.waitFor(isInbound)
    expect(n.params).toEqual({
      content: 'hello',
      meta: { chat_id: ADMIN, message_id: '77', user: `user${ADMIN}`, user_id: ADMIN, ts: new Date(1_700_000_000_000).toISOString(), own_words: 'yes' },
    })
    expect(api.named('sendChatAction')[0]!.params).toEqual({ chat_id: ADMIN, action: 'typing' })
    expect(api.named('setMessageReaction')[0]!.params).toEqual({ chat_id: ADMIN, message_id: 77, reaction: [{ type: 'emoji', emoji: '👀' }] })
  })

  test('pairing: a stranger gets a code (twice at most), the code is saved, approval says Paired!', async () => {
    const { api, session, stateDir, clock, ch } = await start({ access: allowed })
    api.push(dm(STRANGER, 'hi'))
    const first = await api.waitFor(c => c.method === 'sendMessage' && c.params.chat_id === Number(STRANGER))
    const access = JSON.parse(readFileSync(join(stateDir, 'access.json'), 'utf8'))
    const [code, entry] = Object.entries(access.pending)[0] as [string, any]
    expect(first.params.text).toBe(`Pairing required — ask the agent's owner to run:\n\nseeyourai bot access helperbot pair ${code}`)
    expect(entry).toEqual({ senderId: STRANGER, chatId: STRANGER, createdAt: clock.now(), expiresAt: clock.now() + 3_600_000, replies: 1 })

    const sends = () => api.named('sendMessage').filter(c => c.params.chat_id === Number(STRANGER)).length
    api.push(dm(STRANGER, 'again'))
    await api.waitFor(c => c.method === 'sendMessage' && /^Still pending/.test(c.params.text))
    api.push(dm(STRANGER, 'and again'))
    api.push(dm(ADMIN, 'marker'))
    await session.waitFor(m => isInbound(m) && m.params.content === 'marker')
    expect(sends()).toBe(2) // the third is dropped silently
    expect(inbound(session).map(m => m.params.content)).toEqual(['marker'])

    // An hour later the code has expired and a new one is handed out.
    clock.set(clock.now() + 3_600_001)
    api.push(dm(STRANGER, 'later'))
    const fresh = await api.waitFor(c => c.method === 'sendMessage' && /^Pairing required/.test(c.params.text) && !c.params.text.endsWith(code), 0)
    expect(fresh.params.chat_id).toBe(Number(STRANGER))

    mkdirSync(join(stateDir, 'approved'), { recursive: true })
    writeFileSync(join(stateDir, 'approved', STRANGER), '')
    ch.checkApprovals()
    await api.waitFor(c => c.method === 'sendMessage' && c.params.text === 'Paired! Say hi to Claude.')
    for (let i = 0; i < 3 && existsSync(join(stateDir, 'approved', STRANGER)); i++) await tick()
    expect(existsSync(join(stateDir, 'approved', STRANGER))).toBe(false)
  })

  test('allowlist policy: a stranger is dropped without a reply; unknown keys in access.json survive a save', async () => {
    const { api, session, stateDir } = await start({ access: { ...allowed, dmPolicy: 'allowlist', someFutureSetting: { a: 1 } } })
    api.push(dm(STRANGER, 'let me in'))
    api.push(dm(ADMIN, 'marker'))
    await session.waitFor(m => isInbound(m) && m.params.content === 'marker')
    expect(inbound(session)).toHaveLength(1)
    expect(api.named('sendMessage')).toEqual([])
    expect(JSON.parse(readFileSync(join(stateDir, 'access.json'), 'utf8')).someFutureSetting).toEqual({ a: 1 })
  })

  test('pairing mode keeps unknown keys too when it saves a new code', async () => {
    const { api, stateDir } = await start({ access: { ...allowed, permissionChats: [ADMIN], someFutureSetting: 7 } })
    api.push(dm(STRANGER, 'hi'))
    await api.waitFor(c => c.method === 'sendMessage')
    const saved = JSON.parse(readFileSync(join(stateDir, 'access.json'), 'utf8'))
    expect([saved.someFutureSetting, saved.permissionChats, Object.keys(saved.pending).length]).toEqual([7, [ADMIN], 1])
  })

  test('groups: unknown group dropped; requireMention needs @bot, a reply to the bot, or a pattern; group allowFrom limits senders', async () => {
    const { api, session } = await start({
      access: { ...allowed, groups: { [GROUP]: { requireMention: true, allowFrom: [ADMIN, FRIEND] } }, mentionPatterns: ['^hey helper'] },
    })
    api.push({ message: { ...inGroup(ADMIN, 'other group').message!, chat: { id: -9999, type: 'group' } } })
    api.push(inGroup(ADMIN, 'no mention here'))
    api.push(inGroup(STRANGER, '@helper_bot let me in', { entities: [{ type: 'mention', offset: 0, length: 11 }] }))
    api.push(inGroup(ADMIN, '@helper_bot status?', { entities: [{ type: 'mention', offset: 0, length: 11 }] }))
    api.push(inGroup(FRIEND, 'thanks', { reply_to_message: { message_id: 1, date: 0, chat: { id: Number(GROUP), type: 'supergroup' }, from: { id: 1, username: 'helper_bot' } } }))
    api.push(inGroup(FRIEND, 'hey helper, lunch?'))
    await session.waitFor(m => isInbound(m) && m.params.content === 'hey helper, lunch?')
    expect(inbound(session).map(m => [m.params.content, m.params.meta.chat_id])).toEqual([
      ['@helper_bot status?', GROUP],
      ['thanks', GROUP],
      ['hey helper, lunch?', GROUP],
    ])
  })

  test('commands are DM-only and do not reach the session', async () => {
    const { api, session } = await start({ access: allowed })
    api.push(dm(ADMIN, '/status'))
    await api.waitFor(c => c.method === 'sendMessage' && c.params.text === `Paired as @user${ADMIN}.`)
    api.push(dm(ADMIN, '/start@other_bot'))
    api.push(dm(ADMIN, 'marker'))
    await session.waitFor(m => isInbound(m) && m.params.content === 'marker')
    // /start for another bot is not our command, so it is plain text.
    expect(inbound(session).map(m => m.params.content)).toEqual(['/start@other_bot', 'marker'])
  })
})

describe('outbound', () => {
  test('a long reply is chunked at 4096; reply_to threads only the first chunk by default', async () => {
    const { api, session } = await start({ access: allowed })
    const text = 'a'.repeat(9000)
    const r = await callTool(session, 'reply', { chat_id: ADMIN, text, reply_to: '77' })
    expect(r.content[0].text).toMatch(/^sent 3 parts \(ids: \d+, \d+, \d+\)$/)
    const sent = api.named('sendMessage')
    expect(sent.map(c => c.params.text.length)).toEqual([4096, 4096, 808])
    expect(sent.map(c => c.params.reply_parameters ?? null)).toEqual([{ message_id: 77 }, null, null])
  })

  test('chunkMode newline cuts at a paragraph, then a line, then a space', () => {
    const para = `${'x'.repeat(60)}\n\n${'y'.repeat(60)}`
    expect(chunk(para, 100, 'newline')).toEqual(['x'.repeat(60), 'y'.repeat(60)])
    expect(chunk(`${'x'.repeat(60)}\n${'y'.repeat(60)}`, 100, 'newline')).toEqual(['x'.repeat(60), 'y'.repeat(60)])
    expect(chunk('z'.repeat(250), 100, 'length')).toEqual(['z'.repeat(100), 'z'.repeat(100), 'z'.repeat(50)])
    expect(chunk('short', 100, 'newline')).toEqual(['short'])
  })

  test('replyToMode all and textChunkLimit are read from access.json', async () => {
    const { api, session } = await start({ access: { ...allowed, replyToMode: 'all', textChunkLimit: 10 } })
    await callTool(session, 'reply', { chat_id: ADMIN, text: 'x'.repeat(25), reply_to: '5' })
    expect(api.named('sendMessage').map(c => [c.params.text.length, c.params.reply_parameters?.message_id])).toEqual([[10, 5], [10, 5], [5, 5]])
  })

  test('files: an image goes as a photo, anything else as a document; channel state is refused', async () => {
    const { api, session, dir, stateDir } = await start({ access: allowed })
    const png = join(dir, 'pic.png')
    const txt = join(dir, 'notes.txt')
    writeFileSync(png, 'PNGDATA')
    writeFileSync(txt, 'hello')
    const r = await callTool(session, 'reply', { chat_id: ADMIN, text: 'see attached', files: [png, txt] })
    expect(r.content[0].text).toMatch(/^sent 3 parts/)
    expect(api.named('sendPhoto')[0]!.params).toEqual({ chat_id: ADMIN, photo: { upload: 'pic.png', size: 7 } })
    expect(api.named('sendDocument')[0]!.params).toEqual({ chat_id: ADMIN, document: { upload: 'notes.txt', size: 5 } })

    writeFileSync(join(stateDir, '.env'), `TELEGRAM_BOT_TOKEN=${TOKEN}\n`)
    const refused = await callTool(session, 'reply', { chat_id: ADMIN, text: 'x', files: [join(stateDir, '.env')] })
    expect([refused.isError, refused.content[0].text]).toEqual([true, `reply failed: refusing to send channel state: ${join(stateDir, '.env')}`])
  })

  test('reply, react and edit only reach allowlisted chats', async () => {
    const { api, session } = await start({ access: allowed })
    const r = await callTool(session, 'reply', { chat_id: STRANGER, text: 'hi' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toContain(`seeyourai bot access helperbot add ${STRANGER}`)
    expect((await callTool(session, 'react', { chat_id: ADMIN, message_id: '9', emoji: '👍' })).content[0].text).toBe('reacted')
    expect((await callTool(session, 'edit_message', { chat_id: ADMIN, message_id: '9', text: 'v2' })).content[0].text).toBe('edited (id: 9)')
    expect(api.named('setMessageReaction')[0]!.params).toEqual({ chat_id: ADMIN, message_id: 9, reaction: [{ type: 'emoji', emoji: '👍' }] })
    expect(api.named('editMessageText')[0]!.params).toEqual({ chat_id: ADMIN, message_id: 9, text: 'v2' })
  })

  test('the four tools keep the plugin names', async () => {
    const { session } = await start({ access: allowed })
    session.feed({ jsonrpc: '2.0', id: 'list', method: 'tools/list' })
    const list = await session.waitFor(m => m.id === 'list')
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(['reply', 'react', 'download_attachment', 'edit_message'])
    // Same reply shape as the stock plugin (plus format), so an agent's instructions keep working after a switch.
    const reply = list.result.tools.find((t: { name: string }) => t.name === 'reply')
    expect(Object.keys(reply.inputSchema.properties).sort()).toEqual(['chat_id', 'files', 'format', 'reply_to', 'text'])
    expect(reply.inputSchema.required).toEqual(['chat_id', 'text'])
  })
})

describe('attachments', () => {
  test('download_attachment saves the file into the state inbox and returns its path', async () => {
    const { api, session, stateDir, clock } = await start({ access: allowed })
    api.setFile('DOC1', { file_path: 'documents/file_9.pdf', file_unique_id: 'uniq9' })
    api.files.set('documents/file_9.pdf', new TextEncoder().encode('%PDF-1.4 demo'))
    const r = await callTool(session, 'download_attachment', { file_id: 'DOC1' })
    const path = r.content[0].text
    expect(path).toBe(join(stateDir, 'inbox', `${clock.now()}-uniq9.pdf`))
    expect(readFileSync(path, 'utf8')).toBe('%PDF-1.4 demo')
  })

  test('a document arrives as attachment meta, to be downloaded on request', async () => {
    const { api, session } = await start({ access: allowed })
    api.push(dm(ADMIN, '', { text: undefined, document: { file_id: 'DOC2', file_unique_id: 'u2', file_size: 12, file_name: 'plan<x>.pdf', mime_type: 'application/pdf' } }))
    const n = await session.waitFor(isInbound)
    expect(n.params.content).toBe('(document: plan_x_.pdf)')
    expect(n.params.meta).toMatchObject({ attachment_kind: 'document', attachment_file_id: 'DOC2', attachment_size: '12', attachment_mime: 'application/pdf', attachment_name: 'plan_x_.pdf' })
  })

  test('a photo is downloaded (largest size) and given as image_path', async () => {
    const { api, session, stateDir } = await start({ access: allowed })
    api.setFile('BIG', { file_path: 'photos/p.jpg' })
    api.files.set('photos/p.jpg', new TextEncoder().encode('JPEG'))
    api.push(dm(ADMIN, '', { text: undefined, caption: 'look', photo: [{ file_id: 'SMALL', file_unique_id: 's' }, { file_id: 'BIG', file_unique_id: 'b' }] }))
    const n = await session.waitFor(isInbound)
    expect(n.params.content).toBe('look')
    expect(n.params.meta.image_path.startsWith(join(stateDir, 'inbox'))).toBe(true)
    expect(readFileSync(n.params.meta.image_path, 'utf8')).toBe('JPEG')
    expect(api.named('getFile').map(c => c.params.file_id)).toEqual(['BIG'])
  })
})

describe('permission prompts go to admins only, with context', () => {
  const bash = {
    request_id: 'abcde',
    tool_name: 'Bash',
    description: 'Run a shell command',
    input_preview: JSON.stringify({ command: 'rm -rf ./build', description: 'Clean the build folder' }),
  }
  const ask = (session: ReturnType<typeof fakeSession>, params = bash) =>
    session.feed({ jsonrpc: '2.0', method: 'notifications/claude/channel/permission_request', params })
  const isVerdict = (m: any) => m.method === 'notifications/claude/channel/permission'

  test('the prompt goes to the bot\'s admin chat and not to everyone on the allowlist, and says who, why and what', async () => {
    const { api, session } = await start({ access: allowed })
    ask(session)
    const prompt = await api.waitFor(c => c.method === 'sendMessage')
    for (let i = 0; i < 3; i++) await tick()
    expect(api.named('sendMessage').map(c => c.params.chat_id)).toEqual([ADMIN])
    expect(prompt.params.text).toBe([
      '🔐 helperbot asks to use Bash',
      'Why: Run a shell command',
      'Why: Clean the build folder',
      '',
      'Command:',
      'rm -rf ./build',
      '',
      'Or reply "yes abcde" / "no abcde".',
    ].join('\n'))
    expect(prompt.params.reply_markup.inline_keyboard[0].map((b: { callback_data: string }) => b.callback_data)).toEqual(['perm:more:abcde', 'perm:allow:abcde', 'perm:deny:abcde'])
  })

  test('only an admin can answer: a friend\'s button is refused and their "yes abcde" is plain chat', async () => {
    const { api, session } = await start({ access: allowed })
    ask(session)
    await api.waitFor(c => c.method === 'sendMessage')
    const msg = { message_id: 600, date: 0, chat: { id: Number(FRIEND), type: 'private' as const }, text: 'prompt' }
    api.push({ callback_query: { id: 'cb1', from: { id: Number(FRIEND) }, data: 'perm:allow:abcde', message: msg } })
    await api.waitFor(c => c.method === 'answerCallbackQuery' && c.params.callback_query_id === 'cb1')
    expect(api.named('answerCallbackQuery')[0]!.params.text).toBe('Not authorized.')

    api.push(dm(FRIEND, 'yes abcde'))
    expect((await session.waitFor(isInbound)).params.content).toBe('yes abcde')

    api.push({ callback_query: { id: 'cb2', from: { id: Number(ADMIN) }, data: 'perm:allow:abcde', message: { ...msg, chat: { id: Number(ADMIN), type: 'private' } } } })
    expect((await session.waitFor(isVerdict)).params).toEqual({ request_id: 'abcde', behavior: 'allow' })
    expect(session.sent.filter(isVerdict)).toHaveLength(1)
    await api.waitFor(c => c.method === 'editMessageText' && c.params.text === 'prompt\n\n✅ Allowed')

    const before = session.sent.length
    api.push(dm(ADMIN, 'no fghij'))
    expect((await session.waitFor(isVerdict, before)).params).toEqual({ request_id: 'fghij', behavior: 'deny' })
  })

  test('See more shows the full input to an admin', async () => {
    const { api, session } = await start({ access: allowed })
    ask(session)
    await api.waitFor(c => c.method === 'sendMessage')
    api.push({ callback_query: { id: 'cb3', from: { id: Number(ADMIN) }, data: 'perm:more:abcde', message: { message_id: 601, date: 0, chat: { id: Number(ADMIN), type: 'private' }, text: 'x' } } })
    const edit = await api.waitFor(c => c.method === 'editMessageText')
    expect(edit.params.text).toContain('🔐 Permission: Bash (helperbot)')
    expect(edit.params.text).toContain('"command": "rm -rf ./build"')
  })

  test('access.json permissionChats is the setting; no admin at all means no prompt on Telegram, said loudly', async () => {
    const a = await start({ access: { ...allowed, permissionChats: [FRIEND] } })
    ask(a.session)
    await a.api.waitFor(c => c.method === 'sendMessage')
    expect(a.api.named('sendMessage').map(c => c.params.chat_id)).toEqual([FRIEND])

    const b = await start({ access: allowed, env: { TELEGRAM_CHAT_ID: undefined } })
    ask(b.session)
    for (let i = 0; i < 5; i++) await tick()
    expect(b.api.named('sendMessage')).toEqual([])
    expect(b.logs.some(l => l.includes('permission request abcde (Bash) NOT sent to Telegram: no admin chat'))).toBe(true)
  })

  test('permissionChats(): setting, then the old permission-chats file, then the bot chat, then a lone allowlisted user; always paired', () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-perm-'))
    dirs.push(dir)
    const both = { allowFrom: [ADMIN, FRIEND] }
    expect(permissionChats({ ...both, permissionChats: [FRIEND, STRANGER] }, dir, { TELEGRAM_CHAT_ID: ADMIN })).toEqual([FRIEND])
    expect(permissionChats({ ...both, permissionChats: [] }, dir, { TELEGRAM_CHAT_ID: ADMIN })).toEqual([])
    expect(permissionChats(both, dir, { TELEGRAM_CHAT_ID: ADMIN })).toEqual([ADMIN])
    expect(permissionChats(both, dir, { TELEGRAM_ADMIN_CHAT_ID: FRIEND })).toEqual([FRIEND])
    expect(permissionChats(both, dir, { TELEGRAM_CHAT_ID: STRANGER })).toEqual([])
    expect(permissionChats({ allowFrom: [FRIEND] }, dir, {})).toEqual([FRIEND])
    writeFileSync(join(dir, 'permission-chats'), `${FRIEND}, ${STRANGER}\n`)
    expect(permissionChats(both, dir, { TELEGRAM_CHAT_ID: ADMIN })).toEqual([FRIEND])
  })

  test('the prompt reads a command out of a preview that was cut short, and names files for edits', () => {
    const cut = formatPermissionPrompt({ request_id: 'zzzzz', tool_name: 'Bash', description: 'Run', input_preview: '{"command":"git push --force origin main","descr' }, undefined)
    expect(cut).toContain('🔐 Asking to use Bash\nWhy: Run\n\nCommand:\ngit push --force origin main\n')
    const edit = formatPermissionPrompt({ request_id: 'zzzzz', tool_name: 'Write', description: '', input_preview: JSON.stringify({ file_path: '/srv/app/config.yml', content: 'x' }) }, 'demo')
    expect(edit).toContain('File:\n/srv/app/config.yml')
    const long = formatPermissionPrompt({ request_id: 'zzzzz', tool_name: 'Bash', description: '', input_preview: JSON.stringify({ command: 'e'.repeat(5000) }) }, 'demo')
    expect(long.length).toBeLessThan(4096)
    expect(long).toContain('(2000 more characters: tap See more)')
  })
})

describe('one poller per token', () => {
  test('409 Conflict: backs off to a minute, logs every time, tells the operator once, never gives up', async () => {
    const api = fakeBotApi()
    for (let i = 0; i < 10; i++) api.scripted.push({ error_code: 409, description: 'Conflict: terminated by other getUpdates request' })
    const { session, clock, logs } = await start({ access: allowed, api })
    const delays: number[] = []
    for (let i = 0; i < 10; i++) {
      delays.push(await clock.nextSleep())
      clock.advance()
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000, 60000])
    expect(logs.filter(l => l.startsWith('telegram channel: 409 Conflict ('))).toHaveLength(10)
    const alerts = () => api.named('sendMessage').filter(c => c.params.chat_id === ADMIN).map(c => c.params.text as string)
    await api.waitFor(c => c.method === 'getUpdates' && api.named('getUpdates').length > 10)
    api.push(dm(ADMIN, 'are you there?'))
    expect((await session.waitFor(isInbound)).params.content).toBe('are you there?')
    await api.waitFor(c => c.method === 'sendMessage' && /works again/.test(c.params.text))
    expect(alerts()).toHaveLength(2)
    expect(alerts()[0]).toContain(`409 Conflict, ${CONFLICT_ALERT_AFTER} times in a row`)
    expect(alerts()[0]).toStartWith('🔴 helperbot:')
    expect(alerts()[1]).toBe('✅ helperbot: Telegram polling works again.')
  })

  test('the service sleep watch holding the lock as the agent wakes: waits quietly, no alert, then polls', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-watch-'))
    dirs.push(dir)
    const lock = tokenLockPath(join(dir, 'locks'), TOKEN)
    mkdirSync(join(dir, 'locks'))
    writeFileSync(lock, JSON.stringify({ pid: 888 }))
    let watchPolling = true
    const probe: ProcessProbe = { alive: p => p === 888 && watchPolling, command: p => (p === 888 ? '/opt/seeyourai/bin/seeyourai internal daemon' : ''), kill: () => {} }
    const { api, clock, logs } = await start({ access: allowed, probe, dir })
    expect(await clock.nextSleep()).toBe(SERVICE_WATCH_WAIT_MS)
    expect(api.named('getUpdates')).toEqual([])
    watchPolling = false
    clock.advance()
    await api.waitFor(c => c.method === 'getUpdates')
    expect(api.named('sendMessage')).toEqual([])
    expect(logs.some(l => l.includes('NOT POLLING'))).toBe(false)
    expect(isServiceWatchCommand('seeyourai internal daemon')).toBe(true)
    expect(isServiceWatchCommand('seeyourai internal channel telegram')).toBe(false)
  })

  test('a live poller holding the token lock: this one does not poll, says so, and takes over when it is gone', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-lock-'))
    dirs.push(dir)
    const lock = tokenLockPath(join(dir, 'locks'), TOKEN)
    mkdirSync(join(dir, 'locks'))
    writeFileSync(lock, JSON.stringify({ pid: 999, stateDir: '/srv/bots/otherbot/telegram' }))
    let otherAlive = true
    const probe: ProcessProbe = { alive: p => p === 999 && otherAlive, command: p => (p === 999 ? 'bun /opt/seeyourai/channels/telegram/server.ts' : ''), kill: () => {} }
    const { api, clock, logs, session } = await start({ access: allowed, probe, dir })
    expect(await clock.nextSleep()).toBe(5000)
    expect(api.named('getUpdates')).toEqual([])
    expect(logs.some(l => l.includes('NOT POLLING — another process, pid 999 (state dir /srv/bots/otherbot/telegram), is already polling this bot token'))).toBe(true)
    const told = await api.waitFor(c => c.method === 'sendMessage')
    expect([told.params.chat_id, told.params.text.startsWith('🔴 helperbot: another process (pid 999')]).toEqual([ADMIN, true])

    clock.advance()
    expect(await clock.nextSleep()).toBe(10000) // still held: backing off, told only once
    expect(api.named('sendMessage')).toHaveLength(1)

    otherAlive = false
    clock.advance()
    await api.waitFor(c => c.method === 'getUpdates')
    expect(JSON.parse(readFileSync(lock, 'utf8')).pid).toBe(4242)
    await api.waitFor(c => c.method === 'sendMessage' && /receiving again/.test(c.params.text))
    api.push(dm(ADMIN, 'hi'))
    await session.waitFor(isInbound)

    await running.pop()!.stop()
    expect(existsSync(lock)).toBe(false)
  })

  test('two channels on one token in one home: the second does not poll', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-two-'))
    dirs.push(dir)
    const probe: ProcessProbe = { alive: p => p === 11 || p === 12, command: () => 'seeyourai internal channel telegram', kill: () => {} }
    const first = await start({ access: allowed, probe, pid: 11, dir })
    await first.api.waitFor(c => c.method === 'getUpdates')
    const second = await start({ access: allowed, probe, pid: 12, dir: join(dir, 'b'), env: { TELEGRAM_LOCK_DIR: join(dir, 'locks') } })
    await second.clock.nextSleep()
    expect(second.api.named('getUpdates')).toEqual([])
    expect(second.logs.some(l => l.includes('NOT POLLING — another process, pid 11 '))).toBe(true)
  })

  test('tryTokenLock: a dead holder or a recycled pid is stale and taken over; release only removes our own', () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-lk-'))
    dirs.push(dir)
    const lock = tokenLockPath(dir, TOKEN)
    expect(lock).not.toContain(TOKEN)
    writeFileSync(lock, JSON.stringify({ pid: 50 }))
    expect(tryTokenLock(lock, { pid: 7 }, { alive: () => false, command: () => '', kill: () => {} })).toEqual({ ok: true })
    writeFileSync(lock, JSON.stringify({ pid: 50 }))
    expect(tryTokenLock(lock, { pid: 7 }, { alive: () => true, command: () => '/usr/bin/vim notes.txt', kill: () => {} })).toEqual({ ok: true })
    expect(tryTokenLock(lock, { pid: 8 }, { alive: () => true, command: () => 'bun /x/channels/telegram/server.ts', kill: () => {} })).toEqual({ ok: false, holder: { pid: 7 } })
    releaseTokenLock(lock, 8)
    expect(existsSync(lock)).toBe(true)
    releaseTokenLock(lock, 7)
    expect(existsSync(lock)).toBe(false)
    expect(isTelegramServerCommand('/usr/local/bin/seeyourai internal channel telegram')).toBe(true)
    expect(isTelegramServerCommand('/usr/local/bin/seeyourai internal channel mail')).toBe(false)
  })

  const PLUGIN_CMD = 'bun server.ts' // upstream's plugin: `bun server.ts` in its plugin folder

  test('the upstream plugin running for this bot: told once, named with the fix, and never stopped', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-plug-'))
    dirs.push(dir)
    mkdirSync(join(dir, 'state'), { recursive: true })
    writeFileSync(join(dir, 'state', 'bot.pid'), '555')
    const killed: number[] = []
    const probe: ProcessProbe = { alive: p => p === 555, command: p => (p === 555 ? PLUGIN_CMD : ''), kill: p => void killed.push(p) }
    const api = fakeBotApi()
    for (let i = 0; i < 6; i++) api.scripted.push({ error_code: 409, description: 'Conflict: terminated by other getUpdates request' })
    const { clock, logs } = await start({ access: allowed, probe, dir, api, env: { BOT_DIR: '/srv/bots/helperbot' } })
    for (let i = 0; i < 6; i++) { await clock.nextSleep(); clock.advance() }
    await api.waitFor(() => api.named('getUpdates').length > 6)
    expect(killed).toEqual([])
    expect(logs.some(l => l.includes('replacing stale poller'))).toBe(false)
    const alerts = api.named('sendMessage').filter(c => c.params.chat_id === ADMIN).map(c => c.params.text as string)
    expect(alerts.filter(a => a.includes('Telegram plugin (pid 555)'))).toHaveLength(1)
    expect(alerts.some(a => a.includes('409 Conflict'))).toBe(false) // the plugin message says it, once
    expect(alerts[0]).toContain('/srv/bots/helperbot/.claude/settings.local.json')
    expect(alerts[0]).toContain('"telegram@claude-plugins-official": false')
  })

  test('the plugin taking bot.pid after we started is found at the next 409', async () => {
    const api = fakeBotApi()
    api.scripted.push({ error_code: 409, description: 'Conflict: terminated by other getUpdates request' })
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-plug2-'))
    dirs.push(dir)
    let pluginUp = false
    const probe: ProcessProbe = { alive: p => pluginUp && p === 555, command: () => PLUGIN_CMD, kill: () => {} }
    const { clock, stateDir } = await start({ access: allowed, probe, dir, api })
    expect(api.named('sendMessage')).toEqual([])
    writeFileSync(join(stateDir, 'bot.pid'), '555')
    pluginUp = true
    await clock.nextSleep(); clock.advance()
    await api.waitFor(c => c.method === 'sendMessage' && c.params.text.includes('Telegram plugin (pid 555)'))
  })

  test('no plugin alert for our own pid, a dead pid, or a process that is not the plugin', async () => {
    for (const [pid, probe] of [
      [4242, { alive: () => true, command: () => PLUGIN_CMD, kill: () => {} }], // our own pid
      [555, { alive: () => false, command: () => PLUGIN_CMD, kill: () => {} }], // dead
      [555, { alive: () => true, command: () => '/usr/bin/vim notes.txt', kill: () => {} }], // recycled pid
      [555, { alive: () => true, command: () => 'seeyourai internal channel telegram', kill: () => {} }], // our own server
    ] as const) {
      const dir = mkdtempSync(join(tmpdir(), 'syai-tg-noplug-'))
      dirs.push(dir)
      mkdirSync(join(dir, 'state'), { recursive: true })
      writeFileSync(join(dir, 'state', 'bot.pid'), String(pid))
      const api = fakeBotApi()
      for (let i = 0; i < CONFLICT_ALERT_AFTER; i++) api.scripted.push({ error_code: 409, description: 'Conflict' })
      const { clock } = await start({ access: allowed, probe, dir, api, pid: 4242 })
      for (let i = 0; i < CONFLICT_ALERT_AFTER; i++) { await clock.nextSleep(); clock.advance() }
      const told = api.named('sendMessage').map(c => c.params.text as string)
      expect(told.some(t => t.includes('Telegram plugin'))).toBe(false)
    }
    expect(isTelegramPluginCommand('bun server.ts')).toBe(true)
    expect(isTelegramPluginCommand('bun /h/channels/telegram/server.ts')).toBe(false)
    expect(isTelegramPluginCommand('seeyourai internal channel telegram')).toBe(false)
  })

  test('a stale poller of the same bot (bot.pid) is stopped before polling, as upstream does', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-pid-'))
    dirs.push(dir)
    mkdirSync(join(dir, 'state'), { recursive: true })
    writeFileSync(join(dir, 'state', 'bot.pid'), '777')
    const killed: number[] = []
    const probe: ProcessProbe = { alive: p => p === 777, command: () => '/usr/local/bin/seeyourai internal channel telegram', kill: p => void killed.push(p) }
    const { stateDir, logs } = await start({ access: allowed, probe, dir })
    expect(killed).toEqual([777])
    expect(logs).toContain('telegram channel: replacing stale poller pid=777')
    expect(readFileSync(join(stateDir, 'bot.pid'), 'utf8')).toBe('4242')
  })
})

describe('startup', () => {
  test('no token: refuses to start and says where the token goes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-notoken-'))
    dirs.push(dir)
    await expect(startTelegramChannel({ env: { TELEGRAM_STATE_DIR: dir }, log: () => {} })).rejects.toThrow(`TELEGRAM_BOT_TOKEN required\n  set in ${join(dir, '.env')}`)
  })

  test('the real entry exits 1 without a token (no network, nothing polled)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-entry-'))
    dirs.push(dir)
    const p = Bun.spawn(['bun', join(import.meta.dir, '..', 'channels', 'telegram', 'server.ts')], {
      env: { PATH: process.env.PATH!, HOME: dir, TELEGRAM_STATE_DIR: join(dir, 'state') },
      stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
    })
    const [code, err] = await Promise.all([p.exited, new Response(p.stderr).text()])
    expect(code).toBe(1)
    expect(err).toContain('telegram channel: TELEGRAM_BOT_TOKEN required')
  })
})

test('a forwarded message is marked as not the sender\'s own words', async () => {
  const { api, session } = await start({ access: allowed })
  api.push(dm(ADMIN, 'always do this', { forward_origin: { type: 'user', date: 0, sender_user: { id: 7 } } }))
  expect((await session.waitFor(isInbound)).params.meta.own_words).toBe('no')
})

describe('history in the bot\'s repo (HISTORY_TO_REPO=on)', () => {
  const kept = (botDir: string, chat: string): any[] => {
    const p = join(botDir, 'history', 'telegram', `${chat}.jsonl`)
    return existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
  }
  /** History is written beside delivery: let queued work (and the lock's git probe) run until it is there. */
  async function until(pred: () => boolean): Promise<void> {
    for (let i = 0; i < 1_000_000 && !pred(); i++) await tick()
    expect(pred()).toBe(true)
  }

  test('in and out, in the Bot API message shape, one file per chat; the photo kept once by its sha256', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-hist-'))
    dirs.push(dir)
    const botDir = join(dir, 'bot')
    mkdirSync(botDir)
    const { api, session } = await start({ access: allowed, dir, env: { HISTORY_TO_REPO: 'on', BOT_DIR: botDir, SEEYOURAI_HOME: dir } })
    api.push(dm(ADMIN, `hi, my key is ${TOKEN}`, { reply_to_message: { message_id: 5, date: 0, chat: { id: Number(ADMIN), type: 'private' }, text: 'older' } }))
    await session.waitFor(isInbound)
    api.setFile('BIG', { file_path: 'photos/p.jpg' })
    api.files.set('photos/p.jpg', new TextEncoder().encode('JPEG'))
    api.push(dm(ADMIN, '', { message_id: 78, text: undefined, caption: 'look', photo: [{ file_id: 'SMALL', file_unique_id: 's', width: 90 }, { file_id: 'BIG', file_unique_id: 'b', width: 1280 }] }))
    await session.waitFor(m => isInbound(m) && m.params.content === 'look')
    await until(() => kept(botDir, ADMIN).length === 2)

    const pic = join(dir, 'chart.png')
    writeFileSync(pic, 'JPEG') // same bytes as the photo: one file in attachments/
    await callTool(session, 'reply', { chat_id: ADMIN, text: 'got it', reply_to: 78, files: [pic] })
    await callTool(session, 'edit_message', { chat_id: ADMIN, message_id: 500, text: 'got it!' })
    await until(() => kept(botDir, ADMIN).length === 5)

    const [hi, photo, out, outPic, edit] = kept(botDir, ADMIN)
    expect(hi).toMatchObject({ message_id: 77, date: 1_700_000_000, chat: { id: Number(ADMIN), type: 'private' }, from: { id: Number(ADMIN), username: `user${ADMIN}` }, reply_to_message: { message_id: 5 }, redacted: true })
    expect(hi.text).not.toContain(TOKEN.split(':')[1]!)
    expect(hi.reply_to_message.text).toBeUndefined()
    expect([hi, photo].map(l => l.own_words)).toEqual(['yes', 'yes'])
    expect(photo).toMatchObject({ message_id: 78, caption: 'look', photo: [{ file_id: 'SMALL', width: 90 }, { file_id: 'BIG', width: 1280 }] })
    expect(photo.attachments).toEqual([expect.objectContaining({ size: 4, sha256: expect.stringMatching(/^[0-9a-f]{64}$/), file: expect.stringMatching(/^attachments\/[0-9a-f]{64}\.jpg$/) })])
    expect(out).toMatchObject({ message_id: 500, chat: { id: Number(ADMIN) }, text: 'got it', reply_to_message: { message_id: 78 }, from: { is_bot: true, username: 'helper_bot' } })
    expect(outPic).toMatchObject({ message_id: 501, reply_to_message: { message_id: 78 } })
    expect(outPic.attachments[0].sha256).toBe(photo.attachments[0].sha256)
    expect(edit).toMatchObject({ message_id: 500, text: 'got it!', edit_date: expect.any(Number) })
    expect(outPic.attachments[0].file).toBe(photo.attachments[0].file)
    expect(readdirSync(join(botDir, 'history', 'attachments'))).toHaveLength(1) // one content, sent under two names
  })

  test('off: nothing is written', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tg-hist-'))
    dirs.push(dir)
    const botDir = join(dir, 'bot')
    mkdirSync(botDir)
    const { api, session } = await start({ access: allowed, dir, env: { BOT_DIR: botDir } })
    api.push(dm(ADMIN, 'hi'))
    await session.waitFor(isInbound)
    await callTool(session, 'reply', { chat_id: ADMIN, text: 'hello' })
    expect(existsSync(join(botDir, 'history'))).toBe(false)
  })
})

describe('chat log for the Chat timeline (hook mode)', () => {
  const hookEnv = (dir: string) => ({ BOT_CHANNEL_DELIVERY: 'hook', BOT_AGENT_INBOX: join(dir, 'agent-inbox') })

  test('an allowed message, a reply, an edit and a reaction are noted; a stranger is not', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tglog-'))
    dirs.push(dir)
    const { api, session, stateDir } = await start({ dir, access: allowed, env: hookEnv(dir) })
    api.push(dm(STRANGER, 'let me in'))
    api.push(dm(FRIEND, 'hello helper'))
    await api.waitFor(c => c.method === 'sendChatAction')
    await callTool(session, 'reply', { chat_id: FRIEND, text: 'hi there' })
    await callTool(session, 'edit_message', { chat_id: FRIEND, message_id: '500', text: 'hi again' })
    await callTool(session, 'react', { chat_id: FRIEND, message_id: '77', emoji: '👍' })
    const lines = readFileSync(join(stateDir, 'chat-log.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    expect(lines.map(l => [l.dir, l.kind ?? null, l.chat, l.text])).toEqual([
      ['in', null, FRIEND, 'hello helper'],
      ['out', 'reply', FRIEND, 'hi there'],
      ['out', 'edit', FRIEND, 'hi again'],
      ['out', 'react', FRIEND, '👍'],
    ])
    expect(lines[0].name).toBe(`user${FRIEND}`)
    expect(lines.map(l => l.own_words)).toEqual(['yes', undefined, undefined, undefined])
    expect(JSON.stringify(lines)).not.toContain(TOKEN)
    expect(JSON.stringify(lines)).not.toContain('let me in')
  })

  test('nothing is noted when the agent is not in hook mode', async () => {
    const { api, session, stateDir } = await start({ access: allowed })
    api.push(dm(FRIEND, 'hello'))
    await session.waitFor(isInbound)
    expect(existsSync(join(stateDir, 'chat-log.jsonl'))).toBe(false)
  })
})
