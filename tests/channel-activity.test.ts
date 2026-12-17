// The Chat timeline: what a bot did on Telegram, mail and schedules, read back
// from the tails of its transcripts (src/lib/claude/channel-activity.ts), over the route, and
// how the page sets it among the thread (src/ui/chat-activity.ts).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { closeSync, mkdirSync, openSync, realpathSync, rmSync, utimesSync, writeFileSync, writeSync, ftruncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { logTelegramLine } from '../src/lib/channels/telegram-log.ts'
import { MAX_TEXT, parseChannelActivity, readChannelActivity, resolveTelegramPeople } from '../src/lib/claude/channel-activity.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { interleave } from '../src/ui/chat-activity.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { tlsTestPort } from './fixtures/tls-port.ts'
import { mkdtempSync } from './tmp'

// ---- synthetic transcript lines, in the shapes Claude Code writes them

const T0 = Date.parse('2026-12-04T15:00:00Z')
const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
const j = (o: object) => JSON.stringify(o)
const tg = (id: number, text: string, min: number, extra = '') =>
  `<channel source="plugin:telegram:telegram" chat_id="5550001" message_id="${id}" user="alex" user_id="5550001" ts="${at(min)}"${extra}>\n${text}\n</channel>`
const mail = (id: string, text: string, min: number) =>
  `<channel source="mail" from="gardenbot" to="helperbot" subject="Tomorrow&apos;s rota" id="${id}" ts="${at(min)}" hops="1" conversation_id="c1">\n✉️  Tomorrow's rota\n\n${text}\n</channel>`
const sched = (id: string, min: number) =>
  `<channel source="scheduler" schedule="morning-brief" id="${id}" attempt="1" ts="${at(min)}">\n[scheduled-tick 2026-12-04 15:${String(min).padStart(2, '0')}, run ${id}] Time to run the "morning-brief" schedule — its full instructions follow (also saved in schedules/morning-brief.md). Execute them now.\n\nSay good morning.\n</channel>`
const web = (min: number) => `<channel source="web" thread="voice" id="w1" ts="${at(min)}">\nhello from the web\n</channel>`

/** Idle delivery: a user record. */
const userRec = (content: unknown, min: number, more: object = {}) =>
  j({ type: 'user', isMeta: true, origin: { kind: 'channel', server: 'x' }, promptSource: 'system', message: { role: 'user', content }, timestamp: at(min), ...more })
/** Mid-turn delivery: queued, absorbed, then an attachment. */
const midTurn = (content: string, min: number) => [
  j({ type: 'queue-operation', operation: 'enqueue', timestamp: at(min), content }),
  j({ type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', timestamp: at(min), content }),
  j({ type: 'attachment', attachment: { type: 'queued_command', prompt: content }, timestamp: at(min) }),
]
const toolUse = (id: string, name: string, input: object, min: number) =>
  j({ type: 'assistant', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id, name, input }] }, timestamp: at(min) })
const toolResult = (text: string, min: number) =>
  j({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: text }] }, timestamp: at(min) })

const SAMPLE = [
  userRec(tg(11, 'Can you check the oven timer?', 1), 1),
  toolUse('tu1', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550001', text: 'Set for 20 minutes.', files: ['/tmp/example/oven.png'] }, 2),
  ...midTurn(mail('m1', 'I take Tuesday.', 3), 3),
  userRec(mail('m1', 'I take Tuesday.', 3), 4), // the same message, idle-delivered later: counted once
  toolUse('tu2', 'mcp__mail__send_mail', { to: 'gardenbot', subject: 'Re: rota', body: 'Then I take Wednesday.' }, 5),
  userRec(sched('r1', 6), 6),
  userRec(`<pasted_content id="p1">[scheduled-tick 2026-12-04 15:07, run r2] Time to run the "plant-check" schedule — its full instructions follow. Execute them now.\n\nLook at the plants.</pasted_content id="p1">`, 7, { isMeta: false, origin: { kind: 'human' } }),
  userRec(web(8), 8), // the thread shows it
  toolUse('tu3', 'mcp__web__reply', { thread: 'voice', text: 'web answer' }, 8),
  toolResult(`grep found: ${tg(99, 'quoted in a tool result', 9)}`, 9), // not a prompt
  j({ ...JSON.parse(userRec(tg(98, 'from a sub-agent', 9), 9)), isSidechain: true }),
  '{"type":"user","message":{"content":"<channel source=\\"mail\\" broken', // malformed
  'not json at all <channel source=',
]

describe('parseChannelActivity', () => {
  test('every kind, once each, oldest first; web, tool results and sub-agents left out', () => {
    const items = parseChannelActivity(SAMPLE.join('\n') + '\n')
    expect(items.map(i => [i.source, i.direction, i.from ?? i.to ?? '', i.text])).toEqual([
      ['telegram', 'in', 'alex', 'Can you check the oven timer?'],
      ['telegram', 'out', 'alex', 'Set for 20 minutes.'],
      ['mail', 'in', 'gardenbot', 'I take Tuesday.'],
      ['mail', 'out', 'gardenbot', 'Then I take Wednesday.'],
      ['schedule', 'in', 'morning-brief', expect.stringContaining('Say good morning.')],
      ['schedule', 'in', 'plant-check', expect.stringContaining('Look at the plants.')],
    ])
    expect(new Set(items.map(i => i.key)).size).toBe(items.length)
  })

  test('fields: the channel time, a reply named by its chat, file names only, the mail subject unescaped and not repeated', () => {
    const [tIn, tOut, mIn, mOut] = parseChannelActivity(SAMPLE.join('\n'))
    expect(tIn!.ts).toBe(at(1))
    expect(tOut).toMatchObject({ to: 'alex', files: ['oven.png'], ts: at(2) })
    expect(mIn).toMatchObject({ subject: "Tomorrow's rota", text: 'I take Tuesday.', ts: at(3) })
    expect(mOut).toMatchObject({ to: 'gardenbot', subject: 'Re: rota' })
  })

  test('typed runs carry no run id: two schedules due in the same minute are two items, one recorded twice is one', () => {
    const typed = (name: string) =>
      `[scheduled-tick 2026-12-04 15:07] Time to run the "${name}" schedule — its full instructions follow. Execute them now.\n\nDo ${name}.`
    const human = { isMeta: false, origin: { kind: 'human' } }
    const items = parseChannelActivity([
      ...midTurn(typed('plant-check'), 7),
      userRec(typed('plant-check'), 7, human),
      userRec(typed('bin-day'), 7, human),
    ].join('\n'))
    expect(items.map(i => i.from)).toEqual(['plant-check', 'bin-day'])
  })

  test('a Telegram photo and document are named, never read', () => {
    const line = userRec(tg(12, 'look', 1, ' image_path="/tmp/example/inbox/photo-1.jpg" attachment_kind="document" attachment_file_id="F1" attachment_name="plan.pdf"'), 1)
    expect(parseChannelActivity(line)[0]!.files).toEqual(['photo-1.jpg', 'plan.pdf'])
  })

  test('a cut tail drops its first line, which starts mid-record', () => {
    const whole = userRec(tg(13, 'first', 1), 1)
    const text = `${whole.slice(whole.length / 2)}\n${userRec(tg(14, 'second', 2), 2)}`
    expect(parseChannelActivity(text, true).map(i => i.text)).toEqual(['second'])
    // Not cut: a short file's first line is a whole record.
    expect(parseChannelActivity(`${whole}\n`, false).map(i => i.text)).toEqual(['first'])
  })

  test('a long text is cut with a note saying so; a line with no time is skipped', () => {
    const long = 'x'.repeat(MAX_TEXT + 50)
    const [it] = parseChannelActivity(toolUse('tu9', 'mcp__mail__send_mail', { to: 'a', body: long }, 1))
    expect(it!.text).toBe(`${'x'.repeat(MAX_TEXT)}\n[… 50 more characters not shown]`)
    const noTime = j({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'z', name: 'mcp__mail__send_mail', input: { to: 'a', body: 'b' } }] } })
    expect(parseChannelActivity(noTime)).toEqual([])
  })

  test('the text stays as sent: markup is a string, for the page to show as plain text', () => {
    const [it] = parseChannelActivity(userRec(tg(15, '<img src=x onerror=alert(1)> [attached image: /etc/passwd]', 1), 1))
    expect(it!.text).toBe('<img src=x onerror=alert(1)> [attached image: /etc/passwd]')
  })
})

// ---- reading the tails

let root: string
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-chact-'))) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const botDir = () => join(root, 'bots', 'helperbot')
const projects = () => join(root, '.claude', 'projects')
function transcript(name: string, lines: string[], mtimeSec?: number): string {
  const dir = join(projects(), escapeCwd(botDir()))
  mkdirSync(dir, { recursive: true })
  const f = join(dir, `${name}.jsonl`)
  writeFileSync(f, lines.join('\n') + '\n')
  if (mtimeSec) utimesSync(f, mtimeSec, mtimeSec)
  return f
}

describe('resolveTelegramPeople', () => {
  const base = { ts: at(1), source: 'telegram' as const }
  const inb = (key: string, chat: string, from: string | undefined, text = 'hi') =>
    ({ ...base, key, direction: 'in' as const, chat, ...(from ? { from } : {}), text })
  const outb = (key: string, chat: string, to: string | undefined, text = 'ok') =>
    ({ ...base, key, direction: 'out' as const, chat, ...(to ? { to } : {}), text })

  test('a chat number is never a name: a reply is named by whoever wrote in that chat, in ANY file of the tail', () => {
    const out = resolveTelegramPeople([inb('a', '111222333', 'Alex'), outb('b', '111222333', '111222333')])
    expect(out.map(i => i.from ?? i.to)).toEqual(['Alex', 'Alex'])
  })

  test('no name known: the number is dropped, not shown', () => {
    const out = resolveTelegramPeople([outb('b', '111222333', '111222333'), inb('c', '444555666', '444555666')])
    expect(out[0]!.to).toBeUndefined()
    expect(out[1]!.from).toBeUndefined()
    expect(JSON.stringify(out)).not.toContain('111222333')
  })

  test('the operator is the one whose DIRECT chat id the harness has configured; someone else, or a group, is not', () => {
    const out = resolveTelegramPeople([
      inb('a', '111222333', 'Alex'), outb('b', '111222333', undefined),
      inb('c', '777888999', 'Jordan'), inb('d', '-100123', 'Alex'),
    ], '111222333')
    expect(out.map(i => !!i.operator)).toEqual([true, true, false, false])
  })

  test('the chat id leaves with the item, and mail and schedules pass through untouched', () => {
    const mailItem = { key: 'm', ts: at(1), source: 'mail' as const, direction: 'in' as const, from: '123', text: 'x' }
    const out = resolveTelegramPeople([inb('a', '111222333', 'Alex'), mailItem], '111222333')
    expect('chat' in out[0]!).toBe(false)
    expect(out[1]).toBe(mailItem)
  })

  test('readChannelActivity marks the operator and names a reply whose message fell out of the tail', () => {
    transcript('old', [userRec(tg(1, 'earlier', 1), 1)], 1_000)
    transcript('new', [toolUse('tu1', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550001', text: 'answer' }, 2)], 2_000)
    const { items } = readChannelActivity(botDir(), { root: projects(), operatorChatId: '5550001' })
    expect(items.map(i => [i.direction, i.from ?? i.to, i.operator])).toEqual([['in', 'alex', true], ['out', 'alex', true]])
    expect(items.every(i => !('chat' in i))).toBe(true)
    expect(readChannelActivity(botDir(), { root: projects() }).items.some(i => i.operator)).toBe(false)
  })
})

describe('readChannelActivity', () => {
  test('across a /clear: the newest transcripts, merged by time; a repeated message once', () => {
    transcript('old', [userRec(tg(1, 'before the clear', 1), 1), userRec(mail('m9', 'dup', 2), 2)], 1_000)
    transcript('new', [userRec(mail('m9', 'dup', 2), 2), userRec(tg(2, 'after the clear', 3), 3)], 2_000)
    const r = readChannelActivity(botDir(), { root: projects() })
    expect(r.items.map(i => i.text)).toEqual(['before the clear', 'dup', 'after the clear'])
    expect(r.files).toBe(2)
  })

  test('typed runs of two schedules in the same minute, in two files, are both kept', () => {
    const typed = (name: string) =>
      `[scheduled-tick 2026-12-04 15:07] Time to run the "${name}" schedule — its full instructions follow. Execute them now.\n\nDo ${name}.`
    const human = { isMeta: false, origin: { kind: 'human' } }
    transcript('old', [userRec(typed('plant-check'), 7, human)], 1_000)
    transcript('new', [userRec(typed('bin-day'), 7, human), userRec(typed('plant-check'), 7, human)], 2_000)
    const r = readChannelActivity(botDir(), { root: projects() })
    expect(r.items.map(i => i.from).sort()).toEqual(['bin-day', 'plant-check'])
  })

  test('the newest `limit`, and no transcript at all is nothing', () => {
    transcript('s', Array.from({ length: 10 }, (_, k) => userRec(tg(k, `n${k}`, k), k)))
    expect(readChannelActivity(botDir(), { root: projects(), limit: 3 }).items.map(i => i.text)).toEqual(['n7', 'n8', 'n9'])
    expect(readChannelActivity(join(root, 'nobody'), { root: projects() })).toEqual({ items: [], scannedBytes: 0, files: 0 })
  })

  test('the budget is the bytes read, over every file', () => {
    transcript('a', [userRec(tg(1, 'older', 1), 1), 'f'.repeat(5000)], 1_000)
    transcript('b', ['f'.repeat(5000), userRec(tg(2, 'newer', 2), 2)], 2_000)
    const r = readChannelActivity(botDir(), { root: projects(), budget: 3000 })
    expect(r.scannedBytes).toBeLessThanOrEqual(3000)
    expect(r.items.map(i => i.text)).toEqual(['newer'])
  })

  test('a 200 MB transcript: only its tail is read, and memory stays small', () => {
    const dir = join(projects(), escapeCwd(botDir()))
    mkdirSync(dir, { recursive: true })
    const f = join(dir, 'big.jsonl')
    // 200 MB of hole (no disk used), then real records at the end: a whole-file read would hold
    // all 200 MB (twice, as a string); a tail read holds its budget.
    const fd = openSync(f, 'w')
    const BIG = 200 * 1024 * 1024
    ftruncateSync(fd, BIG)
    const tail = Array.from({ length: 2000 }, (_, k) => userRec(tg(k, `message ${k} ${'pad '.repeat(100)}`, k % 50), k % 50)).join('\n') + '\n'
    writeSync(fd, tail, BIG)
    closeSync(fd)
    Bun.gc(true)
    const before = process.memoryUsage().rss
    const r = readChannelActivity(botDir(), { root: projects(), limit: 100 })
    const grew = process.memoryUsage().rss - before
    expect(r.scannedBytes).toBe(4 * 1024 * 1024)
    expect(r.items.length).toBe(100)
    expect(grew).toBeLessThan(64 * 1024 * 1024)
  })
})

// ---- the route

const voice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

describe('GET /api/bot/<name>/activity', () => {
  const saved = { cfg: process.env.CLAUDE_CONFIG_DIR, tls: process.env.SEEYOURAI_TLS_PORT }
  let server: { port: number; stop: () => void } | undefined
  let home: string
  beforeEach(() => {
    home = join(root, '.seeyourai')
    mkdirSync(join(home, 'bots'), { recursive: true })
    mkdirSync(botDir(), { recursive: true })
    writeFileSync(join(botDir(), 'CLAUDE.md'), '# helperbot\n')
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir()}\n`)
    process.env.CLAUDE_CONFIG_DIR = join(root, '.claude')
  })
  afterEach(() => {
    server?.stop()
    server = undefined
    for (const [k, v] of [['CLAUDE_CONFIG_DIR', saved.cfg], ['SEEYOURAI_TLS_PORT', saved.tls]] as const) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  const startActivityDaemon = async () => {
    process.env.SEEYOURAI_TLS_PORT = String(tlsTestPort())
    return await startDaemon({
      port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, harnessDir: join(root, 'harness'), hasSession: async () => false,
      version: 'test', tlsAutoRenew: false, voice, appApiPort: null, peerAccess: {}, ownerName: null, remotePeers: async () => [],
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) }, loginOnly: { cidrs: [], invalid: [] },
    } as DaemonOpts)
  }

  needs('listen').test('the newest items as JSON, never cached; an unknown bot is a 404, a POST a 405', async () => {
    transcript('s', SAMPLE)
    server = await startActivityDaemon()
    const base = `http://127.0.0.1:${server.port}`
    const r = await fetch(`${base}/api/bot/helperbot/activity?limit=2`)
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-store')
    const body = (await r.json()) as { bot: string; items: { source: string; text: string }[] }
    expect(body.bot).toBe('helperbot')
    expect(body.items.map(i => i.source)).toEqual(['schedule', 'schedule'])
    expect((await fetch(`${base}/api/bot/nobody/activity`)).status).toBe(404)
    expect((await fetch(`${base}/api/bot/helperbot/activity`, { method: 'POST' })).status).toBe(405)
  })

  needs('listen').test('the operator’s own Telegram chat is marked from the harness config, and no chat number goes to the browser', async () => {
    writeFileSync(join(home, 'config'), 'TELEGRAM_ADMIN_CHAT_ID=5550001\n')
    transcript('s', [
      userRec(tg(1, 'from the operator', 1), 1),
      userRec(`<channel source="plugin:telegram:telegram" chat_id="5550009" message_id="2" user="jordan" user_id="5550009" ts="${at(2)}">\nfrom someone else\n</channel>`, 2),
      toolUse('tu1', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550001', text: 'to the operator' }, 3),
      toolUse('tu2', 'mcp__plugin_telegram_telegram__reply', { chat_id: '5550123', text: 'to a stranger' }, 4),
    ])
    server = await startActivityDaemon()
    const r = await fetch(`http://127.0.0.1:${server.port}/api/bot/helperbot/activity`)
    const body = await r.text()
    const items = (JSON.parse(body) as { items: { text: string; operator?: boolean; to?: string; from?: string }[] }).items
    expect(items.map(i => [i.text, !!i.operator])).toEqual([
      ['from the operator', true], ['from someone else', false], ['to the operator', true], ['to a stranger', false],
    ])
    expect(items[3]!.to).toBeUndefined()
    // Nothing a page would show is a number (an item's key is an opaque list key, and is not shown).
    expect(items.some(i => 'chat' in i || /\d{5,}/.test(`${i.from ?? ''} ${i.to ?? ''}`))).toBe(false)
  })

  needs('listen').test('an agent off Claude Code gets its Telegram items from the channel log, with a picture copied in, and nothing from a transcript', async () => {
    writeFileSync(join(home, 'config'), 'TELEGRAM_ADMIN_CHAT_ID=5550001\n')
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir()}\nBOT_HARNESS=antigravity\n`)
    transcript('s', [userRec(tg(1, 'a Claude transcript line that must not show twice', 1), 1)])
    const stateDir = join(home, 'channels', 'helperbot', 'telegram')
    const pic = join(root, 'garden.png')
    writeFileSync(pic, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))
    logTelegramLine(stateDir, { ts: at(1), dir: 'in', chat: '5550001', id: 4, name: 'alex', text: 'how is the garden?', files: [pic] })
    logTelegramLine(stateDir, { ts: at(2), dir: 'out', kind: 'reply', chat: '5550001', id: 5, text: 'growing well' })
    server = await startActivityDaemon()
    const r = await fetch(`http://127.0.0.1:${server.port}/api/bot/helperbot/activity`)
    const body = await r.text()
    const items = (JSON.parse(body) as { items: { source: string; text: string; direction: string; from?: string; to?: string; operator?: boolean; media?: { kind?: string }[] }[] }).items
    expect(items.map(i => [i.source, i.direction, i.text, i.from ?? i.to, !!i.operator])).toEqual([
      ['telegram', 'in', 'how is the garden?', 'alex', true],
      ['telegram', 'out', 'growing well', 'alex', true],
    ])
    expect(items[0]!.media?.[0]?.kind).toBe('image')
    expect(body).not.toContain('5550001')
    expect(body).not.toContain(root)
  })

  test('only for a device with full access', async () => {
    const route = webRoute({ port: 0, botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false })
    const r = (await route(new Request('http://localhost/api/bot/helperbot/activity'), { access: 'host' }))!
    expect(r.status).toBe(403)
  })

  test('finds transcripts for a bot path with _, space, @, +, . and mixed case', () => {
    const special = '/home/demo/My Agents/my_agent@home+1.0'
    const dir = join(projects(), '-home-demo-My-Agents-my-agent-home-1-0')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 's.jsonl'), [
      userRec(tg(1, 'hello', 1), 1),
      userRec(mail('m1', 'check in', 2), 2),
      userRec(sched('r1', 3), 3),
    ].join('\n') + '\n')
    const act = readChannelActivity(special, { root: projects() })
    expect(act.items.map(i => i.source)).toEqual(['telegram', 'mail', 'schedule'])
  })
})

// ---- the page: set in among the thread

describe('interleave', () => {
  const line = (id: string, min: number) => ({ id, direction: 'in' as const, text: id, ts: at(min) })
  const item = (key: string, min: number | null) =>
    ({ key, ts: min === null ? 'bad' : at(min), source: 'mail' as const, direction: 'in' as const, from: 'gardenbot', text: key })
  test('each item before the first later line; the thread keeps its order; no time goes last', () => {
    const rows = interleave([line('a', 1), line('b', 5), line('c', 9)], [item('y', 6), item('x', 0), item('z', null), item('w', 5)])
    expect(rows.map(r => (r.kind === 'line' ? r.line.id : r.item.key))).toEqual(['x', 'a', 'b', 'w', 'y', 'c', 'z'])
  })
  test('no others is just the thread', () => {
    expect(interleave([line('a', 1)], [])).toEqual([{ kind: 'line', line: line('a', 1) }])
  })
})
