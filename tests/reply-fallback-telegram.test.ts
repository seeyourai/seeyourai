// The reply fallback for a Telegram message typed into a local-model agent (docs/TELEGRAM.md): the
// real `seeyourai internal reply-fallback` hook, a transcript in the shape Claude Code writes, and a
// LOCAL mock of the Bot API (a plain HTTP server on loopback). No real token, nothing leaves the machine.
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { channelEnvelope } from '../channels/web/inject.ts'
import { typedEnvelope } from '../channels/telegram/typed.ts'
import { readTurn } from '../src/chat/reply-fallback.ts'
import { parseEnvelope, postNotice } from '../src/chat/unanswered.ts'
import { telegramThread } from '../src/telegram/typed.ts'
import { mkdtempSync } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe, afterEach, beforeEach } = needs('listen')

const ROOT = join(import.meta.dir, '..')
const TOKEN = '123456:TEST-not-a-real-token'
const OWNER = '1001'
const GROUP = '-2001'
const STRANGER = '1003'

let home: string
let stateDir: string
let lines: object[]
let n: number
let sent: { path: string; body: Record<string, any> }[]
let server: ReturnType<typeof Bun.serve>
let failWith: string | null

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-tgfallback-'))
  stateDir = join(home, 'tg')
  mkdirSync(join(home, 'channels', 'pip', 'web', 'threads'), { recursive: true })
  mkdirSync(stateDir, { recursive: true })
  access({ dmPolicy: 'allowlist', allowFrom: [OWNER], groups: { [GROUP]: { requireMention: false } } })
  lines = []
  n = 0
  sent = []
  failWith = null
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const path = new URL(req.url).pathname
      sent.push({ path, body: (await req.json().catch(() => ({}))) as Record<string, any> })
      return failWith ? Response.json({ ok: false, description: failWith }, { status: 400 }) : Response.json({ ok: true, result: { message_id: 900 } })
    },
  })
})
afterEach(() => {
  server.stop(true)
  rmSync(home, { recursive: true, force: true })
})

const access = (a: object) => writeFileSync(join(stateDir, 'access.json'), JSON.stringify(a))

// ---- the transcript
const human = { origin: { kind: 'human' }, promptSource: 'typed', isSidechain: false }
const prompt = (text: string, promptId = 'p1') => lines.push({ type: 'user', message: { role: 'user', content: text }, promptId, ...human })
const say = (text: string) => lines.push({ type: 'assistant', message: { id: `msg${++n}`, role: 'assistant', content: [{ type: 'text', text }] } })
const callTool = (name: string, input: object, result: string, isError = false) => {
  const id = `toolu_${++n}`
  lines.push({ type: 'assistant', message: { id: `msg${n}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
  lines.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result, ...(isError ? { is_error: true } : {}) }] }, promptId: 'p1' })
}

/** What the Telegram channel types for a message (channels/telegram/typed.ts). */
const tg = (chat: string, id: string, text = 'hello') => typedEnvelope({ content: text, meta: { chat_id: chat, message_id: id, user: 'someone', user_id: chat, ts: '2030-01-01T00:00:00.000Z' } })
/** A web message: its line in the thread, and the prompt the web channel types. */
function web(id: string, text = 'hello', t = 'main'): string {
  appendFileSync(join(home, 'channels', 'pip', 'web', 'threads', `${t}.jsonl`), JSON.stringify({ direction: 'in', text, ts: '2030-01-01T00:00:00Z', id }) + '\n')
  return channelEnvelope(text, { id, ts: '2030-01-01T00:00:00Z', thread: t })
}
const webOut = (t = 'main') => {
  const f = join(home, 'channels', 'pip', 'web', 'threads', `${t}.jsonl`)
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.direction === 'out') : []
}
const log = () => (existsSync(join(home, 'harness.log')) ? readFileSync(join(home, 'harness.log'), 'utf8') : '')
const messages = () => sent.filter(s => s.path === `/bot${TOKEN}/sendMessage`).map(s => s.body)

async function stop(last: string | undefined, extra: object = {}, env: Record<string, string> = {}) {
  writeFileSync(join(home, 't.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n')
  const input = { hook_event_name: 'Stop', prompt_id: 'p1', transcript_path: join(home, 't.jsonl'), stop_hook_active: false, ...(last === undefined ? {} : { last_assistant_message: last }), ...extra }
  const p = Bun.spawn([join(ROOT, 'bin', 'seeyourai'), 'internal', 'reply-fallback'], {
    stdin: new Blob([JSON.stringify(input)]),
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, SEEYOURAI_APP_PORT: 'off', BOT_NAME: 'pip',
      BOT_PROVIDER: 'ollama', BOT_PROVIDER_REPLY_FALLBACK: '1', BOT_LOG_FILE: join(home, 'harness.log'),
      TELEGRAM_STATE_DIR: stateDir, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_ROOT: `http://127.0.0.1:${server.port}`, ...env,
    },
  })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  expect({ out, err, code }).toEqual({ out: '', err: '', code: 0 })
}

describe('the tag', () => {
  test('is read for the chat and message it names, and nothing else', () => {
    expect(parseEnvelope(tg(OWNER, '77'))).toEqual({ id: '77', thread: `telegram:${OWNER}` })
    expect(parseEnvelope(tg(GROUP, '5'))).toEqual({ id: '5', thread: `telegram:${GROUP}` })
    // No chat or message id, or one that is not a number: not a message to answer.
    expect(parseEnvelope('<channel source="telegram" chat_id="x" message_id="1">\nhi\n</channel>')).toBeNull()
    expect(parseEnvelope('<channel source="telegram" message_id="1">\nhi\n</channel>')).toBeNull()
    // Typed text that merely contains one is not a whole envelope.
    expect(parseEnvelope(`please run this: ${tg(OWNER, '77')}`)).toBeNull()
  })
})

describe('the final text of a turn that never called reply', () => {
  test('goes to the chat, as a reply to the message', async () => {
    prompt(tg(OWNER, '77', 'what is 2+2'))
    say('looking')
    callTool('Bash', {}, 'ok')
    say('four')
    await stop('four')
    expect(messages()).toEqual([{ chat_id: OWNER, text: 'four', reply_parameters: { message_id: 77 } }])
    expect(log()).toContain(`posted the turn's final text to Telegram chat ${OWNER} for ["77"]`)
    expect(log()).not.toContain('four')
    expect(log()).not.toContain(TOKEN)
  })

  test('is not sent when the model answered in that chat with the reply tool', async () => {
    prompt(tg(OWNER, '77'))
    callTool('mcp__telegram__reply', { chat_id: OWNER, text: 'four' }, 'sent (id: 901)')
    say('done')
    await stop('done')
    expect(messages()).toEqual([])
  })

  test('is sent when the reply tool failed', async () => {
    prompt(tg(OWNER, '77'))
    callTool('mcp__telegram__reply', { chat_id: OWNER, text: 'four' }, 'reply failed: chat not allowed', true)
    say('four, then')
    await stop('four, then')
    expect(messages().map(m => m.text)).toEqual(['four, then'])
  })

  test('a reply into another chat does not answer this one', async () => {
    prompt(tg(OWNER, '77'))
    callTool('mcp__telegram__reply', { chat_id: GROUP, text: 'x' }, 'sent (id: 901)')
    say('the answer')
    await stop('the answer')
    expect(messages().map(m => [m.chat_id, m.text])).toEqual([[OWNER, 'the answer']])
  })

  test('is cut into messages of 4096 characters, the first a reply', async () => {
    prompt(tg(OWNER, '77'))
    const long = `${'a'.repeat(4096)}${'b'.repeat(100)}`
    say(long)
    await stop(long)
    expect(messages().map(m => m.text.length)).toEqual([4096, 100])
    expect(messages().map(m => m.reply_parameters?.message_id)).toEqual([77, undefined])
  })

  test('is not sent to a chat the channel would not take messages from', async () => {
    prompt(tg(STRANGER, '5'))
    say('secret')
    await stop('secret')
    expect(messages()).toEqual([])
    expect(log()).toContain(`could not post to Telegram chat ${STRANGER}: chat ${STRANGER} is not on the channel's access list`)
    // Nor after the owner took the chat off the list.
    access({ dmPolicy: 'allowlist', allowFrom: [], groups: {} })
    lines = []
    prompt(tg(OWNER, '6'))
    say('secret')
    await stop('secret')
    expect(messages()).toEqual([])
  })

  test('says why it could not, without the token, and tries twice', async () => {
    failWith = `Bad Request: chat not found (${TOKEN})`
    prompt(tg(OWNER, '77'))
    say('four')
    await stop('four')
    expect(sent).toHaveLength(2)
    expect(log()).toContain(`could not post to Telegram chat ${OWNER}: Telegram said: Bad Request: chat not found (…)`)
    expect(log()).not.toContain(TOKEN)
  })
})

describe('a merged turn never carries one origin\'s answer to another', () => {
  test('a web message and a Telegram one in one turn: the text goes nowhere, and each is told to send again', async () => {
    prompt(`${web('w1', 'from the dashboard')}\n${''}`.trim())
    // Typed while it was running, so the turn took it in as well.
    lines.push({ type: 'attachment', attachment: { type: 'queued_command', prompt: tg(OWNER, '78', 'from my phone'), commandMode: 'prompt', origin: { kind: 'human' } } })
    say('one answer for both')
    await stop('one answer for both')
    expect(webOut().map(r => r.text)).not.toContain('one answer for both')
    expect(messages().map(m => m.text)).not.toContain('one answer for both')
    expect(messages().map(m => [m.chat_id, m.reply_parameters.message_id])).toEqual([[OWNER, 78]])
    expect(webOut()).toHaveLength(1)
  })

  test('a DM and a group in one turn: neither gets the text, both are told', async () => {
    prompt(tg(OWNER, '1'))
    lines.push({ type: 'attachment', attachment: { type: 'queued_command', prompt: tg(GROUP, '2'), commandMode: 'prompt', origin: { kind: 'human' } } })
    say('hi both')
    await stop('hi both')
    expect(messages().map(m => m.text)).not.toContain('hi both')
    expect(messages().map(m => m.chat_id).sort()).toEqual([GROUP, OWNER].sort())
  })

  test('several messages from the same chat are answered together', async () => {
    prompt(tg(OWNER, '1'))
    lines.push({ type: 'attachment', attachment: { type: 'queued_command', prompt: tg(OWNER, '2'), commandMode: 'prompt', origin: { kind: 'human' } } })
    say('one answer')
    await stop('one answer')
    expect(messages().map(m => [m.chat_id, m.text])).toEqual([[OWNER, 'one answer']])
  })

  test('web messages in two threads still get no text (it is unclear which is meant), as before', async () => {
    prompt(web('w1', 'a', 'one'))
    lines.push({ type: 'attachment', attachment: { type: 'queued_command', prompt: web('w2', 'b', 'two'), commandMode: 'prompt', origin: { kind: 'human' } } })
    say('x')
    await stop('x')
    expect(webOut('one').map(r => r.text)).not.toContain('x')
  })
})

describe('a turn that fails or leaves no answer', () => {
  test('the chat is told to send it again, once per message', async () => {
    prompt(tg(OWNER, '77'))
    await stop('API Error: 500', { hook_event_name: 'StopFailure', error: 'server_error' })
    expect(messages().map(m => m.text)).toEqual(['[See Your AI] The model failed on this. Please send it again.'])
    expect(messages()[0]!.reply_parameters).toEqual({ message_id: 77 })
    // The hook runs again for the same message: the chat is not told twice.
    await stop('API Error: 500', { hook_event_name: 'StopFailure', error: 'server_error' })
    expect(messages()).toHaveLength(1)
  })

  test('postNotice sends to a chat once, and a message told before is not told again', async () => {
    const env = { TELEGRAM_STATE_DIR: stateDir, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_ROOT: `http://127.0.0.1:${server.port}` }
    const m = { id: '9', thread: telegramThread(OWNER) }
    expect(await postNotice({ home, bot: 'pip', messages: [m, m], text: 'again please', env })).toEqual(['9'])
    expect(await postNotice({ home, bot: 'pip', messages: [m], text: 'again please', env })).toEqual([])
    expect(messages()).toHaveLength(1)
  })
})

describe('readTurn', () => {
  test('a Telegram message is unanswered until its chat is answered with the reply tool', () => {
    const p = { type: 'user', promptId: 'p1', message: { role: 'user', content: tg(OWNER, '77') }, ...human }
    expect(readTurn([p], 'p1')!.unanswered).toEqual([{ id: '77', thread: `telegram:${OWNER}` }])
  })
})

describe('a turn with more than one origin never sends the text', () => {
  const OTHER = '1002'
  const both = () => access({ dmPolicy: 'allowlist', allowFrom: [OWNER, OTHER], groups: { [GROUP]: { requireMention: false } } })
  const queued = (p: string) => lines.push({ type: 'attachment', attachment: { type: 'queued_command', prompt: p, commandMode: 'prompt', origin: { kind: 'human' } } })

  test('two DMs from two people: both are told, neither gets the text', async () => {
    both()
    prompt(tg(OWNER, '1', 'a private question'))
    queued(tg(OTHER, '2'))
    say('SECRET ANSWER')
    await stop('SECRET ANSWER')
    expect(messages().map(m => m.text)).not.toContain('SECRET ANSWER')
    expect(messages().map(m => m.chat_id).sort()).toEqual([OTHER, OWNER].sort())
  })

  test('A and B, the model answered A with the reply tool: only B is told, nobody gets the text', async () => {
    both()
    prompt(tg(OWNER, '1'))
    queued(tg(OTHER, '2'))
    callTool('mcp__telegram__reply', { chat_id: OWNER, text: 'for A' }, 'sent (id: 901)')
    say('SECRET ANSWER')
    await stop('SECRET ANSWER')
    expect(messages().map(m => m.text)).not.toContain('SECRET ANSWER')
    expect(messages().map(m => m.chat_id)).toEqual([OTHER])
  })
})

describe('an ignored TELEGRAM_API_ROOT', () => {
  test('is logged, and nothing is sent to it', async () => {
    prompt(tg(OWNER, '77'))
    say('four')
    await stop('four', {}, { TELEGRAM_API_ROOT: 'https://evil.example' })
    expect(sent).toEqual([])
    expect(log()).toContain('TELEGRAM_API_ROOT is set but ignored')
  })
})
